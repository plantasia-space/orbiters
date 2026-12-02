/**
 * Note voices: which lane of a `notes` instrument plays which note, and the ledger that ends it.
 *
 * A `notes` instrument's DSP is N note voices, each fed by one lane of FAUST's names — `gate`,
 * `key`, `vel` (see `instruments/noteTest/v1/noteTest.dsp` for the lane contract). The DSP only
 * plays lanes; this decides which lane a note gets, which note to steal when every lane is busy, and
 * turns each decision into timed lane writes.
 *
 * Pure and dependency-free, in frames, with no clock of its own: every call says when. That is what
 * lets it run on the audio thread, beside the processor it writes to.
 *
 * ## Stealing, when every note voice is busy
 *
 * 1. the same pitch is retriggered on its own note voice (always, busy or not: one pitch, one lane);
 * 2. a free note voice, the one silent longest;
 * 3. the oldest note voice already in release;
 * 4. the oldest held note voice.
 *
 * A stolen note voice fades (`vel` to 0, ≈ 5 ms) before the new note strikes it: never a hard cut.
 * The new note is that much late; a note that gets a free lane is on its sample.
 *
 * A note voice stays busy until its release ends, not until its note-off: stealing counts it.
 *
 * ## Mono and legato
 *
 * Mono (a live switch of every notes instrument) plays one note at a time on lane 0, last-note
 * priority: a new note retargets the lane instead of stealing it (`key` moves, no fade), and its
 * off returns to the newest note still held. With legato the gate stays up across a retarget, so
 * the envelope runs on and the DSP's glide (ps_notes.lib) slides the key; without it the gate drops
 * for one frame and the note strikes again. Velocity is a strike's: a legato note keeps the level
 * it joined. A switch acts from the next note on; turning mono off keeps only the sounding note
 * (a rebuild after it strikes every key still down, as any rebuild does).
 *
 * ## A kit (one-shot pads)
 *
 * A kit instrument (`notesMode: 'kit'`) plays pads on fixed keys (`setKit`). A key that is no pad never
 * reaches a lane. A strike is a one-shot: `pad` (the processor writes that pad's values into the lane),
 * `key`, `vel`, and a one-frame gate; the lane then counts as busy for the pad's whole ring and frees
 * itself, and note-offs do nothing. A pad is mono: its key retriggers its own lane (rule 1), struck
 * again from where it rings. A strike fades every other lane playing a pad of its choke group, as a
 * steal does. Forced stops (a panic, a bypass) fade every lane.
 *
 * ## The ledger
 *
 * Every sounding note is `{ eventId, source, dimension, inputLane, derivedLanes, generation }`.
 * A note-off, a steal, a panic and a source's cleanup all resolve through it, by id — never by pitch,
 * since two sources can hold the same pitch at once. `generation` rises on every rebuild, so an off
 * addressed to the previous program cannot close a note re-struck in the new one.
 */

export type LaneControl = 'gate' | 'key' | 'vel';

/**
 * A note's beat in ticks (24 a beat, wrapped like the transport): the lane's fourth signal between the
 * note modules (ps_notes.lib), written with the gate on the sample a note begins.
 */
export const BEAT_TICKS = 15482880;

/** Ticks a beat. */
export const TICKS_PER_BEAT = 24;

/** A beat on the voice's grid as the tick it falls in (a stamp a hair under a tick still counts as it). */
export const beatTick = (beat: number): number => {
  const tick = Math.floor(beat * TICKS_PER_BEAT + 1 / 64);
  return ((tick % BEAT_TICKS) + BEAT_TICKS) % BEAT_TICKS;
};

/** What a key's last strike was stamped with: the tick it fell in, when it was struck, and the tick it was given. */
export interface KeyStamp { tick: number; at: number; given: number }

/**
 * The tick a key's strike is given: its own, or, struck again in the tick it was last struck in and
 * within `window` of that strike (`at` and `window` in one unit: seconds, frames), one past the last
 * one given there, so Random and Velocity (which draw from beat and key) draw it afresh: a trill, a
 * roll, two at once, every strike while the transport stands (window Infinity). Later than that the
 * same tick is the same note played again (a loop's next pass) and starts over. Only that tick moves
 * on, so a stamp never runs far ahead of the beat; a key struck twice in one tick and again in the next
 * can share a draw (three strikes in about 40 ms), the price of that. Bounded: past 1024 keys, the one
 * struck longest ago is forgotten.
 */
export function nextKeyTick(stamps: Map<string, KeyStamp>, key: string, beat: number, at: number, window: number): number {
  const tick = beatTick(beat);
  const last = stamps.get(key);
  const given = last && last.tick === tick && at - last.at <= window ? (last.given + 1) % BEAT_TICKS : tick;
  // Re-inserted: the map stays in the order keys were last struck.
  if (last) {
    last.tick = tick;
    last.at = at;
    last.given = given;
    stamps.delete(key);
    stamps.set(key, last);
  } else {
    if (stamps.size >= 1024) stamps.delete(stamps.keys().next().value as string);
    stamps.set(key, { tick, at, given });
  }
  return given;
}

/** The furthest a note is tuned away from its key, either way (semitones): two octaves. */
export const MAX_NOTE_TUNE = 24;

const clampTune = (tune: number | undefined): number => Math.min(MAX_NOTE_TUNE, Math.max(-MAX_NOTE_TUNE, tune || 0));

/** A note's beat, written on its strike's frame: none when the sender gave none. */
const beatWrite = (frame: number, lane: number, beat: number | undefined): LaneWrite[] => (beat === undefined ? [] : [{ frame, lane, control: 'beat', value: beat }]);

/** A key moved by a tune, folded back by octaves into 0 … 127: what an instrument that is no kit plays. */
export function tunedPitch(key: number, tune: number): number {
  let pitch = key + tune;
  while (pitch > 127) pitch -= 12;
  while (pitch < 0) pitch += 12;
  return pitch;
}

/**
 * One write to one lane control, on the frame it takes effect. A kit's `pad` write names the pad (its
 * index in `setKit`) whose values the processor writes into the lane, before the strike's own; `fresh`
 * when that pad is not the one the lane played last (a steal, a lane a choke freed, a new pad): the
 * instrument clears what still rings there, and `tune` the semitones the strike moves the pad's pitch
 * by. `tune` as a control is a lane's own tune (semitones), on an instrument that takes it apart from
 * the key (`setTuned`).
 */
export interface LaneWrite {
  frame: number;
  lane: number;
  control: LaneControl | 'beat' | 'pad' | 'tune';
  value: number;
  fresh?: boolean;
  tune?: number;
}

/** A kit's pad as the allocator needs it: its key, how long a strike keeps a lane, its choke group (0: none). */
export interface KitPadTiming {
  key: number;
  busySeconds: number;
  choke: number;
}

export interface NoteOnEvent {
  /** Unique per sounding note; its off names it. */
  id: string;
  /** MIDI note number. */
  pitch: number;
  /**
   * Semitones away from the key's own pitch (a Drum Sequencer's Tunings), absent for none. A kit plays
   * the key's pad tuned; an instrument that takes tunes apart (`setTuned`) plays the key's sound tuned;
   * any other plays the key moved by it.
   */
  tune?: number;
  /** 0 … 1. */
  velocity: number;
  /** The tick it started on (`beatTick`), when the sender knows it: written with its gate. */
  beat?: number;
  /** When it sounds, on the audio clock, in frames. */
  frame: number;
  /** Who sent it: a device, the keyboard, a MIDI effect's slot, a room client. */
  source: string;
  /** The head dimension its on went to; its off goes to the same one, whatever the focus says then. */
  dimension: string;
}

export interface NoteOffEvent {
  id: string;
  frame: number;
  /** The generation its on was struck in, when the sender knows it. */
  generation?: number;
}

export interface LedgerEntry {
  eventId: string;
  source: string;
  dimension: string;
  pitch: number;
  /** Its tune, where the instrument takes it apart from the key; else 0 (it is in the pitch). */
  tune: number;
  velocity: number;
  /** The tick it started on, when it came with one: a mono lane moving back to it strikes it there. */
  beat?: number;
  inputLane: number;
  /** Lanes a MIDI effect added for this note (a chord, an echo): they end with it. */
  derivedLanes: number[];
  generation: number;
}

type LaneState = 'idle' | 'held' | 'releasing';

interface Lane {
  state: LaneState;
  pitch: number;
  /** held: when struck; releasing: when released; idle: when its release ended. */
  since: number;
  /** releasing: the frame its release ends. */
  releaseEnds: number;
  /** The ledger entry holding it, while held. */
  eventId: string | null;
  /** The latest frame anything was scheduled on it: nothing new is scheduled before it. */
  lastWrite: number;
  /** The frame of its latest gate-off: a strike comes at least one frame later, or there's no edge. */
  lastOff: number;
}

/** 1 … 16, default 8. */
export const MAX_POLYPHONY = 16;
const STEAL_FADE_SECONDS = 0.005;

export interface NoteVoicesOptions {
  polyphony: number;
  sampleRate: number;
  /** The amplitude envelope's release, in seconds: how long an ended note keeps its lane busy. */
  releaseSeconds: number;
  mono?: boolean;
  legato?: boolean;
  /** A kit: one-shot pads on fixed keys (`setKit`), from the start. */
  kit?: boolean;
}

export class NoteVoices {
  readonly polyphony: number;
  #sampleRate: number;
  #releaseFrames: number;
  /** The release carries a one-shot's tail (`setRelease`). */
  #oneShot = false;
  #fadeFrames: number;
  #lanes: Lane[];
  #ledger = new Map<string, LedgerEntry>();
  #generation = 0;
  #mono: boolean;
  #legato: boolean;
  #tuned = false;
  /** Mono: the held notes on lane 0, oldest first; the last one sounds. */
  #stack: string[] = [];
  /** A kit: its pads by key (null: not a kit). */
  #pads: Map<number, { index: number; busyFrames: number; choke: number }> | null;

  constructor({ polyphony, sampleRate, releaseSeconds, mono = false, legato = false, kit = false }: NoteVoicesOptions) {
    if (!Number.isInteger(polyphony) || polyphony < 1 || polyphony > MAX_POLYPHONY) {
      throw new Error(`[noteVoices] polyphony is a whole number 1 … ${MAX_POLYPHONY}, got ${polyphony}`);
    }
    this.polyphony = polyphony;
    this.#sampleRate = sampleRate;
    this.#fadeFrames = Math.max(1, Math.round(STEAL_FADE_SECONDS * sampleRate));
    this.#releaseFrames = 0;
    this.setRelease(releaseSeconds);
    this.#lanes = Array.from({ length: polyphony }, () => idleLane(-Infinity));
    this.#mono = mono;
    this.#legato = legato;
    this.#pads = kit ? new Map() : null;
  }

  get generation(): number { return this.#generation; }

  /**
   * A kit's pads now, in pad order. A strike already ringing keeps the busy time it was given; one whose
   * pad is gone (made Empty) fades from `frame`: the writes for that are returned.
   */
  setKit(pads: readonly KitPadTiming[], frame = -Infinity): LaneWrite[] {
    const next = new Map<number, { index: number; busyFrames: number; choke: number }>();
    pads.forEach((pad, index) => {
      if (!Number.isFinite(pad.key) || next.has(pad.key)) return;
      next.set(pad.key, { index, busyFrames: Math.max(1, Math.round(Math.max(0, pad.busySeconds) * this.#sampleRate)), choke: Math.max(0, Math.round(pad.choke) || 0) });
    });
    this.#pads = next;
    return this.#lanes.flatMap((lane, i) => (lane.state !== 'idle' && frame < lane.releaseEnds && !next.has(lane.pitch) ? this.#fade(i, frame) : []));
  }

  /** A kit: the lanes sounding now, each with the key of the pad it plays (a changed pad value goes to them). */
  soundingPads(frame: number): Array<{ lane: number; key: number }> {
    if (!this.#pads) return [];
    return this.#lanes.flatMap((lane, index) => (lane.state !== 'idle' && frame < lane.releaseEnds ? [{ lane: index, key: lane.pitch }] : []));
  }

  /**
   * Mono on or off, from the next note. Off: the notes held under the sounding one are dropped here;
   * the unit still counts their keys as down, so a rebuild strikes them again, as it does every key.
   */
  setMono(on: boolean): void {
    if (on === this.#mono) return;
    this.#mono = on;
    if (!on) this.#stack.slice(0, -1).forEach((id) => this.#ledger.delete(id));
    this.#stack = [];
  }

  setLegato(on: boolean): void {
    this.#legato = on;
  }

  /**
   * The instrument takes a note's tune apart from its key (a Sampler playing a kit: the key picks the
   * sound, the tune its pitch), from the next note. Off, a tune moves the key.
   */
  setTuned(on: boolean): void {
    this.#tuned = on;
  }

  get tuned(): boolean {
    return this.#tuned;
  }

  /**
   * The envelope's release changed, `tail` of it a one-shot's (a sample played to its end). Notes
   * already releasing keep the end they were given.
   */
  setRelease(seconds: number, tail = 0): void {
    this.#releaseFrames = Math.max(0, Math.round(seconds * this.#sampleRate));
    this.#oneShot = tail > 0;
  }

  /** The ledger's entry for a sounding note, or undefined. */
  entry(id: string): Readonly<LedgerEntry> | undefined {
    return this.#ledger.get(id);
  }

  /**
   * Whether the DSP is still due to sound from a lane at `frame`: one held, or a one-shot (a pad, a
   * sample played to its end) within its length, which may be silent a while and sound again. An
   * envelope's release only fades: its silence is the end.
   */
  due(frame: number): boolean {
    return this.#lanes.some((lane) => lane.state === 'held' || ((this.#pads || this.#oneShot) && this.#sounding(lane, frame)));
  }

  /** Every held note, oldest first: what a rebuild re-strikes while their keys are still down. */
  held(): Readonly<LedgerEntry>[] {
    return [...this.#ledger.values()].sort((a, b) => this.#lanes[a.inputLane].since - this.#lanes[b.inputLane].since);
  }

  noteOn(played: NoteOnEvent): LaneWrite[] {
    if (this.#pads) return this.#strike(played);
    // The tune stays apart only where the instrument takes it; elsewhere it is the pitch.
    const tune = this.#tuned ? clampTune(played.tune) : 0;
    const event = this.#tuned || !played.tune ? played : { ...played, pitch: tunedPitch(played.pitch, played.tune) };
    const { id, pitch, frame } = event;
    const writes: LaneWrite[] = [];
    // The same id again (a re-strike, a repeated message) ends its previous note first.
    if (this.#ledger.has(id)) writes.push(...this.#release(id, frame));
    if (this.#mono && this.#stack.length) {
      const lane = this.#lanes[0];
      this.#stack.push(id);
      this.#remember(event, 0);
      writes.push(...this.#move(Math.max(frame, lane.lastWrite), id, pitch, clamp01(event.velocity), tune, event.beat));
      return writes;
    }

    const index = this.#mono ? 0 : this.#pick(pitch, frame);
    const lane = this.#lanes[index];
    const vel = clamp01(event.velocity) * 127;
    // Never before what is already scheduled on the lane (a stolen note strikes late by the fade).
    const at = Math.max(frame, lane.lastWrite);
    let strikeAt = Math.max(at, lane.lastOff + 1);

    if (lane.state === 'held' && lane.pitch === pitch) {
      // A retrigger of the same pitch: no pitch jump, so no fade — just a fresh gate edge.
      this.#forget(lane.eventId);
      writes.push({ frame: at, lane: index, control: 'gate', value: 0 });
      strikeAt = at + 1;
    } else if (this.#sounding(lane, frame) && lane.pitch !== pitch && !(this.#mono && lane.state === 'releasing')) {
      // A steal: fade it out, then strike. Mono strikes over its own release: the key just moves. Its note leaves the ledger now, so its off does nothing.
      this.#forget(lane.eventId);
      writes.push({ frame: at, lane: index, control: 'vel', value: 0 });
      if (lane.state === 'held') writes.push({ frame: at + this.#fadeFrames - 1, lane: index, control: 'gate', value: 0 });
      strikeAt = Math.max(strikeAt, at + this.#fadeFrames);
    }
    // Otherwise the lane is free, or releasing the same pitch: strike on the note's own frame.

    if (this.#tuned) writes.push({ frame: strikeAt, lane: index, control: 'tune', value: tune });
    writes.push(
      { frame: strikeAt, lane: index, control: 'key', value: pitch },
      { frame: strikeAt, lane: index, control: 'vel', value: vel },
      ...beatWrite(strikeAt, index, event.beat),
      { frame: strikeAt, lane: index, control: 'gate', value: 1 },
    );
    this.#lanes[index] = {
      state: 'held', pitch, since: strikeAt, releaseEnds: Infinity, eventId: id, lastWrite: strikeAt, lastOff: lane.lastOff,
    };
    if (this.#mono) this.#stack = [id];
    this.#remember(event, index);
    return writes;
  }

  /** A kit's strike: a one-shot on the pad's own lane (or a free one), its choke group faded. */
  #strike({ pitch, velocity, frame, tune, beat }: NoteOnEvent): LaneWrite[] {
    const pad = this.#pads!.get(pitch);
    if (!pad) return [];
    const writes: LaneWrite[] = [];
    const index = this.#pick(pitch, frame);
    if (pad.choke) {
      this.#lanes.forEach((lane, i) => {
        if (i === index || lane.pitch === pitch || !this.#sounding(lane, frame) || this.#pads!.get(lane.pitch)?.choke !== pad.choke) return;
        writes.push(...this.#fade(i, frame));
      });
    }
    const lane = this.#lanes[index];
    const at = Math.max(frame, lane.lastWrite);
    let strikeAt = Math.max(at, lane.lastOff + 1);
    if (this.#sounding(lane, frame) && lane.pitch !== pitch) {
      // Another pad still rings here: fade it, then strike.
      writes.push({ frame: at, lane: index, control: 'vel', value: 0 });
      strikeAt = Math.max(strikeAt, at + this.#fadeFrames);
    }
    // The same pad again strikes on its own frame, over its ring.
    writes.push(
      { frame: strikeAt, lane: index, control: 'pad', value: pad.index, fresh: lane.pitch !== pitch, ...(tune ? { tune } : null) },
      { frame: strikeAt, lane: index, control: 'key', value: pitch },
      { frame: strikeAt, lane: index, control: 'vel', value: clamp01(velocity) * 127 },
      ...beatWrite(strikeAt, index, beat),
      { frame: strikeAt, lane: index, control: 'gate', value: 1 },
      { frame: strikeAt + 1, lane: index, control: 'gate', value: 0 },
    );
    this.#lanes[index] = {
      state: 'releasing', pitch, since: strikeAt, releaseEnds: strikeAt + pad.busyFrames, eventId: null, lastWrite: strikeAt + 1, lastOff: strikeAt + 1,
    };
    return writes;
  }

  /** A kit's lane fades out now (a choke, a panic) and is free once it has. */
  #fade(index: number, frame: number): LaneWrite[] {
    const lane = this.#lanes[index];
    const at = Math.max(frame, lane.lastWrite);
    this.#lanes[index] = { ...lane, state: 'releasing', since: at, releaseEnds: at + this.#fadeFrames, lastWrite: at };
    return [{ frame: at, lane: index, control: 'vel', value: 0 }];
  }

  #remember(event: NoteOnEvent, lane: number): void {
    this.#ledger.set(event.id, {
      eventId: event.id,
      source: event.source,
      dimension: event.dimension,
      pitch: event.pitch,
      tune: this.#tuned ? clampTune(event.tune) : 0,
      velocity: clamp01(event.velocity),
      ...(event.beat === undefined ? null : { beat: event.beat }),
      inputLane: lane,
      derivedLanes: [],
      generation: this.#generation,
    });
  }

  /**
   * Mono: lane 0 moves to another held note, from `at`. Legato, only the key (the DSP glides it);
   * otherwise the gate drops for one frame and the note strikes again with its own velocity.
   */
  #move(at: number, id: string, pitch: number, velocity: number, tune: number, beat: number | undefined): LaneWrite[] {
    const lane = this.#lanes[0];
    const tuned: LaneWrite[] = this.#tuned ? [{ frame: this.#legato ? at : at + 1, lane: 0, control: 'tune', value: tune }] : [];
    if (this.#legato) {
      this.#lanes[0] = { ...lane, pitch, eventId: id, lastWrite: at };
      return [...tuned, { frame: at, lane: 0, control: 'key', value: pitch }];
    }
    const strikeAt = at + 1;
    this.#lanes[0] = { ...lane, pitch, eventId: id, since: strikeAt, lastWrite: strikeAt, lastOff: at };
    return [
      { frame: at, lane: 0, control: 'gate', value: 0 },
      ...tuned,
      { frame: strikeAt, lane: 0, control: 'key', value: pitch },
      { frame: strikeAt, lane: 0, control: 'vel', value: velocity * 127 },
      ...beatWrite(strikeAt, 0, beat),
      { frame: strikeAt, lane: 0, control: 'gate', value: 1 },
    ];
  }

  noteOff({ id, frame, generation }: NoteOffEvent): LaneWrite[] {
    const entry = this.#ledger.get(id);
    if (!entry) return [];
    if (generation !== undefined && generation !== entry.generation) return [];
    return this.#release(id, frame);
  }

  /** Every note from `source` ends: a peer left, lost its grant, a device disconnected. */
  releaseSource(source: string, frame: number): LaneWrite[] {
    return [...this.#ledger.values()]
      .filter((entry) => entry.source === source)
      .flatMap((entry) => this.#release(entry.eventId, frame));
  }

  /** Every held note runs its release (a panic, an instrument bypass). */
  allNotesOff(frame: number): LaneWrite[] {
    // A kit has nothing held: every lane still ringing fades.
    if (this.#pads) return this.#lanes.flatMap((lane, i) => (this.#sounding(lane, frame) ? this.#fade(i, frame) : []));
    // Mono: the notes under the sounding one go quietly, so the lane never moves back on its way out.
    this.#stack.slice(0, -1).forEach((id) => this.#ledger.delete(id));
    this.#stack = this.#stack.slice(-1);
    return [...this.#ledger.keys()].flatMap((id) => this.#release(id, frame));
  }

  /**
   * The program was rebuilt and the new one starts silent: every lane is free, the generation rises,
   * and the notes that were held come back so the caller can re-strike the ones whose keys are still
   * down (with `noteOn`, same id) — in the new generation.
   */
  rebuild(): LedgerEntry[] {
    const held = this.held().map((entry) => ({ ...entry }));
    this.#ledger.clear();
    this.#lanes = this.#lanes.map(() => idleLane(-Infinity));
    this.#stack = [];
    this.#generation += 1;
    return held;
  }

  #release(id: string, frame: number): LaneWrite[] {
    const entry = this.#ledger.get(id);
    if (!entry) return [];
    this.#ledger.delete(id);
    const stacked = this.#stack.indexOf(id);
    if (stacked >= 0) {
      this.#stack.splice(stacked, 1);
      // A note under the sounding one ends unheard.
      if (stacked < this.#stack.length) return [];
      // The sounding one ends while others are held: the lane goes back to the newest of them.
      const back = this.#ledger.get(this.#stack[this.#stack.length - 1]);
      if (back) return this.#move(Math.max(frame, this.#lanes[0].lastWrite), back.eventId, back.pitch, back.velocity, back.tune, back.beat);
    }
    return [entry.inputLane, ...entry.derivedLanes].map((index) => {
      const lane = this.#lanes[index];
      // Released no earlier than it was struck: a stolen lane's strike is late by the fade.
      const at = Math.max(frame, lane.lastWrite);
      this.#lanes[index] = {
        ...lane, state: 'releasing', since: at, releaseEnds: at + this.#releaseFrames, eventId: null, lastWrite: at, lastOff: at,
      };
      return { frame: at, lane: index, control: 'gate' as const, value: 0 };
    });
  }

  #forget(id: string | null): void {
    if (id !== null) this.#ledger.delete(id);
  }

  #sounding(lane: Lane, frame: number): boolean {
    return lane.state === 'held' || (lane.state === 'releasing' && frame < lane.releaseEnds);
  }

  #pick(pitch: number, frame: number): number {
    const lanes = this.#lanes;
    // Releases that ended by now are free.
    lanes.forEach((lane, i) => {
      if (lane.state === 'releasing' && frame >= lane.releaseEnds) lanes[i] = { ...lane, state: 'idle', since: lane.releaseEnds };
    });
    const oldest = (state: LaneState) => lanes.reduce<number>(
      (best, lane, i) => (lane.state === state && (best < 0 || lane.since < lanes[best].since) ? i : best),
      -1,
    );
    const samePitch = lanes.findIndex((lane) => lane.state !== 'idle' && lane.pitch === pitch);
    if (samePitch >= 0) return samePitch;
    for (const state of ['idle', 'releasing', 'held'] as const) {
      const index = oldest(state);
      if (index >= 0) return index;
    }
    return 0;
  }
}

function idleLane(since: number): Lane {
  return { state: 'idle', pitch: -1, since, releaseEnds: -Infinity, eventId: null, lastWrite: -Infinity, lastOff: -Infinity };
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
