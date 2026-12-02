/**
 * The main thread's side of musical time: one feed per voice, sending its units the
 * {@link TransportMessage} the anchor layer runs from (`musicalTime.ts`).
 *
 * The voice's owner calls {@link MusicalTimeFeed.update} when the plan changes: play, pause, stop
 * and seek (a pause, a stop or a seek is a jump: the epoch rises), the tempo, the loop, the grid,
 * the meter. The message is built from one reading of the voice (`read()`), stamped with the audio
 * frame it is true at.
 *
 * ## Steering
 *
 * Between changes the worklet extrapolates on the audio clock. The beat it follows need not run on
 * that clock: a shared session's pulse runs on the wall clock, and a player's rate may be trimmed to
 * hold a shared phase. So while it runs, the feed compares the worklet's position with the voice's
 * own every {@link STEER_MS} and steers: a small error is absorbed by nudging the rate for the next
 * {@link STEER_HORIZON_S} (the position stays continuous, so no step fires twice); an error past
 * {@link JUMP_S} is a move nobody announced, and re-anchors as a jump.
 *
 * Only units whose DSP reads `ps_time.lib` are fed, and the voice is only read while one listens
 * (or one is being built): a voice without such a module costs a flag per change here.
 */
import {
  beatsAt, PS_LFO_MESSAGE_TYPE, PS_TIME_MESSAGE_TYPE, WRAP_SECONDS, type BarLength, type LfoBankValues, type TransportMessage,
} from './musicalTime';
import { psLfoControls, psTimeControls } from './musicalTimeProcessor';
import type { FaustDspMeta } from './faustArtifact';

/** One reading of the voice: where its beat is now, and how it moves. */
export interface MusicalTimeReading {
  running: boolean;
  /** Beats now, on the voice's grid. */
  beats: number;
  /** Beats per second: the tempo it plays at (while stopped too). */
  beatsPerSec: number;
  tempoBpm: number;
  loop: { start: number; end: number } | null;
  /**
   * The track's own place, whatever clock the voice follows: its position in its own beats (from
   * the grid marker, at its native tempo), its loop there while one is on, and its length. What
   * automation over the audio follows. Absent with no track.
   */
  source?: { beats: number; loop: { start: number; end: number } | null; lengthBeats: number } | null;
  bar: BarLength;
  /** The Orbiter's launch grid in bars (0: none). */
  launchGridBars?: number;
  /** How long after `beats` is true it is heard, in seconds (the output's latency; 0 if unknown). */
  outputLatencySec?: number;
  /**
   * Following a room's shared clock: the room's session seconds now, as heard (with the same lead as
   * `beats`). The free LFOs count them, so every peer is on one phase. Absent or null alone: they
   * count from the transport's last start or jump.
   */
  sessionSec?: number | null;
}

export interface MusicalTimeSource {
  /** The audio clock the reading is true at, in seconds (the one the players schedule against). */
  nowSec(): number;
  sampleRate(): number;
  read(): MusicalTimeReading;
}

/** How often a running feed checks its units against the voice. */
export const STEER_MS = 500;
/** Over how long a steered error is absorbed. */
export const STEER_HORIZON_S = 2;
/** The error, in seconds of the beat, past which a move is a jump rather than a drift. */
export const JUMP_S = 0.05;
/** The most a steer may bend the rate. */
const STEER_MAX = 0.02;

export interface MusicalTimeFeed {
  /** The message in force, for a unit being built (it goes in with its processorOptions). */
  current(): TransportMessage | null;
  /**
   * Feed this unit from now on, if its DSP reads the transport (or `always`: a notes instrument, whose
   * note layer plays the clip from the beat). Returns the detach.
   */
  attach(node: AudioWorkletNode, dspMeta: FaustDspMeta, options?: { always?: boolean }): () => void;
  /** The plan changed: send a fresh message. A jump raises the epoch. */
  update(options?: { jump?: boolean }): void;
  /** Told after every message sent (a change of plan, a steer of the rate). Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /**
   * The Orbiter's LFO bank changed (`ps_synth.lib`'s nine definitions, by role): sent to every unit
   * that reads it, and handed to a unit being built (`lfoBank`).
   */
  setLfoBank(values: LfoBankValues): void;
  /** The LFO bank's definitions in force, for a unit being built; null before the bank has spoken. */
  lfoBank(): LfoBankValues | null;
  /**
   * The seconds the units' free LFOs count now (`ps_time.lib`, "The free LFOs' seconds"): alone from
   * the transport's last start or jump, in a room the room's. The bank's followers on the main thread
   * are pulled onto them, so an axis and a module on one LFO agree.
   */
  lfoSeconds(): number;
  /**
   * A count raised at every message on which the units' free LFOs land on their seconds (`ps_synth.lib`
   * `land`): a new epoch (a seek, a pause, a stop), the transport starting, a room's seconds taking
   * over. Running or the room's seconds turning off is no landing by itself, as in the DSP. The bank's
   * followers land on the same events, never on a guess from the clock.
   */
  lfoLandings(): number;
  dispose(): void;
}

const readsBank = new WeakMap<FaustDspMeta, boolean>();

function readsLfoBank(dspMeta: FaustDspMeta): boolean {
  let reads = readsBank.get(dspMeta);
  if (reads === undefined) {
    reads = psLfoControls(dspMeta.ui).size > 0;
    readsBank.set(dspMeta, reads);
  }
  return reads;
}

const usesTime = new WeakMap<FaustDspMeta, boolean>();

function readsTransport(dspMeta: FaustDspMeta): boolean {
  let uses = usesTime.get(dspMeta);
  if (uses === undefined) {
    uses = psTimeControls(dspMeta.ui).size > 0;
    usesTime.set(dspMeta, uses);
  }
  return uses;
}

export function createMusicalTimeFeed(source: MusicalTimeSource): MusicalTimeFeed {
  const nodes = new Set<AudioWorkletNode>();
  /** The units that read the LFO bank, and the bank they were last sent. */
  const bankNodes = new Set<AudioWorkletNode>();
  let bank: LfoBankValues | null = null;
  let message: TransportMessage | null = null;
  /** The plan changed since `message` was read. */
  let stale = true;
  let epoch = 0;
  /** Messages on which the units' free LFOs land (`lfoLandings`). */
  let landings = 0;
  /** Alone: the frame the transport last started or jumped, where the free LFOs' seconds read 0. */
  let restartFrame = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const listeners = new Set<() => void>();

  const post = (): void => {
    for (const node of nodes) {
      try {
        node.port.postMessage({ type: PS_TIME_MESSAGE_TYPE, message });
      } catch { /* a unit being torn down */ }
    }
    listeners.forEach((listener) => listener());
  };

  const frameNow = (): number => Math.round(source.nowSec() * source.sampleRate());

  /**
   * Where the free LFOs' seconds read 0. In a room, the session's own zero; alone, the last start or
   * jump: a message that raises the epoch, or the first one running after one that wasn't.
   */
  const secondsOrigin = (reading: MusicalTimeReading, atFrame: number): number => {
    if (reading.sessionSec != null) {
      // The session clock is read off the wall clock, a millisecond or so apart each time: keep the
      // origin in force unless it moved more than a jump, so the LFOs' target doesn't twitch at a steer.
      const origin = atFrame - reading.sessionSec * source.sampleRate();
      const kept = message?.sharedSeconds ? message.secondsOrigin : null;
      return kept !== null && Math.abs(origin - kept) <= JUMP_S * source.sampleRate() ? kept : origin;
    }
    if (!message || message.epoch !== epoch || (reading.running && !message.running)) restartFrame = atFrame;
    return restartFrame;
  };

  const fromReading = (reading: MusicalTimeReading, atFrame: number): TransportMessage => ({
    epoch,
    running: reading.running,
    positionBeats: reading.beats,
    beatsPerSec: Math.max(0, reading.beatsPerSec),
    loop: reading.loop,
    atFrame,
    tempoBpm: reading.tempoBpm,
    bar: reading.bar,
    launchGridBars: reading.launchGridBars ?? 0,
    secondsOrigin: secondsOrigin(reading, atFrame),
    sharedSeconds: reading.sessionSec != null,
  });

  /** Keep the steering timer alive exactly while something runs and someone listens. */
  const schedule = (): void => {
    const wanted = message?.running === true && nodes.size > 0;
    if (wanted && !timer) timer = setInterval(steer, STEER_MS);
    if (!wanted && timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  /**
   * The next message, from `reading` at `atFrame`. Unless the caller calls it a jump, it continues
   * from where the units have got to: a reading within JUMP_S of that keeps the position the
   * worklet predicts, so re-reading the voice never moves a phase (a step fired twice, or skipped).
   * Further than that, the voice moved without a word, and it is a jump after all.
   * `error` is the reading's distance from the prediction, in beats (0 for a jump).
   */
  const compose = (reading: MusicalTimeReading, atFrame: number, jump: boolean): { next: TransportMessage; error: number } => {
    if (!jump && message) {
      const predicted = beatsAt(message, atFrame, source.sampleRate());
      let error = reading.beats - predicted;
      const loop = message.loop;
      if (loop && loop.end > loop.start) {
        // Either side of a wrap, the two readings are one loop apart and mean the same place.
        const length = loop.end - loop.start;
        error -= Math.round(error / length) * length;
      }
      const bps = reading.beatsPerSec > 0 ? reading.beatsPerSec : message.beatsPerSec;
      if (bps > 0 && Math.abs(error) / bps <= JUMP_S) {
        return { next: { ...fromReading(reading, atFrame), positionBeats: predicted }, error };
      }
      epoch += 1;
    }
    return { next: fromReading(reading, atFrame), error: 0 };
  };

  /** The message in force from now on; a landing for the free LFOs counted as the units count one. */
  const take = (next: TransportMessage): void => {
    if (!message || next.epoch !== message.epoch || (next.running && !message.running) || (next.sharedSeconds && !message.sharedSeconds)) landings += 1;
    message = next;
  };

  const refresh = (jump = false): TransportMessage => {
    take(compose(source.read(), frameNow(), jump).next);
    stale = false;
    return message!;
  };

  function update({ jump = false }: { jump?: boolean } = {}): void {
    if (jump) epoch += 1;
    stale = true;
    if (nodes.size === 0) return;
    refresh(jump);
    post();
    schedule();
  }

  function steer(): void {
    if (!message) return;
    const reading = source.read();
    const previous = message;
    const { next, error } = compose(reading, frameNow(), false);
    take(next);
    // Running on at the same tempo, a drift is absorbed by bending the rate over the horizon.
    if (reading.running && next.epoch === previous.epoch && next.beatsPerSec > 0) {
      const bend = Math.max(-STEER_MAX, Math.min(STEER_MAX, error / STEER_HORIZON_S / next.beatsPerSec));
      message = { ...next, beatsPerSec: next.beatsPerSec * (1 + bend) };
    }
    post();
    schedule();
  }

  const postBank = (node: AudioWorkletNode): void => {
    if (!bank) return;
    try {
      node.port.postMessage({ type: PS_LFO_MESSAGE_TYPE, values: bank });
    } catch { /* a unit being torn down */ }
  };

  return {
    current: () => (stale ? refresh() : message),
    attach(node, dspMeta, options) {
      if (readsLfoBank(dspMeta)) {
        bankNodes.add(node);
        postBank(node);
      }
      const detachBank = () => { bankNodes.delete(node); };
      if (!options?.always && !readsTransport(dspMeta)) return detachBank;
      if (stale) refresh();
      nodes.add(node);
      schedule();
      return () => {
        detachBank();
        nodes.delete(node);
        schedule();
      };
    },
    update,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setLfoBank(values) {
      bank = values;
      bankNodes.forEach(postBank);
    },
    lfoBank: () => bank,
    lfoSeconds() {
      const now = stale || !message ? refresh() : message;
      // As the units count them (`anchorAt`): never before 0, wrapped at WRAP_SECONDS.
      return Math.max(0, (frameNow() - now.secondsOrigin) / source.sampleRate()) % WRAP_SECONDS;
    },
    lfoLandings() {
      if (stale || !message) refresh();
      return landings;
    },
    dispose() {
      listeners.clear();
      nodes.clear();
      bankNodes.clear();
      schedule();
    },
  };
}
