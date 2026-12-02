/**
 * The MIDI engine's reading of the wire: controls at their real resolution (14-bit pairs, NRPN), what
 * a learn gesture meant, how a binding is stored and read back, and what feedback sends.
 */
import { describe, it, expect } from 'vitest';
import { bindingMatches, decodeBinding, encodeBinding, makeBinding, relativeSteps, stepPosition } from '../../src/input/midi/engine/binding';
import { MidiDecoder } from '../../src/input/midi/engine/decoder';
import { MidiLearnCapture, encodingOf } from '../../src/input/midi/engine/learn';
import { feedbackMessages } from '../../src/input/midi/engine/feedback';
import { ScopedMidiMap } from '../../src/input/midi/ScopedMidiMap';

const CC = 0xb0;
const of = (events: ReturnType<MidiDecoder['decode']>, type: string) => events.find((e) => e.type === type);

describe('the decoder', () => {
  it('reads a 7-bit CC as itself, and a coarse half that never sent a fine half as 7 bits', () => {
    const decoder = new MidiDecoder();
    const events = decoder.decode('a', CC | 2, 7, 127);
    expect(of(events, 'cc')).toMatchObject({ channel: 2, number: 7, value: 1, midiValue: 127 });
    expect(of(events, 'cc14')).toMatchObject({ number: 7, value: 1 });
  });

  it('reads a coarse/fine pair at 14 bits; a coarse half alone clears the fine half and still moves', () => {
    const decoder = new MidiDecoder();
    decoder.decode('a', CC, 1, 64);
    const fine = decoder.decode('a', CC, 33, 1);
    expect(of(fine, 'cc14')?.value).toBeCloseTo(((64 << 7) | 1) / 16383, 10);
    expect(of(decoder.decode('a', CC, 1, 65), 'cc14')?.value).toBeCloseTo((65 << 7) / 16383, 10);
    expect(of(decoder.decode('a', CC, 33, 9), 'cc14')?.value).toBeCloseTo(((65 << 7) | 9) / 16383, 10);
  });

  it('keeps two ports and two channels apart', () => {
    const decoder = new MidiDecoder();
    decoder.decode('a', CC, 1, 10);
    expect(of(decoder.decode('b', CC, 33, 5), 'cc14')).toBeUndefined();
    expect(of(decoder.decode('a', CC | 1, 33, 5), 'cc14')).toBeUndefined();
  });

  it('reads an NRPN, coarse then fine, and steps it with increment and decrement', () => {
    const decoder = new MidiDecoder();
    decoder.decode('a', CC, 99, 1);
    decoder.decode('a', CC, 98, 2);
    expect(of(decoder.decode('a', CC, 6, 100), 'nrpn')).toMatchObject({ number: 130, value: 100 / 127 });
    expect(of(decoder.decode('a', CC, 38, 3), 'nrpn')?.value).toBeCloseTo(((100 << 7) | 3) / 16383, 10);
    expect(of(decoder.decode('a', CC, 96, 0), 'nrpn')?.value).toBeCloseTo(((100 << 7) | 4) / 16383, 10);
    expect(of(decoder.decode('a', CC, 97, 0), 'nrpn')?.value).toBeCloseTo(((100 << 7) | 3) / 16383, 10);
    // A coarse data half alone still moves it, and the step counts from there.
    expect(of(decoder.decode('a', CC, 6, 101), 'nrpn')?.value).toBeCloseTo((101 << 7) / 16383, 10);
    expect(of(decoder.decode('a', CC, 96, 0), 'nrpn')?.value).toBeCloseTo(((101 << 7) | 1) / 16383, 10);
  });

  it('never reads a Registered parameter, or the null parameter, as an NRPN', () => {
    const decoder = new MidiDecoder();
    decoder.decode('a', CC, 101, 0);
    decoder.decode('a', CC, 100, 0);
    expect(of(decoder.decode('a', CC, 6, 12), 'nrpn')).toBeUndefined();
    decoder.decode('a', CC, 99, 127);
    decoder.decode('a', CC, 98, 127);
    expect(of(decoder.decode('a', CC, 6, 12), 'nrpn')).toBeUndefined();
  });

  it('reads notes with their velocity, a note-on at 0 as a release, and nothing else', () => {
    const decoder = new MidiDecoder();
    expect(decoder.decode('a', 0x93, 60, 90)).toEqual([{ type: 'note', channel: 3, number: 60, value: 1, midiValue: 127, velocity: 90 }]);
    expect(decoder.decode('a', 0x93, 60, 0)[0]).toMatchObject({ value: 0, velocity: 0 });
    expect(decoder.decode('a', 0xc0, 5, 0)).toEqual([]);
  });

  it('forgets an unplugged port', () => {
    const decoder = new MidiDecoder();
    decoder.decode('a', CC, 1, 64);
    decoder.decode('a', CC, 33, 1);
    decoder.release('a');
    expect(of(decoder.decode('a', CC, 1, 64), 'cc14')?.value).toBe(64 / 127);
    expect(of(decoder.decode('a', CC, 1, 127), 'cc14')?.value).toBe(1);
  });
});

describe('learn', () => {
  const run = (messages: Array<[number, number, number, number]>) => {
    const decoder = new MidiDecoder();
    const capture = new MidiLearnCapture();
    for (const [time, status, d1, d2] of messages) {
      const now = capture.push(decoder.decode('a', status, d1, d2), time);
      if (now) return now;
    }
    return capture.decide();
  };

  it('learns a key at once', () => {
    expect(run([[0, 0x90, 36, 100]])).toEqual({ channel: 0, cc: 36, type: 'note' });
  });

  it('learns a 14-bit pair only from a run of tight pairs', () => {
    const pairs: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 4; i += 1) pairs.push([i * 20, CC, 3, 60 + i], [i * 20 + 1, CC, 35, i]);
    expect(run(pairs)).toEqual({ channel: 0, cc: 3, type: 'cc14' });
  });

  it('keeps independent knobs on n and n+32 as 7-bit', () => {
    expect(run([[0, CC, 3, 60], [1, CC, 35, 1], [50, CC, 3, 61], [80, CC, 35, 2]])).toEqual({ channel: 0, cc: 3, type: 'cc' });
  });

  it('never counts one fine half as several pairs', () => {
    expect(run([[0, CC, 3, 60], [1, CC, 3, 61], [2, CC, 3, 62], [3, CC, 35, 4]])).toEqual({ channel: 0, cc: 3, type: 'cc' });
  });

  it('learns an NRPN', () => {
    expect(run([[0, CC, 99, 0], [0, CC, 98, 74], [0, CC, 6, 64], [0, CC, 38, 0]])).toEqual({ channel: 0, cc: 74, type: 'nrpn' });
  });

  it('learns a plain CC', () => {
    expect(run([[0, CC | 4, 74, 10], [10, CC | 4, 74, 11]])).toEqual({ channel: 4, cc: 74, type: 'cc' });
  });
});

describe('bindings', () => {
  it('match their own kind; an untyped one answers a note or a 7-bit CC, as before types existed', () => {
    const untyped = makeBinding({ channel: 0, cc: 36 })!;
    expect(bindingMatches(untyped, { type: 'note', channel: 0, number: 36 })).toBe(true);
    expect(bindingMatches(untyped, { type: 'cc', channel: 0, number: 36 })).toBe(true);
    expect(bindingMatches(untyped, { type: 'cc14', channel: 0, number: 36 })).toBe(false);
    const note = makeBinding({ channel: 0, cc: 36, type: 'note' })!;
    expect(bindingMatches(note, { type: 'cc', channel: 0, number: 36 })).toBe(false);
  });

  it('round-trip every channel, 16 included, and read the old 1-based shape', () => {
    for (let channel = 0; channel < 16; channel += 1) {
      const binding = makeBinding({ channel, cc: 5, type: 'cc14' })!;
      expect(decodeBinding(JSON.parse(JSON.stringify(encodeBinding(binding, 'dev'))))).toEqual(binding);
    }
    expect(decodeBinding({ channel: 3, cc: 20 })).toEqual({ channel: 2, cc: 20 });
    expect(decodeBinding({ v: 2, type: 'nrpn', channel: 15, number: 9000 })).toEqual({ channel: 15, cc: 9000, type: 'nrpn' });
    expect(decodeBinding({ v: 2, type: 'cc14', channel: 0, number: 40 })).toBeNull();
  });

  it('come back from the slice store with their type', () => {
    const store = new ScopedMidiMap();
    store.loadSlice('orbiter:1', { x: encodeBinding(makeBinding({ channel: 15, cc: 7, type: 'cc14' })!), y: { channel: 1, cc: 9 } });
    expect(store.bindingsFor('orbiter:1')?.get('x')).toEqual({ channel: 15, cc: 7, type: 'cc14' });
    expect(store.bindingsFor('orbiter:1')?.get('y')).toEqual({ channel: 0, cc: 9 });
  });
});

describe('feedback', () => {
  it('sends each kind at its own resolution', () => {
    expect(feedbackMessages({ channel: 1, cc: 7 }, 1)).toEqual([[0xb1, 7, 127]]);
    expect(feedbackMessages({ channel: 0, cc: 1, type: 'cc14' }, 0.5)).toEqual([[0xb0, 1, 64], [0xb0, 33, 0]]);
    expect(feedbackMessages({ channel: 0, cc: 130, type: 'nrpn' }, 1)).toEqual([[0xb0, 99, 1], [0xb0, 98, 2], [0xb0, 6, 127], [0xb0, 38, 127]]);
    expect(feedbackMessages({ channel: 9, cc: 36, type: 'note' }, 1)).toEqual([[0x99, 36, 127]]);
  });
});

describe('endless encoders', () => {
  it('read each way of counting steps', () => {
    expect([1, 3, 127, 125].map((v) => relativeSteps('twos', v))).toEqual([1, 3, -1, -3]);
    expect([65, 67, 63, 61].map((v) => relativeSteps('offset', v))).toEqual([1, 3, -1, -3]);
    expect([1, 3, 65, 67].map((v) => relativeSteps('sign', v))).toEqual([1, 3, -1, -3]);
  });

  it('never jump when a one-way learn guessed the counting wrong, and keep fast big steps', () => {
    // A sign-bit encoder learned turning up reads as two's complement; turning down must not jump.
    expect(relativeSteps('twos', 65)).toBe(-1);
    // One learned turning down by 65s reads as offset; turning the other way must not jump either.
    expect(relativeSteps('offset', 1)).toBe(1);
    expect(relativeSteps('offset', 127)).toBe(-1);
    expect(relativeSteps('offset', 65)).toBe(1);
    // A fast turn sends big steps, read the way the encoder counts.
    expect(relativeSteps('twos', 49)).toBe(49);
    expect(relativeSteps('sign', 113)).toBe(-49);
  });

  it('move a position by steps, finer than 7 bits, and stop at the ends', () => {
    expect(stepPosition(0.5, 'twos', 1)).toBeCloseTo(0.5 + 1 / 256, 10);
    expect(stepPosition(0.999, 'offset', 70)).toBe(1);
    expect(stepPosition(0, 'sign', 65)).toBe(0);
  });

  it('are told apart from knobs that send positions, and by how they count', () => {
    expect(encodingOf([1, 1, 1, 2, 127, 127])).toBe('twos');
    expect(encodingOf([65, 65, 65, 63, 63])).toBe('offset');
    expect(encodingOf([1, 1, 1, 65, 65])).toBe('sign');
    // A knob sends each position once, and can reach 0.
    expect(encodingOf([60, 61, 62, 63, 64, 65])).toBeNull();
    expect(encodingOf([3, 2, 1, 0])).toBeNull();
    expect(encodingOf([1, 1])).toBeNull();
    // A fader held at its top end stop.
    expect(encodingOf([127, 127, 127, 127])).toBeNull();
  });

  it('are learned with their counting, and stored with it', () => {
    const decoder = new MidiDecoder();
    const capture = new MidiLearnCapture();
    [65, 65, 65, 65].forEach((v, i) => capture.push(decoder.decode('a', CC, 20, v), i * 30));
    const learned = capture.decide();
    expect(learned).toEqual({ channel: 0, cc: 20, type: 'cc', encoding: 'offset' });
    expect(decodeBinding(JSON.parse(JSON.stringify(encodeBinding(learned!))))).toEqual(learned);
    // Only a 7-bit CC counts steps.
    expect(makeBinding({ channel: 0, cc: 3, type: 'cc14', encoding: 'twos' })).toEqual({ channel: 0, cc: 3, type: 'cc14' });
  });
});

describe('a slow learn', () => {
  it('waits longer only while what it heard could still be encoder steps', () => {
    const decoder = new MidiDecoder();
    const slow = new MidiLearnCapture();
    slow.push(decoder.decode('a', CC, 20, 1), 0);
    expect(slow.wantsMore()).toBe(true);
    const knob = new MidiLearnCapture();
    knob.push(decoder.decode('a', CC, 21, 30), 0);
    expect(knob.wantsMore()).toBe(false);
    const plenty = new MidiLearnCapture();
    [1, 1, 1].forEach((v, i) => plenty.push(decoder.decode('a', CC, 22, v), i));
    expect(plenty.wantsMore()).toBe(false);
  });
});
