/**
 * The Drum Sequencer, played on the audio thread: inside the note layer of a notes instrument
 * (`noteVoicesProcessor.ts`), from the transport the anchor layer hears (`musicalTime.ts`), like the
 * piano roll's clip (`clipPlayer.ts`).
 *
 * A generator with a pattern far larger than parameters can carry (32 beats × 32 voices × 128 steps),
 * so it plays here rather than in FAUST: each block it maps the block's beats to steps and strikes
 * the hits that land inside (`drums.ts`), each on its own frame, as notes of source `drums`. They
 * enter the head like keys do, so every MIDI effect after the generator still applies. What strikes
 * is a function of the beat, the pattern, the parameters and the room's seed; only the mutes latch,
 * on the Orbiter's launch grid. Inside the track's own loop (solo only: a shared beat never loops)
 * the beat folds back, so a beat switch latches too: it takes over when the playing run crosses its
 * step (a boundary past the loop's end is the wrap).
 *
 * Runs inside the AudioWorkletGlobalScope: it imports only the transport helpers and the drum
 * arithmetic, which are pure.
 */
import { TransportRuns, beatsAt, runFrame, runningLoop, type TransportMessage, type TransportRun } from './musicalTime';
import {
  drumParams, drumProgram, drumStrikesBetween, nextLaunchStep, playedStep, MAX_VOICES,
  type DrumParams, type DrumProgram,
} from '../../midi-effects/drumSequencer/v1/drums';
import type { DrumPattern, ParamValues } from '../../../../rack/types';
import { drumHitsBetween } from '../../../notes/clock';

/** The message a notes unit sends its Drum Sequencer with: the whole of it, a change, or none. */
export const DRUMS_MESSAGE_TYPE = 'ps-drums';
export type DrumsMessage =
  | { type: typeof DRUMS_MESSAGE_TYPE; drums: DrumsSetup | null }
  | { type: typeof DRUMS_MESSAGE_TYPE; values: ParamValues }
  | { type: typeof DRUMS_MESSAGE_TYPE; pattern: DrumPattern }
  | { type: typeof DRUMS_MESSAGE_TYPE; bypass: boolean };

/** What the player needs: the pattern, every parameter, the room's seed and the slot's draw number. */
export interface DrumsSetup {
  pattern: DrumPattern;
  values: ParamValues;
  seed: number;
  slot: number;
  dimension: string;
  bypass: boolean;
}

/** What it reads back, for the screen's playhead and the pads' flash (display only). */
export const DRUMS_READING_TYPE = 'ps-drums-reading';
export interface DrumsReading {
  type: typeof DRUMS_READING_TYPE;
  /** The context frame it is true from. */
  frame: number;
  /** The beat playing (1-based) and its step (−1: stopped). */
  beat: number;
  step: number;
  /** The voices struck in this block, and on which frame each. */
  hits: Array<[voice: number, frame: number]>;
  /** The mutes in force, bit v for voice v (a mute waiting for the launch grid is not in it yet). */
  mutes: number;
}

/** The source drum notes sound from: one release ends them all. */
export const DRUMS_SOURCE = 'drums';

/** What the player asks the note layer to do, on a frame. */
export type DrumOp =
  | { op: 'on'; frame: number; id: string; pitch: number; velocity: number; tune?: number; beat: number }
  | { op: 'off'; frame: number; id: string }
  | { op: 'release'; frame: number };

/**
 * A strike in the block: its voice, frame, step position and step. With `countFor` the pattern's strikes of
 * those voices as the clock counts them (the values alone), each with whether its step sounds for them as
 * the run played it (`sounds`); otherwise the ones played, all sounding.
 */
export interface DrumPlayerStrike { voice: number; frame: number; at: number; step: number; sounds: boolean }

/** A note held live in the head: Roll strikes it again on the grid. */
interface LiveNote {
  pitch: number;
  velocity: number;
  /** Its tune (a Tunings pad), kept apart from the key as it came. */
  tune: number;
}

export class DrumPlayer {
  /** A clock follows these voices: `block` reports every strike of the pattern, each marked by whether its step sounds for them. */
  countFor: ReadonlySet<number> | null = null;
  /** The transport as every note-layer player hears it: its runs, a steer carried on where the one before stopped. */
  private readonly runs = new TransportRuns();
  private setup: DrumsSetup | null = null;
  private params: DrumParams | null = null;
  private program: DrumProgram | null = null;
  /** No strike from a step before this one: a start, a seek or a loop wrap never plays a partial step. */
  private minStep = -Infinity;
  /** The mutes in force, and from which step the parameters' mutes take over (SPEC §3.7). */
  private latched: boolean[] = new Array(MAX_VOICES).fill(false);
  private mutesFrom: number | null = null;
  /**
   * A mute tapped with Shift wrote where it takes hold (`muteAt`), and that step is not behind yet:
   * until it is (or the transport folds back or stops), the anchor decides; after, the launch grid again.
   */
  private muteAnchored = false;
  /** Inside a loop: the beat switch the parameters name has taken over (it crossed its step). */
  private switched = true;
  private switchKey = '';
  /** Where the transport was at the end of the last block, in steps (null: stopped or none). */
  private lastStep: number | null = null;
  private readonly live = new Map<string, LiveNote>();
  private struck = 0;
  /**
   * A strip an axis raised off zero (no anchor came with it): where it rose, in steps, until the
   * strip is back at zero or a hand writes its anchor. Each peer takes the step it is on, so all loop
   * the same slice unless the change reaches them across a slice's edge.
   */
  private raisedAt: [number | null, number | null] = [null, null];
  /** Beat roll switched on with no anchor (a toggle, not the editor's hand): where it went on, likewise. */
  private rollRaisedAt: number | null = null;
  /** The last step and mutes the reading reported. */
  private reported = Number.NaN;
  private reportedMutes = -1;

  get dimension(): string {
    return this.setup?.dimension ?? '';
  }

  get active(): boolean {
    return !!this.setup && !this.setup.bypass;
  }

  /** The whole Drum Sequencer, or none (its notes end). The same slot again keeps what has latched. */
  setDrums(setup: DrumsSetup | null, frame: number): DrumOp[] {
    const had = this.active;
    if (setup && this.setup && setup.slot === this.setup.slot) {
      this.setup.seed = setup.seed;
      this.setup.dimension = setup.dimension;
      if (setup.pattern !== this.setup.pattern) this.setPattern(setup.pattern);
      this.setValues(setup.values, true);
      return this.setBypass(setup.bypass, frame);
    }
    this.setup = setup ? { ...setup } : null;
    this.params = setup ? drumParams(setup.values) : null;
    this.program = setup && this.params ? drumProgram(setup.pattern, this.params.pads) : null;
    // A first setup (a load, a late joiner) takes the mutes and the beat as they are.
    if (this.params) this.latched = this.params.mutes.slice();
    this.mutesFrom = null;
    this.muteAnchored = false;
    this.raisedAt = [null, null];
    this.rollRaisedAt = null;
    this.switched = true;
    this.switchKey = this.params ? `${this.params.beat}@${this.params.beatAt}` : '';
    return had && !this.active ? [{ op: 'release', frame }] : [];
  }

  /** Values written: one gesture's (a key or a few), or the `whole` slot sent anew (nothing was tapped). */
  setValues(values: ParamValues, whole = false): void {
    const setup = this.setup;
    if (!setup) return;
    const before = this.params;
    const anchors = [setup.values.fx1At, setup.values.fx2At];
    const rollAnchor = setup.values.beatRollAt;
    setup.values = { ...setup.values, ...values };
    // The anchor arrives before the mute it is for: it decides (the same step again too, a new tap after
    // a stop or a loop's wrap), and −1 (a plain tap) takes it away. The whole slot sent anew is no tap.
    if (!whole && 'muteAt' in values) this.muteAnchored = Number(values.muteAt) >= 0;
    const params = drumParams(setup.values);
    params.fx.forEach((fx, n) => {
      const was = before?.fx[n].amount ?? 0;
      // A hand on the strip writes its anchor with it: that one holds.
      if (!(fx.amount > 0) || Number(setup.values[`fx${n + 1}At`] ?? 0) !== Number(anchors[n] ?? 0)) this.raisedAt[n] = null;
      else if (!(was > 0)) this.raisedAt[n] = Math.floor(this.lastStep ?? 0);
      const at = this.raisedAt[n];
      if (at !== null) fx.at = at;
    });
    // Beat roll the same: the editor writes where it went on; a toggle does not, so it rolls from here.
    if (!params.beatRoll || Number(setup.values.beatRollAt ?? 0) !== Number(rollAnchor ?? 0)) this.rollRaisedAt = null;
    else if (!before?.beatRoll) this.rollRaisedAt = Math.floor(this.lastStep ?? 0);
    if (this.rollRaisedAt !== null) params.beatRollAt = this.rollRaisedAt;
    this.params = params;
    if (params.pads !== before?.pads) this.program = drumProgram(setup.pattern, params.pads);
    // A new beat switch: stopped, or outside a loop (the anchors decide), it holds at once; inside a
    // loop it waits for its step, unless that step is already behind (a late message) and not the wrap.
    const key = `${params.beat}@${params.beatAt}`;
    if (key !== this.switchKey) {
      this.switchKey = key;
      const loop = this.loopSteps();
      this.switched = this.lastStep === null || !loop || (params.beatAt < this.lastStep && params.beatAt !== loop.start);
    }
    // Only a change of the mutes moves their latch; a mute waiting keeps its boundary for the next one.
    if (before && params.mutes.every((mute, v) => mute === before.mutes[v])) return;
    if (params.mutes.every((mute, v) => mute === this.latched[v])) {
      this.mutesFrom = null;
    } else if (this.lastStep === null) {
      // Stopped, a mute is immediate.
      this.latched = params.mutes.slice();
      this.mutesFrom = null;
    } else {
      // A mute tapped with Shift says where it takes hold (now, or the next bar where there is no grid).
      // Only while its step is not behind: an anchor left behind says nothing of a mute a toggle flips later.
      const own = this.muteAnchored && params.muteAt >= 0 ? params.muteAt : null;
      if (own !== null && own <= this.lastStep) {
        // Its step is here already: in force at once (inside a loop it would else wait for the wrap).
        this.latched = params.mutes.slice();
        this.mutesFrom = null;
      } else if (own !== null || this.mutesFrom === null) {
        // Running, it waits: for its own step, else for the launch grid's next boundary (inside a loop,
        // the wrap past its end). A mute already waiting keeps its boundary for the next one.
        const at = own ?? nextLaunchStep(this.lastStep, this.runs.transport?.launchGridBars ?? 0, this.runs.transport?.bar);
        const loop = this.loopSteps();
        this.mutesFrom = loop && at >= loop.end ? loop.start : at;
      }
    }
  }

  /** The transport's loop in force, in steps, or null. */
  private loopSteps(): { start: number; end: number } | null {
    const loop = runningLoop(this.runs.transport);
    return loop && { start: loop.start * 4, end: loop.end * 4 };
  }

  setPattern(pattern: DrumPattern): void {
    if (!this.setup || !this.params) return;
    this.setup.pattern = pattern;
    this.program = drumProgram(pattern, this.params.pads);
  }

  /** Power off: its notes end, from the next note on nothing strikes. */
  setBypass(bypass: boolean, frame: number): DrumOp[] {
    if (!this.setup) return [];
    const had = this.active;
    this.setup.bypass = bypass;
    return had && bypass ? [{ op: 'release', frame }] : [];
  }

  /** A note played live in the head (a key, a pad): Roll repeats it while it is held. */
  liveOn(id: string, pitch: number, velocity: number, tune = 0): void {
    this.live.set(id, { pitch, velocity, tune });
  }

  liveOff(id: string | null): void {
    if (id === null) this.live.clear();
    else this.live.delete(id);
  }

  receive(message: TransportMessage): void {
    this.runs.receive(message);
  }

  /** The transport the player follows now (null: none yet). */
  get transport(): TransportMessage | null {
    return this.runs.transport;
  }

  /** The pass of the transport's loop a frame of the last block played (`TransportRuns.passAt`). */
  passAt(frame: number, beat?: number): { epoch: number; pass: number } {
    return this.runs.passAt(frame, beat);
  }

  /**
   * The ops for block [start, start + length) in no particular order, what the screen reads, and the
   * strikes in frame order (what a clock follows).
   */
  block(start: number, length: number, sampleRate: number): { ops: DrumOp[]; reading: DrumsReading | null; strikes: DrumPlayerStrike[] } {
    const ops: DrumOp[] = [];
    const hits: Array<[number, number]> = [];
    const strikes: DrumPlayerStrike[] = [];
    this.runs.block(start, length, sampleRate, (m, a, b, beatA, beatB, wrapped) => this.play(m, { a, b, beatA, beatB, wrapped }, sampleRate, ops, hits, strikes), (was, next, frame) => this.adopt(was, next, frame, sampleRate, ops));
    return { ops, reading: this.read(start, sampleRate, hits), strikes };
  }

  /** A stop, a pause or a jump ends every drum note; a start or a jump plays from the next whole step. */
  private adopt(was: TransportMessage | null, message: TransportMessage, frame: number, sampleRate: number, ops: DrumOp[]): void {
    const moved = !was || !was.running || message.epoch !== was.epoch;
    if (was && was.running && (!message.running || message.epoch !== was.epoch)) ops.push({ op: 'release', frame });
    if (!message.running) {
      this.lastStep = null;
      this.muteAnchored = false;
      this.switched = true;
      if (this.params) {
        // Stopped, the mutes in waiting are in force at once.
        this.latched = this.params.mutes.slice();
        this.mutesFrom = null;
      }
    } else if (moved) {
      this.minStep = Math.ceil(beatsAt(message, frame, sampleRate) * 4 - 1e-9);
    }
  }

  /** The run crossing the mutes' boundary hears the new mutes from it; every other run, the latched ones. */
  private crossing = false;
  private muted = (voice: number, s: number): boolean =>
    (this.crossing && s >= this.mutesFrom! ? this.params!.mutes : this.latched)[voice];

  /** The parameters a run plays: inside a loop, the beat switch as it has latched. */
  private runParams(params: DrumParams, stepA: number, stepB: number): DrumParams {
    if (!this.loopSteps()) return params;
    // Switched, the new beat throughout (a wrap below its step included); crossing its step in this
    // run, the anchors decide; else the old beat throughout.
    if (this.switched) return { ...params, beatNow: true };
    if (params.beatAt >= stepA && params.beatAt < stepB) return params;
    return { ...params, beatNow: false };
  }

  /**
   * One run as the transport folds it (`TransportRuns`): one block ends exactly where the next begins, a hit on
   * the seam strikes once; a run that ends on the loop's wrap ends at the loop's end (the step there is its
   * start's, after the wrap), one after it starts on the loop's start.
   */
  private play(m: TransportMessage, run: TransportRun, sampleRate: number, ops: DrumOp[], hits: Array<[number, number]>, struck: DrumPlayerStrike[]): void {
    const framesPerStep = sampleRate / m.beatsPerSec / 4;
    const { a, b } = run;
    const loop = this.loopSteps();
    const stepA = run.beatA * 4;
    const stepB = run.beatB * 4;
    // The loop wrapped: from its start, whole steps only (the tail before the wrap already played).
    if (run.wrapped) this.minStep = Math.ceil(stepA - 1e-9);
    const from = this.mutesFrom;
    // The mutes' boundary is in this run, or (outside a loop) already behind it: a seek jumped it.
    this.crossing = from !== null && ((from >= stepA && from < stepB) || (!loop && from < stepA));
    if (this.active && this.params && this.program && this.setup) {
      const params = this.runParams(this.params, stepA, stepB);
      const strikes = drumStrikesBetween(this.program, params, stepA, stepB, { seed: this.setup.seed, slot: this.setup.slot, muted: this.muted }, this.minStep);
      for (const strike of strikes) {
        const frame = runFrame(a, b, strike.at - stepA, framesPerStep);
        const id = `${DRUMS_SOURCE}:${strike.voice}:${(this.struck++).toString(36)}`;
        ops.push({ op: 'on', frame, id, pitch: strike.key, velocity: strike.velocity / 127, tune: strike.tune, beat: strike.at / 4 });
        ops.push({ op: 'off', frame: frame + Math.max(1, Math.round(strike.length * framesPerStep)), id });
        hits.push([strike.voice, frame]);
        if (!this.countFor) struck.push({ voice: strike.voice, frame, at: strike.at, step: strike.step, sounds: true });
      }
      // The clock counts the pattern as the values say (`hitsBetween`, the main thread's anchors, every
      // peer); a step a latched mute silences still counts, marked silent, judged with the mutes and the
      // beat this run plays (before the run moves them). Inside a loop with a beat switch pending, the
      // count is the values' beat's too (what the old beat plays meanwhile is no hit).
      const voices = this.countFor;
      if (voices) {
        let sounding: Map<number, boolean> | null = null;
        const sounds = (step: number): boolean => {
          sounding ??= new Map();
          let on = sounding.get(step);
          if (on === undefined) {
            on = drumStrikesBetween(this.program!, params, step - 1, step + 2, { seed: this.setup!.seed, slot: this.setup!.slot, muted: this.muted })
              .some((played) => played.step === step && voices.has(played.voice));
            sounding.set(step, on);
          }
          return on;
        };
        for (const strike of drumStrikesBetween(this.program, this.params, stepA, stepB, { seed: this.setup.seed, slot: this.setup.slot }, this.minStep)) {
          if (voices.has(strike.voice)) struck.push({ voice: strike.voice, frame: runFrame(a, b, strike.at - stepA, framesPerStep), at: strike.at, step: strike.step, sounds: sounds(strike.step) });
        }
      }
    }
    this.roll(a, b, stepA, stepB, framesPerStep, ops);
    // A Shift-mute's anchor is spent once its step is behind, or the transport folded back (a loop, a seek).
    if (this.muteAnchored && this.params && (stepB > this.params.muteAt + 1 || (this.lastStep !== null && stepB < this.lastStep))) this.muteAnchored = false;
    this.lastStep = stepB;
    // Crossed: the new mutes are the ones in force; a loop's beat switch has taken over.
    if (this.crossing && this.params) {
      this.latched = this.params.mutes.slice();
      this.mutesFrom = null;
      this.crossing = false;
    }
    if (!this.switched && this.params && this.params.beatAt >= stepA && this.params.beatAt < stepB) this.switched = true;
  }

  /**
   * How many strikes of `voices` land in [from, to) (a clock's catch-up after a seek), counted as the
   * main thread counts its anchors (`drumHitsBefore`): from the values alone, so the two counts agree.
   * The latched mutes and a loop's beat switch move what plays, never the count.
   */
  hitsBetween(from: number, to: number, voices: ReadonlySet<number>): number {
    if (!this.active || !this.params || !this.program || !this.setup) return 0;
    return drumHitsBetween({ program: this.program, params: this.params, context: { seed: this.setup.seed, slot: this.setup.slot }, voices }, from, to);
  }

  /**
   * The step position of the first strike of `voices` after `at`, at most `steps` ahead, through the
   * transport's loop (past its end, from its start); null when none strikes that soon. As it plays
   * now: its values, its latched mutes and its beat switch. `ownStep`: the step struck at `at`, whose later notes are
 * no next strike; `ownAfterWrap`: the step that hit was folded onto past the loop's wrap, whose strikes there are
 * its own too.
   */
  nextStrike(at: number, voices: ReadonlySet<number>, steps: number, ownStep?: number, ownAfterWrap?: number): { at: number; ahead: number } | null {
    if (!this.active || !this.params || !this.program || !this.setup) return null;
    const loop = this.loopSteps();
    const context = { seed: this.setup.seed, slot: this.setup.slot, muted: (voice: number) => this.latched[voice] };
    const first = (from: number, to: number) => {
      if (!(to > from)) return null;
      const params = this.runParams(this.params!, from, to);
      // A later note of the step struck at `at` (`ownStep`: another voice Human moved, a Stutter repeat) is the same hit.
      return drumStrikesBetween(this.program!, params, from, to, context).find((strike) => strike.at > at + 1e-9 && strike.step !== ownStep && voices.has(strike.voice)) ?? null;
    };
    if (!loop || at >= loop.end) {
      const found = first(at, at + steps);
      return found ? { at: found.at, ahead: found.at - at } : null;
    }
    const tail = Math.min(steps, loop.end - at);
    const before = first(at, at + tail);
    if (before) return { at: before.at, ahead: before.at - at };
    // Past the loop's end the beat comes back to its start.
    const length = loop.end - loop.start;
    for (let gone = tail; gone < steps; gone += length) {
      const from = loop.start;
      const to = loop.start + Math.min(length, steps - gone);
      const params = this.runParams(this.params, from, to);
      // In the first pass after the wrap, the strikes of the step the hit at `at` was folded onto are its own.
      const found = drumStrikesBetween(this.program, params, from, to, context).find((strike) => strike.at >= from && voices.has(strike.voice) && !(gone === tail && strike.step === ownAfterWrap));
      if (found) return { at: found.at, ahead: gone + found.at - from };
    }
    return null;
  }

  /**
   * `voice`'s strike on step `target` lands before `before` (a step position: the transport loop's start), so
   * after the loop wraps it never plays there: its strike past the loop's end (pulled early, before the wrap)
   * stands in for it. As the values say.
   */
  pulledBefore(target: number, voice: number, before: number): boolean {
    if (!this.params || !this.program || !this.setup) return false;
    const context = { seed: this.setup.seed, slot: this.setup.slot };
    return drumStrikesBetween(this.program, this.params, target - 1, target + 2, context)
      .some((strike) => strike.step === target && strike.voice === voice && strike.at < before - 1e-9);
  }

  /** A strike of `voices` that sounds (its latched mutes, its beat switch) lands in step positions [from, to). */
  soundsBetween(from: number, to: number, voices: ReadonlySet<number>): boolean {
    if (!(to > from)) return false;
    const found = this.nextStrike(from - 1e-6, voices, to - from + 1e-6);
    return !!found && found.at < to - 1e-9;
  }

  /** Roll: every note held live strikes again on each tick of the roll rate, from beat 0 (SPEC §4.2). */
  private roll(a: number, b: number, stepA: number, stepB: number, framesPerStep: number, ops: DrumOp[]): void {
    const params = this.params;
    if (!params?.roll || !this.live.size || !this.active) return;
    const every = params.rollSteps;
    for (let k = Math.ceil(stepA / every - 1e-9); k * every < stepB; k += 1) {
      const at = k * every;
      if (at < stepA) continue;
      const frame = runFrame(a, b, at - stepA, framesPerStep);
      for (const note of this.live.values()) {
        const id = `${DRUMS_SOURCE}:roll:${(this.struck++).toString(36)}`;
        ops.push({ op: 'on', frame, id, pitch: note.pitch, velocity: note.velocity, tune: note.tune, beat: at / 4 });
        ops.push({ op: 'off', frame: frame + Math.max(1, Math.round((every / 2) * framesPerStep)), id });
      }
    }
  }

  /** The step playing at the block's start, reported when it changes or when something struck. */
  private read(start: number, sampleRate: number, hits: Array<[number, number]>): DrumsReading | null {
    const m = this.runs.transport;
    if (!this.program || !this.params) return null;
    let beat = this.params.beat;
    let step = -1;
    if (m && m.running && this.active) {
      const s = Math.floor(beatsAt(m, start, sampleRate) * 4 + 1e-9);
      const played = playedStep(this.program, this.runParams(this.params, s, s), s);
      beat = played.beat;
      step = played.index;
    }
    const key = beat * 1024 + step;
    const mutes = this.latched.reduce((bits, muted, v) => (muted ? bits | (1 << v) : bits), 0);
    if (key === this.reported && mutes === this.reportedMutes && !hits.length) return null;
    this.reported = key;
    this.reportedMutes = mutes;
    return { type: DRUMS_READING_TYPE, frame: start, beat, step, hits, mutes };
  }
}
