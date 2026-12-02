/**
 * One LFO, on the main thread: the same definition, phase and shapes as `ps_synth.lib`'s `syn.lfo`,
 * so an LFO drawn or driving an axis here and one running inside a FAUST module agree.
 *
 * ## Why an LFO here is values, and where it is audio
 *
 * The Cosmic LFO once was an audio node connected to one audio parameter per axis. It became values
 * written into the axis when each dimension got its own settings and an axis started driving every
 * parameter mapped to it: one node per axis could serve neither. Values are right for what is drawn
 * and for slow sweeps, but every FAUST module smooths its controls (about 23 ms), so a value stream
 * loses depth and lags above about 2 Hz, and a room's peers, which hear the values at 30 a second,
 * hear another LFO above about 10 Hz. An LFO inside the audio costs almost nothing (nine of them
 * well under 1 % of a core, on a phone too). So: an LFO wired to a FAUST module's parameter runs in
 * the module (`syn.lfo`, from this same definition), and this module is for what reads values.
 * Measured at 15 Hz (`tests/audio/bankRate.test.ts`): in the audio a Tremolo's level keeps its full
 * depth on the ideal curve, a Multimode's cutoff its full octave; as values an axis keeps about 40 %.
 *
 * ## The model
 *
 * * **The seconds.** A free LFO counts seconds, not beats, so a tempo change never moves it: alone
 *   from where its clock started, in a room from the room's session clock, the same on every peer.
 *   `cyclesAt(hz, seconds)` is where an `hz` cycle stands then: the target.
 * * **The follower.** The LFO itself is a phasor at its rate, so turning the rate bends its speed and
 *   never moves its phase. It lands on the target when it starts; with a shared clock it is also
 *   pulled onto it (τ ≈ 50 ms, capped at ±½ of its speed), so peers converge and a rate change
 *   drifts, never jumps. Without one, it runs free.
 * * **Synced.** One cycle every n / d beats, read straight from the beat (`syncedAt`): no follower.
 * * **The value.** The Shape at phase + start × amplitude, −1 … 1; `inRange` puts it in a
 *   parameter's range around its middle.
 * * **The Shape** is one knob, 0 … 1, that scans six shapes: sine → triangle → ramp up → square →
 *   ramp down → random, a blend of the two neighbours between stops. The square, the ramps' drops and
 *   a random step take `LFO_EDGE_S`, so no stop clicks on a level or a delay line.
 *
 * Pure and allocation-free per sample: a follower is one small object, advanced in place.
 */

/** The Shape knob's stops, in its order (`ps_synth.lib`'s `shape` is the same 0 … 1 knob). */
export const LFO_SHAPES = ['sine', 'triangle', 'rampUp', 'square', 'rampDown', 'random'] as const;
export type LfoShape = (typeof LFO_SHAPES)[number];
/** Each stop's name, as a control reads it. */
export const LFO_SHAPE_NAMES: Readonly<Record<LfoShape, string>> = Object.freeze({
  sine: 'Sine', triangle: 'Triangle', rampUp: 'Ramp up', square: 'Square', rampDown: 'Ramp down', random: 'Random',
});
const LAST_STOP = LFO_SHAPES.length - 1;

/** Where a named shape sits on the Shape knob, 0 … 1. */
export const shapeStop = (shape: LfoShape): number => LFO_SHAPES.indexOf(shape) / LAST_STOP;

/**
 * The synced rates, slowest first: n / d quarter beats per cycle, or whole bars of the meter. The one
 * Beats table: the LFO bank's Beats, the modules' synced LFOs and the .dsp's `rateN` / `rateD` read
 * it by index. Indices are stored, so the table only ever grows at the end.
 */
export type LfoRate = { id: string; bars: number } | { id: string; n: number; d: number };
export const LFO_RATES: readonly LfoRate[] = Object.freeze([
  { id: '8 bars', bars: 8 },
  { id: '4 bars', bars: 4 },
  { id: '2 bars', bars: 2 },
  { id: '1 bar', bars: 1 },
  { id: '1/2', n: 2, d: 1 },
  { id: '1/4D', n: 3, d: 2 },
  { id: '1/4', n: 1, d: 1 },
  { id: '1/8D', n: 3, d: 4 },
  { id: '1/4T', n: 2, d: 3 },
  { id: '1/8', n: 1, d: 2 },
  { id: '1/16D', n: 3, d: 8 },
  { id: '1/8T', n: 1, d: 3 },
  { id: '1/16', n: 1, d: 4 },
  { id: '1/16T', n: 1, d: 6 },
  { id: '1/32', n: 1, d: 8 },
]);
export const DEFAULT_LFO_RATE = LFO_RATES.findIndex((rate) => rate.id === '1/4');

/** A rate index in the table (rounded, clamped). */
const rateAt = (value: number): LfoRate => LFO_RATES[Math.max(0, Math.min(LFO_RATES.length - 1, Math.round(Number.isFinite(value) ? value : DEFAULT_LFO_RATE)))];

/** Beats in one cycle of a synced rate (clamped to the table): n / d beats, or whole bars of a meter `beatsPerBar` long. */
export const lfoRateBeats = (value: number, beatsPerBar = 4): number => {
  const rate = rateAt(value);
  return 'bars' in rate ? rate.bars * beatsPerBar : rate.n / rate.d;
};

/** A rate index as its note value, clamped to the table. */
export const lfoRateName = (value: number): string => rateAt(value).id;

/** A square's edge, a ramp's drop and a random step take this long, seconds (`ps_synth.lib` EDGE). */
export const LFO_EDGE_S = 0.004;

/** The edge at `hz`, as a share of a cycle: never more than half of it. */
export const edgeAt = (hz: number): number => Math.min(0.5, LFO_EDGE_S * (Number.isFinite(hz) ? Math.max(0, hz) : 0));

/** What a free LFO is: its rate, shape, how far it swings and where in its cycle it starts. */
export interface LfoDefinition {
  hz: number;
  /** 0 … 1: the Shape knob, along `LFO_SHAPES`. */
  shape: number;
  /** 0 … 1: the swing, as a share of ±1. */
  amplitude: number;
  /** 0 … 1: the phase it starts at. */
  start: number;
}

/** An LFO running: its phase (0 … 1) and which cycle it is on (mod 65536, as the DSP counts). */
export interface LfoFollower {
  phase: number;
  cycle: number;
}

const COUNT = 65536;
/** The pull's time constant, seconds. */
const PULL_TAU_S = 0.05;
/** The seconds wrap here, as the DSP's do (`musicalTime.ts`, WRAP_SECONDS). */
const WRAP_SECONDS = 262144;

const wrap = (x: number): number => x - Math.floor(x);
/** 0 … 1; anything not a number is 0. */
const unit = (x: number): number => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

/**
 * Where an `hz` cycle stands `seconds` in: how many it has run (mod 65536) and its phase. The rate
 * counts to 1/1024 Hz, as the DSP's target does: a smoothed rate settles a hair off its knob,
 * differently on every peer, and counted for hours that hair is a cycle.
 */
export function cyclesAt(hz: number, seconds: number, out: LfoFollower = { phase: 0, cycle: 0 }): LfoFollower {
  const total = (Math.floor(Math.fround(hz) * 1024 + 0.5) / 1024) * (Math.max(0, seconds) % WRAP_SECONDS);
  const whole = Math.floor(total);
  out.phase = total - whole;
  out.cycle = ((whole % COUNT) + COUNT) % COUNT;
  return out;
}

/** One cycle every n / d beats, from beat 0: its phase and which cycle (mod 65536). */
export function syncedAt(n: number, d: number, beats: number, out: LfoFollower = { phase: 0, cycle: 0 }): LfoFollower {
  const cycles = (beats * d) / n;
  const whole = Math.floor(cycles);
  out.phase = cycles - whole;
  out.cycle = ((whole % COUNT) + COUNT) % COUNT;
  return out;
}

/** A follower, landed on `target`. */
export function land(follower: LfoFollower, target: LfoFollower): LfoFollower {
  follower.phase = target.phase;
  follower.cycle = target.cycle;
  return follower;
}

/**
 * Advance `follower` by `dtSec` at `hz`. With `target` (a shared clock's phase now) it is pulled onto
 * it, and takes the target's count, carried across a wrap the two are on either side of; without,
 * it runs free and counts its own wraps.
 */
export function advance(follower: LfoFollower, hz: number, dtSec: number, target: LfoFollower | null = null): LfoFollower {
  const dt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;
  const inc = Number.isFinite(hz) ? Math.max(0, hz) * dt : 0;
  if (!target) {
    const next = follower.phase + inc;
    const wraps = Math.floor(next);
    follower.phase = next - wraps;
    follower.cycle = (follower.cycle + wraps) % COUNT;
    return follower;
  }
  const gap = (p: number) => wrap(target.phase - p + 0.5) - 0.5;
  // Against where the phasor is about to be (the target is now's), the share of the gap τ closes in
  // dt: never past it, however long a tick.
  const pull = Math.max(-0.5 * inc, Math.min(0.5 * inc, gap(follower.phase + inc) * (1 - Math.exp(-dt / PULL_TAU_S))));
  follower.phase = wrap(follower.phase + inc + pull);
  follower.cycle = (((target.cycle + Math.floor(target.phase - gap(follower.phase))) % COUNT) + COUNT) % COUNT;
  return follower;
}

// `ps_notes.lib`'s draw, in the same 32-bit integers, so a random shape holds the same values here.
const mix32 = (x: number): number => x ^ (x >> 16);
const hash = (x: number): number => mix32(Math.imul(mix32(Math.imul(mix32(x | 0), 73244475)), 73244475));

/** A draw in [0, 1) from (room, slot, cycle): `nt.draw` with the room's number (0 alone). */
export function draw(room: number, slot: number, cycle: number): number {
  const seed = hash((hash(room) + slot) | 0) + (cycle | 0);
  return (hash(seed | 0) & 65535) / 65536;
}

const triangle = (p: number): number => 4 * Math.abs(wrap(p + 0.75) - 0.5) - 1;
/** Ramp up whose drop takes `e` of the cycle. */
const rampUp = (p: number, e: number): number => (p < 1 - e ? (2 * p) / (1 - e) - 1 : 1 - (2 * (p - (1 - e))) / Math.max(e, 1e-9));

/** Stop `i` of the Shape at phase `p`; `rnd` / `prev` are this cycle's and the last one's draw, `u` the phase before start. */
function stopAt(i: number, p: number, e: number, rnd: number, prev: number, u: number): number {
  switch (i) {
    // The DSP reads a 2048-cell table: within one cell of this.
    case 0: return Math.sin(2 * Math.PI * p);
    case 1: return triangle(p);
    case 2: return rampUp(p, e);
    case 3: return Math.max(-1, Math.min(1, triangle(p) / Math.max(2 * e, 1e-9)));
    case 4: return -rampUp(p, e);
    default: return 2 * (prev + (rnd - prev) * Math.min(1, u / Math.max(e, 1e-9))) - 1;
  }
}

/**
 * The Shape at phase `p` (0 … 1), −1 … 1. `shape` is the knob (0 … 1), `e` the edge (`edgeAt`),
 * `rnd` / `prev` this cycle's and the last cycle's draw, `u` the phase before start (a random step
 * glides from the cycle's start). As `ps_synth.lib`'s `shapeAt`.
 */
export function shapeAt(shape: number, p: number, e = 0, rnd = 0, prev = rnd, u = 1): number {
  const s = Math.max(0, Math.min(1, Number.isFinite(shape) ? shape : 0)) * LAST_STOP;
  const i = Math.min(LAST_STOP - 1, Math.floor(s));
  const t = s - i;
  const a = stopAt(i, p, e, rnd, prev, u);
  return t === 0 ? a : a * (1 - t) + stopAt(i + 1, p, e, rnd, prev, u) * t;
}

/** The LFO's value at its follower's phase, −1 … 1: the Shape at phase + start, times the amplitude. */
export function valueAt(def: LfoDefinition, follower: LfoFollower, room = 0, slot = 0): number {
  const p = wrap(follower.phase + def.start);
  // Only a knob past ramp down reaches the random stop: no draw otherwise.
  const random = def.shape * LAST_STOP > LAST_STOP - 1;
  const rnd = random ? draw(room, slot, follower.cycle) : 0;
  const prev = random ? draw(room, slot, follower.cycle - 1) : 0;
  return shapeAt(def.shape, p, edgeAt(def.hz), rnd, prev, follower.phase) * unit(def.amplitude);
}

/**
 * A rate folded by octaves into [min, max]: halved or doubled until it fits, so it stays the same
 * note an octave away rather than being clamped to a rate that is no octave of it. Null for 0 or not
 * a number: no octave of it exists.
 */
export function foldHz(hz: number, min: number, max: number): number | null {
  if (!Number.isFinite(hz) || hz === 0) return null;
  let f = Math.abs(hz);
  while (f < min) f *= 2;
  while (f > max) f /= 2;
  return Math.min(max, Math.max(min, f));
}

/** A World rate: the planet's value, ×2 per `octave` (the ×½ / ×2 steps), folded into [min, max]. */
export function worldHz(value: number, octave: number, min: number, max: number): number | null {
  return foldHz(value * 2 ** Math.round(Number.isFinite(octave) ? octave : 0), min, max);
}

/** A value of −1 … 1 in a parameter's range: its middle, swung by half the range. Clamped. */
export function inRange(value: number, min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return Math.min(hi, Math.max(lo, (lo + hi) / 2 + (value * (hi - lo)) / 2));
}
