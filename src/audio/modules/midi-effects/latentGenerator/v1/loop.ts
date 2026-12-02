/**
 * What the Latent Generator plays, as its screen and surface read it (SPEC §2, §3, §8). The models come
 * from the Generator models libraries (`modelLibrary.ts`); the loop is the decoder's (`context.latent`,
 * `latentPlayer.ts`).
 */
import type { LatentNote, LatentReading, LatentState, LatentVoiceReading, ParamValues } from '../../../schema';
import type { VoiceSpec } from './voices';
import {
  knownModel, knownModels, listedModelRef, modelGone, modelLibrariesLoaded, parseModelRef, pickableModels, type ModelEntry, type ModelKind,
} from '../../../../models/modelLibrary';
import { FIXTURE_LOOPS } from './fixtures';
import { DEFAULT_NOTE_VALUE, noteValueAt } from '../../../../notes/timing';

/** What the slot makes: percussion or a melody (one-voice models), or several voices (a voices model). */
export const KINDS = ['drums', 'melody'] as const satisfies readonly ModelKind[];
export type SlotKind = (typeof KINDS)[number] | 'voices';
export const KIND_WORD: Readonly<Record<SlotKind, string>> = { drums: 'Percussion', melody: 'Melody', voices: 'Voices' };
export const KIND_ICON: Readonly<Record<SlotKind, string>> = { drums: 'module-lanes', melody: 'module-keys', voices: 'module-ord-chord' };
/** The model a fresh slot names for a melody (the kind's first model plays wherever one isn't of its kind). */
export const DEFAULT_MODEL = 'model:builtin/ps-harmony-melody/fugue-star';
/** A fresh slot's model in front of a drum kit. */
export const DEFAULT_DRUMS_MODEL = 'model:builtin/ps-rhythm/drummers-nebula';

export const kindOf = (values: ParamValues): SlotKind => (values.kind === 'drums' ? 'drums' : values.kind === 'voices' ? 'voices' : 'melody');

/**
 * Where each voice of a voices model plays (Clock SPEC §10), as the slot's `voices` keeps it:
 * `<voice>=<numeral>` pairs joined by `;` (`drums=I;bass=III`), the numeral a dimension of the
 * generator's own body, `-` (or a voice not listed) Off. Empty: the first voice plays where the
 * generator sits, the others Off (a model just picked).
 */
export const VOICE_OFF = '-';
/**
 * The modules that make a dimension's notes themselves: a voice sent there would only steer them (a
 * Step Sequencer transposed by it), so a dimension one of these leads takes no voice. An Arpeggiator
 * shapes the notes it gets: it plays a voice (chords become its figure).
 */
export const OWNS_NOTES: ReadonlySet<string> = new Set(['ps.drumSequencer', 'ps.latentGenerator', 'ps.stepSequencer', 'ps.axisNotes']);
export function voiceRoutes(voices: readonly Pick<VoiceSpec, 'id'>[], value: unknown, here: string): Array<{ id: string; to: string | null }> {
  const text = String(value ?? '').trim();
  if (!text) return voices.map((v, i) => ({ id: v.id, to: i === 0 ? here : null }));
  const pairs = new Map<string, string>(text.split(';').map((pair): [string, string] => {
    const [id = '', to = ''] = pair.split('=').map((part) => part.trim());
    return [id, to];
  }));
  return voices.map((v) => {
    const to = pairs.get(v.id);
    return { id: v.id, to: to && to !== VOICE_OFF ? to : null };
  });
}
/** Routes as the slot keeps them: every voice named, Off ones as `-`, so all Off never reads as the default. */
export const routesValue = (routes: ReadonlyArray<{ id: string; to: string | null }>): string =>
  routes.map(({ id, to }) => `${id}=${to ?? VOICE_OFF}`).join(';');
/** A dimension of the same body as `dimensionId`, by its numeral (`EW::I` + `III` → `EW::III`). */
export const siblingDimension = (dimensionId: string, numeral: string): string => {
  const parts = dimensionId.split(':');
  parts[parts.length - 1] = numeral;
  return parts.join(':');
};
/** A voice's name in menus and words: its role, capitalised ("Bass", "Drums"). */
export const voiceName = (voice: Pick<VoiceSpec, 'id' | 'role'>): string => {
  const word = voice.role || voice.id;
  return word.charAt(0).toUpperCase() + word.slice(1);
};

/** The model a fresh slot of a kind plays (a voices slot: the first voices model there is). */
const DEFAULT_OF: Readonly<Partial<Record<SlotKind, string>>> = { drums: DEFAULT_DRUMS_MODEL, melody: DEFAULT_MODEL };

/**
 * The model a slot plays, and the model it names but can't play (deleted, or its file gone), if
 * that is why it plays another. The named one when it is of the slot's kind and its file is there
 * (a deprecated one too: an Orbiter that uses it keeps it); a release's pinned version whose file
 * went plays the model's current version. Else a replacement: the same model in another library, of
 * any kind (`ps-rhythm/four-moons` → `ps-ensembles/four-moons`), else the kind's default, else its
 * first model, offered ones first. Null while no library is in hand.
 */
export function resolveModel(values: ParamValues): { entry: ModelEntry | null; replaced: string | null } {
  const kind = kindOf(values);
  const playable = (m: ModelEntry): boolean => !modelGone(m.file.hash);
  // A release's pin may predate `kind`: it counts as the slot's.
  const fits = (m: ModelEntry): boolean => (m.kind ?? kind) === kind && playable(m);
  const named = knownModel(values.model);
  if (named && fits(named)) return { entry: named, replaced: null };
  const current = knownModel(listedModelRef(values.model));
  if (current && fits(current)) return { entry: current, replaced: null };
  const parsed = parseModelRef(values.model);
  // A replacement only when the slot named a model of its own kind that can't play (its file gone),
  // or one no library lists once they are read (its kind unknowable). A kind change or an empty slot
  // just plays the kind's model.
  const missing = Boolean(parsed) && (named ? (named.kind ?? kind) === kind : modelLibrariesLoaded());
  const offered = pickableModels().filter(playable);
  const every = knownModels().filter(playable);
  // A replacement first tries the same model in another library, of any kind (`ps-rhythm/four-moons`
  // percussion → `ps-ensembles/four-moons` voices): it plays as what it is. Then, of the slot's kind,
  // the default, else the first. Offered models first at each step, then the deprecated ones.
  const listed = listedModelRef(values.model);
  const sameId = (from: ModelEntry[], anyKind: boolean) => (missing && parsed
    ? from.find((m) => m.id === parsed.model && m.ref !== listed && (anyKind || m.kind === kind))
    : undefined);
  const byDefault = (from: ModelEntry[]) => (DEFAULT_OF[kind] ? from.find((m) => m.kind === kind && m.ref === DEFAULT_OF[kind]) : undefined);
  const first = (from: ModelEntry[]) => from.find((m) => m.kind === kind);
  const entry = sameId(offered, false) ?? sameId(every, false) ?? sameId(offered, true) ?? sameId(every, true) ?? byDefault(offered) ?? byDefault(every) ?? first(offered) ?? first(every) ?? null;
  return { entry, replaced: entry && missing ? listedModelRef(values.model) : null };
}

/** The model a slot plays (`resolveModel`'s entry). */
export const modelOf = (values: ParamValues): ModelEntry | null => resolveModel(values).entry;

/**
 * The short notice a replaced model gets ("Four Moons was removed: Four Moons plays in its place"),
 * or null. The removed one by its name while still in hand (a release's pin), else by where it was
 * (library/id).
 */
export function replacedNotice(values: ParamValues, resolved = resolveModel(values)): string | null {
  const { entry, replaced } = resolved;
  if (!entry || !replaced) return null;
  const gone = knownModel(values.model);
  const was = parseModelRef(replaced)!;
  const name = (m: ModelEntry) => (m.kind === 'voices' ? m.name : styleOf(m));
  return `${gone?.name ? name(gone) : `${was.library}/${was.model}`} was removed: ${name(entry)} plays in its place`;
}

/** A model's style as the menu names it: its name after the kind ("Drums · Groove" → "Groove"). */
export const styleOf = (entry: Pick<ModelEntry, 'name'>): string => entry.name.split('·').pop()?.trim() || entry.name;
/** The model as the screen and the menu's button read it: "Percussion · Groove", a voices model by its name ("Blue Ring"); its kind alone while the libraries load. */
export function modelTitle(entry: Pick<ModelEntry, 'name' | 'kind'> | null, kind: SlotKind): string {
  if (entry?.kind === 'voices') return entry.name;
  return entry ? `${KIND_WORD[entry.kind]} · ${styleOf(entry)}` : KIND_WORD[kind];
}

/** The drum lanes, top to bottom, and their GM keys (SPEC §3.4). */
export const DRUM_LANES = ['Kick', 'Snare', 'Closed hat', 'Open hat', 'Low tom', 'Mid tom', 'High tom', 'Crash', 'Ride'] as const;
export const DRUM_LANE_SHORT = ['Kick', 'Snare', 'Hat', 'Open', 'Tom L', 'Tom M', 'Tom H', 'Crash', 'Ride'] as const;
export const GM_KEYS = [36, 38, 42, 46, 43, 47, 50, 49, 51] as const;
/** A note lane's parameter: note01 … note09. */
export const noteKey = (lane: number) => `note${String(lane + 1).padStart(2, '0')}`;

/** The melody's register: octave 0 starts at C3 (SPEC §3.3). */
export const MELODY_BASE = 48;
/** A one-voice model's window: 2 bars of 16ths. A voices model's is its own (4 bars). */
export const STEPS = 32;

/**
 * How much of the loop plays (the `length` parameter, by index): its first 4, 8, 16, 32 or 64 steps,
 * never more than the model's window (2 bars for the one-voice models, 4 for a voices model). The
 * model always decodes its whole window; a shorter loop is its start, played round.
 */
export const LENGTHS = [
  { steps: 4, name: '1 beat' },
  { steps: 8, name: '2 beats' },
  { steps: 16, name: '1 bar' },
  { steps: 32, name: '2 bars' },
  { steps: 64, name: '4 bars' },
] as const;
export const lengthAt = (index: unknown) => {
  const n = Math.round(Number(index));
  return LENGTHS[Number.isFinite(n) ? Math.max(0, Math.min(LENGTHS.length - 1, n)) : LENGTHS.length - 1];
};
/** A Length's words in a window of `window` steps: never longer than the model makes ("2 bars" at most for a 2-bar model). */
export const lengthName = (index: unknown, window: number = STEPS): string => {
  const steps = Math.min(lengthAt(index).steps, window);
  return (LENGTHS.find((l) => l.steps === steps) ?? lengthAt(index)).name;
};

/** The steps that play, at these values, in a window of `window` steps (the reading's). */
export const stepsOf = (values: ParamValues, window: number = STEPS): number => Math.min(lengthAt(values.length).steps, window);

/** −100 … 100 % as −1 … 1. */
export const unitOf = (v: unknown) => Math.max(-1, Math.min(1, (Number(v) || 0) / 100));

/** The fixture loop nearest a position (−1 … 1): what the modules harness shows in place of a decoder. */
export function fixtureAt(x: number, y: number, z: number) {
  let best = FIXTURE_LOOPS[0];
  let far = Infinity;
  for (const loop of FIXTURE_LOOPS) {
    const d = (loop.x - x) ** 2 + (loop.y - y) ** 2 + (loop.z - z) ** 2;
    if (d < far) { far = d; best = loop; }
  }
  return best;
}

/** A loop cut to its first `steps` steps of its `window`: hits past it dropped, a note ending there. */
function cut(loop: LatentReading['loop'], steps: number, window: number): LatentReading['loop'] {
  if (!loop || steps >= window) return loop;
  return loop.kind === 'drums'
    ? { kind: 'drums', hits: loop.hits.filter(([s]) => s < steps) }
    : { kind: 'melody', notes: loop.notes.filter(([s]) => s < steps).map(([s, len, ...rest]) => [s, Math.min(len, steps - s), ...rest] as LatentNote) };
}

/** What the slot plays now, its Length cut: the decoder's reading; none yet, the model is loading. */
export function latentOf(values: ParamValues, reading: LatentReading | undefined): LatentReading {
  if (!reading) return { state: 'loading', loop: null };
  const window = reading.steps ?? STEPS;
  return { ...reading, loop: cut(reading.loop, stepsOf(values, window), window) };
}

/** What each state says where the loop would be (SPEC §8); ready says nothing. */
export const STATE_WORDS: Readonly<Record<LatentState, string>> = {
  loading: 'Loading model',
  ready: '',
  offline: 'This model needs a connection the first time',
  missing: 'This model is no longer available',
  unsupported: "This browser can't run the model",
};

/**
 * A voices model's onsets, as the clock counts them for every dimension it sends to: each step any
 * voice that plays somewhere starts on, in the first `steps` (its Length). One grid for all, so the
 * voices stay together under a clock (a hit on a step one voice rests on is a rest for it).
 */
export function voiceGrid(voices: ReadonlyArray<Pick<LatentVoiceReading, 'to' | 'loop'>>, steps: number): number[] {
  const at = new Set<number>();
  for (const { to, loop } of voices) {
    if (!to || !loop) continue;
    for (const s of loop.kind === 'drums' ? loop.hits.map(([step]) => step) : loop.notes.map(([step]) => step)) if (s < steps) at.add(s);
  }
  return [...at].sort((a, b) => a - b);
}

/**
 * The step the loop plays now: clocked (the transport carries the unit's last hit), the step of the
 * onset that hit struck (hit n is onset n mod N, `loopOnset`; a voices model's on its shared `grid`);
 * else the one the beat falls in; −1 when stopped.
 */
export function playingStep(
  transport: { beats: number; running: boolean; clock?: { count: number; span: number } | null } | undefined,
  values: ParamValues, loop: LatentReading['loop'] | undefined, window: number = STEPS, grid?: readonly number[],
): number {
  const steps = stepsOf(values, window);
  const clock = transport?.running ? transport.clock : null;
  if (!clock || !(clock.span > 0)) return stepOf(transport, steps, values.rate);
  const starts = loop?.kind === 'drums' ? loop.hits.map(([s]) => s) : (loop?.notes ?? []).map(([s]) => s);
  const onsets = grid ?? [...new Set(starts.filter((s) => s < steps))].sort((a, b) => a - b);
  return onsets.length ? onsets[((clock.count % onsets.length) + onsets.length) % onsets.length] : -1;
}

export const stepOf = (transport: { beats: number; running: boolean } | undefined, steps: number = STEPS, rate?: unknown): number => {
  if (!transport?.running) return -1;
  // A step is the Rate's note value (a sixteenth, as made).
  const { n, d } = noteValueAt(rate ?? DEFAULT_NOTE_VALUE);
  return ((Math.floor((transport.beats * d) / n + 1e-9) % steps) + steps) % steps;
};

/** −1 … 1 as a signed percentage, the unit after it. */
export const signedPct = (v: number) => {
  const n = Math.round(v * 100);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)} %`;
};
