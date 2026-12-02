/**
 * The Multimode Filter's screen, the Trail: the filter's response on top, and below it the trail of
 * where its cutoff has been, falling from the curve like ink from a pen. Both share one frequency
 * axis, 20 Hz on the left to 20 kHz on the right, so the trail's head is the curve's cutoff.
 *
 *   Type       the curve's shape, its passband shaded: low-pass, high-pass, band-pass, notch, Morph
 *              between them (a list, bottom right); Model, Slope, Morph and Drive shape it too
 *   Cutoff     the number (top left) and the dashed line the trail swings around
 *   Resonance  the peak at the cutoff (a ladder, top right)
 *   Dry/wet    the meter (bottom left), and the curve flattening towards the input
 *   LFO        the trail's wave, the bank LFO the module reads (its Shape at its Depth, its rate how
 *              many cycles fall in the window); Amount its width, Phase and Spin pull the right
 *              channel apart (the white trail beside the green); the crosshair is Amount and Spin.
 *              Off, a dashed ghost shows what it would do
 *   Envelope   the trail kicked one way on each hit of a beat (Amount its reach and side,
 *              Sensitivity how far the soft hits go, Attack and Release the kick's rise and fall)
 *
 * The curve is the analog prototype of what `multimodeFilter.dsp` builds, as complex numbers, so the
 * dry/wet sum and Morph's crossfades read as they sound: the Clean state-variable stage with its taps
 * weighted per type (twice at 24 dB), and the ladder's four poles in their feedback loop.
 * `tests/audio/modules/multimodeFilter/multimodeFilter.test.ts` pins them to the compiled unit.
 *
 * At rest the trail is a demo: the last WINDOW_S of the modulation sum the .dsp makes, on a beat of
 * loud and soft hits. While a voice plays it is the unit's own `cutoffNow` reading, per channel, and
 * the curve follows the cutoff where it is now.
 */
import type {
  ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem,
} from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { formatHz } from '../../../panel';
import { connectionLfo, lfoCyclesAt } from '../../../sections';
import { figureBox, panelTime, screenMeter, screenNumeral } from '../../../screenKit';
import { LADDER_TYPES, TYPES, type FilterType } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

const F0 = 20;
const F1 = 20000;
const POINTS = 120;
/** The bargraph the unit reports its cutoff on: hundredths of an octave above 20 Hz, L · 1024 + R. */
export const CUTOFF_NOW = 'cutoffNow';
/** L and R differ by more than this, in octaves, before the screen draws them apart. */
const STEREO_OCT = 0.03;
/** The Clean 24 dB stage's second half runs at Q 0.71, as in the .dsp. */
const K2 = 1 / 0.7071;

/** The curve's band and dB range, plot heights: a curve under the floor runs along it. */
const CURVE: readonly [number, number] = [0.55, 0.95];
const DB_LO = -30;
const DB_HI = 24;
/** The trail's top, plot heights (now), and the px its bottom (WINDOW_S ago) keeps clear of Type's dots. */
const TRAIL_TOP = 0.47;
const TRAIL_CLEAR_PX = 24;
export const WINDOW_S = 2;
/** Moments along the trail, at rest and live. */
const STEPS = 250;
/** The demo beat: a hit every BEAT_S, loud and soft in turn (peaks), each dying away over HIT_S. */
const BEAT_S = 0.5;
const HITS = [0.5, 0.06] as const;
const HIT_S = 0.12;
/** The demo's clock: the follower runs at 1 ms, fine enough for the shortest attack; the trail takes every n-th. */
const DT = 0.001;
const EVERY = Math.round(WINDOW_S / DT / STEPS);
const WINDOW_TICKS = Math.round(WINDOW_S / DT);

export const kHz = formatHz;
const sign = (v: number): string => (v > 0 ? '+' : v < 0 ? '−' : '');
export const rateText = (v: number): string => `${v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v)} Hz`;
export const msText = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
export const octText = (v: number): string => `${sign(v)}${Math.abs(v).toFixed(1)} oct`;
export const degText = (v: number): string => `${Math.round(v)}°`;

const num = (v: unknown, d: number): number => (v === undefined || v === null || Number.isNaN(Number(v)) ? d : Number(v));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const clampF = (f: number): number => clamp(f, F0, F1);
const typeName = (t: string): string => TYPES.find((x) => x.value === t)?.name ?? 'Low-pass';
const MORPH_SEQ: readonly FilterType[] = ['lp', 'bp', 'hp', 'notch', 'lp'];
/** The response a Morph position is nearest to. */
export const morphName = (m: number): string => typeName(MORPH_SEQ[Math.round(clamp(m, 0, 1) * 4)]);

/** The type that plays: the ladder plays any type but high-pass as low-pass. */
export function effectiveType(values: ParamValues): FilterType {
  const type = String(values.type ?? 'lp') as FilterType;
  return values.model === 'ladder' && !LADDER_TYPES.includes(type) ? 'lp' : type;
}

/** The cutoff as the number shows it: whole Hz, then kHz with a decimal under 10 ("350", "1.2k", "20k"). */
export const cutoffNumeral = (f: number): string =>
  (f >= 9950 ? `${Math.round(f / 1000)}k` : f >= 1000 ? `${(f / 1000).toFixed(1)}k` : String(Math.round(f)));

// ── The response ────────────────────────────────────────────────────────────

type C = readonly [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: C, b: C): C => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };

/** The Clean stage's low-pass, band-pass and high-pass weights, as the .dsp sets them (notch = LP + HP). */
export function tapWeights(type: string, morph: number): { lp: number; bp: number; hp: number } {
  if (type === 'hp') return { lp: 0, bp: 0, hp: 1 };
  if (type === 'bp') return { lp: 0, bp: 1, hp: 0 };
  if (type === 'notch') return { lp: 1, bp: 0, hp: 1 };
  if (type !== 'morph') return { lp: 1, bp: 0, hp: 0 };
  const m = clamp(morph, 0, 1) * 4;
  const seg = Math.min(3, Math.floor(m));
  const u = m - seg;
  return [
    { lp: 1 - u, bp: u, hp: 0 },
    { lp: 0, bp: 1 - u, hp: u },
    { lp: u, bp: 0, hp: 1 },
    { lp: 1, bp: 0, hp: 1 - u },
  ][seg];
}

/** One Clean stage at w = f / fc: its weighted taps over 1 − w² + j·w·k. */
const cleanStage = (w: number, k: number, t: { lp: number; bp: number; hp: number }): C =>
  div([t.lp - t.hp * w * w, t.bp * k * w], [1 - w * w, k * w]);

/** Clean's k from resonance 0 … 1: Q 0.71 … about 11.7, as the .dsp. */
export const cleanK = (r: number): number => 1 / (0.7071 + Math.pow(r, 1.6) * 11);
/** The ladder's loop gain from resonance 0 … 1: it self-oscillates at 4. */
export const ladderK = (r: number): number => 4.2 * r;

/** The filter alone, as a complex gain at w = f / fc. */
function filterAt(w: number, values: ParamValues): C {
  const r = num(values.resonance, 0) / 100;
  const steep = String(values.slope ?? '12') === '24';
  if (values.model === 'ladder') {
    const k = ladderK(r);
    const one: C = [1, w];                      // 1 + jw, one pole's denominator
    const two = mul(one, one);
    const loop: C = [mul(two, two)[0] + k, mul(two, two)[1]];
    const hp = effectiveType(values) === 'hp';
    const jw2: C = [-w * w, 0];                // (jw)², a high-pass pair's numerator
    const top = steep ? (hp ? mul(jw2, jw2) : [1, 0] as C) : (hp ? mul(jw2, two) : two);
    const out = div(top, loop);
    return [out[0] * (1 + 0.5 * k), out[1] * (1 + 0.5 * k)];
  }
  const taps = tapWeights(String(values.type ?? 'lp'), num(values.morph, 0));
  const first = cleanStage(w, cleanK(r), taps);
  return steep ? mul(first, cleanStage(w, K2, taps)) : first;
}

/** The whole module's gain, dB, at f with the cutoff at fc: the filter, dry/wet, then trim. */
export function responseDb(values: ParamValues, f: number, fc: number): number {
  const mix = num(values.mix, 100) / 100;
  const h = filterAt(f / fc, values);
  const re = 1 - mix + mix * h[0];
  const im = mix * h[1];
  return 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-6)) + num(values.trim, 0);
}

/** The log-frequency grid the curve is sampled on, 20 Hz – 20 kHz. */
export const FREQS: readonly number[] = Array.from({ length: POINTS + 1 }, (_, i) => F0 * (F1 / F0) ** (i / POINTS));

// ── Where the cutoff is ─────────────────────────────────────────────────────

/** The unit's `cutoffNow` reading as Hz per channel. */
export function decodeCutoffNow(packed: number): { L: number; R: number } {
  const hz = (hundredths: number): number => clampF(F0 * 2 ** (hundredths / 100));
  const p = Math.max(0, Math.round(packed));
  return { L: hz(Math.floor(p / 1024)), R: hz(p % 1024) };
}

/** The trail, one cutoff per moment, oldest first, in octaves above 20 Hz, per channel. */
export interface Trail { L: number[]; R: number[] }

const OCT_MAX = Math.log2(F1 / F0);
const octOf = (f: number): number => Math.log2(clampF(f) / F0);

/** A few recent demos (several filters can sit in a rack), keyed on the values they read, oldest dropped first. */
const demoCache = new Map<string, Trail>();
const DEMOS_KEPT = 4;
const DEMO_KEYS = ['cutoff', 'lfoAmount', 'lfoPhase', 'lfoSpin', 'envAmount', 'envSensitivity', 'envAttack', 'envRelease'];

/** The bank LFO the module reads (its LFO tab's input), as the trail draws it. */
type BankLfo = ReturnType<typeof connectionLfo>;
/** What the LFO's draws depend on: which LFO (its random slot), its rate, Shape and Depth, and the room's seed. */
const lfoKey = (lfo: BankLfo, context: PanelContext): string => `${lfo.id}|${lfo.hz}|${lfo.values.shape}|${lfo.values.depth}|${context.room ?? 0}`;

/**
 * The demo: the cutoff over WINDOW_S as the .dsp sums it, cutoff · 2^(lfoAmount/2 · lfo + envAmount · env),
 * per channel, with only the modulators that are on (`lfo`, `env`). The LFO is the bank LFO the module
 * reads (its Shape at its Depth, at its rate); Phase and Spin move the right channel off it. The envelope follows a beat of
 * loud and soft hits as `amp_follower_ud` does, a lap ahead so the window starts mid-beat. Kept per
 * set of values: the host builds a fresh object on every render, and the follower is thousands of steps.
 */
export function demoTrail(values: ParamValues, lfo: BankLfo | null, env: boolean, context: PanelContext = {}): Trail {
  const key = `${lfo ? lfoKey(lfo, context) : '-'}|${+env}|${DEMO_KEYS.map((k) => values[k]).join('|')}`;
  const cached = demoCache.get(key);
  if (cached) return cached;
  const out = traceDemo(values, lfo, env, context);
  if (demoCache.size >= DEMOS_KEPT) demoCache.delete(demoCache.keys().next().value!);
  demoCache.set(key, out);
  return out;
}

function traceDemo(values: ParamValues, lfo: BankLfo | null, env: boolean, context: PanelContext): Trail {
  const base = octOf(num(values.cutoff, 20000));
  const amount = num(values.lfoAmount, 2) / 2;
  const rate = lfo?.hz ?? 0;
  const phase = num(values.lfoPhase, 0) / 360;
  const spin = num(values.lfoSpin, 0) / 100;
  const envAmount = num(values.envAmount, 3);
  const full = 10 ** (num(values.envSensitivity, -20) / 20);
  const attack = Math.max(1, num(values.envAttack, 10)) / 1000;
  const release = Math.max(10, num(values.envRelease, 200)) / 1000;
  const dt = DT;
  const total = 2 * WINDOW_TICKS;
  const every = EVERY;
  const up = Math.exp(-dt / attack);
  const down = Math.exp(-dt / release);
  const L: number[] = [];
  const R: number[] = [];
  let follow = 0;
  for (let i = 0; i <= total; i++) {
    const t = i * dt;
    const beat = Math.floor(t / BEAT_S);
    const level = HITS[beat % 2] * Math.exp(-(t - beat * BEAT_S) / HIT_S);
    follow = level > follow ? level + (follow - level) * up : level + (follow - level) * down;
    const j = i - total / 2;
    if (j < 0 || j % every) continue;
    const at = j * dt;
    const e = env ? envAmount * Math.min(1, follow / full) : 0;
    const l = lfo ? amount * lfoCyclesAt(lfo, rate * at, context) : 0;
    // The right channel: Spin runs it faster, else Phase offsets it (as the .dsp).
    const xr = spin > 0 ? rate * (1 + spin) * at : rate * at + phase;
    const r = lfo ? amount * lfoCyclesAt(lfo, xr, context) : 0;
    L.push(clamp(base + l + e, 0, OCT_MAX));
    R.push(clamp(base + r + e, 0, OCT_MAX));
  }
  return { L, R };
}

/** The LFO alone over the window, the left channel: the dashed ghost of what it would do while off. */
export function lfoGhost(values: ParamValues, lfo: BankLfo, context: PanelContext = {}): number[] {
  const base = octOf(num(values.cutoff, 20000));
  const amount = num(values.lfoAmount, 2) / 2;
  const out: number[] = [];
  for (let j = 0; j <= WINDOW_TICKS; j += EVERY) out.push(clamp(base + amount * lfoCyclesAt(lfo, lfo.hz * j * DT, context), 0, OCT_MAX));
  return out;
}

/** The live trail per panel (its owner): one slot per moment, the bin the head is on. */
interface History { L: Float32Array; R: Float32Array; bin: number; first: number }
const histories = new WeakMap<object, History>();

/** Records the unit's cutoff now at `now` s; the trail so far, oldest first. */
export function recordTrail(owner: object, L: number, R: number, now = panelTime()): Trail {
  const bin = Math.floor(now / (WINDOW_S / STEPS));
  let h = histories.get(owner);
  // A first reading, or one after a pause longer than the window: a fresh trail.
  if (!h || bin < h.bin || bin - h.bin >= STEPS) {
    h = { L: new Float32Array(STEPS), R: new Float32Array(STEPS), bin, first: bin };
    histories.set(owner, h);
  }
  // The moments since the last reading take this one: the cutoff held between readings.
  for (let b = h.bin + 1; b <= bin; b++) {
    h.L[b % STEPS] = L;
    h.R[b % STEPS] = R;
  }
  h.L[bin % STEPS] = L;
  h.R[bin % STEPS] = R;
  h.bin = bin;
  const from = Math.max(h.first, bin - STEPS + 1);
  const out: Trail = { L: [], R: [] };
  for (let b = from; b <= bin; b++) {
    out.L.push(h.L[b % STEPS]);
    out.R.push(h.R[b % STEPS]);
  }
  return out;
}

// ── The picture ─────────────────────────────────────────────────────────────

interface Picture {
  values: ParamValues;
  /** The cutoff set, and where the curve is drawn (the left channel's now while playing), Hz. */
  cutoff: number;
  now: number;
  /** The right channel's now, when it stands apart. */
  nowR: number | null;
  trail: Trail;
  /** What the LFO would draw while it is off. */
  ghost: number[] | null;
  /** Anything moves the cutoff. */
  moving: boolean;
  mix: number;
  off: boolean;
}

/** The scene: the curve over the trail, between the rails, the number and the meter in the left one. */
export function sweepScene(p: Picture, half: number, unit: number | undefined): SceneItem[] {
  const { left, right, edge } = figureBox(half, unit);
  const xa = left + edge;
  const xb = right - edge;
  const xOfOct = (o: number): number => xa + ((xb - xa) * o) / OCT_MAX;
  const xOf = (f: number): number => xOfOct(octOf(f));
  const yOf = (db: number): number => CURVE[0] + ((CURVE[1] - CURVE[0]) * (clamp(db, DB_LO, DB_HI) - DB_LO)) / (DB_HI - DB_LO);
  // Type's dots reach in from the right rail along the bottom: the trail ends above them.
  const t0 = TRAIL_CLEAR_PX / (unit ?? 115);
  const lit = !p.off;
  const thin = (unit ?? 115) < 200 ? 1.1 : 1.4;
  const values = p.off ? { ...p.values, mix: 0, trim: 0 } : p.values;
  const curveAt = (fc: number): Point[] => FREQS.map((f) => [xOf(f), yOf(responseDb(values, f, fc))] as const);

  const scene: SceneItem[] = [];
  // 0 dB: the input, what the curve departs from.
  scene.push({ pts: [[xa, yOf(0)], [xb, yOf(0)]], ink: 'muted', w: 1, op: 0.3 });
  // The passband shaded, then the curve where the cutoff is now (the right channel's beside it).
  const curve = curveAt(p.now);
  scene.push({ pts: [[xa, CURVE[0]], ...curve, [xb, CURVE[0]]], close: true, ink: 'none', fill: 'fg', fillOp: 0.07 });
  if (p.nowR !== null) scene.push({ pts: curveAt(p.nowR), ink: 'fg', w: 1, op: 0.35 });
  scene.push({ pts: curve, ink: 'fg', w: thin + 0.2, op: 0.9 });

  // The cutoff set: the line the trail swings around, up to the floor of the curve.
  const xc = xOf(p.cutoff);
  scene.push({ pts: [[xc, t0], [xc, CURVE[0]]], ink: 'muted', w: 1, op: 0.55, dash: '2 3' });

  // The trail: now at the top, falling to WINDOW_S ago at the bottom.
  const yOfStep = (i: number, n: number): number => TRAIL_TOP - ((TRAIL_TOP - t0) * (n - 1 - i)) / STEPS;
  const path = (octs: readonly number[]): Point[] => octs.map((o, i) => [xOfOct(o), yOfStep(i, octs.length)] as const);
  if (p.ghost) scene.push({ pts: path(p.ghost), ink: 'muted', w: 1, op: 0.5, dash: '2 3' });
  const live = lit && p.moving;
  if (p.nowR !== null || p.trail.R.some((o, i) => Math.abs(o - p.trail.L[i]) > STEREO_OCT)) {
    scene.push({ pts: path(p.trail.R), ink: 'fg', w: 1, op: lit ? 0.6 : 0.35 });
  }
  scene.push({ pts: path(p.trail.L), ink: live ? 'accent' : 'muted', w: thin, ...(live ? {} : { op: 0.7 }) });

  // The head: from the trail's top up to the cutoff on the curve.
  const xn = xOf(p.now);
  const yPeak = yOf(responseDb(values, p.now, p.now));
  scene.push({ pts: [[xn, TRAIL_TOP], [xn, yPeak]], ink: 'muted', w: 1, op: 0.45, dash: '1 2' });
  if (p.nowR !== null) scene.push({ c: [xOf(p.nowR), TRAIL_TOP], r: 1.8, fill: 'fg', ink: 'none' });
  scene.push({ c: [xn, TRAIL_TOP], r: 2.2, fill: live ? 'accent' : 'muted', ink: 'none' });
  scene.push({ c: [xn, yPeak], r: 2.2, fill: lit ? 'accent' : 'muted', ink: 'none' });

  // The number: Cutoff. The meter: Dry/wet.
  scene.push(...screenNumeral(cutoffNumeral(p.cutoff), half, unit, lit && p.mix > 0));
  scene.push(...screenMeter(half, unit, p.mix, { lit: lit && p.mix > 0 }));
  return scene;
}

// ── The screen ──────────────────────────────────────────────────────────────

/** The screen for a set of stored values (missing keys read as the default). */
export function multimodeFilterScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, playing = false, readings = null, owner, context = {} } = options;
  const type = effectiveType(values);
  const cutoff = clampF(num(values.cutoff, 20000));
  // The LFO tab's hexagon: the connection into the cutoff on or off.
  const lfoOn = values.lfoOn === 'on';
  const lfo = connectionLfo(values, context, 'lfo');
  const envOn = values.envEnabled === 'on';
  const mix = clamp(num(values.mix, 100) / 100, 0, 1);

  // Live: the unit's cutoff per channel, recorded per panel. At rest: the demo.
  const packed = playing && !bypassed ? readings?.[CUTOFF_NOW] : undefined;
  let trail: Trail;
  let now = cutoff;
  let nowR: number | null = null;
  if (typeof packed === 'number') {
    const at = decodeCutoffNow(packed);
    now = at.L;
    if (Math.abs(Math.log2(at.R / at.L)) > STEREO_OCT) nowR = at.R;
    trail = owner ? recordTrail(owner, octOf(at.L), octOf(at.R)) : { L: [octOf(at.L)], R: [octOf(at.R)] };
  } else if (bypassed) {
    trail = { L: [octOf(cutoff), octOf(cutoff)], R: [octOf(cutoff), octOf(cutoff)] };
  } else {
    // The demo's last moment is its now: the curve stands where the trail's head is.
    trail = demoTrail(values, lfoOn ? lfo : null, envOn, context);
    const last = trail.L.length - 1;
    now = F0 * 2 ** trail.L[last];
    if (Math.abs(trail.R[last] - trail.L[last]) > STEREO_OCT) nowR = F0 * 2 ** trail.R[last];
  }
  // The LFO swings the cutoff only with both its Amount and the bank LFO's Depth above 0.
  const swings = num(values.lfoAmount, 2) > 0 && lfo.values.depth > 0;
  const ghost = !bypassed && !lfoOn && swings && typeof packed !== 'number' ? lfoGhost(values, lfo, context) : null;
  const moving = (lfoOn && swings) || (envOn && num(values.envAmount, 3) !== 0);

  const picture: Picture = { values, cutoff, now, nowR, trail, ghost, moving, mix, off: bypassed };
  const name = `${typeName(type)}${type === 'morph' ? ` · ${morphName(num(values.morph, 0)).toLowerCase()}` : ''}`;
  return {
    label: 'Trail',
    state: bypassed ? 'bypassed' : 'engaged',
    stateLabel: bypassed ? 'Bypassed' : name,
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => sweepScene(picture, half, unit),
    readouts: [
      { label: 'Cutoff', value: kHz(cutoff), tone: 'accent' },
      typeof packed !== 'number' ? { value: '' } : nowR !== null ? { label: 'L / R', value: `${kHz(now)} / ${kHz(nowR)}` } : { value: kHz(now) },
    ],
  };
}

export default multimodeFilterScreen;
