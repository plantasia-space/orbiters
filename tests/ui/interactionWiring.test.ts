// @vitest-environment jsdom
// The page-level wiring each voice gets (the buffering listener, the keyboard's deps): one voice is
// live at a time, and removing it hands the wiring back to the voice set up before it.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const keyboard = vi.hoisted(() => ({ initialize: vi.fn(), release: vi.fn() }));
vi.mock('../../src/input/KeyboardController', () => ({ KeyboardController: keyboard }));
vi.mock('../../src/input/midi/MIDIController', () => ({ MIDIControllerInstance: null }));
vi.mock('../../src/core/PanelManager', () => ({ initializePanels: vi.fn(), PANEL_IDS: {} }));

import { setupInteractions } from '../../src/ui/Interaction';

function voice(name: string) {
  const listeners = new Set<() => void>();
  return {
    name,
    listeners,
    orbiter: {
      addPlaybackStateListener: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getPlaybackState: () => 'stopped',
      // The transport's own, never pressed here (no transport control is wired).
      play: () => undefined,
      pause: () => undefined,
    },
    worldModeController: { name },
    panelManager: null,
  };
}

const setUp = (v: ReturnType<typeof voice>) =>
  setupInteractions(null, v.orbiter, null, v.worldModeController, v.panelManager, null) as () => void;

describe('page-level wiring per voice', () => {
  beforeEach(() => {
    keyboard.initialize.mockClear();
    keyboard.release.mockClear();
  });

  it('keeps one voice live, and gives the wiring back when the live one goes', async () => {
    const a = voice('a');
    const b = voice('b');
    const releaseA = setUp(a);
    const releaseB = setUp(b);
    expect([a.listeners.size, b.listeners.size]).toEqual([0, 1]);

    releaseB();
    await Promise.resolve();
    expect([a.listeners.size, b.listeners.size]).toEqual([1, 0]);
    expect(keyboard.release).toHaveBeenCalledWith(expect.objectContaining({ orbiter: b.orbiter }));
    expect(keyboard.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ orbiter: a.orbiter }));

    releaseA();
    expect(a.listeners.size).toBe(0);
  });

  it('leaves the live voice alone when another one goes', async () => {
    const a = voice('a');
    const b = voice('b');
    const releaseA = setUp(a);
    const releaseB = setUp(b);
    keyboard.initialize.mockClear();

    releaseA();
    await Promise.resolve();
    expect([a.listeners.size, b.listeners.size]).toEqual([0, 1]);
    expect(keyboard.initialize).not.toHaveBeenCalled();
    // A second release is a no-op.
    releaseA();
    expect(b.listeners.size).toBe(1);
    releaseB();
  });

  it('a voice set up again takes its wiring straight back, never lending it out', async () => {
    const a = voice('a');
    const b = voice('b');
    const releaseA = setUp(a);
    const releaseB = setUp(b);
    const subscribedA = vi.spyOn(a.orbiter, 'addPlaybackStateListener');

    releaseB();
    const releaseB2 = setUp(b);
    await Promise.resolve();
    expect(subscribedA).not.toHaveBeenCalled();
    expect([a.listeners.size, b.listeners.size]).toEqual([0, 1]);
    releaseB2();
    releaseA();
  });
});
