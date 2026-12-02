/**
 * The Clock: a generator's Rate taking its steps from another dimension's hits instead of a note
 * value. Pure past the sources' own arithmetic (the drums', the clip's, the Step Sequencer's): the note
 * layer runs it on the audio thread, the stage and the surfaces on the main thread.
 *
 * A follower's step is the count of the source's hits since beat 0, never a count kept since it
 * started, so every peer of a room, a late joiner and a seek land on the same step.
 */
import { drumStrikesBetween, type DrumContext, type DrumParams, type DrumProgram } from '../modules/midi-effects/drumSequencer/v1/drums';
import { STEP_COUNT, laneLength, patternKey, stepEvent, stepIsOn } from '../modules/midi-effects/stepSequencer/v1/steps';
import { clipEventsBetween, type ClipProgram } from '../modules/engines/faust/clipPlayer';
import { noteValueAt } from './timing';
import type { ParamValues } from '../../rack/types';

/** The value of a follower's `clock` parameter: the source dimension and what it clocks on. */
export interface ClockChoice {
  dimension: string;
  /** A drum source's voices (0-based), or every note of a melodic source. */
  lanes: readonly number[] | 'notes';
  /**
   * How the hits play it. `step` (the default): each hit plays its next note. `gate`: it keeps its own
   * note value, and a step of its own plays only when a hit lands inside it.
   */
  mode?: ClockMode;
}

export type ClockMode = 'step' | 'gate';

const NOTES = 'notes';
const GATE = '/gate';

/**
 * `''` is a note value; `III:1,4` the voices 1 and 4 of dimension III; `I:notes` every note of I; a
 * trailing `/gate` plays on hits (`III:1/gate`).
 */
export function parseClock(value: unknown): ClockChoice | null {
  if (typeof value !== 'string') return null;
  const gate = value.endsWith(GATE);
  const body = gate ? value.slice(0, -GATE.length) : value;
  const at = body.lastIndexOf(':');
  if (at <= 0) return null;
  const dimension = body.slice(0, at);
  const rest = body.slice(at + 1);
  const mode: ClockMode = gate ? 'gate' : 'step';
  if (rest === NOTES) return { dimension, lanes: NOTES, mode };
  const lanes = [...new Set(rest.split(',').map((n) => Math.round(Number(n)) - 1).filter((v) => Number.isFinite(v) && v >= 0))].sort((a, b) => a - b);
  return lanes.length ? { dimension, lanes, mode } : null;
}

export function formatClock(choice: ClockChoice | null): string {
  if (!choice) return '';
  return `${choice.dimension}:${choice.lanes === NOTES ? NOTES : choice.lanes.map((v) => v + 1).join(',')}${choice.mode === 'gate' ? GATE : ''}`;
}

/** The same clock, played another way. */
export function clockInMode(value: unknown, mode: ClockMode): string {
  const choice = parseClock(value);
  return choice ? formatClock({ ...choice, mode }) : '';
}

/** A clock choice with one voice switched: on, or off (the last voice off: back to the note value). */
export function toggleClockLane(value: unknown, dimension: string, voice: number): string {
  const was = parseClock(value);
  const lanes = was && was.dimension === dimension && was.lanes !== NOTES ? was.lanes : [];
  const next = lanes.includes(voice) ? lanes.filter((v) => v !== voice) : [...lanes, voice];
  return next.length ? formatClock({ dimension, lanes: next.sort((a, b) => a - b), mode: was?.mode }) : '';
}

/** A dimension that can lead: its id, its numeral, its generator, and the lanes to clock on. */
export interface ClockSource {
  dimension: string;
  numeral: string;
  generator: string;
  /** The source's voices that play in its beats (0-based), with their names; none for an every-note source. */
  lanes: ReadonlyArray<{ voice: number; name: string }>;
  /** It leads with every note (a melody, a Step Sequencer, a clip), not by lane. */
  notes: boolean;
  /** Powered off: a follower plays on its note value until it is back. */
  off: boolean;
}

/** The numeral a dimension is shown by: its id's last part (`I`, `II`, `III`). */
export const dimensionNumeral = (dimensionId: string): string => dimensionId.split(':').pop() ?? dimensionId;

/** A lane's word: its name's first word ("Open hat" → "Open"). */
const shortWord = (name: string) => name.split(/\s+/)[0] ?? name;

/** At most `max` lane words, then how many more (`Kick+Closed +7`): a clocked Rate's button never grows with its lanes. */
export const fewLanes = (lanes: string, max: number): string => {
  const words = lanes.split('+');
  return words.length > max ? `${words.slice(0, max).join('+')} +${words.length - max}` : lanes;
};

/**
 * What a Rate reads while a dimension clocks it, or null on a note value: the source's numeral and its
 * lanes (`III`, `Kick+Open`), the lanes short enough for the panel's cell (`Kick +1`), the label a
 * button or a screen shows (`III · Kick+Open +2`, never longer), the whole text for a hint, and whether the source plays now (off: the follower is on its note value).
 */
export function clockWords(value: unknown, sources: readonly ClockSource[]): { numeral: string; lanes: string; short: string; label: string; text: string; off: boolean; gate: boolean } | null {
  const choice = parseClock(value);
  if (!choice) return null;
  const source = sources.find((s) => s.dimension === choice.dimension);
  const lanes = choice.lanes === NOTES ? 'every note' : choice.lanes.map((voice) => shortWord(source?.lanes.find((l) => l.voice === voice)?.name ?? `${voice + 1}`)).join('+');
  // Off when the source rests or is gone; a host that lists no sources can't tell, so it reads on.
  const off = source ? source.off : sources.length > 0;
  const numeral = dimensionNumeral(choice.dimension);
  const short = fewLanes(lanes, 1);
  const label = `${numeral} · ${fewLanes(lanes, 2)}${off ? ' · off' : ''}`;
  return { numeral, lanes, short, label, text: `${numeral} · ${lanes}${off ? ' · off' : ''}`, off, gate: choice.mode === 'gate' };
}

/**
 * A clockable Rate's words (the modules' `formats.rate`): its note value, or what it follows (`III ·
 * Kick+Open`, two lanes at most), playing on hits both (`1/16 · III · Kick`).
 */
export function clockRateFormat(value: number, values?: Readonly<Record<string, unknown>>, context?: { clockSources?: readonly ClockSource[] }): string {
  const noteValue = noteValueAt(value).id;
  const words = clockWords(values?.clock, context?.clockSources ?? []);
  return words ? (words.gate ? `${noteValue} · ${words.label}` : words.label) : noteValue;
}

/** The furthest a span looks for the next hit: two bars. */
export const SPAN_BARS = 2;

/** A drum source as a clock reads it: its program, values, seed and slot, and the voices it clocks on. */
export interface DrumClockSource {
  program: DrumProgram;
  params: DrumParams;
  context: DrumContext;
  voices: ReadonlySet<number>;
}

/**
 * The source's hits before step `step` (sixteenths from beat 0): the count a follower's step starts
 * from after a seek, a join or a loop's wrap. A scan of every step up to it (an hour at 120 BPM is
 * about 29 000 steps): the main thread's work, never the audio thread's.
 */
export function drumHitsBefore(source: DrumClockSource, step: number): number {
  return step > 0 ? drumHitsBetween(source, 0, step) : 0;
}

/**
 * How far a step's strikes stray from it (Human, Swing, Stutter), with room to spare: a scan this many
 * steps wider on each side sees every strike of the steps in it.
 */
const STRAY_STEPS = 3;
/** How far a Latent step's lanes stray from its first note, in beats, with room to spare. */
const STRAY_BEATS = 1;

/**
 * The source's hits in steps [from, to): the one counting rule, the main thread's anchors
 * (`drumHitsBefore`) and the audio thread's catch-up (`DrumPlayer.hitsBetween`) both. A hit is a step:
 * the followed voices striking on one (Kick and Hat, whatever Human, Swing or Stutter move each) are one
 * hit, counted where the step is on the grid (step s is before `to` when s < to), so counts on either side
 * of any beat add up, from step 0 on. In slices, so a long stretch never holds every strike at once.
 */
export function drumHitsBetween(source: DrumClockSource, from: number, to: number): number {
  let count = 0;
  const SLICE = 1024;
  for (let at = Math.max(0, from); at < to; at += SLICE) {
    const end = Math.min(to, at + SLICE);
    const steps = new Set<number>();
    for (const strike of drumStrikesBetween(source.program, source.params, at - STRAY_STEPS, end + STRAY_STEPS, source.context)) {
      if (strike.step >= at && strike.step < end && source.voices.has(strike.voice)) steps.add(strike.step);
    }
    count += steps.size;
  }
  return count;
}

/**
 * A clip note's hit: the notes of one hit share it. A Latent drum note (`<step>.<lane>`) is its loop
 * step's, whatever its lane's small offset; any other note, its start. `pass` is the loop's repeat. A first
 * step's note pulled before the loop's start sounds at its end (the loop wraps it there): it belongs to
 * the next pass's first step.
 */
export function clipMoment(noteId: string, pass: number, start: number, clip?: Pick<ClipProgram, 'loopStart' | 'loopLength' | 'looping'> | null): string {
  const step = noteStep(noteId);
  if (step === null) return `${pass}:t${Math.round(start * 1e6)}`;
  return `${wrapsToNextPass(noteId, start, clip) ? pass + 1 : pass}:s${step}`;
}

/** A hit's place, rounded past float noise (a lane's offset taken off its beat lands a hair off), alike on both threads. */
export const placeAt = (beat: number): number => Math.round(beat * 1e6) / 1e6;

const placeCache = new WeakMap<ClipProgram, Map<string, { delta: number; plain: boolean }>>();
/**
 * Each Latent step note's place in its hit (by note id): `delta`, the beats from where the note plays to its
 * hit's place (its step's earliest lane in the pass; the pass boundary for a first step's lane the loop
 * wraps to its end), so every lane of a hit lands on one place, on both threads; `plain`: its step has a lane
 * that is not wrapped (the first pass plays that step). Notes of no step: none.
 */
export function clipPlaces(clip: ClipProgram): ReadonlyMap<string, { delta: number; plain: boolean }> {
  let places = placeCache.get(clip);
  if (places) return places;
  const lanes = clip.notes.flatMap((note) => {
    const step = noteStep(note.id);
    if (step === null) return [];
    const wrapped = wrapsToNextPass(note.id, note.start, clip) !== null;
    // In its hit's pass: a wrapped lane plays a loop before it, its hit's place is the pass's start.
    return [{ id: note.id, step, wrapped, at: wrapped ? note.start - clip.loopLength : note.start, place: wrapped ? clip.loopStart : note.start }];
  });
  const first = new Map<string, number>();
  const plain = new Set<string>();
  for (const lane of lanes) {
    first.set(lane.step, Math.min(first.get(lane.step) ?? Infinity, lane.place));
    if (!lane.wrapped) plain.add(lane.step);
  }
  places = new Map(lanes.map((lane) => [lane.id, { delta: first.get(lane.step)! - lane.at, plain: plain.has(lane.step) }]));
  placeCache.set(clip, places);
  return places;
}

/** A Latent drum note's step (`<step>.<lane>`), or null for any other note: the one parse of a hit's identity. */
export function noteStep(noteId: string): string | null {
  const dot = noteId.indexOf('.');
  return dot > 0 ? noteId.slice(0, dot) : null;
}

/**
 * Beats from a Latent first step's note the loop wrapped to its end on to that step's next pass (the loop's
 * end), or null for any other note.
 */
export function wrapsToNextPass(noteId: string, start: number, clip?: Pick<ClipProgram, 'loopStart' | 'loopLength' | 'looping'> | null): number | null {
  if (!clip?.looping || !(clip.loopLength > 0) || noteStep(noteId) !== '0') return null;
  const end = clip.loopStart + clip.loopLength;
  return start >= clip.loopStart + clip.loopLength / 2 ? end - start : null;
}

/** What a follower clocks on: a drum source's voices (0-based), or every note of a melodic one. */
export type ClockLanes = readonly number[] | 'notes';

/** A Latent Generator's drum note is `<step>.<lane>`: its lane, or -1 for any other note (a melody's, a clip's). */
export function clipLane(noteId: string): number {
  const dot = noteId.indexOf('.');
  const lane = dot > 0 ? Number(noteId.slice(dot + 1)) : NaN;
  return Number.isInteger(lane) ? lane : -1;
}

/** Whether a clip's note counts for these lanes. */
export const clipHitCounts = (noteId: string, lanes: ClockLanes): boolean => lanes === NOTES || lanes.includes(clipLane(noteId));

/** The first beat a clip's hit starts on in [from, to) for these lanes, or null. */
export function clipFirstHit(clip: ClipProgram | null, lanes: ClockLanes, from: number, to: number, skip?: (noteId: string, beat: number) => boolean): number | null {
  if (!clip) return null;
  let first: number | null = null;
  // A beat at a time, so the scan stops near the first hit; `skip`: notes that are no hit here.
  for (let at = from; at < to && first === null; at += 1) {
    for (const event of clipEventsBetween(clip, at, Math.min(to, at + 1))) {
      const beat = at + event.offset;
      if (clipHitCounts(event.note.id, lanes) && (first === null || beat < first) && !skip?.(event.note.id, beat)) first = beat;
    }
  }
  return first;
}

/** A clip's hits (note starts) in beats [from, to) for these lanes, as the clip plays them (`clipEventsBetween`). */
export function clipHitsBetween(clip: ClipProgram | null, lanes: ClockLanes, from: number, to: number): number {
  if (!clip || !(to > from)) return 0;
  let count = 0;
  // In slices of 64 beats, so a scan never holds every note at once. The notes of one hit (a chord, a
  // Latent step's lanes in one pass) count once, at the hit's place (`clipPlaces`): counts on either side of
  // a beat add up.
  const places = clipPlaces(clip);
  for (let at = from; at < to; at += 64) {
    const end = Math.min(to, at + 64);
    const seen = new Set<string>();
    // The clip starts at beat 0: nothing before it plays.
    const scan = Math.max(0, at - STRAY_BEATS);
    for (const event of clipEventsBetween(clip, scan, end + STRAY_BEATS)) {
      if (!clipHitCounts(event.note.id, lanes)) continue;
      const place = placeAt(scan + event.offset + (places.get(event.note.id)?.delta ?? 0));
      if (place < at || place >= end) continue;
      const moment = clipMoment(event.note.id, event.pass, event.note.start, clip);
      if (!seen.has(moment)) {
        seen.add(moment);
        count += 1;
      }
    }
  }
  return count;
}

/** A Step Sequencer that leads: its values, the room's seed and its composed slot (its draws' stream), powered or not. */
export interface StepsLead {
  values: ParamValues;
  seed: number;
  slot: number;
  bypass: boolean;
}

/** A Step Sequencer's step, in beats: its Rate's note value, a bar's from the meter. */
export function stepsStepBeats(values: ParamValues, bar: { n: number; d: number }): number {
  const value = noteValueAt(values.rate);
  return value.bars ? (value.bars * bar.n) / bar.d : value.n / value.d;
}

/**
 * The beats a leading Step Sequencer's notes start on in [from, to): each step that plays (`stepEvent`),
 * at its start, the odd ones late by its Swing. Its own Rate only: a clocked Step Sequencer never leads.
 */
export function stepsHitBeats(lead: StepsLead, bar: { n: number; d: number }, from: number, to: number): number[] {
  const out: number[] = [];
  stepsHitScan(lead, bar, from, to, (at) => { out.push(at); });
  return out;
}

/** The first beat a leading Step Sequencer's note starts on in [from, to), or null: the scan stops there. */
export function stepsFirstHit(lead: StepsLead, bar: { n: number; d: number }, from: number, to: number): number | null {
  let first: number | null = null;
  stepsHitScan(lead, bar, from, to, (at) => { first = at; return true; });
  return first;
}

/** A Step Sequencer that follows a clock: its values, and its draws' room and slot. */
export interface StepsWalk {
  values: ParamValues;
  seed: number;
  slot: number;
}

const WALK_KEYS = ['length', 'start', 'direction', 'euclid', 'euclidHits', 'euclidRotate'];
const ON_KEYS = Array.from({ length: STEP_COUNT }, (_, i) => patternKey('on', i));
/** A value that moves which steps a following Step Sequencer plays on. */
export const walksOn = (key: string): boolean => WALK_KEYS.includes(key) || ON_KEYS.includes(key);
/** What a following Step Sequencer walks, as a key: the same key, the same steps. */
export const walkKey = (values: ParamValues): string => [...WALK_KEYS, ...ON_KEYS].map((key) => values[key] ?? '').join('|');

/**
 * Hit n's step for a following Step Sequencer: its n-th step that is on (its On row, or Euclid, as its
 * Direction walks it), rests skipped, so every hit plays a note. Null: no step is on. Chance still
 * draws on the step.
 */
export function onSteps(walk: StepsWalk): (n: number) => number | null {
  const { values } = walk;
  const context = { room: walk.seed, slot: walk.slot };
  const length = laneLength(values, 'pitch');
  const isOn = (s: number) => stepIsOn(values, s, context);
  if (values.direction !== 'random') {
    // Forward, backward and ping-pong come back to the same step after a period.
    const period = values.direction === 'pingpong' && length > 1 ? 2 * length - 2 : length;
    const cycle: number[] = [];
    for (let s = 0; s < period; s += 1) if (isOn(s)) cycle.push(s);
    if (!cycle.length) return () => null;
    return (n) => {
      const k = Math.max(0, Math.round(n));
      return Math.floor(k / cycle.length) * period + cycle[k % cycle.length];
    };
  }
  // Random draws a position a step: not periodic, scanned on as far as asked, once any position is on.
  const forward = { ...values, direction: 'forward' };
  if (!Array.from({ length }, (_, p) => stepIsOn(forward, p, context)).some(Boolean)) return () => null;
  const found: number[] = [];
  let next = 0;
  return (n) => {
    const k = Math.max(0, Math.round(n));
    for (; found.length <= k; next += 1) if (isOn(next)) found.push(next);
    return found[k];
  };
}

/** Each note start in [from, to), in order, until `visit` returns true. */
function stepsHitScan(lead: StepsLead, bar: { n: number; d: number }, from: number, to: number, visit: (at: number) => boolean | void): void {
  if (lead.bypass || !(to > from)) return;
  const step = stepsStepBeats(lead.values, bar);
  const late = (Math.max(0, Math.min(100, Number(lead.values.swing) || 0)) / 100) * 0.5 * step;
  const context = { room: lead.seed, slot: lead.slot };
  for (let s = Math.max(0, Math.floor((from - late) / step)); s * step < to; s += 1) {
    const at = s * step + (s % 2 === 1 ? late : 0);
    if (at >= from && at < to && stepEvent(lead.values, s, context).plays && visit(at)) return;
  }
}
