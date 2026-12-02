/**
 * A note played into a Step Sequencer while REC records: the nearest step, the step's values as the
 * sequencer reads them (each lane at its own place), the pitch in semitones above the root.
 */
import { describe, expect, it } from 'vitest';
import { lengthOfStep, nearestStep, noteIntoStep } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/recordStep';
import { stepEvent } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import { DEFAULT_RATE } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';

const BASE = { rate: DEFAULT_RATE, start: 1, length: 16, direction: 'forward', root: 0, scale: 'none', octaveShift: 0, gate: 100 };

describe('recording into a Step Sequencer', () => {
  it('lands a note in the nearest step', () => {
    // A 1/16 step is a quarter beat: beat 1.1 is nearest step 4, beat 1.2 nearest step 5.
    expect(nearestStep(BASE, 1.1)).toBe(4);
    expect(nearestStep(BASE, 1.2)).toBe(5);
    expect(nearestStep(BASE, -0.05)).toBe(0);
  });

  it('turns the step on with the note played, its octave and velocity, where the sequencer reads them', () => {
    const values = noteIntoStep(BASE, {}, 3, 76, 90);
    // E5 is 16 semitones above C4 (60): octave 1, note 4.
    expect(values).toEqual({ on04: 1, note04: 4, oct04: 1, vel04: 90 });
    const played = stepEvent({ ...BASE, ...values }, 3);
    expect(played).toMatchObject({ on: true, key: 76, vel: 90 });
  });

  it('writes each lane at its own place when the lanes loop on their own lengths', () => {
    // Step 9 with an octave lane 4 long reads octave step 1 (9 mod 4), pitch step 9.
    const values = noteIntoStep({ ...BASE, octLength: 4 }, {}, 9, 48, 100);
    expect(values).toMatchObject({ on10: 1, note10: 0, oct02: -1 });
  });

  it('holds the length the note was held, in steps', () => {
    expect(lengthOfStep(BASE, {}, 3, 0.5)).toEqual({ len04: 2 });
    expect(lengthOfStep(BASE, {}, 3, 0.01)).toEqual({ len04: 0.25 });
  });

  it('writes the length so that with Gate it plays as long as it was held', () => {
    expect(lengthOfStep({ ...BASE, gate: 50 }, {}, 3, 0.5)).toEqual({ len04: 4 });
  });

  it('folds a note past the octaves a step reaches by octaves, keeping its pitch class', () => {
    // MIDI 125 is 65 semitones above C4: octave 3 at most, then F (5) an octave up stays in range.
    expect(noteIntoStep(BASE, {}, 0, 125, 100)).toMatchObject({ oct01: 3, note01: 17 });
  });

  it('counts the steps of a sequencer another dimension clocks by that clock', () => {
    // Its last hit was step 7 at beat 10, a hit every 0.75 beats: beat 10.8 is nearest the next.
    expect(nearestStep(BASE, 10.8, undefined, { count: 7, beat: 10, span: 0.75 })).toBe(8);
  });

  it('finds the nearest step as it is heard with Swing: every second step late', () => {
    // Swing 100: odd steps sound half a step late. A note at 1.5 steps is on step 1 as heard.
    expect(nearestStep({ ...BASE, swing: 100 }, 1.5 * 0.25)).toBe(1);
    expect(nearestStep({ ...BASE, swing: 0 }, 1.45 * 0.25)).toBe(1);
  });
});
