/**
 * MIDI takeover: what a fader does when it touches a parameter it is out of step with.
 *
 * The property that matters for both real modes is that a control and its parameter END UP
 * together and then stay together, without the parameter ever jumping to meet the control. What
 * separates them is the cost of getting there: pick-up writes NOTHING until the control passes the
 * value; value scaling writes a converging value the whole way.
 *
 * And "out of step" is decided at every new gesture, not once: a parameter moved by anything else
 * since the control last wrote it puts the mode back in charge.
 */
import { describe, it, expect } from 'vitest';
import {
  applyTakeover,
  createTakeoverState,
  coerceTakeoverMode,
  isTakeoverMode,
  settleTakeover,
  GESTURE_GAP_MS,
  TAKEOVER_MODES,
  TAKEOVER_NONE,
  TAKEOVER_PICKUP,
  TAKEOVER_SCALING,
  DEFAULT_TAKEOVER_MODE,
  type TakeoverMode,
  type TakeoverState,
} from '../../src/input/midi/takeoverModes';

/** A parameter, a fader, and one takeover state between them — as the dispatcher holds them. */
function rig(mode: TakeoverMode | string, value: number) {
  const state: TakeoverState = createTakeoverState();
  const r = {
    mode,
    value,
    previous: null as number | null,
    now: 0,
    /** One fader message, `ms` after the last: what it wrote, or null. */
    move(control: number, ms = 10): number | null {
      r.now += ms;
      const written = applyTakeover(r.mode, state, control, r.previous, r.value, r.now);
      r.previous = control;
      if (written !== null) {
        r.value = written;
        settleTakeover(state, r.value);
      }
      return written;
    },
    sweep(controls: number[]): (number | null)[] {
      return controls.map((control) => r.move(control));
    },
    state,
  };
  return r;
}

describe('the default', () => {
  it('is none — nobody who does not choose a mode sees a change', () => {
    expect(DEFAULT_TAKEOVER_MODE).toBe(TAKEOVER_NONE);
    expect(TAKEOVER_MODES).toEqual([TAKEOVER_NONE, TAKEOVER_PICKUP, TAKEOVER_SCALING]);
  });

  it('writes every value straight through, jump and all', () => {
    expect(rig(TAKEOVER_NONE, 1).sweep([0.02, 0.5, 1])).toEqual([0.02, 0.5, 1]);
  });

  it('is what an unknown mode falls back to — a bad value must never be MORE restrictive', () => {
    expect(coerceTakeoverMode('soft-takeover')).toBe(TAKEOVER_NONE);
    expect(coerceTakeoverMode(undefined)).toBe(TAKEOVER_NONE);
    expect(isTakeoverMode('pick-up')).toBe(true);
    expect(isTakeoverMode('Pick-Up')).toBe(false);
    expect(rig('nonsense', 0.9).move(0.1)).toBe(0.1);
  });
});

describe('pick-up', () => {
  it('writes nothing until the control passes the parameter, then tracks 1:1', () => {
    const written = rig(TAKEOVER_PICKUP, 0.8).sweep([0.2, 0.4, 0.6, 0.79, 0.85, 0.9]);
    expect(written.slice(0, 4)).toEqual([null, null, null, null]);
    expect(written.slice(4)).toEqual([0.85, 0.9]);
  });

  it('picks up coming DOWN onto the value too', () => {
    expect(rig(TAKEOVER_PICKUP, 0.2).sweep([0.9, 0.7, 0.5, 0.1])).toEqual([null, null, null, 0.1]);
  });

  it('takes over at once when the control is already on the value (within half a CC step)', () => {
    const r = rig(TAKEOVER_PICKUP, 0.5 + 0.3 / 127);
    expect(r.move(0.5)).toBe(0.5);
    expect(r.state.tracking).toBe(true);
  });

  it('writes through when the parameter cannot be read at all', () => {
    const state = createTakeoverState();
    expect(applyTakeover(TAKEOVER_PICKUP, state, 0.3, null, null, 0)).toBe(0.3);
  });
});

describe('value scaling', () => {
  it('converges on the way up and lands exactly together at the top', () => {
    const written = rig(TAKEOVER_SCALING, 0.8).sweep([0.2, 0.4, 0.6, 0.8, 1]);
    // The fader's first message ever only establishes where it is.
    expect(written[0]).toBe(null);
    [0.85, 0.9, 0.95, 1].forEach((expected, index) => {
      expect(written[index + 1]).toBeCloseTo(expected, 10);
    });
  });

  it('converges on the way down, never jumping, and lands together at the bottom', () => {
    const moved = rig(TAKEOVER_SCALING, 0.2).sweep([0.9, 0.7, 0.5, 0.3, 0]).slice(1) as number[];
    expect(moved[moved.length - 1]).toBe(0);
    moved.forEach((value, index) => {
      if (index > 0) expect(value).toBeLessThan(moved[index - 1]);
    });
  });

  it('never jumps: the first write is a small step from where the parameter was', () => {
    const written = rig(TAKEOVER_SCALING, 1).sweep([0.02, 0.1]);
    expect(written[1]).toBeGreaterThan(0.9);
  });

  it('tracks 1:1 once the two have met', () => {
    const r = rig(TAKEOVER_SCALING, 0.8);
    r.sweep([0.2, 0.4, 0.6, 0.8, 1]);
    expect(r.state.tracking).toBe(true);
    expect(r.move(0.3)).toBe(0.3);
  });

  it('takes over when the control passes through the value', () => {
    const r = rig(TAKEOVER_SCALING, 0.5);
    r.move(0.4);
    expect(r.move(0.6)).toBe(0.6);
  });

  it('snaps rather than dividing by nothing when the control is parked at the end', () => {
    const r = rig(TAKEOVER_SCALING, 0.3);
    r.move(1);
    const written = r.move(1 - 1e-9);
    expect(written).not.toBe(null);
    expect(Number.isFinite(written)).toBe(true);
  });
});

describe('out of step again — every gesture, not once per load', () => {
  it('re-arms when something else moved the parameter while the fader rested', () => {
    const r = rig(TAKEOVER_PICKUP, 0.5);
    expect(r.move(0.5)).toBe(0.5);
    // The screen drags the parameter to the top; the fader is left at 0.5.
    r.value = 1;
    expect(r.move(0.55, GESTURE_GAP_MS + 1)).toBe(null);
    expect(r.move(0.7)).toBe(null);
    // ...until the fader reaches it.
    expect(r.move(1)).toBe(1);
  });

  it('keeps its grip mid-gesture while something else writes (a Cosmic LFO on the same axis)', () => {
    const r = rig(TAKEOVER_PICKUP, 0.5);
    r.move(0.5);
    r.value = 0.1;
    expect(r.move(0.55)).toBe(0.55);
  });

  it('a parameter left where the fader put it stays the fader\'s, however long it rested', () => {
    const r = rig(TAKEOVER_PICKUP, 0.5);
    r.move(0.5);
    expect(r.move(0.6, 60_000)).toBe(0.6);
  });

  it('a change of mode applies on the next touch', () => {
    const r = rig(TAKEOVER_NONE, 0.5);
    r.move(0.5);
    r.value = 1;
    r.mode = TAKEOVER_SCALING;
    const written = r.move(0.4, GESTURE_GAP_MS + 1);
    // Scaling from the parameter's 1, not a jump to the fader's 0.4.
    // Down 0.1 of the fader's 0.5 of travel left: the parameter covers the same fifth of its own 1.
    expect(written).toBeCloseTo(0.8, 10);
  });

  it('knows the fader\'s direction on the first touch after a bank switch', () => {
    // A fresh state (another parameter), but the PHYSICAL fader's previous position is known.
    const state = createTakeoverState();
    expect(applyTakeover(TAKEOVER_SCALING, state, 0.3, 0.2, 0.9, 0)).toBeGreaterThan(0.9);
  });

  it('catches a value that moves (a Cosmic LFO): the two swapping sides is the pick-up', () => {
    const r = rig(TAKEOVER_PICKUP, 0.6);
    expect(r.move(0.4)).toBe(null);
    // The fader barely moves, but the value swings below it between messages.
    r.value = 0.3;
    expect(r.move(0.42)).toBe(0.42);
  });

  it('a new gesture does not judge a crossing by where the value was in an older one', () => {
    const r = rig(TAKEOVER_PICKUP, 0.9);
    r.move(0.4);
    // Long after, the value is at 0.3; the fader (still under it, at 0.4) moves on.
    r.value = 0.3;
    expect(r.move(0.41, GESTURE_GAP_MS + 1)).toBe(null);
  });

  it('a parameter that rounds the write still counts as where the fader left it', () => {
    const r = rig(TAKEOVER_PICKUP, 0.5);
    r.move(0.5);
    // A stepped parameter reads back a little off what was written; the read-back is the echo.
    r.value = 0.52;
    settleTakeover(r.state, 0.52);
    expect(r.move(0.6, GESTURE_GAP_MS + 1)).toBe(0.6);
  });
});

describe('shared guarantees', () => {
  it('holds still when the control does', () => {
    for (const mode of [TAKEOVER_PICKUP, TAKEOVER_SCALING]) {
      const r = rig(mode, 0.8);
      r.move(0.2);
      expect(r.move(0.2)).toBe(null);
    }
  });

  it('clamps a control position that arrives outside [0,1]', () => {
    const r = rig(TAKEOVER_NONE, 0.5);
    expect(r.move(1.4)).toBe(1);
    expect(r.move(-0.2)).toBe(0);
  });

  it('never writes a value outside [0,1]', () => {
    for (const mode of TAKEOVER_MODES) {
      for (const start of [0, 0.25, 0.5, 0.75, 1]) {
        rig(mode, start).sweep([0.13, 0.37, 0.02, 0.99, 0.5, 1, 0]).forEach((value) => {
          if (value !== null) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
          }
        });
      }
    }
  });
});
