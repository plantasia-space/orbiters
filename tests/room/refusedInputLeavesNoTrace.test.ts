// @vitest-environment jsdom
/**
 * A refused act must leave nothing behind — not in the audio, and not in the interface either.
 *
 * The transport control paints the new state BEFORE it asks the engine, so a press feels immediate.
 * The engine's room gate refuses silently (there is nothing sensible to throw at a shared session,
 * and nothing to await), so the refusal was invisible to the thing that had already repainted: the
 * button sat lit on "playing" over a deck that never started, and the player's own screen was the
 * only place in the room where that deck looked like it was running.
 *
 * Asking first is not a second copy of the rule: the gate that already decides is simply readable
 * from the outside now. Every input this control has reaches it — pointer, keyboard, MIDI — and
 * only the first of those is stopped by the cover a non-owned deck wears.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TransportControl } from '../../src/ui/TransportControl';

/** An engine that refuses the way the adapter's room gate does: silently, returning nothing. */
function refusingEngine() {
  return {
    canControlTransport: () => false,
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    onPlaybackStateChange: () => () => {},
  };
}

function allowingEngine() {
  return {
    canControlTransport: () => true,
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    onPlaybackStateChange: () => () => {},
  };
}

describe('the transport control never shows a state the engine refused', () => {
  let control: TransportControl;

  beforeEach(() => {
    control = new TransportControl({ eventBus: new EventTarget(), root: document.createElement('div') });
  });

  it('leaves the button stopped when the room refuses a play', async () => {
    control.init(refusingEngine());
    await control.play();
    expect(control.getState()).toBe('stopped');
    expect(control.orbiter?.play).not.toHaveBeenCalled();
  });

  it('does not paint a pause the engine will not perform', async () => {
    control.init(refusingEngine());
    control.currentState = 'playing';
    await control.pause();
    expect(control.getState()).toBe('playing');
    expect(control.orbiter?.pause).not.toHaveBeenCalled();
  });

  it('does not tear down the screen capture on a refused stop', async () => {
    const captureStop = vi.fn();
    (window as { captureControl?: unknown }).captureControl = { stop: captureStop };
    try {
      control.init(refusingEngine());
      control.currentState = 'playing';
      await control.stop();
      expect(captureStop).not.toHaveBeenCalled();
      expect(control.getState()).toBe('playing');
    } finally {
      delete (window as { captureControl?: unknown }).captureControl;
    }
  });

  it('is unchanged on a deck this client holds', async () => {
    control.init(allowingEngine());
    await control.play();
    expect(control.getState()).toBe('playing');
    expect(control.orbiter?.play).toHaveBeenCalledTimes(1);
  });

  it('is unchanged outside a room, where no bridge answers at all', async () => {
    const engine = { play: vi.fn(), pause: vi.fn(), stop: vi.fn(), onPlaybackStateChange: () => () => {} };
    control.init(engine);
    await control.play();
    expect(control.getState()).toBe('playing');
    expect(control.orbiter?.play).toHaveBeenCalledTimes(1);
  });
});
