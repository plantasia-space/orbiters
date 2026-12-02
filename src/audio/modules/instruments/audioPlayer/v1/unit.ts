// One running audio player (MODULE_DESIGN_STANDARD.md §4.2): how the voice's track sounds in one head
// dimension. The voice owns loading, the playback policy and the transport; this owns speed,
// direction, pitch, character and level, and is the one writer of its track's rate.
//
// Speed under warp is a DJ fader: it proposes the voice's tempo (the last write wins, §4.3) and plays
// only what the tempo's range refused. The fader multiplies from an anchor, so returning it to a
// position returns the same tempo. A tempo it didn't propose (someone else's, or the one a restore
// finds) already holds the fader where it sits: the anchor is that tempo ÷ the fader, so the next
// move goes on from there instead of jumping. Building a unit, or restoring values into one, never
// moves the tempo.

import type { ParamValue, ParamValues } from '../../../../../rack/types';
import type { HostInstrumentPorts, InstrumentUnit } from '../../../instrumentHost';
import { MODULE_MANIFEST } from './manifest';
import { sinkLocks } from './locks';
import { listParams } from '../../../schema';

/** Below this speed factor the player is stopped: no pitch to compute, no tempo to propose. */
const STOP = 0.005;
/**
 * A tempo this close to the one the fader proposed (relative) is the fader's own: the shared tempo
 * stores a proposal very slightly differently (120.5 × 1.5 comes back as 180.765). Someone else's
 * tempo moves it by more.
 */
const OWN_TEMPO = 1e-3;
/** How fast a level or power change glides (a one-pole time constant, seconds). */
const LEVEL_GLIDE_S = 0.01;

const DEFAULTS: Readonly<Record<string, ParamValue>> = Object.freeze(
  Object.fromEntries(listParams(MODULE_MANIFEST).map(({ param }) => [param.key, param.default])),
);

const num = (value: ParamValue | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/**
 * Tape with Quantize: speed lands on semitone ratios (100 · 2^(n/12) %), so an axis sweep steps
 * chromatically; a few percent from 0 is the stop.
 */
export function snapSpeed(speed: number): number {
  if (Math.abs(speed) < 3) return 0;
  const steps = Math.round(12 * Math.log2(Math.abs(speed) / 100));
  return Math.sign(speed) * 100 * 2 ** (steps / 12);
}

/**
 * The engine's pitch for these values: in Tape, speed alone bends it (the warp never does); in
 * Stretch, it is Pitch, in whole semitones with Quantize.
 */
export function engineSemitones(values: ParamValues, factor: number): number {
  if (values.stretch === 'tape') return factor < STOP ? 0 : 12 * Math.log2(factor);
  const pitch = num(values.pitch, 0);
  return values.quantize === 'on' ? Math.round(pitch) : pitch;
}

export function createAudioPlayerUnit({ audio, transport, source }: HostInstrumentPorts, stored: ParamValues): InstrumentUnit {
  const values: Record<string, ParamValue> = { ...DEFAULTS, ...stored };
  const output = audio.context.createGain();
  let bypass = 0;
  /** The tempo this fader multiplies from, while following; null otherwise. */
  let anchor: number | null = null;
  /** The tempo the transport said it would hold after this fader's last proposal. */
  let held: number | null = null;
  /** The tempo the anchor was last checked against: the same tempo again changes nothing. */
  let found: number | null = null;
  /** What the tempo's range refused of the last proposal, played here (1 = none, 0 = a stop). */
  let residual = 1;

  /** Speed as it plays: snapped in Tape with Quantize, never backwards from a stream. */
  const speed = () => {
    const stored = num(values.speed, 100);
    const played = values.stretch === 'tape' && values.quantize === 'on' ? snapSpeed(stored) : stored;
    return source.backend() === 'stream' ? Math.max(0, played) : played;
  };
  const factor = () => Math.abs(speed()) / 100;

  /**
   * A tempo that isn't this fader's doing already holds the fader where it sits: the anchor is what
   * the fader multiplies to reach it, and nothing of a request is left. Any tempo other than the one
   * it last found re-anchors, so a slow sweep by someone else is never mistaken for its own.
   */
  const reconcile = () => {
    const { following, tempo } = transport.snapshot();
    if (!following || !(tempo !== null && tempo > 0)) {
      anchor = null;
      held = null;
      found = null;
      residual = 1;
      return;
    }
    if (anchor !== null && held !== null && Math.abs(tempo / held - 1) < OWN_TEMPO) {
      // Its own proposal, as the transport stored it. `held` stays put, so a sweep by someone else
      // can't creep past the tolerance one step at a time.
      found = tempo;
      return;
    }
    if (anchor !== null && tempo === found) return;
    const stopped = factor() < STOP;
    anchor = stopped ? tempo : tempo / factor();
    held = null;
    found = tempo;
    residual = stopped ? 0 : 1;
  };

  /** A person or an axis moved the fader: propose the tempo, and keep what was refused. */
  const drive = () => {
    reconcile();
    if (anchor === null) return;
    const wanted = anchor * factor();
    if (!(wanted > 0)) {
      residual = 0; // a real stop: there is no zero tempo to propose
      return;
    }
    // Recorded before proposing: the transport answers at once, and its echo is this fader's own.
    held = transport.heldTempo(wanted);
    residual = held > 0 ? wanted / held : 1;
    transport.proposeTempo(wanted);
  };

  const applyRate = () => {
    const { following, followRatio, driftTrim } = transport.snapshot();
    const reverse = speed() < 0;
    // Following, the tempo already carries the fader; alone, the fader is the rate. Reverse plays no
    // drift correction: the shared clock's expected position runs forward only.
    const local = following ? residual : factor();
    const trim = reverse ? 0 : driftTrim;
    source.setReverse(reverse);
    source.setRate(Math.max(0, followRatio * local * (1 + trim)));
  };

  const applyPitch = () => source.setSemitones(engineSemitones(values, factor()));

  const applyCharacter = () => source.setCharacter({
    formantSemitones: num(values.formant, 0),
    formantCompensation: values.formantKeep === 'on',
    tonalityHz: num(values.tonality, 8000),
  });

  const applyLevel = () => {
    // Speed 0 is a stop on every backend: a stream or a plain buffer can only crawl at its rate
    // floor, so the unit silences its own output there.
    // A pinned speed plays at 100 % whatever is stored, so it is never a stop.
    const running = factor() < STOP && !source.speedPinned() ? 0 : 1;
    const gain = 10 ** (num(values.level, 0) / 20) * (1 - bypass) * running;
    output.gain.setTargetAtTime(gain, audio.context.currentTime, LEVEL_GLIDE_S);
  };

  const applyAll = () => {
    applyRate();
    applyPitch();
    applyCharacter();
    applyLevel();
  };

  source.route(output);
  reconcile();
  applyAll();
  const offTransport = transport.subscribe(() => {
    reconcile();
    applyRate();
  });
  const offSource = source.subscribe(applyAll);

  return {
    output,
    setParam(key, value) {
      if (values[key] === value) return; // a replayed value is no gesture
      const before = speed();
      values[key] = value;
      switch (key) {
        case 'speed':
        case 'stretch':
        case 'quantize':
          // Stretch and Quantize can change the speed as it plays (Tape snaps it); only a change of
          // it proposes a tempo. The pitch follows either way.
          if (speed() !== before) drive();
          applyRate();
          applyPitch();
          applyLevel();
          break;
        case 'pitch':
          applyPitch();
          break;
        case 'formant':
        case 'formantKeep':
        case 'tonality':
          applyCharacter();
          break;
        case 'level':
          applyLevel();
          break;
        default:
          break;
      }
    },
    restore(stored) {
      const before = speed();
      for (const key of Object.keys(values)) delete values[key];
      Object.assign(values, DEFAULTS, stored);
      // A restored speed sits in whatever tempo it finds, as at build; any other value keeps the
      // anchor and what the range refused.
      if (speed() !== before) {
        anchor = null;
        reconcile();
      }
      applyAll();
    },
    setBypass(next) {
      bypass = Math.min(1, Math.max(0, next));
      applyLevel();
    },
    locks: () => sinkLocks(source.backend(), { speedPinned: source.speedPinned() }),
    dispose() {
      offTransport();
      offSource();
      // Leave the track as the voice plays it alone: forward, at its pitch, with no character.
      source.setReverse(false);
      source.setSemitones(0);
      source.setCharacter({ formantSemitones: 0, formantCompensation: false, tonalityHz: 8000 });
      source.route(null);
      output.disconnect();
    },
  };
}
