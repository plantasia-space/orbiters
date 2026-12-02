// The host instrument contract (MODULE_DESIGN_STANDARD.md §4.2, §4.3, §9): what a `render: 'host'`
// instrument receives from its voice, and what the unit it builds gives back.
//
// Types only. The ports are deliberately narrow: an instrument never sees the audio engine, a store,
// the room client or app state, so a synth, a drum machine and an audio player all fit the same seam
// and none of them reaches past it.

import type { ParamValue, ParamValues } from '../../rack/types';

/** What a set of stored values needs of the voice's playback policy, before it is chosen. */
export type PlaybackRequirement = 'none' | 'buffered';

/**
 * The backend that actually plays the voice's track: a stream (a media element, tape only), a plain
 * buffer (tape only), or the time-stretch engine (everything). The policy asks for one; the engine
 * may fall back, so a unit reads this, never the request.
 */
export type TrackBackend = 'stream' | 'buffer' | 'stretch';

/**
 * Why a parameter can't act on the backend that actually runs, and what lifts it. With `range`, the
 * parameter still acts, but only inside that part of its range (a stream plays speed forward only).
 */
export interface ParameterLock {
  reason: string;
  unlock?: 'load-full-track';
  range?: readonly [number, number];
  /** What a locked choice plays meanwhile (a stream plays Tape, whatever Stretch says). */
  plays?: string;
  /** On a screen its control hides meanwhile, its place saying this word ("Streamed"). */
  hide?: string;
}

export type InstrumentLocks = Readonly<Record<string, ParameterLock>>;

/** Where a unit makes sound. */
export interface InstrumentAudioPort {
  readonly context: BaseAudioContext;
}

/** The transport as an instrument sees it: it follows, it never owns (§4.2). */
export interface TransportSnapshot {
  /** True while the voice follows a tempo (warp on, a clock to follow). */
  following: boolean;
  /** Transport tempo ÷ the track's native tempo while following; exactly 1 otherwise. */
  followRatio: number;
  /** The transport's tempo (BPM), or null before one is known. */
  tempo: number | null;
  /** The voice's drift trim: a small signed rate correction against a shared clock (0 alone). */
  driftTrim: number;
}

export interface InstrumentTransportPort {
  snapshot(): TransportSnapshot;
  /** Called when anything in the snapshot changed. */
  subscribe(listener: () => void): () => void;
  /** The tempo the transport would hold for `bpm` (its range clamps), without proposing it. */
  heldTempo(bpm: number): number;
  /**
   * Proposes the voice's tempo (an audio player's speed under warp). The last write wins, as between
   * voices (§4.3). Returns the tempo the transport will hold (its range clamps), so the unit plays
   * the refused rest itself. Only accepted user or axis writes propose: restoring a rack never does.
   */
  proposeTempo(bpm: number): number;
}

/** What Granular's grains read, in the renderer's units (the unit converts its stored values). */
export interface GrainSettings {
  /** The crossfade, 0 (the player only) … 1 (grains only). */
  mix: number;
  /** Grains per second, before the overlap cap. */
  density: number;
  /** Grain length, in seconds. */
  sizeSec: number;
  /** Per-grain transposition, in semitones. */
  semitones: number;
  /** Where the envelope peaks, 0 … 1 of the grain. */
  shape: number;
  /** 1 = Hold (the pointer sits at `position`), 0 = Follow (it rides the playhead). */
  hold: number;
  /** Hold's pointer, 0 … 1 of the track. */
  position: number;
  /** ± jitter of each grain's start, in seconds. */
  spraySec: number;
  /** Added to the pointer's natural rate (the transport's in Follow, 0 in Hold). */
  seek: number;
  /** The chance a grain plays backwards, 0 … 1. */
  reverse: number;
  /** Each grain's random pan within ± spread, 0 … 1. */
  spread: number;
}

/**
 * The voice's track, as a unit plays it. Units that play no track (a synth) never use it. The voice
 * owns loading, the playback policy and the backend's lifetime; the unit owns how it sounds.
 */
export interface InstrumentSourcePort {
  backend(): TrackBackend;
  /** On a phone a streamed track's speed is pinned to 100 %. */
  speedPinned(): boolean;
  /** The rate magnitude; 0 is a real stop. Direction is `setReverse`. */
  setRate(rate: number): void;
  setReverse(reverse: boolean): void;
  /** The engine's pitch shift, in semitones (the time-stretch engine only). */
  setSemitones(semitones: number): void;
  /** The time-stretch engine's formant and tonality options. */
  setCharacter(character: { formantSemitones: number; formantCompensation: boolean; tonalityHz: number }): void;
  /**
   * The grains the time-stretch engine mixes into the track (Granular), or null for none. They read
   * the track the engine already holds; on any other backend this does nothing.
   */
  setGrains(settings: GrainSettings | null): void;
  /** Route the track into `node` (the unit's output), or back to the voice when null. */
  route(node: AudioNode | null): void;
  /** Called when the backend changed (a reload, a fallback): the unit applies itself again. */
  subscribe(listener: () => void): () => void;
}

export interface HostInstrumentPorts {
  audio: InstrumentAudioPort;
  transport: InstrumentTransportPort;
  source: InstrumentSourcePort;
}

/** One running instrument, in one head dimension. */
export interface InstrumentUnit {
  /** Its sound, after its own level: connected only to its own head dimension. */
  readonly output: AudioNode;
  /** A value written by a person, an axis or a capability: a target the unit smooths. */
  setParam(key: string, value: ParamValue): void;
  /**
   * Stored values for a unit that keeps running (an undo, a document swap, a remote edit): applied
   * as a restore, like building it, so it proposes nothing to the transport.
   */
  restore(values: ParamValues): void;
  /** Its power: 0 playing … 1 silent, a fade. */
  setBypass(bypass: number): void;
  /** What the backend that actually runs can't play. Read after start-up and after any swap. */
  locks(): InstrumentLocks;
  /** Final: afterwards the unit holds no node or subscription. */
  dispose(): void;
}

/**
 * A note arriving at an instrument's note port. On and off are separate events with no duration: a
 * live key has no known length when it goes down. They pair by `id`, never by pitch, since two
 * sources can hold the same pitch at once.
 */
export interface NoteOn {
  /** Unique per sounding note; its off names it. */
  id: string;
  /** MIDI note number, 0 … 127. */
  pitch: number;
  /**
   * Semitones away from the key's own pitch (a Drum Sequencer's Tunings), absent for none: a kit plays
   * the key's pad tuned, any other instrument the key moved by it.
   */
  tune?: number;
  /** 0 … 1. */
  velocity: number;
  /** Audio-context seconds when it should sound; at or before now means now. */
  time: number;
  /** The beat it started on, on the voice's grid, as the router stamped it: what Random and Velocity draw from. */
  beat?: number;
  /** Who sent it: a device, the keyboard, a MIDI effect's slot, a room client. */
  source: string;
}

export interface NoteOff {
  id: string;
  time: number;
}

/** Per head dimension, not per note. */
export interface NoteExpression {
  /** Pitch bend, in semitones. */
  bend: number;
  /** The mod wheel, 0 … 1. */
  mod: number;
  /** Channel pressure (aftertouch for the whole keyboard), 0 … 1. Absent: at rest. */
  pressure?: number;
}

/** The unit of an instrument that `plays: 'notes'`: its note port. A `track` instrument has none. */
export interface NotesInstrumentUnit extends InstrumentUnit {
  noteOn(note: NoteOn): void;
  noteOff(note: NoteOff): void;
  /** Every sounding note runs its release: a panic, a lost source. */
  allNotesOff(): void;
  setExpression(expression: Partial<NoteExpression>): void;
}

/** What a host instrument's `host.ts` exports (the definition's `host`). */
export interface HostInstrumentFactory {
  /** Pure: what these stored values need of the playback policy. */
  requirement(values: ParamValues): PlaybackRequirement;
  /** Builds a unit from stored values: a restore, so it proposes nothing to the transport. */
  createUnit(ports: HostInstrumentPorts, values: ParamValues): InstrumentUnit;
}
