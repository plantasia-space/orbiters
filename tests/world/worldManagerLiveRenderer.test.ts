/**
 * The world manager reads its renderer LIVE.
 *
 * `WorldSceneController` creates and destroys its renderer over a voice's life: the no-3D mode
 * releases the context outright, and a voice in a realm borrows the compositor's — which the realm
 * swaps out from under it on every switch. The shared `WorldManager` stores whatever renderer it was
 * handed at construction, so a manager built at boot went on threading that same object into every
 * world it ever built.
 *
 * That is how a card came to be built against a renderer that does not draw this voice. A realm voice
 * booting with no compositor was handed `null` and held it for good, and the texture loaders REQUIRE
 * the real one — `getKTX2LoaderForRenderer` throws without it. The throw came out of session
 * bootstrap and killed the card, which is the stuck state reported for player 2 in a room.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the manager under test extends a mocked stand-in, so its shape is the fake's
type Loose = any;

/**
 * Stand-in for the shared base class. Only the part that matters here is modelled: it stores the
 * renderer it was constructed with, and `setMode` threads `this.renderer` into the world builders.
 */
class FakeSharedWorldManager {
  scene: unknown;
  renderer: unknown;
  customCreators: Map<number, unknown>;
  built: unknown[];

  constructor(scene: unknown, { renderer }: { renderer?: unknown } = {}) {
    this.scene = scene;
    this.renderer = renderer ?? null;
    this.customCreators = new Map();
    this.built = [];
  }

  registerWorldCreator(mode: number, creator: unknown) {
    this.customCreators.set(mode, creator);
  }

  async setMode() {
    this.built.push(this.renderer);
  }
}

vi.mock('entangled-worlds-orbiters-shared/world', () => ({
  WorldManager: FakeSharedWorldManager,
}));

let WorldManagerExtended: Loose;
beforeEach(async () => {
  vi.resetModules();
  ({ WorldManagerExtended } = await import('../../src/world/WorldManagerExtended'));
});

describe('with a renderer getter', () => {
  it('reports the renderer the controller holds NOW, not the one it was built with', async () => {
    // The realm voice that boots with no compositor: `null` at construction, a real renderer later.
    let live: { id: string } | null = null;
    const manager = new WorldManagerExtended({}, {
      renderer: live,
      getRenderer: () => live,
    });

    expect(manager.renderer).toBeNull();

    const arrived = { id: 'compositor' };
    live = arrived;

    expect(manager.renderer).toBe(arrived);
  });

  it('threads the current renderer into the world it builds', async () => {
    // The assertion that actually matters: a world built after the swap must bind to the renderer
    // that will draw it. Binding to the old one is a dark planet; binding to none is a throw.
    let live = { id: 'first' };
    const manager = new WorldManagerExtended({}, { getRenderer: () => live });

    await manager.setMode(1, {});
    live = { id: 'second' };
    await manager.setMode(1, {});

    expect(manager.built).toEqual([{ id: 'first' }, { id: 'second' }]);
  });

  it('reports null once the renderer is released, rather than a disposed context', async () => {
    // Turning the 3D off disposes the context. Continuing to report it would have the builders bind
    // textures to a dead renderer — worse than reporting nothing, because nothing is checked for.
    let live: { id: string } | null = { id: 'compositor' };
    const manager = new WorldManagerExtended({}, { getRenderer: () => live });
    expect(manager.renderer).toBe(live);

    live = null;

    expect(manager.renderer).toBeNull();
  });
});

describe('without a renderer getter', () => {
  it('behaves exactly as the shared manager does', () => {
    // Every caller that has not been given a live source keeps the old behaviour byte for byte.
    const renderer = { id: 'owned' };
    const manager = new WorldManagerExtended({}, { renderer });

    expect(manager.renderer).toBe(renderer);
  });

  it('still registers the custom world creators it is given', () => {
    // The extension's actual job, unchanged by any of the above.
    const creator = () => {};
    const manager = new WorldManagerExtended({}, { customCreators: { 7: creator } });

    expect(manager.customCreators.get(7)).toBe(creator);
  });
});
