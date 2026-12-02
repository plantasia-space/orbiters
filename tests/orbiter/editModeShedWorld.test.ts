// @vitest-environment jsdom
/**
 * Performance mode reaches the Studio: its world goes when the mode turns on and comes back when it
 * turns off, while the edit mode itself stays active the whole time.
 */
import { describe, expect, it, vi } from 'vitest';
import { OrbitersEditMode } from '../../src/orbiter/edit/OrbitersEditMode';

type Internals = { _worldLoader: { deactivate: (context: unknown) => Promise<void> } | null; _loadWorld: (context: unknown) => Promise<boolean> };

describe("the Studio's world in performance mode", () => {
  it('sheds the world, keeps the mode, and reloads the world from the last context', async () => {
    const mode = new OrbitersEditMode({ worldManager: {} as never });
    const internals = mode as unknown as Internals;
    const context = { entangledWorld: { id: 'w' } };
    mode.isActive = true;
    mode.lastContext = context;
    const loader = { deactivate: vi.fn(async () => {}) };
    internals._worldLoader = loader;

    await mode.shedWorld();
    expect(loader.deactivate).toHaveBeenCalledWith(context);
    expect(internals._worldLoader).toBeNull();
    expect(mode.isActive).toBe(true);

    const load = vi.spyOn(internals, '_loadWorld').mockResolvedValue(true);
    await mode.refresh(context);
    expect(load).toHaveBeenCalledWith(context);
  });

  it('sheds nothing twice', async () => {
    const mode = new OrbitersEditMode({ worldManager: {} as never });
    await expect(mode.shedWorld()).resolves.toBeUndefined();
  });
});
