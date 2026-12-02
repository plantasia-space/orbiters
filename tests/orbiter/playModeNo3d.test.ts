// @vitest-environment jsdom
/**
 * With the 3D off, play mode builds nothing.
 *
 * This is the half of the audio-first mode that is not about rendering at all. Even with no renderer
 * and no loop, BUILDING a world is expensive main-thread work — the planet's texture is fetched and
 * decoded, the moons' compressed textures are transcoded, geometry is uploaded — and it is what made
 * adding a voice cut the sound for about a second, because a new voice does exactly this work. So the
 * mode has to stop the build too, not only the draw.
 *
 * With the mode OFF nothing here may change: the world is built exactly as it was.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const isPerformanceModeEnabled = vi.fn();
vi.mock('../../src/config/performanceMode', () => ({
  isPerformanceModeEnabled: () => isPerformanceModeEnabled(),
}));
/** Every `setAmount` the play mode makes, so the moons' work can be asserted — or its absence. */
const moonSetups: Loose[] = [];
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
  isPerformanceModeEnabled.mockReset().mockReturnValue(false);
  moonSetups.length = 0;
  ({ OrbitersPlayMode } = await import('../../src/orbiter/play/OrbitersPlayMode'));
});

function build({ is3dOff }: { is3dOff?: Loose } = {}) {
  const setMode = vi.fn().mockResolvedValue(undefined);
  const scene = { add: vi.fn(), remove: vi.fn(), getObjectByName: () => undefined, traverse: vi.fn() };
  const mode = new OrbitersPlayMode({
    worldManager: { setMode, disposeCurrent: vi.fn(), renderer: {}, flags: {} },
    scene,
    is3dOff,
  });
  const context = {
    scene,
    graphicsPreference: 'high',
    trackData: {
      entangledWorld: {
        metadata: {
          sphere: { radius: 1 },
          glow: { enabled: true },
          clouds: { enabled: true },
          moons: { count: 3 },
        },
      },
    },
  };
  return { mode, setMode, context };
}

describe('with the 3D off', () => {
  it('builds no world and no moons', async () => {
    const { mode, setMode, context } = build({ is3dOff: () => true });

    await expect(mode.activate(context)).resolves.toBe(true);

    expect(setMode).not.toHaveBeenCalled();
    expect(moonSetups).toHaveLength(0);
  });

  it('still records the context, so turning the 3D back on rebuilds without refetching', async () => {
    const { mode, context } = build({ is3dOff: () => true });

    await mode.activate(context);

    expect(mode.lastContext).toBe(context);
  });


  it('asks the scene profile owner it was given, not the preference module', async () => {
    // The scene profile has ONE owner. A play mode that read the preference for itself could build a
    // world the owner had already decided against — the two would disagree for one activation.
    isPerformanceModeEnabled.mockReturnValue(false);
    const { mode, setMode, context } = build({ is3dOff: () => true });

    await mode.activate(context);

    expect(setMode).not.toHaveBeenCalled();
  });

  it('falls back to the preference module when no owner was supplied', async () => {
    isPerformanceModeEnabled.mockReturnValue(true);
    const { mode, setMode, context } = build();

    await mode.activate(context);

    expect(setMode).not.toHaveBeenCalled();
  });
});

describe('with the 3D on', () => {
  it('builds the world and its moons as before', async () => {
    const { mode, setMode, context } = build({ is3dOff: () => false });

    await mode.activate(context);

    expect(setMode).toHaveBeenCalled();
    expect(moonSetups).toHaveLength(1);
    expect(moonSetups[0].count).toBe(3);
  });

});

describe('shedding the world', () => {
  it('drops the moons manager, so a rebuild does not bind to the destroyed renderer', async () => {
    // A moons manager is bound to the renderer it was built with — that is how its compressed
    // textures are transcoded — and the renderer does not survive the 3D being turned off.
    const { mode, context } = build({ is3dOff: () => false });
    await mode.activate(context);
    expect(mode.moonsManager).not.toBeNull();

    await mode.deactivate(context);

    expect(mode.moonsManager).toBeNull();
  });
});
