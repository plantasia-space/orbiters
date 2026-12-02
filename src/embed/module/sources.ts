/**
 * What the module embed can play into (or with) its module: the sounds offered, per kind of module.
 *
 * Every built-in sound is made by the app's own instruments, played the way the Studio plays them —
 * the Sampler (its built-in VCSL library, CC0) or Sheaf, each a note head with a piano-roll clip on it.
 * No audio file ships with the embed. "Your file" is a file from the reader's own machine, decoded in
 * the page and never sent anywhere.
 *
 * Pure: a source is data (an instrument slot and a clip); the engine plays it.
 */
import type { Clip, ClipNote } from '../../rack/types';
import type { ModuleDefinition, ParamValues } from '../../audio/modules/schema';

export type SourceId = 'piano' | 'drums' | 'pad' | 'chords' | 'track' | 'file';

/** A source the note heads play: an instrument, and the clip it plays (null: a generator makes the notes). */
export interface NoteSource {
  id: Exclude<SourceId, 'track' | 'file'>;
  instrument: { moduleId: string; params: ParamValues; assets?: Record<string, string> };
  clip: Clip | null;
  /**
   * The source's level after its instrument, in dB: each is brought to about −6 dBFS peak, a mastered
   * track's neighbourhood, so a module is heard on a sound as loud as the ones it meets in an Orbiter.
   */
  trimDb: number;
}

/** The tempo every built-in source plays at (BPM), in 4/4. */
export const SOURCE_TEMPO = 96;

export const SAMPLER_ID = 'ps.sampler';
export const SHEAF_ID = 'ps.subtractive';
export const FM_ID = 'ps.fm';
export const ANALOG_ID = 'ps.analog';
export const PITCHED_PERCUSSION_ID = 'ps.pitchedPercussion';
export const WAVETABLE_ID = 'ps.wavetable';
export const PIANO = 'builtin:vcsl/kawai-grand';
export const PERCUSSION_KIT = 'builtin:vcsl/percussion-kit';

/**
 * Each instrument's trim, from its peak measured at bypass (dBFS): the piano −23 (its chords −21), the
 * kit −11, Sheaf as the pad −11, Sheaf's own default sound −8, Pitched Percussion's marimba −10 (its
 * chords −6), the FM synth's default sine −6.5 over the phrase (its voices start in phase, so the bass
 * and the line add up; its chords −5), the Analog synth's default saw about −7 alone (as Sheaf's), its chords near full, the
 * Wavetable synth's default about −12 over the phrase (its table's one level puts the sine under the saw; its chords −11). Follows the instrument that sounds, not the source's name: Sheaf playing the melody is not
 * the piano.
 */
const TRIM_DB = { piano: 16, pianoChords: 14, kit: 5, pad: 4, sheaf: 2, sampler: 16 } as const;
/** An instrument playing itself, by its id: its melody's trim and its chords' (any other plays as the Sampler does). */
const SELF_TRIM_DB: Readonly<Record<string, { melody: number; chords: number }>> = {
  [SAMPLER_ID]: { melody: TRIM_DB.sampler, chords: TRIM_DB.pianoChords },
  [SHEAF_ID]: { melody: TRIM_DB.sheaf, chords: TRIM_DB.sheaf },
  [PITCHED_PERCUSSION_ID]: { melody: 4, chords: 0 },
  [FM_ID]: { melody: 0, chords: 0 },
  [ANALOG_ID]: { melody: 2, chords: 0 },
  [WAVETABLE_ID]: { melody: 6, chords: 5 },
};

/**
 * The Audio player's built-in track, next to the embed page: a 4-bar loop (10 s at 96 BPM) of the
 * sounds above (the VCSL kit and piano, CC0, and Sheaf as the pad), mixed here, so its licence is
 * ours. FLAC, so it loops without a gap in every browser (an MP3 or AAC carries encoder padding).
 */
export const TRACK_LOOP_PATH = `${import.meta.env?.BASE_URL ?? '/'}embed/track-loop.flac`;
/** The loop is mastered to −1 dBFS peak; this brings it to the other sources' −6. */
export const TRACK_TRIM_DB = -5;

let noteIds = 0;
const note = (pitch: number, start: number, length: number, velocity = 90): ClipNote => ({
  id: `n${noteIds += 1}`, pitch, start, length, velocity,
});
const chord = (pitches: number[], start: number, length: number, velocity = 80) => pitches.map((p) => note(p, start, length, velocity));

/**
 * Four bars of piano in A minor (Am, F, C, G): a left-hand bass under a right-hand line that climbs,
 * holds a high note and steps down, with short notes and long ones side by side so a reverb's or a
 * delay's tail is heard on both, and a last bar that only rings.
 */
const PIANO_PHRASE: Clip = {
  loopStart: 0,
  loopLength: 16,
  notes: [
    // Am: up the chord and back.
    note(45, 0, 3.5, 66), note(76, 0, 0.5, 92), note(72, 0.5, 0.5, 74), note(69, 1, 1, 84),
    note(71, 2, 0.5, 70), note(72, 2.5, 0.5, 78), note(76, 3, 1, 90),
    // F: the high A, held, then down by step.
    note(41, 4, 3.5, 66), note(81, 4, 1.5, 100), note(79, 5.5, 0.5, 76), note(77, 6, 0.5, 80), note(76, 6.5, 0.5, 72), note(72, 7, 1, 84),
    // C: a quick arpeggio into a long G.
    note(48, 8, 3.5, 66), note(67, 8, 0.5, 76), note(72, 8.5, 0.5, 82), note(76, 9, 0.5, 88), note(79, 9.5, 1.5, 98),
    note(76, 11, 0.5, 74), note(74, 11.5, 0.5, 70),
    // G: a soft chord, and the line comes to rest.
    note(43, 12, 4, 62), ...chord([55, 59, 62], 12, 3.5, 60), note(74, 12, 2, 80), note(71, 14, 2, 66),
  ],
};

/** One bar of hand percussion on the kit's keys (cajon, slap, snare, claps, hi-hat), looped. */
const DRUM_LOOP: Clip = {
  loopStart: 0,
  loopLength: 4,
  notes: [
    note(36, 0, 0.25, 110), note(36, 1.75, 0.25, 80), note(36, 2.5, 0.25, 100),
    note(38, 1, 0.25, 96), note(38, 3, 0.25, 100), note(39, 3, 0.25, 60), note(37, 3.75, 0.25, 64),
    ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat) => note(42, beat, 0.25, beat % 1 === 0 ? 76 : 52)),
  ],
};

/** Two held chords a bar apart, for a pad (Sheaf) or for a MIDI effect that works on held notes. */
const PAD_CHORDS: Clip = {
  loopStart: 0,
  loopLength: 16,
  notes: [
    ...chord([48, 55, 64, 71], 0, 7.75, 76),
    ...chord([45, 52, 60, 67, 71], 8, 7.75, 72),
  ],
};

/** Four chords a bar each, played on the piano: what an arpeggiator arpeggiates. */
const PIANO_CHORDS: Clip = {
  loopStart: 0,
  loopLength: 16,
  notes: [
    ...chord([48, 60, 64, 67], 0, 3.75),
    ...chord([45, 57, 60, 64], 4, 3.75),
    ...chord([41, 57, 60, 65], 8, 3.75),
    ...chord([43, 55, 59, 62], 12, 3.75),
  ],
};

/** Sheaf as a soft pad: a slow attack, a long release and a closed-down filter. */
const PAD_SHEAF: ParamValues = {
  wave: 30, sub: 20, cutoff: 2200, resonance: 10, attack: 350, decay: 800, sustain: 80, release: 1400,
};

// One object per instrument: the engine keeps a running instrument while the next source plays the same one.
const PIANO_SAMPLER: NoteSource['instrument'] = Object.freeze({ moduleId: SAMPLER_ID, params: {}, assets: { instrument: PIANO } });
// The kit asks for 16 voices; at any count but the committed artifact's 8 the head is compiled in the
// browser, and that program cost about four times as much on an M1 Max (62 % of a core against 15 %).
// The loop never holds more than four hits at once, so it keeps the artifact's 8.
const KIT_SAMPLER: NoteSource['instrument'] = Object.freeze({ moduleId: SAMPLER_ID, params: { polyphony: 8 }, assets: { instrument: PERCUSSION_KIT } });
const PAD: NoteSource['instrument'] = Object.freeze({ moduleId: SHEAF_ID, params: PAD_SHEAF });

/** The note source `id` for `definition`, or null when it doesn't offer it. */
export function noteSource(definition: ModuleDefinition, id: SourceId): NoteSource | null {
  if (!sourcesFor(definition).includes(id) || id === 'file' || id === 'track') return null;
  const { kind } = definition;
  if (kind === 'instrument') {
    // The instrument itself plays: a melody or chords, with its own settings.
    const sheaf = definition.id === SHEAF_ID;
    const trim = SELF_TRIM_DB[definition.id] ?? SELF_TRIM_DB[SAMPLER_ID];
    return {
      id,
      instrument: { moduleId: definition.id, params: {} },
      clip: id === 'chords' ? (sheaf ? PAD_CHORDS : PIANO_CHORDS) : PIANO_PHRASE,
      trimDb: id === 'chords' ? trim.chords : trim.melody,
    };
  }
  if (kind === 'generator') {
    if (definition.id === 'ps.drumSequencer') return { id, instrument: KIT_SAMPLER, clip: null, trimDb: TRIM_DB.kit };
    // It makes the notes; an arpeggiator needs keys held to arpeggiate.
    const clip = definition.id === 'ps.arpeggiator' ? PIANO_CHORDS : null;
    return id === 'pad'
      ? { id, instrument: PAD, clip: clip && PAD_CHORDS, trimDb: TRIM_DB.pad }
      : { id, instrument: PIANO_SAMPLER, clip, trimDb: clip ? TRIM_DB.pianoChords : TRIM_DB.piano };
  }
  switch (id) {
    case 'piano': return { id, instrument: PIANO_SAMPLER, clip: PIANO_PHRASE, trimDb: TRIM_DB.piano };
    case 'chords': return { id, instrument: PIANO_SAMPLER, clip: PIANO_CHORDS, trimDb: TRIM_DB.pianoChords };
    case 'drums': return { id, instrument: KIT_SAMPLER, clip: DRUM_LOOP, trimDb: TRIM_DB.kit };
    case 'pad': return { id, instrument: PAD, clip: PAD_CHORDS, trimDb: TRIM_DB.pad };
    default: return null;
  }
}

/** The sources a module offers, the first one first; empty when the embed can't run it alone. */
export function sourcesFor(definition: ModuleDefinition | null | undefined): SourceId[] {
  if (!definition) return [];
  switch (definition.kind) {
    case 'effect': return ['piano', 'drums', 'pad', 'file'];
    case 'midi': return ['piano', 'chords'];
    case 'generator': return ['piano', 'pad'];
    case 'instrument':
      if (definition.manifest.plays === 'notes') return ['piano', 'chords'];
      return 'host' in definition && definition.host ? ['track', 'file'] : [];
    default: return [];
  }
}

/** The source a URL asked for, if the module offers it; else its first. */
export function openingSource(definition: ModuleDefinition, asked: string | null): SourceId | null {
  const offered = sourcesFor(definition);
  return offered.find((id) => id === asked) ?? offered[0] ?? null;
}
