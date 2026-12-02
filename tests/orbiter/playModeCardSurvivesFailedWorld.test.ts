// @vitest-environment jsdom
/**
 * A card is not its drawing.
 *
 * The failure this pins down: in a room, player 2 loaded a card and was left stuck in an error state.
 * The audio had loaded fine; what threw was the WORLD — `getKTX2LoaderForRenderer` refuses to work
 * without the renderer that owns the texture, and this voice had none. That throw travelled out of
 * the world build, out of `setMode`, and out of session bootstrap, so the whole card died — and the
 * room then released the deck's load barrier on a load that had failed, leaving the peers agreeing
 * that a broken card was ready.
 *
 * Two separate things allowed it, and both are covered here:
 *
 *   1. The renderer can legitimately be absent. It belongs to `WorldSceneController`, and a realm
 *      voice asked for the 3D before its compositor exists is left without one while the scene
 *      profile already reads "3D on". Play mode must treat that as "nothing to draw with yet", the
 *      same way it treats the no-3D mode — not as an error.
 *   2. When the drawing genuinely cannot be built, the card must still load. The plain sphere is the
 *      last fallback, and it was allowed to throw; now it gives up quietly and the player gets an
 *      orbiter with no planet rather than no orbiter.
 *
 * The control case is asserted alongside each: with a renderer, and with a world that builds, nothing
 * about the existing behaviour may change.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

vi.mock('../../src/config/performanceMode', () => ({
  isPerformanceModeEnabled: () => false,
}));
/** Every `setAmount` the play mode makes, so a superseded activation's can be asserted absent. */
const moonSetups = vi.hoisted((): { count: number; options: unknown }[] => []);
vi.mock('entangled-worlds-orbiters-shared/moons', () => ({
  MoonsManager: class {
    constructor() {}
    setAmount(count: number, options: Loose) { moonSetups.push({ count, options }); }
    dispose() {}
  },
}));

let OrbitersPlayMode: Loose;
beforeEach(async () => {
  vi.resetModules();
  moonSetups.length = 0;
  ({ OrbitersPlayMode } = await import('../../src/orbiter/play/OrbitersPlayMode'));
});

/**
 * @param opts.renderer what the world manager reports — `null` is the realm voice that
 *   has not been handed the compositor's renderer yet.
 * @param [opts.setMode] stand in for a world build that fails.
 */
function build({ renderer = {}, setMode = vi.fn().mockResolvedValue(undefined) }: { renderer?: Loose | null; setMode?: ((...args: Loose[]) => Loose); } = {}) {
  const scene = { add: vi.fn(), remove: vi.fn(), getObjectByName: () => undefined, traverse: vi.fn() };
  const disposeCurrent = vi.fn();
  const mode = new OrbitersPlayMode({
    worldManager: { setMode, disposeCurrent, renderer, flags: {} },
    scene,
    // The preference says the 3D is WANTED throughout this file. Whether it is POSSIBLE is the
    // separate question these tests are about.
    is3dOff: () => false,
  });
  const context = {
    scene,
    graphicsPreference: 'high',
    trackData: {
      entangledWorld: {
        metadata: {
          // A textured world, so activation takes the real path: build the texture, and fall back to
          // the plain sphere when it fails. Without a texture url it would go straight to the sphere
          // and never exercise the fallback at all.
          textureURL: 'https://example.test/world.ktx2',
          sphere: { radius: 1 },
          glow: { enabled: true },
          moons: { count: 2 },
        },
      },
    },
  };
  return { mode, setMode, context, scene, disposeCurrent };
}

describe('a voice with no renderer yet', () => {
  it('loads the card instead of throwing', async () => {
    const { mode, context } = build({ renderer: null });

    await expect(mode.activate(context)).resolves.toBe(true);
  });

  it('builds no world at all, rather than building one against a missing renderer', async () => {
    // Reaching the builders is the bug: they call the texture loaders, which THROW without a
    // renderer. Not calling them is the fix, not merely catching what they raise.
    const { mode, setMode, context } = build({ renderer: null });

    await mode.activate(context);

    expect(setMode).not.toHaveBeenCalled();
  });

  it('still records the context, so the world appears once the renderer arrives', async () => {
    // Recovery, and the reason no new machinery is needed for it: the realm hands its voices the
    // compositor's renderer and they rebuild from `lastContext` — the same path that turning the 3D
    // back on already takes.
    const { mode, context } = build({ renderer: null });

    await mode.activate(context);

    expect(mode.lastContext).toBe(context);
  });

  it('builds the world as usual once there IS a renderer', async () => {
    const { mode, setMode, context } = build({ renderer: {} });

    await expect(mode.activate(context)).resolves.toBe(true);
    expect(setMode).toHaveBeenCalled();
  });
});

describe('when the world cannot be built', () => {
  it('still loads the card when even the plain sphere fails', async () => {
    // The exact shape from the report: the textured build fails on the KTX2 loader, and the plain
    // sphere fallback hits the same requirement. Before, the second failure killed the card.
    const setMode = vi.fn().mockRejectedValue(
      new Error('[ktx2] getKTX2LoaderForRenderer requires the owning renderer'),
    );
    const { mode, context } = build({ setMode });

    await expect(mode.activate(context)).resolves.toBe(true);
    // Textured build, then the plain sphere — both attempted before giving up.
    expect(setMode).toHaveBeenCalledTimes(2);
  });

  it('keeps audio alive when an offline texture request fails as a generic fetch error', async () => {
    const setMode = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const { mode, context } = build({ setMode });

    await expect(mode.activate(context)).resolves.toBe(true);
    expect(setMode).toHaveBeenCalledTimes(2);
  });

  it('keeps audio alive when the DOM image loader reports an error event', async () => {
    const setMode = vi.fn().mockRejectedValue(new Event('error'));
    const { mode, context } = build({ setMode });

    await expect(mode.activate(context)).resolves.toBe(true);
    expect(setMode).toHaveBeenCalledTimes(2);
  });

  it('does not swallow an unrelated error that happens to mention a failed fetch', async () => {
    const error = new Error('session failed to fetch configuration');
    const setMode = vi.fn().mockRejectedValue(error);
    const { mode, context } = build({ setMode });

    await expect(mode.activate(context)).rejects.toBe(error);
  });

  it('falls back to the plain sphere first, and reports it as the active mode', async () => {
    // The control case for the swallow above: a texture failure that the plain sphere CAN recover
    // from must still recover, not be quietly downgraded to no world.
    const setMode = vi
      .fn()
      .mockRejectedValueOnce(new Error('texture decode failed'))
      .mockResolvedValue(undefined);
    const hydrated = vi.fn();
    const { mode, context } = build({ setMode });
    mode.onWorldHydrated = hydrated;

    await expect(mode.activate(context)).resolves.toBe(true);
    expect(hydrated).toHaveBeenCalledWith(expect.objectContaining({ mode: 3 }));
  });

  it('takes the previous card\'s world down instead of leaving it on screen', async () => {
    // A card swap re-enters play mode through `refresh()`, which never calls `deactivate()`, and
    // `WorldManager.setMode` only disposes the outgoing world once a NEW one is built. So giving up
    // without shedding leaves the player looking at the previous card's planet and moons while
    // hearing the new session, with nothing saying anything went wrong.
    const setMode = vi.fn().mockRejectedValue(
      new Error('[ktx2] getKTX2LoaderForRenderer requires the owning renderer'),
    );
    const { mode, context, disposeCurrent } = build({ setMode });
    // A moons manager left over from the card that loaded before this one.
    const group: Record<string, Loose> = {};
    mode.moonsManager = { group, setAmount: vi.fn(async () => {}), dispose: vi.fn() };

    await expect(mode.activate(context)).resolves.toBe(true);

    expect(disposeCurrent).toHaveBeenCalled();
    expect(context.scene.remove).toHaveBeenCalledWith(group);
    expect(mode.moonsManager).toBeNull();
  });

  it('a superseded activation does not tear down the newer card\'s world', async () => {
    // `activate` awaits the network, and card swaps arrive faster than that resolves — so two can be
    // in flight at once. The loser must not act on the scene it comes back to: disposing here would
    // take away the world the NEWER activation just installed, leaving the current card world-less.
    const drawingError = () => new Error('[ktx2] getKTX2LoaderForRenderer requires the owning renderer');
    let releaseFirst: Loose;
    const setMode = vi
      .fn()
      // 1: the stale activation's textured build — held open until we release it.
      .mockImplementationOnce(() => new Promise((_, reject) => { releaseFirst = reject; }))
      // 2: the newer activation's textured build — succeeds and installs ITS world.
      .mockResolvedValueOnce(undefined)
      // Anything later would be the stale activation's plain-sphere fallback, which must not run: a
      // new `setMode` would carry a newer token than the newer card's world and replace it.
      .mockRejectedValue(drawingError());
    const { mode, context, disposeCurrent } = build({ setMode });

    const first = mode.activate(context);   // stalls on the textured build
    await mode.activate(context);           // a newer activation lands and completes
    expect(setMode).toHaveBeenCalledTimes(2);
    disposeCurrent.mockClear();

    releaseFirst(drawingError());
    await expect(first).resolves.toBe(true);
    // The stale activation stopped before its fallback instead of building over the newer world.
    expect(setMode).toHaveBeenCalledTimes(2);

    // The stale activation gave up quietly and left the newer world alone.
    expect(disposeCurrent).not.toHaveBeenCalled();
  });

  it('a superseded activation does not hang its moons on the newer card\'s world', async () => {
    // `setupMoons` transcodes textures over the network, so a card swap lands inside it routinely —
    // and `moonsManager` belongs to the VOICE, not to one activation. The loser writing it would put
    // the previous card's moons around the world the newer activation just built.
    let releaseFirst: Loose;
    const setMode = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = resolve; }))
      .mockResolvedValue(undefined);
    const { mode, context } = build({ setMode });

    const first = mode.activate(context);   // stalls on the textured build
    await mode.activate(context);           // a newer activation lands and completes
    expect(mode.moonsManager).not.toBeNull();
    // `setupMoons` REUSES the voice's manager, so identity proves nothing here — what matters is
    // that the stale activation does not configure it a second time with its own card's moons.
    const setupsAfterNewer = moonSetups.length;

    releaseFirst();                          // the stale build finally resolves
    await first;

    expect(moonSetups.length).toBe(setupsAfterNewer);
  });

  it('lets a failure that is not about drawing propagate', async () => {
    // The swallow is scoped to "the drawing would not build". Anything else is still a real error and
    // must not be hidden behind a card that looks like it loaded.
    const setMode = vi.fn().mockRejectedValue(new Error('session grant revoked'));
    const { mode, context } = build({ setMode });

    await expect(mode.activate(context)).rejects.toThrow('session grant revoked');
  });
});
