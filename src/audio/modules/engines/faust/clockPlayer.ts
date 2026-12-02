/**
 * The Clock on the audio thread: a follower's steps from another dimension's hits, inside the note
 * layer of the follower's head (`noteVoicesProcessor.ts`).
 *
 * The source's notes are made in its own unit; nothing crosses between dimensions. Its data comes here
 * too, and the follower's unit runs the source's own player on it, silent: a Drum Sequencer's
 * `DrumPlayer` (its latched mutes and strip anchors are player state, so bare strikes would disagree
 * with it), a clip's or a Latent loop's `ClipPlayer`, a Step Sequencer's steps (`stepsHitBeats`). Each
 * note it starts on the lanes the follower clocks on is a hit, and on its frame the follower's slot
 * gets (`ps_time.lib`, the clock group):
 * - the hit count since beat 0 (hit n is its step n; a Step Sequencer's n-th step that is on): counted
 *   on hit by hit, and from the main thread's counts (`anchors`, the hits before a beat) after a seek,
 *   a start or a loop's wrap;
 * - the span, in beats, to the next hit (at most two bars ahead, through the loop; with none that
 *   soon, the follower's own note value);
 * - the hit's beat tick, where its note started;
 * - the hit number, which strikes the step.
 * No clock (or its source gone): the span reads 0 and the slot steps on its note value again.
 *
 * Runs inside the AudioWorkletGlobalScope: it imports only the players and pure arithmetic.
 */
import { DrumPlayer, type DrumsSetup } from './drumPlayer';
import { ClipPlayer, type ClipOp, type ClipProgram, type ClipProgramNote } from './clipPlayer';
import { TransportRuns, beatsAt, runFrame, runningLoop, type TransportMessage } from './musicalTime';
import type { DrumPattern, ParamValues } from '../../../../rack/types';
import { SPAN_BARS, clipPlaces, noteStep, placeAt, clipFirstHit, clipHitCounts, clipHitsBetween, onSteps, stepsFirstHit, stepsHitBeats, type ClockLanes, type StepsLead, type StepsWalk } from '../../../notes/clock';

export const CLOCK_MESSAGE_TYPE = 'ps-clock';

/**
 * The clock of the head's Latent Generator (no FAUST slot of its own): its writes strike the loop's next
 * onset instead of controls (`loopOnset`).
 */
export const LATENT_CLOCK_SLOT = -1;

/** The longest a clocked Latent note sounds, in beats. */
const LOOP_NOTE_BEATS = 2;

const onsetCache = new WeakMap<ClipProgram, ClipProgramNote[][]>();

/**
 * A clip note's hit as it plays here: a Latent drum note (`<step>.<lane>`) its step's, at its hit's `place`
 * when given (`clipPlaces`: every lane of a hit shares it), else its step alone (a loop's onsets); any other
 * note, its beat.
 */
function liveMoment(noteId: string, beat: number, step = noteStep(noteId), place?: number): string {
  if (step === null) return `t${Math.round(beat * 1e6)}`;
  return place === undefined ? `s${step}` : `s${step}@${Math.round(place * 1e6)}`;
}

/** The hits a clock remembers as counted: far more than one pass of any loop strikes at once. */
const COUNTED_KEPT = 256;
/** A note's onset: a Latent drum note's step (`<step>.<lane>`, its lanes' small offsets one onset), else its start. */
const onsetKey = (note: ClipProgramNote): string => liveMoment(note.id, note.start);

/**
 * A loop's onsets in order, each with the notes that start on it (rests and holds are no onset); a
 * voices model's clip counts on its shared `grid` instead (a step with nothing here strikes nothing).
 */
function onsetsOf(clip: ClipProgram): ClipProgramNote[][] {
  let onsets = onsetCache.get(clip);
  if (!onsets && clip.grid) {
    // A grid clip's notes all carry their step (`<step>.…` ids): keyed by it, as onsetKey reads it.
    const byStep = new Map<string, ClipProgramNote[]>();
    for (const note of clip.notes) {
      const key = onsetKey(note);
      const at = byStep.get(key);
      if (at) at.push(note);
      else byStep.set(key, [note]);
    }
    onsets = clip.grid.map((step) => byStep.get(`s${step}`) ?? []);
    onsetCache.set(clip, onsets);
  }
  if (!onsets) {
    onsets = [];
    let key = '';
    // A step's notes are one onset wherever they land: a first step's note the loop wrapped to its end
    // joins that step's onset.
    const steps = new Map<string, ClipProgramNote[]>();
    for (const note of clip.notes) {
      const last = onsets[onsets.length - 1];
      const own = onsetKey(note);
      const step = own.startsWith('s') ? steps.get(own) : undefined;
      if (step) step.push(note);
      else if (last && own === key) last.push(note);
      else {
        const onset = [note];
        onsets.push(onset);
        if (own.startsWith('s')) steps.set(own, onset);
      }
      key = own;
    }
    onsetCache.set(clip, onsets);
  }
  return onsets;
}

/**
 * A clocked Latent Generator's notes for one hit: hit n plays the loop's onset n mod N (every note on
 * it), from the hit's frame, for the span to the next hit, at most two beats; velocities the loop's.
 */
export function loopOnset(clip: ClipProgram | null, write: ClockWrite, framesPerBeat: number, id: string): ClipOp[] {
  const onsets = clip ? onsetsOf(clip) : [];
  if (!onsets.length || !(write.span > 0) || !(framesPerBeat > 0)) return [];
  const notes = onsets[((write.count % onsets.length) + onsets.length) % onsets.length];
  const frames = Math.max(1, Math.round(Math.min(write.span, LOOP_NOTE_BEATS) * framesPerBeat));
  return notes.flatMap((note, i) => {
    const key = `${id}.${i}`;
    return [
      { op: 'on' as const, frame: write.frame, id: key, pitch: note.pitch, velocity: note.velocity, beat: write.tick / TICKS },
      { op: 'off' as const, frame: write.frame + frames, id: key },
    ];
  });
}

/** The dimension a follower clocks on, as its player needs it. */
export type ClockLead =
  | { kind: 'drums'; drums: DrumsSetup }
  /** The piano roll's clip, or a Latent Generator's loop (null while it has none). */
  | { kind: 'clip'; clip: ClipProgram | null }
  | { kind: 'steps'; steps: StepsLead };

/** A follower's clock: its source, the lanes it clocks on, and its note value's step. */
export interface ClockSetup {
  lead: ClockLead;
  lanes: ClockLanes;
  /** The follower's own note value, in beats: the span when no hit comes within two bars. */
  fallbackBeats: number;
  /** The source's hits before each of these beats: `[beat, count]`. */
  anchors: ReadonlyArray<readonly [number, number]>;
  /** The transport's epoch they were counted for (none: unknown). */
  anchorsEpoch?: number;
  /**
   * The follower's own line its figure starts again on (the Arpeggiator's Restart), in beats; 0 none.
   * Each hit then carries the count of the line's first hit (`origin`), worked from the position, so a
   * seek or a late joiner lands on the same place in the figure.
   */
  windowBeats: number;
  /** A following Step Sequencer: hit n plays its n-th step that is on (`onSteps`). */
  walk?: StepsWalk | null;
  /**
   * Play on hits: the follower keeps its own note value (`fallbackBeats`), and each step of its own
   * strikes only when a hit lands inside it; the count is its own step number.
   */
  gate?: boolean;
}

/** What a unit sends about the clock of the note module at `slot` (its index in the head). */
export type ClockMessage =
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; clock: ClockSetup | null }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; values: ParamValues }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; pattern: DrumPattern }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; bypass: boolean }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; clip: ClipProgram | null }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; windowBeats: number }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; walk: StepsWalk | null }
  | { type: typeof CLOCK_MESSAGE_TYPE; slot: number; anchors: ReadonlyArray<readonly [number, number]>; anchorsEpoch?: number; fallbackBeats?: number };

/**
 * Each clocked slot's last hit in a block, for the screens (display only): `[slot, count, beat, span]`,
 * span 0 when the clock went off. Posted only for a block that had a hit or a change.
 */
export const CLOCK_READING_TYPE = 'ps-clock-reading';
export interface ClockReadingMessage { type: typeof CLOCK_READING_TYPE; slots: Array<[slot: number, count: number, beat: number, span: number]> }

/** One hit's values for a slot's clock controls, due on `frame`; `span` 0 turns the clock off. */
export interface ClockWrite {
  frame: number;
  slot: number;
  hit: number;
  count: number;
  span: number;
  tick: number;
  /** The count of the first hit on the follower's current line (`windowBeats`); 0 without one. */
  origin: number;
  /** Only marks the slot clocked, where the transport stands (no hit yet, nothing strikes). */
  prime?: boolean;
  /** Play on hits: 1, the hits only gate the slot's own steps; 0 when they step it. */
  gated: number;
}

/** `ps_notes.lib`: a beat is 24 ticks, and the tick count wraps where the beat index does. */
const TICKS = 24;
const BEAT_TICKS = 15482880;
/** The furthest the audio thread counts hits from a count the main thread sent: two bars of 4/4. */
const CATCH_UP_BEATS = 8;
/** A beat's tick count, wrapped where the beat index does. */
const tickOf = (beat: number): number => ((Math.round(beat * TICKS) % BEAT_TICKS) + BEAT_TICKS) % BEAT_TICKS;
/** The hit number wraps here (`ps_time.lib`, `clockHit`). */
const HIT_WRAP = 1048576;

/** The clock controls' roles in `ps_time.lib`. */
export const CLOCK_ROLES = ['clockHit', 'clockCount', 'clockSpan', 'clockTick', 'clockOrigin', 'clockGated'] as const;
export type ClockRole = (typeof CLOCK_ROLES)[number];

interface UiItem { address?: string; meta?: Array<Record<string, string>>; items?: UiItem[] }
const SLOT_GROUP = /\/s(\d+)\//;

/** Each slot's clock controls, by role: only the modules that read a clock have them. */
export function clockAddresses(ui: readonly UiItem[] | undefined): Map<number, Partial<Record<ClockRole, string>>> {
  const slots = new Map<number, Partial<Record<ClockRole, string>>>();
  const walk = (items: readonly UiItem[]) => items.forEach((item) => {
    if (item.items) walk(item.items);
    const role = item.address ? item.meta?.find((entry) => 'ps_time' in entry)?.ps_time : undefined;
    if (!role || !(CLOCK_ROLES as readonly string[]).includes(role)) return;
    const slot = Number(SLOT_GROUP.exec(item.address!)?.[1] ?? 0);
    slots.set(slot, { ...slots.get(slot), [role]: item.address });
  });
  walk(ui ?? []);
  return slots;
}

/**
 * A hit: its frame, the beat it struck on, where it counts (`pos`, beats: a drum step's place on the grid,
 * else its beat), whether it sounds (a muted voice's hit counts, silent), its moment (the notes of one hit
 * share it, however far apart they land), and a drum hit's step.
 */
/** `line`: the beat its line is read from when not its place (a place past the transport loop's end it never plays at). */
interface Hit { frame: number; beat: number; pos: number; sounds: boolean; moment: string; step?: number; clipStep?: string; delta?: number; nextPass?: boolean; line?: number }

/** A source's player, silent: the hits on the follower's lanes, counted and looked ahead in beats. */
interface Hits {
  /** It plays: powered, with something to play. */
  readonly active: boolean;
  readonly transport: TransportMessage | null;
  receive(message: TransportMessage): void;
  block(start: number, length: number, sampleRate: number): Hit[];
  /** The transport loop's pass a note of the last block played, and the epoch it played in, as the player cut its runs. */
  passAt(frame: number, beat?: number): { epoch: number; pass: number };
  /** The hits in beats [from, to), as the main thread counts them. */
  between(from: number, to: number): number;
  /** A hit that sounds lands in beats [from, to), as the source plays now (its mutes, its beat). */
  sounding(from: number, to: number): boolean;
  /** Beats from `at` to the next hit, at most `reach` ahead (through the transport's loop), or null; `own`: the hit at `at`, whose own notes (its step's lanes at its place) are not the next. */
  next(at: number, reach: number, own?: Hit): number | null;

  update(message: ClockMessage, frame: number): void;
}

/** A step position on the grid, past float noise. */
const onGrid = (steps: number): boolean => Math.abs(steps - Math.round(steps)) < 1e-6;

/** The transport's loop holds whole passes of the clip's own loop: it starts and ends on its passes' boundaries. */
function wholePasses(loop: { start: number; end: number }, clip: ClipProgram): boolean {
  if (!clip.looping || !(clip.loopLength > 0)) return false;
  const off = (beat: number) => {
    const r = (((beat - clip.loopStart) % clip.loopLength) + clip.loopLength) % clip.loopLength;
    return Math.min(r, clip.loopLength - r);
  };
  return off(loop.start) < 1e-6 && off(loop.end) < 1e-6;
}

/**
 * Beats from `at` to the first hit after it, within `reach`, through the loop: `first(from, to)` finds the
 * first hit in a straight run [from, to).
 */
function nextThroughLoop(m: TransportMessage | null, at: number, reach: number, first: (from: number, to: number, ahead: (beat: number) => number) => number | null): number | null {
  const after = at + 1e-6;
  const loop = runningLoop(m);
  if (!loop || at >= loop.end) {
    const found = first(after, at + reach, (beat) => beat - at);
    return found === null ? null : found - at;
  }
  const tail = Math.min(reach, loop.end - at);
  const before = first(after, at + tail, (beat) => beat - at);
  if (before !== null) return before - at;
  // Past the loop's end the beat comes back to its start (`ahead`: beats from `at` to a beat there).
  const length = loop.end - loop.start;
  for (let gone = tail; gone < reach; gone += length) {
    const found = first(loop.start, loop.start + Math.min(length, reach - gone), (beat) => gone + beat - loop.start);
    if (found !== null) return gone + found - loop.start;
  }
  return null;
}

/** A Drum Sequencer: its own player; its steps are sixteenths. */
class DrumHits implements Hits {
  private readonly player = new DrumPlayer();
  private readonly voices: ReadonlySet<number>;

  constructor(drums: DrumsSetup, lanes: ClockLanes, transport: TransportMessage | null, frame: number) {
    if (transport) this.player.receive(transport);
    this.voices = new Set(lanes === 'notes' ? [] : lanes);
    this.player.countFor = this.voices;
    this.player.setDrums(drums, frame);
  }

  get active() { return this.player.active; }
  get transport() { return this.player.transport; }
  receive(message: TransportMessage) { this.player.receive(message); }
  passAt(frame: number, beat?: number) { return this.player.passAt(frame, beat); }

  block(start: number, length: number, sampleRate: number): Hit[] {
    // Voices striking on one step are one hit, at its first strike, counted at the step's place; it sounds
    // if any of its voices does as the run played it (its later strikes may fall in the next block).
    const hits = new Map<number, Hit>();
    const strikes = this.player.block(start, length, sampleRate).strikes;
    // A strike of a step whose place is at the transport loop's end or past it, pulled early before the wrap,
    // is the next pass's strike on the loop's start step when that one, pulled before the start, never
    // plays after the wrap (the loop's ends on the step grid): one hit with that step's strikes after the
    // wrap. Else (that strike plays after the wrap too) it counts where it plays.
    const loop = runningLoop(this.transport);
    const grid = loop && onGrid(loop.start * 4) && onGrid(loop.end * 4) ? { start: Math.round(loop.start * 4), end: Math.round(loop.end * 4) } : null;
    let folding: Map<string, boolean> | null = null;
    for (const strike of strikes) {
      const target = grid ? grid.start + (strike.step - grid.end) : 0;
      let folds = false;
      if (grid && strike.step >= grid.end) {
        folding ??= new Map();
        const key = `${strike.step}:${strike.voice}`;
        folds = folding.get(key) ?? this.player.pulledBefore(target, strike.voice, grid.start);
        folding.set(key, folds);
      }
      const step = folds ? target : strike.step;
      if (hits.has(step)) continue;
      hits.set(step, { frame: strike.frame, beat: strike.at / 4, pos: step / 4, sounds: strike.sounds, moment: `d${step}`, step: strike.step, nextPass: folds });
    }
    return [...hits.values()].sort((a, b) => a.frame - b.frame);
  }

  between(from: number, to: number) {
    return to > from ? this.player.hitsBetween(from * 4, to * 4, this.voices) : 0;
  }

  sounding(from: number, to: number) {
    return this.player.soundsBetween(from * 4, to * 4, this.voices);
  }

  next(at: number, reach: number, own?: Hit) {
    const found = this.player.nextStrike(at * 4, this.voices, reach * 4, own?.step, own?.nextPass ? Math.round(own.pos * 4) : undefined);
    return found ? found.ahead / 4 : null;
  }

  update(message: ClockMessage, frame: number) {
    if ('values' in message) this.player.setValues(message.values);
    else if ('pattern' in message) this.player.setPattern(message.pattern);
    else if ('bypass' in message) this.player.setBypass(message.bypass, frame);
  }
}

/** A clip or a Latent loop: its own player; a Latent drum note's id names its lane. */
class ClipHits implements Hits {
  private readonly player = new ClipPlayer();

  constructor(clip: ClipProgram | null, private readonly lanes: ClockLanes, transport: TransportMessage | null, frame: number) {
    if (transport) this.player.receive(transport);
    this.setClip(clip, frame);
  }

  /** The clip in force: the player's own. */
  private get clip(): ClipProgram | null {
    return this.player.current;
  }

  private setClip(clip: ClipProgram | null, frame: number) {
    this.player.setClip(clip, frame);
  }

  get active() { return !!this.clip; }
  get transport() { return this.player.transport; }
  receive(message: TransportMessage) { this.player.receive(message); }
  passAt(frame: number, beat?: number) { return this.player.passAt(frame, beat); }

  block(start: number, length: number, sampleRate: number): Hit[] {
    const hits = new Map<string, Hit>();
    // `<source>:<note id>:<pass>:<n>`: the note's own id. The notes of one hit (a Latent
    // step's lanes, by the id's step; else one start) count once, at the first.
    const loop = runningLoop(this.transport);
    const clip = this.clip;
    const places = clip ? clipPlaces(clip) : null;
    for (const op of this.player.block(start, length, sampleRate)) {
      if (op.op !== 'on') continue;
      const [, noteId = ''] = op.id.split(':');
      if (!clipHitCounts(noteId, this.lanes)) continue;
      const step = noteStep(noteId);
      // A Latent step's lanes all count at its hit's place, as the main thread counts it (`clipPlaces`). A
      // place past the transport loop's end folds to its start only where the loop holds whole clip passes
      // and that step plays in a first pass too; else it stays past the end, where the main thread places it,
      // so a late last step played after it still counts before it.
      const place = step === null ? null : places?.get(noteId) ?? null;
      const unfolded = placeAt(op.beat + (place?.delta ?? 0));
      const past = !!loop && unfolded >= loop.end - 1e-9;
      const folded = past && !!place?.plain && !!clip && wholePasses(loop!, clip);
      const pos = folded ? placeAt(loop!.start + (unfolded - loop!.end)) : unfolded;
      // The hit is named by its place (the folded one when it folds, so the lanes after the wrap join it; else
      // the unfolded one, so its wrapped lanes stay one hit wherever each plays).
      const moment = liveMoment(noteId, op.beat, step, pos);
      if (!hits.has(moment)) hits.set(moment, { frame: op.frame, beat: op.beat, pos, sounds: true, moment, clipStep: step ?? undefined, delta: place?.delta ?? 0, nextPass: folded, line: past && !folded ? op.beat : undefined });
    }
    return [...hits.values()].sort((a, b) => a.frame - b.frame);
  }

  between(from: number, to: number) { return clipHitsBetween(this.clip, this.lanes, from, to); }

  sounding(from: number, to: number) { return this.between(from, to) > 0; }

  next(at: number, reach: number, own?: Hit) {
    const clip = this.clip;
    if (!clip) return null;
    // The hit's own other notes (its step's lanes at its place) are not the next hit.
    const step = own?.clipStep;
    const places = clipPlaces(clip);
    const ownDelta = own?.delta ?? 0;
    return nextThroughLoop(this.transport, at, reach, (from, to, ahead) =>
      clipFirstHit(clip, this.lanes, from, to, step === undefined ? undefined
        : (noteId, beat) => noteStep(noteId) === step && Math.abs(ahead(beat) + (places.get(noteId)?.delta ?? 0) - ownDelta) < 1e-6));
  }

  update(message: ClockMessage, frame: number) {
    if ('clip' in message) this.setClip(message.clip, frame);
  }
}

/** A Step Sequencer: its steps that play, at their swung starts (`stepsHitBeats`); every note is a hit. */
class StepsHits implements Hits {
  private readonly runs = new TransportRuns();

  constructor(private lead: StepsLead, transport: TransportMessage | null) {
    if (transport) this.runs.receive(transport);
  }

  get active() { return !this.lead.bypass; }
  get transport() { return this.runs.transport; }
  receive(message: TransportMessage) { this.runs.receive(message); }
  passAt(frame: number, beat?: number) { return this.runs.passAt(frame, beat); }

  block(start: number, length: number, sampleRate: number): Hit[] {
    const hits: Hit[] = [];
    this.runs.block(start, length, sampleRate, (m, a, b, beatA, beatB) => {
      const framesPerBeat = sampleRate / m.beatsPerSec;
      for (const beat of stepsHitBeats(this.lead, m.bar, beatA, beatB)) hits.push({ frame: runFrame(a, b, beat - beatA, framesPerBeat), beat, pos: beat, sounds: true, moment: `t${Math.round(beat * 1e6)}` });
    });
    return hits;
  }

  between(from: number, to: number) {
    return stepsHitBeats(this.lead, this.transport?.bar ?? { n: 4, d: 1 }, Math.max(0, from), to).length;
  }

  sounding(from: number, to: number) { return this.between(from, to) > 0; }

  next(at: number, reach: number) {
    const bar = this.transport?.bar ?? { n: 4, d: 1 };
    return nextThroughLoop(this.transport, at, reach, (from, to) => stepsFirstHit(this.lead, bar, from, to));
  }

  update(message: ClockMessage) {
    if ('values' in message) this.lead = { ...this.lead, values: { ...this.lead.values, ...message.values } };
    else if ('bypass' in message) this.lead = { ...this.lead, bypass: message.bypass };
  }
}

function hitsOf(setup: ClockSetup, transport: TransportMessage | null, frame: number): Hits {
  const { lead, lanes } = setup;
  if (lead.kind === 'drums') return new DrumHits(lead.drums, lanes, transport, frame);
  if (lead.kind === 'clip') return new ClipHits(lead.clip, lanes, transport, frame);
  return new StepsHits(lead.steps, transport);
}

/** One follower's clock. */
class SlotClock {
  readonly hits: Hits;
  fallbackBeats: number;
  windowBeats: number;
  /** The main thread's counts: the hits before each beat, sorted by beat. */
  anchors: Array<readonly [number, number]>;
  /** The transport's epoch they were counted for; null: none known when they were made (stale for any). */
  anchorsEpoch: number | null;
  /** The last hit: where it counts (`at`), its count, and the transport's epoch then. Null: count afresh. */
  last: { at: number; count: number; epoch: number } | null = null;
  /** The hits counted lately (`<epoch>:<loop wraps>:<moment>`): a hit's notes count once, however far apart. */
  readonly counted = new Set<string>();

  /** Its controls were told it is clocked (a priming write) since it was set or its source came back. */
  primed = false;
  /** The hit number, carried over from the slot's clock before (the step strikes only when it changes). */
  number: number;
  /** The source is off (bypassed, nothing to play): the slot steps on its note value until it plays again. */
  off = false;
  /** A following Step Sequencer's step for hit n (null: none on); null for any other follower. */
  walk: ((n: number) => number | null) | null;
  /** Play on hits: the follower's own steps, on their own transport runs; null when it steps on hits. */
  readonly grid: TransportRuns | null;
  /** The last own step it struck, and the transport's epoch then: a step on a block's edge strikes once. */
  lastStep: { k: number; epoch: number } | null = null;

  constructor(setup: ClockSetup, transport: TransportMessage | null, frame: number, number: number) {
    this.hits = hitsOf(setup, transport, frame);
    this.number = number;
    this.fallbackBeats = setup.fallbackBeats;
    this.windowBeats = setup.windowBeats;
    this.anchors = [...setup.anchors].sort((a, b) => a[0] - b[0]);
    this.anchorsEpoch = setup.anchorsEpoch ?? null;
    this.walk = setup.walk ? onSteps(setup.walk) : null;
    this.grid = setup.gate ? new TransportRuns() : null;
    if (this.grid && transport) this.grid.receive(transport);
  }

  /** Play on hits: a hit that sounds lands inside the own step from `beat`. */
  meets(beat: number): boolean {
    return this.hits.sounding(beat, beat + this.fallbackBeats);
  }

  /**
   * The source's data changed: count afresh, from the last hit (the hits before it stand) until the
   * main thread's new counts come, so the catch-up never scans far on this thread.
   */
  changed(): void {
    const last = this.last;
    if (last) this.anchors = [...this.anchors.filter(([beat]) => beat !== last.at), [last.at, last.count] as const].sort((a, b) => a[0] - b[0]);
    this.last = null;
  }

  /**
   * The hits before beat `at`: from the nearest count the main thread sent, plus or minus the hits
   * between. Null when those counts were made for another transport epoch than `epoch`, or before any
   * (a jump whose new counts are on their way: the main thread recounts on every one), and lie further than
   * `CATCH_UP_BEATS` away: that scan is the main thread's work, so the slot waits for them.
   */
  countBefore(at: number, epoch: number): number | null {
    let best: readonly [number, number] = [0, 0];
    for (const anchor of this.anchors) if (Math.abs(anchor[0] - at) < Math.abs(best[0] - at)) best = anchor;
    const [beat, count] = best;
    if (epoch !== this.anchorsEpoch && Math.abs(at - beat) > CATCH_UP_BEATS) return null;
    return beat <= at ? count + this.hits.between(beat, at) : count - this.hits.between(at, beat);
  }
}

export class ClockPlayer {
  private readonly slots = new Map<number, SlotClock>();
  /** Each slot's last hit number, kept when its clock is set again or goes. */
  private readonly hitNumbers = new Map<number, number>();
  private transport: TransportMessage | null = null;
  /** Slots whose clock went off since the last block: their span reads 0 from its start. */
  private stopped: number[] = [];

  get active(): boolean {
    return this.slots.size > 0 || this.stopped.length > 0;
  }

  /** The slot steps on its clock now: one set, its source playing (not Play on hits). */
  isOn(slot: number): boolean {
    const clock = this.slots.get(slot);
    return !!clock && !clock.grid && !clock.off && clock.hits.active;
  }

  /** The slot plays on hits now: its own steps, each only where a hit lands inside it. */
  gated(slot: number): boolean {
    const clock = this.slots.get(slot);
    return !!clock?.grid && !clock.off && clock.hits.active;
  }

  /** Play on hits: a hit lands inside the slot's own step from `beat` (true while it doesn't gate). */
  meets(slot: number, beat: number): boolean {
    const clock = this.slots.get(slot);
    return !clock?.grid || clock.off || !clock.hits.active || clock.meets(beat);
  }

  receiveTransport(message: TransportMessage): void {
    this.transport = message;
    this.slots.forEach((clock) => {
      clock.hits.receive(message);
      clock.grid?.receive(message);
    });
  }

  receive(message: ClockMessage, frame: number): void {
    const clock = this.slots.get(message.slot);
    if ('clock' in message) {
      if (clock) this.hitNumbers.set(message.slot, clock.number);
      if (message.clock) {
        this.slots.set(message.slot, new SlotClock(message.clock, this.transport, frame, this.hitNumbers.get(message.slot) ?? 0));
      }
      else if (clock) {
        this.slots.delete(message.slot);
        this.stopped.push(message.slot);
      }
      return;
    }
    if (!clock) return;
    if ('walk' in message) {
      clock.walk = message.walk ? onSteps(message.walk) : null;
      return;
    }
    if ('windowBeats' in message) {
      clock.windowBeats = message.windowBeats;
      return;
    }
    if ('anchors' in message) {
      clock.anchors = [...message.anchors].sort((a, b) => a[0] - b[0]);
      clock.anchorsEpoch = message.anchorsEpoch ?? null;
      if (message.fallbackBeats !== undefined) clock.fallbackBeats = message.fallbackBeats;
      clock.last = null;
      return;
    }
    clock.hits.update(message, frame);
    clock.changed();
  }

  /** The clock writes for block [start, start + length), in frame order. */
  block(start: number, length: number, sampleRate: number): ClockWrite[] {
    const writes: ClockWrite[] = [];
    for (const slot of this.stopped) writes.push({ frame: start, slot, hit: this.hitNumbers.get(slot) ?? 0, count: 0, span: 0, tick: 0, origin: 0, gated: 0 });
    this.stopped = [];
    this.slots.forEach((clock, slot) => {
      const hits = clock.hits.block(start, length, sampleRate);
      // The source off: the follower steps on its note value until it is back.
      if (!clock.hits.active) {
        if (!clock.off) writes.push({ frame: start, slot, hit: clock.number, count: 0, span: 0, tick: 0, origin: 0, gated: 0 });
        clock.off = true;
        clock.primed = false;
        clock.counted.clear();
        clock.last = null;
        return;
      }
      clock.off = false;
      // Playing on hits, clocked from now, not from its first hit: a span written with the hit number
      // unchanged strikes nothing, and its own steps are gated from the start (its count is its own step,
      // so a sounding note keeps its place). Stepping on hits, the first hit switches it (a Latent
      // Generator has no controls).
      if (!clock.primed && clock.grid && slot !== LATENT_CLOCK_SLOT) {
        clock.primed = true;
        writes.push(this.primeWrite(clock, slot, start, sampleRate));
      }
      if (clock.grid) {
        // A Latent Generator's own notes are filtered where they start (`meets`): no writes.
        if (slot !== LATENT_CLOCK_SLOT) writes.push(...this.gridWrites(clock, slot, start, length, sampleRate));
        return;
      }
      const message = clock.hits.transport;
      const epoch = message?.epoch ?? 0;
      const bar = message?.bar ?? { n: 4, d: 1 };
      const reach = SPAN_BARS * (bar.n / bar.d);
      // A hit's notes count once (a block's edge, Human, Swing or Stutter part them): its moment names it
      // (a drum step, a clip hit's place), told apart per pass of the transport's loop, as the player cut its
      // runs (`passAt`: one more at each wrap, whatever the transport messages say).
      for (const hit of hits) {
        const played = clock.hits.passAt(hit.frame, hit.beat);
        const pass = played.pass + (hit.nextPass ? 1 : 0);
        const last = clock.last;
        // A hit folded past the loop's end has its place in the next pass.
        const key = `${played.epoch}:${pass}:${hit.moment}`;
        if (clock.counted.has(key)) continue;
        clock.counted.add(key);
        if (clock.counted.size > COUNTED_KEPT) clock.counted.delete(clock.counted.values().next().value!);
        // On from the last hit while the transport ran on, by the hits placed from it to this one (a late
        // strike crossed by the next step's early one, a wrapped first step counted before a late last step:
        // the order they play in is not the order of their places); afresh after a seek, a start, a wrap or a
        // place before the last.
        const count = last && last.epoch === epoch && hit.pos > last.at ? last.count + clock.hits.between(last.at, hit.pos) : clock.countBefore(hit.pos, epoch);
        // Too far from any count the main thread sent: no hit until its new counts come.
        if (count === null) {
          clock.last = null;
          continue;
        }
        clock.last = { at: hit.pos, count, epoch };
        // A muted voice's hit counts (as the main thread counts), and plays nothing.
        if (!hit.sounds) continue;
        // A following Step Sequencer plays its next step that is on: none on, the hit plays nothing.
        const step = clock.walk ? clock.walk(count) : count;
        if (step === null) continue;
        const ahead = clock.hits.next(hit.beat, reach, hit);
        const span = ahead ?? clock.fallbackBeats;
        const tick = tickOf(hit.beat);
        // The line's first hit: this count less the hits on the line before this one.
        const window = clock.windowBeats;
        const origin = window > 0 ? Math.max(0, count - clock.hits.between(Math.floor((hit.line ?? hit.pos) / window + 1e-9) * window, hit.pos)) : 0;
        clock.number = (clock.number + 1) % HIT_WRAP;
        writes.push({ frame: hit.frame, slot, hit: clock.number, count: step, span: Math.max(1e-6, span), tick, origin, gated: 0 });
      }
    });
    return writes.sort((a, b) => a.frame - b.frame);
  }

  /** The priming write of a slot playing on hits: its own step where the transport stands, its own line's first step. */
  private primeWrite(clock: SlotClock, slot: number, start: number, sampleRate: number): ClockWrite {
    const m = clock.hits.transport;
    const at = m ? beatsAt(m, start, sampleRate) : 0;
    const step = clock.fallbackBeats;
    const window = clock.windowBeats;
    const line = window > 0 ? Math.floor(at / window + 1e-9) * window : 0;
    return {
      frame: start, slot, hit: clock.number, count: Math.max(0, Math.floor(at / step)), span: Math.max(1e-6, step), tick: tickOf(at),
      origin: window > 0 ? Math.ceil(line / step - 1e-9) : 0, prime: true, gated: 1,
    };
  }


  /** Play on hits: each own step starting in the block that a hit lands inside strikes, as step k. */
  private gridWrites(clock: SlotClock, slot: number, start: number, length: number, sampleRate: number): ClockWrite[] {
    const writes: ClockWrite[] = [];
    const step = clock.fallbackBeats;
    if (!(step > 0)) return writes;
    clock.grid!.block(start, length, sampleRate, (m, a, b, beatA, beatB) => {
      const framesPerBeat = sampleRate / m.beatsPerSec;
      for (let k = Math.max(0, Math.ceil(beatA / step - 1e-9)); k * step < beatB; k += 1) {
        const at = k * step;
        const last = clock.lastStep;
        if (last && last.k === k && last.epoch === m.epoch) continue;
        clock.lastStep = { k, epoch: m.epoch };
        if (!clock.meets(at)) continue;
        const tick = tickOf(at);
        // The line's first own step, for a figure that starts again on it (the Arpeggiator's Restart).
        const window = clock.windowBeats;
        const origin = window > 0 ? Math.ceil((Math.floor(at / window + 1e-9) * window) / step - 1e-9) : 0;
        clock.number = (clock.number + 1) % HIT_WRAP;
        writes.push({ frame: runFrame(a, b, Math.max(0, at - beatA), framesPerBeat), slot, hit: clock.number, count: k, span: step, tick, origin, gated: 1 });
      }
    });
    return writes;
  }
}
