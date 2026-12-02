// @vitest-environment node
/**
 * Key names: what a note is called where it lands. A note module's key is followed through the MIDI
 * effects after it to the first notes instrument, and named by that instrument's keymap: a pitch for a
 * synth, the kit's own name, General MIDI's for a kit laid out that way, "Voice n" for an unnamed one.
 */
import { describe, expect, it } from 'vitest';

import { keyLabel, keyNamer, keyNamingKey, noteStepOf, type Keymap, type NamingLookup } from '../../../src/audio/notes/keyNames';
import { GM_DRUM_NAMES } from '../../../src/audio/notes/gmDrums';
import { validateDefinition } from '../../../src/audio/modules/schema';
import { pitchModule } from '../../../src/audio/modules/midi-effects/pitch/v1/index';
import { drumSequencerModule } from '../../../src/audio/modules/midi-effects/drumSequencer/v1/index';
import { subtractiveModule } from '../../../src/audio/modules/instruments/subtractive/v3/index';
import { audioPlayerModule } from '../../../src/audio/modules/instruments/audioPlayer/v1/index';
import { arpeggiatorModule } from '../../../src/audio/modules/midi-effects/arpeggiator/v1/index';
import { noteTestTransposeModule } from '../../../src/audio/modules/midi-effects/noteTestTranspose/v1/index';

const KIT: Keymap = { kind: 'kit', keys: [{ key: 36, name: 'Low kick', short: 'LoKik' }, { key: 38, name: 'Brush snare' }, { key: 40 }] };
const GM_KIT: Keymap = { kind: 'kit', layout: 'gm-drums', keys: [{ key: 36, name: 'Tape kick' }, { key: 38 }, { key: 42 }] };
const GM_ONLY: Keymap = { kind: 'kit', layout: 'gm-drums', range: [35, 50] };

/** A sampler stand-in: a notes instrument whose keymap is the one under test. */
const kitInstrument = (keymap: Keymap) => ({ kind: 'instrument' as const, manifest: { plays: 'notes' }, keymap: () => keymap });

const lookupWith = (instrument: ReturnType<typeof kitInstrument> | typeof subtractiveModule): NamingLookup => (id) =>
  ({ 'ps.drumSequencer': drumSequencerModule, 'ps.arpeggiator': arpeggiatorModule, 'ps.pitch': pitchModule, instrument }[id] as ReturnType<NamingLookup>);

const chain = (...ids: string[]) => ids.map((moduleId, i) => ({ slotId: `world.I.sound.${i + 1}`, moduleId }));

describe('keyLabel', () => {
  it('reads a pitched instrument as notes, C3 = 60', () => {
    expect(keyLabel(undefined, 60)).toEqual({ name: 'C3', short: 'C3', kind: 'pitch', played: 60, silent: false });
    expect(keyLabel({ kind: 'pitched' }, 37).name).toBe('C♯1');
  });

  it('marks a key outside a pitched range silent, still by its note', () => {
    expect(keyLabel({ kind: 'pitched', range: [48, 72] }, 30)).toMatchObject({ name: 'F♯0', silent: true });
  });

  it("names a kit's keys by its own names, unnamed ones Voice n, and others by their note, silent", () => {
    expect(keyLabel(KIT, 36)).toMatchObject({ name: 'Low kick', short: 'LoKik', kind: 'kit', silent: false });
    expect(keyLabel(KIT, 38)).toMatchObject({ name: 'Brush snare', short: 'Brush snare' });
    expect(keyLabel(KIT, 40)).toMatchObject({ name: 'Voice 3', short: 'Voice 3', silent: false });
    expect(keyLabel(KIT, 42)).toMatchObject({ name: 'F♯1', kind: 'kit', silent: true });
  });

  it("takes General MIDI's names where a GM kit names nothing itself", () => {
    expect(keyLabel(GM_KIT, 36).name).toBe('Tape kick');
    expect(keyLabel(GM_KIT, 38)).toMatchObject({ name: 'Acoustic Snare', short: 'Snare', silent: false });
    expect(keyLabel(GM_KIT, 90)).toMatchObject({ name: 'F♯5', silent: true });
  });

  it('sounds a GM kit that lists its keys on those alone, one that lists none on every GM key in range', () => {
    expect(keyLabel(GM_KIT, 46)).toMatchObject({ name: 'A♯1', silent: true });
    expect(keyLabel(GM_ONLY, 46)).toMatchObject({ name: 'Open Hi-Hat', short: 'HhOpen', silent: false });
    expect(keyLabel(GM_ONLY, 51)).toMatchObject({ silent: true });
  });

  it("keeps a kit's own pad name over General MIDI's", () => {
    expect(keyLabel({ kind: 'kit', layout: 'gm-drums', keys: [{ key: 38, short: 'Brsh' }] }, 38)).toMatchObject({ name: 'Acoustic Snare', short: 'Brsh' });
  });

  it('never names a kit General MIDI unless it says it is laid out that way', () => {
    expect(keyLabel({ kind: 'kit' }, 38)).toMatchObject({ name: 'D1', silent: true });
  });
});

describe('the GM table', () => {
  it('covers GM1 and GM2 percussion, 27 … 87, with pad names of six characters at most', () => {
    expect([...GM_DRUM_NAMES.keys()]).toEqual(Array.from({ length: 61 }, (_, i) => 27 + i));
    for (const { short } of GM_DRUM_NAMES.values()) expect(short.length).toBeLessThanOrEqual(6);
  });
});

describe('keyNamer', () => {
  it("names a generator's keys by the instrument after it", () => {
    const name = keyNamer(chain('ps.drumSequencer', 'instrument'), 'world.I.sound.1', lookupWith(kitInstrument(GM_KIT)), {});
    expect(name(36).name).toBe('Tape kick');
    expect(name(42).short).toBe('HhTite');
  });

  it('reads pitches when a synth plays the notes', () => {
    const name = keyNamer(chain('ps.drumSequencer', 'instrument'), 'world.I.sound.1', lookupWith(subtractiveModule), {});
    expect(name(36)).toMatchObject({ name: 'C1', kind: 'pitch' });
  });

  it('names the key that plays, after a MIDI effect moves it', () => {
    const slots = chain('ps.drumSequencer', 'ps.pitch', 'instrument');
    slots[1] = { ...slots[1], params: { semitones: 2 } } as typeof slots[1];
    const name = keyNamer(slots, 'world.I.sound.1', lookupWith(kitInstrument(KIT)), {});
    expect(name(36)).toMatchObject({ name: 'Brush snare', played: 38 });
  });

  it('passes a bypassed MIDI effect by', () => {
    const slots = chain('ps.drumSequencer', 'ps.pitch', 'instrument');
    slots[1] = { ...slots[1], params: { semitones: 2 }, bypass: 1 } as typeof slots[1];
    expect(keyNamer(slots, 'world.I.sound.1', lookupWith(kitInstrument(KIT)), {})(36).name).toBe('Low kick');
  });

  it('marks a key a MIDI effect drops as silent', () => {
    const slots = chain('ps.drumSequencer', 'ps.pitch', 'instrument');
    slots[1] = { ...slots[1], params: { rangeMode: 'block', lowest: 48, range: 24 } } as typeof slots[1];
    expect(keyNamer(slots, 'world.I.sound.1', lookupWith(kitInstrument(KIT)), {})(36)).toMatchObject({ kind: 'kit', played: null, silent: true });
  });

  it('starts at the head for notes that enter there (MIDI in, Keys)', () => {
    const slots = chain('ps.pitch', 'instrument');
    slots[0] = { ...slots[0], params: { semitones: 2 } } as typeof slots[0];
    expect(keyNamer(slots, null, lookupWith(kitInstrument(KIT)), {})(36).name).toBe('Brush snare');
  });

  it("names the piano roll's keys by the kit through a Drum Sequencer: the clip plays along with it", () => {
    const slots = chain('ps.drumSequencer', 'instrument');
    expect(keyNamer(slots, null, lookupWith(kitInstrument(KIT)), {})(36)).toMatchObject({ name: 'Low kick', kind: 'kit', played: 36 });
  });

  it('reads keys as pitches when a generator stands between: it plays notes of its own', () => {
    const slots = chain('ps.arpeggiator', 'instrument');
    expect(keyNamer(slots, null, lookupWith(kitInstrument(GM_KIT)), {})(38)).toMatchObject({ name: 'D1', kind: 'pitch', silent: false });
  });

  it('reads keys as pitches when the source is no longer in the chain', () => {
    const slots = chain('ps.pitch', 'instrument');
    slots[0] = { ...slots[0], params: { semitones: 2 } } as typeof slots[0];
    expect(keyNamer(slots, 'world.I.sound.9', lookupWith(kitInstrument(KIT)), {})(36)).toMatchObject({ name: 'C1', played: 36 });
  });

  it('reads a key as its pitch while no instrument follows', () => {
    expect(keyNamer(chain('ps.drumSequencer'), 'world.I.sound.1', lookupWith(subtractiveModule), {})(36).name).toBe('C1');
  });
});

describe('who may name keys', () => {
  it('refuses a MIDI effect without routeNote: a key must be followable through it', () => {
    expect(validateDefinition(pitchModule).ok).toBe(true);
    expect(validateDefinition({ ...pitchModule, routeNote: undefined }).errors.map((e) => e.path)).toContain('routeNote');
    expect(validateDefinition(noteTestTransposeModule).ok).toBe(true);
    expect(noteTestTransposeModule.routeNote({ semitones: 12 }, {}, { key: 120, vel: 90 })).toEqual({ key: 127, vel: 90 });
  });

  it('refuses a keymap anywhere but on a notes instrument', () => {
    const keymap = () => KIT;
    expect(validateDefinition({ ...subtractiveModule, keymap }).ok).toBe(true);
    expect(validateDefinition({ ...audioPlayerModule, keymap }).errors.map((e) => e.path)).toContain('keymap');
    expect(validateDefinition({ ...pitchModule, keymap }).errors.map((e) => e.path)).toContain('keymap');
  });
});

describe('what names depend on', () => {
  const lookup = lookupWith(kitInstrument(KIT));
  const slots = (pitch: number, after: number): { slotId: string; moduleId: string; params?: Record<string, number> }[] => [
    { slotId: 'world.I.sound.1', moduleId: 'ps.drumSequencer', params: { swing: 60 } },
    { slotId: 'world.I.sound.2', moduleId: 'ps.pitch', params: { semitones: pitch } },
    { slotId: 'world.I.sound.3', moduleId: 'instrument' },
    { slotId: 'world.I.sound.4', moduleId: 'ps.filters', params: { cutoff: after } },
  ];

  it('changes with the slots from the source to the instrument, not with the source or what follows', () => {
    const at = (pitch: number, after: number) => keyNamingKey(slots(pitch, after), 'world.I.sound.1', lookup);
    expect(at(2, 1000)).toBe(at(2, 5000));
    expect(at(2, 1000)).not.toBe(at(3, 1000));
  });

  it('walks a chain by one rule: steps, passes, opaque', () => {
    expect(noteStepOf(pitchModule, {}, { semitones: 2 })).toMatchObject({ values: { semitones: 2 } });
    expect(noteStepOf(pitchModule, { bypass: 1 }, {})).toBe('passes');
    expect(noteStepOf(subtractiveModule, {}, {})).toBe('passes');
    expect(noteStepOf(arpeggiatorModule, {}, {})).toBe('opaque');
    // A generator the note layer plays beside the chain passes the keys before it; one in the chain doesn't.
    expect(noteStepOf(drumSequencerModule, {}, {})).toBe('passes');
    expect(noteStepOf({ kind: 'generator', manifest: { render: 'faust' } } as never, {}, {})).toBe('opaque');
    expect(noteStepOf({ kind: 'midi' }, {}, {})).toBe('opaque');
  });
});

describe('noteStepOf: a module that only shows messages', () => {
  it('passes notes as they are and is no step, so its switches never rebuild the screens after it', () => {
    const routeNote = (_values: unknown, _context: unknown, note: { key: number; vel: number }) => note;
    expect(noteStepOf({ kind: 'midi', routeNote, readsMessages: true } as never, {}, { view: 'log' })).toBe('passes');
    expect(noteStepOf({ kind: 'midi', routeNote } as never, {}, {})).toMatchObject({ route: routeNote });
  });
});
