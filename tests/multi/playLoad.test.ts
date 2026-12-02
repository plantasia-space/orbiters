import { describe, expect, it, vi } from 'vitest';

import { sceneFrameHost } from '../../src/multi/playLoad';
import type { SceneFrames } from '../../src/visual/scene/runtime';

const framesStub = () => {
  const callbacks = new Set<(clock: { nowSec: number; dtSec: number }) => void>();
  return {
    callbacks,
    frames: {
      addRenderCallback: (cb: (clock: { nowSec: number; dtSec: number }) => void) => callbacks.add(cb),
      removeRenderCallback: (cb: (clock: { nowSec: number; dtSec: number }) => void) => callbacks.delete(cb),
      setDrawProbe: vi.fn(),
    } as unknown as SceneFrames,
  };
};

describe('sceneFrameHost', () => {
  it('follows a scene built after the probe is set, and lets go of it', () => {
    const stub = framesStub();
    let current: SceneFrames | null = null;
    const host = sceneFrameHost(() => current);
    const onFrame = vi.fn();
    host.setFrameProbe!({ everyMs: 500, onFrame, onDraw: vi.fn() });
    // No scene yet: nothing held.
    expect(stub.callbacks.size).toBe(0);
    current = stub.frames;
    host.refresh();
    expect(stub.callbacks.size).toBe(1);
    for (const cb of stub.callbacks) cb({ nowSec: 2, dtSec: 1 / 60 });
    expect(onFrame).toHaveBeenCalledWith(2000);
    host.setFrameProbe!(null);
    expect(stub.callbacks.size).toBe(0);
  });
});
