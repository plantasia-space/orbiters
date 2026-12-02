// Tonality: the root and scale an Orbiter plays in. Pure.
//
// The modules that play in a key (Pitch, Random, Arpeggiator, Scale, Melodic Steps) follow it, and
// Keys highlights it. Orbiters, and the clients of a room, share it the way they share tempo
// (sync_design_standard.md, "Tonality"). It is session state: nothing saves it yet.

/** Pitch classes in an octave. A root is one of them, 0 = C. */
export const PITCH_CLASSES = 12;

/**
 * The scales a tonality can name, as semitones above the root, in a fixed order.
 * "No scale" (chromatic) is `null`, not an id.
 */
export const SCALES = Object.freeze({
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  halfWholeDiminished: [0, 1, 3, 4, 6, 7, 9, 10],
  wholeHalfDiminished: [0, 2, 3, 5, 6, 8, 9, 11],
  minorBlues: [0, 3, 5, 6, 7, 10],
  minorPentatonic: [0, 3, 5, 7, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  harmonicMajor: [0, 2, 4, 5, 7, 8, 11],
  dorianSharp4: [0, 2, 3, 6, 7, 9, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  lydianAugmented: [0, 2, 4, 6, 8, 9, 11],
  lydianDominant: [0, 2, 4, 6, 7, 9, 10],
  superLocrian: [0, 1, 3, 4, 6, 8, 10],
  spanish8Tone: [0, 1, 3, 4, 5, 6, 8, 10],
  bhairav: [0, 1, 4, 5, 7, 8, 11],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  inSen: [0, 1, 5, 7, 10],
  iwato: [0, 1, 5, 6, 10],
  kumoi: [0, 2, 3, 7, 9],
  pelogSelisir: [0, 1, 3, 7, 8],
  pelogTembung: [0, 1, 5, 7, 8],
  messiaen3: [0, 2, 3, 4, 6, 7, 8, 10, 11],
  messiaen4: [0, 1, 2, 5, 6, 7, 8, 11],
  messiaen5: [0, 1, 5, 6, 7, 11],
  messiaen6: [0, 2, 4, 5, 6, 8, 10, 11],
  messiaen7: [0, 1, 2, 3, 5, 6, 7, 8, 9, 11],
} as const satisfies Record<string, readonly number[]>);
export type ScaleId = keyof typeof SCALES;
export const SCALE_IDS = Object.freeze(Object.keys(SCALES) as ScaleId[]);

/** A root and a scale. `scale: null` is no scale: only the key is set. */
export interface Tonality {
  root: number;
  scale: ScaleId | null;
}

/** What an Orbiter plays in until someone picks one: C, no scale. */
export const DEFAULT_TONALITY: Readonly<Tonality> = Object.freeze({ root: 0, scale: null });

/**
 * What an Orbiter follows of the shared tonality: two switches, both on by default. `key` takes the
 * root, `scale` takes the scale; key alone plays C pentatonic over a shared C minor.
 */
export interface TonalityFollow {
  key: boolean;
  scale: boolean;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const isScaleId = (value: unknown): value is ScaleId =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(SCALES, value);

/** Any input as a tonality: the root folded into one octave, an unknown scale read as none. */
export function normalizeTonality(value: unknown): Tonality {
  if (!isPlainObject(value)) return { ...DEFAULT_TONALITY };
  const root = typeof value.root === 'number' && Number.isFinite(value.root)
    ? ((Math.round(value.root) % PITCH_CLASSES) + PITCH_CLASSES) % PITCH_CLASSES
    : DEFAULT_TONALITY.root;
  return { root, scale: isScaleId(value.scale) ? value.scale : null };
}

export function sameTonality(a: Tonality | null | undefined, b: Tonality | null | undefined): boolean {
  return a?.root === b?.root && (a?.scale ?? null) === (b?.scale ?? null);
}

/**
 * The tonality a follower plays: its own, with what it follows taken from the source. A source with
 * no scale sends only its key, so the follower keeps its own scale.
 */
export function followTonality(own: Tonality, source: Tonality | null | undefined, follow: TonalityFollow): Tonality {
  if (!source) return own;
  return {
    root: follow.key ? source.root : own.root,
    scale: follow.scale && source.scale != null ? source.scale : own.scale,
  };
}

/** The tonality's notes as Keys takes them (`{ root, intervals }`), or null with no scale. */
export function tonalityIntervals(tonality: Tonality | null | undefined): { root: number; intervals: readonly number[] } | null {
  if (!tonality?.scale) return null;
  return { root: tonality.root, intervals: SCALES[tonality.scale] };
}

/** No scale as a mask: every semitone. */
export const CHROMATIC_MASK = 4095;

/**
 * A scale as 12 bits of semitones above its root (bit i = interval i): how note modules take it
 * (`ps_notes.lib`). No scale is every semitone.
 */
export function scaleMask(scale: ScaleId | null | undefined): number {
  return scale ? SCALES[scale].reduce<number>((mask, interval) => mask | (1 << interval), 0) : CHROMATIC_MASK;
}

/** A mask's intervals, lowest first. */
export function maskIntervals(mask: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < PITCH_CLASSES; i += 1) if ((mask >> i) & 1) out.push(i);
  return out;
}
