/**
 * The Hybrid Drum Synth's pads: the eleven types (spec §3), the default kit (§4), and each pad's
 * values as its lane takes them (§5). Pure: the note layer calls `kitPads` whenever a value it reads
 * changes, the panel and the screen read the same types.
 *
 * Everything that costs a transcendental function is computed here, once per change, at the
 * context's sample rate: the modes' coefficients, every envelope's fall a sample, the filters' g. The
 * .dsp only runs resonators, oscillators and envelopes on them.
 */
import type { KitPad, KitPadPitch, ParamValues } from '../../../schema';

/** A material's modes: ratios to the fundamental, start gains, and damping α (higher modes ring shorter). */
interface Material { ratios: readonly number[]; gains: readonly number[]; damping: number }

// Spec §5.3: an ideal circular membrane, a free bar, a church bell's partials (hum, prime, tierce,
// quint, nominal …), and jingles (set by ear).
const MEMBRANE: Material = { ratios: [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501], gains: [1, 0.7, 0.5, 0.45, 0.35, 0.3, 0.25, 0.2], damping: 1 };
const WOOD: Material = { ratios: [1, 2.756, 5.404, 8.933], gains: [1, 0.5, 0.25, 0.12], damping: 1.5 };
const BELL: Material = { ratios: [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011], gains: [0.6, 1, 0.8, 0.6, 0.9, 0.4, 0.35, 0.3], damping: 0.3 };
const JINGLES: Material = { ratios: [1, 1.47, 2.09, 2.56, 2.99, 3.66], gains: [1, 0.9, 0.8, 0.8, 0.7, 0.6], damping: 0.6 };

export type NoiseKind = 'click' | 'wires' | 'air' | 'hiss' | 'shake';

/** One type (spec §3): what each layer is, and its designed length. */
export interface DrumType {
  id: string;
  name: string;
  /** Six characters at most: a pad's label. */
  short: string;
  osc: null | 'sine' | 'two' | 'metal';
  /** The sine's base (Hz), or the metal's lowest square. */
  oscHz: number;
  /** The pitch sweep: octaves above at the strike, and the time it is gone in (ms). */
  sweep: number;
  sweepMs: number;
  body: Material | null;
  /** How many of the material's modes ring. */
  modes: number;
  /** The body's fundamental, Hz. */
  bodyHz: number;
  noise: NoiseKind | null;
  /** Where the noise's filter sits, Hz. */
  noiseHz: number;
  /** The designed length T, ms. */
  length: number;
  /** Each layer's length, as a share of T (the oscillator's and the noise's where they have one). */
  oscShare: number;
  bodyShare: number;
  noiseShare: number;
  /** Each layer's level in the type's balance. */
  oscGain: number;
  bodyGain: number;
  noiseGain: number;
  /** The whole type's level: a lone pad at default, velocity 127, peaks near −6 dBFS at the output. */
  level: number;
}

const type = (t: Omit<DrumType, 'level'> & { level?: number }): DrumType => Object.freeze({ level: 1, ...t });

/**
 * The eleven types (spec §3), in the menu's order. The tuned values are the spec's starting points;
 * `level` is measured (a test holds every type's peak).
 */
export const TYPES: readonly DrumType[] = Object.freeze([
  type({ id: 'kick', name: 'Kick', short: 'Kick', osc: 'sine', oscHz: 50, sweep: 3, sweepMs: 40, body: MEMBRANE, modes: 3, bodyHz: 50, noise: 'click', noiseHz: 2000, length: 450, oscShare: 1, bodyShare: 0.25, noiseShare: 0, oscGain: 1, bodyGain: 0.5, noiseGain: 0.25, level: 0.767 }),
  type({ id: 'snare', name: 'Snare', short: 'Snare', osc: 'two', oscHz: 180, sweep: 0.5, sweepMs: 10, body: MEMBRANE, modes: 6, bodyHz: 180, noise: 'wires', noiseHz: 4000, length: 220, oscShare: 0.5, bodyShare: 0.6, noiseShare: 0.7, oscGain: 0.5, bodyGain: 0.5, noiseGain: 0.8, level: 0.912 }),
  type({ id: 'tom', name: 'Tom', short: 'Tom', osc: 'sine', oscHz: 120, sweep: 0.5, sweepMs: 50, body: MEMBRANE, modes: 6, bodyHz: 120, noise: null, noiseHz: 0, length: 400, oscShare: 1, bodyShare: 1, noiseShare: 0, oscGain: 0.6, bodyGain: 0.8, noiseGain: 0, level: 0.724 }),
  type({ id: 'rim', name: 'Rim', short: 'Rim', osc: 'sine', oscHz: 1700, sweep: 0, sweepMs: 0, body: WOOD, modes: 3, bodyHz: 1100, noise: 'click', noiseHz: 2000, length: 60, oscShare: 8 / 60, bodyShare: 1, noiseShare: 0, oscGain: 0.3, bodyGain: 1, noiseGain: 0.3, level: 0.741 }),
  type({ id: 'clap', name: 'Clap', short: 'Clap', osc: null, oscHz: 0, sweep: 0, sweepMs: 0, body: null, modes: 0, bodyHz: 0, noise: 'air', noiseHz: 1100, length: 250, oscShare: 0, bodyShare: 0, noiseShare: 1, oscGain: 0, bodyGain: 0, noiseGain: 1, level: 8.41 }),
  type({ id: 'hat', name: 'Hat', short: 'Hat', osc: 'metal', oscHz: 205, sweep: 0, sweepMs: 0, body: null, modes: 0, bodyHz: 0, noise: 'hiss', noiseHz: 7000, length: 60, oscShare: 1, bodyShare: 0, noiseShare: 0.8, oscGain: 0.6, bodyGain: 0, noiseGain: 0.5, level: 4.32 }),
  type({ id: 'cymbal', name: 'Cymbal', short: 'Cymbl', osc: 'metal', oscHz: 205 * 2 ** (-1 / 12), sweep: 0, sweepMs: 0, body: JINGLES, modes: 6, bodyHz: 3000, noise: 'hiss', noiseHz: 5000, length: 1600, oscShare: 1, bodyShare: 1, noiseShare: 0.8, oscGain: 0.4, bodyGain: 0.3, noiseGain: 0.5, level: 2.16 }),
  type({ id: 'shaker', name: 'Shaker', short: 'Shakr', osc: null, oscHz: 0, sweep: 0, sweepMs: 0, body: JINGLES, modes: 6, bodyHz: 5000, noise: 'shake', noiseHz: 5000, length: 180, oscShare: 0, bodyShare: 0.7, noiseShare: 1, oscGain: 0, bodyGain: 0.3, noiseGain: 1, level: 4.9 }),
  type({ id: 'wood', name: 'Wood', short: 'Wood', osc: null, oscHz: 0, sweep: 0, sweepMs: 0, body: WOOD, modes: 4, bodyHz: 700, noise: null, noiseHz: 0, length: 120, oscShare: 0, bodyShare: 1, noiseShare: 0, oscGain: 0, bodyGain: 1, noiseGain: 0, level: 0.822 }),
  type({ id: 'bell', name: 'Bell', short: 'Bell', osc: null, oscHz: 0, sweep: 0, sweepMs: 0, body: BELL, modes: 8, bodyHz: 520, noise: null, noiseHz: 0, length: 2500, oscShare: 0, bodyShare: 1, noiseShare: 0, oscGain: 0, bodyGain: 1, noiseGain: 0, level: 0.596 }),
  type({ id: 'empty', name: 'Empty', short: '—', osc: null, oscHz: 0, sweep: 0, sweepMs: 0, body: null, modes: 0, bodyHz: 0, noise: null, noiseHz: 0, length: 0, oscShare: 0, bodyShare: 0, noiseShare: 0, oscGain: 0, bodyGain: 0, noiseGain: 0 }),
]);
export const TYPE_BY_ID: Readonly<Record<string, DrumType>> = Object.freeze(Object.fromEntries(TYPES.map((t) => [t.id, t])));

/** Snap moves a sweep or a click: only these types have one (spec §4). */
export const SNAP_TYPES: readonly string[] = ['kick', 'snare', 'tom', 'rim'];

/** One pad of the default kit (spec §4): the Drum Sequencer's voice, its GM key and name, its type and what differs from it. */
export interface PadDefault {
  key: number;
  name: string;
  short: string;
  type: string;
  tune?: number;
  decay?: number;
  tone?: number;
  body?: number;
  choke?: string;
}

/** The default kit: the Drum Sequencer's voices 1 … 16 on their GM keys (spec §4). */
export const PADS: readonly PadDefault[] = Object.freeze([
  { key: 36, name: 'Kick', short: 'Kick', type: 'kick' },
  { key: 38, name: 'Snare', short: 'Snare', type: 'snare' },
  { key: 37, name: 'Side stick', short: 'Rim', type: 'rim' },
  { key: 39, name: 'Clap', short: 'Clap', type: 'clap' },
  { key: 42, name: 'Closed hat', short: 'HhCl', type: 'hat', choke: '1' },
  { key: 46, name: 'Open hat', short: 'HhOp', type: 'hat', decay: 6, choke: '1' },
  { key: 45, name: 'Low tom', short: 'TomLo', type: 'tom', tune: -5, decay: 1.2 },
  { key: 47, name: 'Mid tom', short: 'TomMd', type: 'tom' },
  { key: 50, name: 'High tom', short: 'TomHi', type: 'tom', tune: 5, decay: 0.85 },
  { key: 51, name: 'Ride', short: 'Ride', type: 'cymbal', tune: 5, decay: 1.5, tone: -30 },
  { key: 49, name: 'Crash', short: 'Crash', type: 'cymbal' },
  { key: 70, name: 'Maracas', short: 'Marcs', type: 'shaker', body: -60 },
  { key: 54, name: 'Tambourine', short: 'Tamb', type: 'shaker', decay: 1.3 },
  { key: 76, name: 'Wood block', short: 'Block', type: 'wood' },
  { key: 40, name: 'Electric snare', short: 'ElSnr', type: 'snare', tune: 3, decay: 0.7, tone: 40 },
  { key: 55, name: 'Splash', short: 'Splash', type: 'cymbal', tune: 7, decay: 0.4 },
] satisfies PadDefault[]);

export const PAD_COUNT = PADS.length;
/** `01` … `16`. */
export const nn = (pad: number): string => String(pad).padStart(2, '0');
/** A pad's stored key: `tune01`, `type16`. */
export const padKey = (base: string, pad: number): string => `${base}${nn(pad)}`;

/** The pad set a swap exchanges and the note layer reads: the type, the eight knobs, the choke group. */
export const PAD_KNOBS = ['tune', 'decay', 'tone', 'snap', 'body', 'noise', 'level', 'pan'] as const;
export const PAD_SET = ['type', ...PAD_KNOBS, 'choke'] as const;
/** A pad knob at the type as designed: the middle of each (spec §4). */
export const PAD_MIDDLE: Readonly<Record<(typeof PAD_KNOBS)[number], number>> = Object.freeze({ tune: 0, decay: 1, tone: 0, snap: 0, body: 0, noise: 0, level: 0, pan: 0 });

/** A pad's stored default (spec §4's kit table). */
export function padDefault(base: (typeof PAD_SET)[number], pad: number): number | string {
  const d = PADS[pad - 1];
  if (base === 'type') return d.type;
  if (base === 'choke') return d.choke ?? 'off';
  return (d as unknown as Record<string, number | undefined>)[base] ?? PAD_MIDDLE[base];
}

/** A stored value as a number, or `fallback` when it is missing or not one. */
export const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
/** dB → gain, −60 dB read as silence. */
const db = (x: number): number => (x <= -60 ? 0 : 10 ** (x / 20));

/** The type a pad plays at these values (its default when the stored one is unknown). */
export function padType(values: ParamValues, pad: number): DrumType {
  return TYPE_BY_ID[String(values[padKey('type', pad)] ?? PADS[pad - 1].type)] ?? TYPE_BY_ID[PADS[pad - 1].type];
}

/** A pad's mute (0 / 1): set on the screen, a muted pad never strikes. */
export const muteKey = (pad: number): string => padKey('mute', pad);
export const padMuted = (values: ParamValues, pad: number): boolean => num(values[muteKey(pad)], 0) >= 1;

/** A pad's sound now, the kit's Tune, Decay and Tone folded in (spec §5's notation). */
export interface PadNow {
  type: DrumType;
  /** Semitones: the pad's Tune plus the kit's. */
  tune: number;
  /** The pad's length T, ms. */
  length: number;
  /** −1 … 1: the pad's Tone plus the kit's. */
  tone: number;
  /** 0 … 2: the sweep's depth and the click's level. */
  snap: number;
  /** Linear gains, 0 where the type has no such layer. */
  body: number;
  noise: number;
  level: number;
  /** −1 … 1. */
  pan: number;
  choke: number;
}

export function padNow(values: ParamValues, pad: number): PadNow {
  const t = padType(values, pad);
  const v = (base: (typeof PAD_KNOBS)[number]) => num(values[padKey(base, pad)], padDefault(base, pad) as number);
  const choke = String(values[padKey('choke', pad)] ?? padDefault('choke', pad));
  return {
    type: t,
    tune: v('tune') + num(values.tune, 0),
    length: t.length * v('decay') * num(values.decay, 100) / 100,
    tone: Math.max(-1, Math.min(1, (v('tone') + num(values.tone, 0)) / 100)),
    snap: 1 + Math.max(-1, Math.min(1, v('snap') / 100)),
    body: t.body ? db(v('body')) : 0,
    noise: t.noise ? db(v('noise')) : 0,
    level: db(v('level')),
    pan: Math.max(-1, Math.min(1, v('pan') / 100)),
    choke: choke === 'off' ? 0 : Math.max(0, Math.round(Number(choke)) || 0),
  };
}

/** The longest a strike keeps its lane (spec §2.2), seconds: every layer falls to −60 dB within it. */
export const MAX_RING_SECONDS = 10;
const MAX_RING_MS = MAX_RING_SECONDS * 1000;

/** Where the noise's tail starts falling, ms: after the clap's bursts, after the shaker's swell. */
const tailStart = (kind: NoiseKind | null) => (kind === 'air' ? 27 : kind === 'shake' ? 15 : 0);

/** A pad's lengths now, ms, each capped at the longest ring: each layer's and the whole ring (its busy time). */
export function padLengths(p: PadNow): { osc: number; body: number; noise: number; ring: number } {
  const t = p.type;
  const osc = t.osc ? (t.id === 'rim' ? 8 * p.length / t.length : t.oscShare * p.length) : 0;
  const bodyBase = t.bodyShare * p.length;
  // The longest mode: a ratio under 1 (a bell's hum) rings longer than the body's length.
  const body = t.body && p.body > 0
    ? Math.max(...t.body.ratios.slice(0, t.modes).map((r) => bodyBase * r ** (-t.body!.damping * (1 - 0.5 * p.tone))))
    : 0;
  const noise = !t.noise || p.noise === 0 ? 0
    : t.noise === 'click' ? 2
      : t.noise === 'air' || t.noise === 'shake' ? tailStart(t.noise) + p.length
        : t.noiseShare * p.length;
  const capped = { osc: Math.min(MAX_RING_MS, osc), body: Math.min(MAX_RING_MS, body), noise: Math.min(MAX_RING_MS, noise) };
  return { ...capped, ring: Math.max(capped.osc, capped.body, capped.noise) };
}

/** Hz → MIDI key (A4 = 69). */
const keyOf = (hz: number) => 69 + 12 * Math.log2(hz / 440);
/** The fall a sample that takes a level to −60 dB over `ms`. */
const fallOver = (ms: number, sr: number) => (ms > 0 ? 0.001 ** (1 / Math.max(1, (ms / 1000) * sr)) : 0);
/** A one-pole's coefficient for a time constant of `ms`. */
const poleOf = (ms: number, sr: number) => (ms > 0 ? Math.exp(-1 / Math.max(1, (ms / 1000) * sr)) : 0);
/** A state-variable stage's g for a cutoff, under 0.45 · SR. */
const svfG = (hz: number, sr: number) => Math.tan(Math.PI * Math.min(hz, 0.45 * sr) / sr);

const MODES = 'ABCDEFGH';
/** The noise's filter by kind: its Q (k = 1 / Q), and how much band-pass and high-pass it mixes. */
const NOISE_FILTER: Readonly<Record<NoiseKind, { k: number; bp: number; hp: number }>> = Object.freeze({
  click: { k: 1.41, bp: 0, hp: 1 },
  wires: { k: 1, bp: 0.7, hp: 0.7 },
  air: { k: 0.5, bp: 1, hp: 0 },
  hiss: { k: 1.41, bp: 0, hp: 1 },
  shake: { k: 0.7, bp: 1, hp: 0 },
});

/** What a pad's strike writes into its lane (the .dsp's lane controls), at sample rate `sr`. */
export function padLanes(p: PadNow, sr: number): Record<string, number> {
  const t = p.type;
  const lengths = padLengths(p);
  const ratio = 2 ** (p.tune / 12);
  const toneOct = 1.5 * p.tone;
  const out: Record<string, number> = {};

  // The oscillator (§5.2).
  const sine = t.osc === 'sine' || t.osc === 'two';
  out.oKey = sine ? keyOf(t.oscHz) + p.tune : 60;
  out.oSweep = sine ? 12 * t.sweep * p.snap : 0;
  out.oSweepK = poleOf(t.sweepMs / 3, sr);
  out.oSine = sine ? t.oscGain : 0;
  out.oTwo = t.osc === 'two' ? t.oscGain * 0.7 : 0;
  out.oRatio = 330 / 180;
  out.oMetal = t.osc === 'metal' ? t.oscGain : 0;
  out.oMetalHz = (t.osc === 'metal' ? t.oscHz : 205) * ratio;
  out.oBpG = svfG(8000 * 2 ** toneOct, sr);
  out.oBpK = 0.7;
  out.oDecay = fallOver(lengths.osc, sr);

  // The body (§5.3): the strike's low-pass (its pole at velocity 0 and 127: the pad's cutoff, half an
  // octave down or up), then each mode's gain and coefficients.
  const excHz = 2000 * 2 ** (3 * p.tone);
  const excPole = (octaves: number) => Math.exp(-2 * Math.PI * Math.min(excHz * 2 ** octaves, 0.45 * sr) / sr);
  out.bExcLo = excPole(-0.75);
  out.bExcHi = excPole(0.75);
  const material = t.body;
  const used = material ? material.gains.slice(0, t.modes) : [];
  const sum = used.reduce((a, b) => a + b, 0) || 1;
  const bodyMs = t.bodyShare * p.length;
  for (let i = 0; i < 8; i += 1) {
    const m = MODES[i];
    const hz = material && i < t.modes ? t.bodyHz * material.ratios[i] * ratio : 0;
    const audible = material !== null && i < t.modes && hz < 0.45 * sr && p.body > 0;
    const t60 = audible ? bodyMs * material!.ratios[i] ** (-material!.damping * (1 - 0.5 * p.tone)) : 0;
    const R = audible ? fallOver(Math.min(t60, MAX_RING_MS), sr) : 0;
    out[`g${m}`] = audible ? (material!.gains[i] / sum) * t.bodyGain * p.body : 0;
    out[`c${m}`] = audible ? -2 * R * Math.cos(2 * Math.PI * hz / sr) : 0;
    out[`r${m}`] = R * R;
  }

  // The noise (§5.4): its filter, whose mix carries the layer's level (the click's follows Snap),
  // and its envelope (bursts that jump to 1, then a tail at `nTail` of that).
  const kind = t.noise;
  const filter = kind ? NOISE_FILTER[kind] : NOISE_FILTER.hiss;
  const gain = kind ? t.noiseGain * p.noise * (kind === 'click' ? p.snap : 1) : 0;
  const samples = (ms: number) => Math.round((ms / 1000) * sr);
  out.nG = svfG((t.noiseHz || 4000) * 2 ** toneOct, sr);
  out.nK = filter.k;
  out.nBp = filter.bp * gain;
  out.nHp = filter.hp * gain;
  out.nCount = kind === 'click' ? 1 : kind === 'air' ? 4 : 0;
  out.nGap = kind === 'air' ? samples(9) : 1;
  out.nBurstK = poleOf(kind === 'air' ? 3 : 0.6, sr);
  out.nTailAt = kind === 'air' ? samples(27) : 0;
  out.nSwell = kind === 'shake' ? 1 / Math.max(1, samples(15)) : 1;
  out.nTailK = fallOver(lengths.noise - tailStart(kind), sr);
  out.nTail = !kind || kind === 'click' ? 0 : kind === 'air' ? 0.55 : 1;

  // The lane: the pad's level (the type's in it) and its equal-power pan (§5.6).
  const theta = (1 + p.pan) * Math.PI / 4;
  out.out = t.id === 'empty' ? 0 : t.level * p.level;
  out.panL = Math.cos(theta);
  out.panR = Math.sin(theta);
  return out;
}

/**
 * What of a pad's lanes follows a strike's tune, as `padLanes` makes them from the pad's own Tune: the
 * sines' key, the metal's lowest square, and each ringing mode's angle. A pad with none of them (noise
 * alone) has no pitch.
 */
export function padPitch(p: PadNow, sr: number): KitPadPitch | undefined {
  const t = p.type;
  const ratio = 2 ** (p.tune / 12);
  const sine = t.osc === 'sine' || t.osc === 'two';
  const turns: NonNullable<KitPadPitch['turns']>[number][] = [];
  const material = t.body;
  if (material && p.body > 0) {
    const bodyMs = t.bodyShare * p.length;
    const sum = material.gains.slice(0, t.modes).reduce((a, b) => a + b, 0) || 1;
    // Every mode the type has, those out of reach at the pad's own pitch too: a tune may bring one back.
    for (let i = 0; i < t.modes && i < 8; i += 1) {
      const hz = t.bodyHz * material.ratios[i] * ratio;
      const t60 = bodyMs * material.ratios[i] ** (-material.damping * (1 - 0.5 * p.tone));
      const R = fallOver(Math.min(t60, MAX_RING_MS), sr);
      turns.push({
        lane: `c${MODES[i]}`, amp: -2 * R, angle: 2 * Math.PI * hz / sr,
        gain: `g${MODES[i]}`, level: (material.gains[i] / sum) * t.bodyGain * p.body, ring: `r${MODES[i]}`, decay: R * R,
      });
    }
  }
  if (!sine && t.osc !== 'metal' && !turns.length) return undefined;
  return { ...(sine ? { keys: ['oKey'] } : null), ...(t.osc === 'metal' ? { rates: ['oMetalHz'] } : null), ...(turns.length ? { turns } : null) };
}

/**
 * Each pad's last few computations, by what it is made of (the sample rate, the kit's Tune, Decay and Tone,
 * its own set): a value that moves one pad recomputes only that one, and an unchanged pad keeps its
 * object. A few per pad, so two kits (two dimensions) don't evict each other. Null: an Empty pad.
 */
const padCache: Array<Array<{ inputs: string; made: KitPad | null }>> = Array.from({ length: PAD_COUNT + 1 }, () => []);
const PAD_CACHE_PER_PAD = 4;

/**
 * Every sounding pad as the note layer plays it (the definition's `kit`): an Empty pad is left out, and
 * a muted one, so its key reaches no lane: it takes no voice and chokes nothing.
 */
export function kitPads(values: ParamValues, { sampleRate }: { sampleRate: number }): KitPad[] {
  const pads: KitPad[] = [];
  for (let pad = 1; pad <= PAD_COUNT; pad += 1) {
    if (padMuted(values, pad)) continue;
    const inputs = [sampleRate, values.tune, values.decay, values.tone, ...PAD_SET.map((base) => values[padKey(base, pad)])].join('|');
    const recent = padCache[pad];
    let hit = recent.find((entry) => entry.inputs === inputs);
    if (!hit) {
      const p = padNow(values, pad);
      hit = { inputs, made: p.type.id === 'empty' ? null : { key: PADS[pad - 1].key, lanes: padLanes(p, sampleRate), busy: padLengths(p).ring / 1000, choke: p.choke, pitch: padPitch(p, sampleRate) } };
      recent.unshift(hit);
      if (recent.length > PAD_CACHE_PER_PAD) recent.pop();
    }
    if (hit.made) pads.push(hit.made);
  }
  return pads;
}

/**
 * Drag pad `a` onto pad `b` (spec §2.2): the two exchange their sounds (type, the eight knobs, choke);
 * the keys stay. Only the values that change, for one commit (one undo step, one room batch).
 */
export function swapPads(values: ParamValues, a: number, b: number): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  if (a === b) return out;
  for (const base of PAD_SET) {
    const ka = padKey(base, a);
    const kb = padKey(base, b);
    const va = (values[ka] ?? padDefault(base, a)) as number | string;
    const vb = (values[kb] ?? padDefault(base, b)) as number | string;
    if (va !== vb) {
      out[ka] = vb;
      out[kb] = va;
    }
  }
  return out;
}
