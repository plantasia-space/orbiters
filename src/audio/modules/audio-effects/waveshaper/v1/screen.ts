/**
 * The Waveshaper's screen, Flytrap: a Venus flytrap's rosette, seven leaves from one point on the
 * ground, one per harmonic, each ending in a trap. A picture of the parameters, drawn for play's
 * landscape box (1.5 to 3:1): the rosette about 0.7 of the plot's height, not stretching with the
 * width, each trap a solid (a faint fill under its outline, deeper in the accent when heard), the
 * ground a soil band; the numeral left of the rosette, growing with the plot. While sound plays it
 * breathes with the input's `level` and its flies run on the unit's `clock`.
 *
 *   leaves    the 2nd and 3rd stand nearly upright, the 8th and 7th lean out widest: even harmonics
 *             lean left, odd ones right
 *   traps     how wide a trap opens is its harmonic's weight against the strongest, times what is
 *             heard of the harmonics (Amount × Dry/wet); a harmonic under 3 % is a shut, muted trap:
 *             Amount 0 (or Dry/wet 0) shuts them all, Height opens the outer ones, Even/odd one side
 *   flies     a steady stream, a fly in the picture Amount × Dry/wet of the time (screenKit `flyStream`, one
 *             per unit): each goes to the most open trap that isn't busy, which opens wide to take it,
 *             shuts on it and digests: the fly is eaten, never drawn again, and the trap opens empty
 *   Amount    also the dot numeral left of the rosette (0 %: faint, the picture muted)
 *   motion    only while sound plays; at rest everything is still and no fly is sent
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { fly, flyStream, liveClock, trap, visitAt, type Fly, type FlyVisit, FIGURE_HALF, figureBox, screenMeter, screenNumeral } from '../../../screenKit';
import { liveLevel } from '../../one/scene';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** Even/odd as read on the knob: Even at +100, Odd at −100, Both at 0, signed % between. */
export const evenOddText = (v: number): string => {
  const r = Math.round(v);
  return r >= 100 ? 'Even' : r <= -100 ? 'Odd' : r === 0 ? 'Both' : `${r > 0 ? '+' : '−'}${Math.abs(r)} %`;
};

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
const HARMONICS = [2, 3, 4, 5, 6, 7, 8] as const;

/**
 * The seven weights as the .dsp computes them (SPEC §3.1): evens 2, 4, 6, 8 weigh (1, r, r², r³)·(1 + e),
 * odds 3, 5, 7 weigh (1, r, r²)·(1 − e), all seven summing to 1. Indexed by harmonic (0 and 1 unused).
 */
export function weights(height: number, evenOdd: number): number[] {
  const r = clamp(height, 0, 100) / 100;
  const e = clamp(evenOdd, -100, 100) / 100;
  const w = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  [2, 4, 6, 8].forEach((n, k) => { w[n] = r ** k * (1 + e); });
  [3, 5, 7].forEach((n, k) => { w[n] = r ** k * (1 - e); });
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((v) => v / sum);
}

/**
 * Under this, against the strongest, a harmonic is not shown (a shut, muted trap); −30 dB for the
 * readout. Amount and Dry/wet only open the shown ones wider: at 2 % they are lit, barely open.
 */
const SHOWN = 0.03;
const HEARD = 0.0316;

export interface ShapeState {
  /** Amount and Dry/wet, 0 … 1, and what is heard of the harmonics: their product. */
  amount: number; mix: number; heard: number;
  height: number; evenOdd: number; still: boolean;
  w: number[];
  /** Each harmonic against the strongest (0 … 1), and that times what is heard: how wide its trap opens. */
  rel: number[];
  show: number[];
  /** The lowest and highest harmonic within 30 dB of the strongest. */
  lo: number; hi: number;
}

/** What the picture reads of the knobs. */
export function shapeState(values: ParamValues): ShapeState {
  const amount = clamp(num(values.amount, 0), 0, 100) / 100;
  const mix = clamp(num(values.mix, 100), 0, 100) / 100;
  const heard = amount * mix;
  const height = num(values.height, 50);
  const evenOdd = num(values.evenOdd, 0);
  const w = weights(height, evenOdd);
  const top = Math.max(...w.slice(2)) || 1;
  const rel = w.map((v, n) => (n < 2 ? 0 : v / top));
  const show = rel.map((v) => heard * v);
  const audible = HARMONICS.filter((n) => w[n] / top > HEARD);
  return { amount, mix, heard, height, evenOdd, still: heard <= 0, w, rel, show, lo: audible[0] ?? 2, hi: audible[audible.length - 1] ?? 2 };
}

/** Warm (even side) · Hollow (odd side) · Bright (high) · Round (low) · Rich, or Off · 0 % (Amount), Dry · 0 % (Dry/wet). */
export const wordOf = (s: ShapeState): string =>
  (s.amount <= 0 ? 'Off · 0 %' : s.still ? 'Dry · 0 %' : s.evenOdd >= 40 ? 'Warm' : s.evenOdd <= -40 ? 'Hollow' : s.height >= 70 ? 'Bright' : s.height <= 25 ? 'Round' : 'Rich');

export function readoutsOf(s: ShapeState): ModulePanelScreen['readouts'] {
  const even = Math.round(100 * (s.w[2] + s.w[4] + s.w[6] + s.w[8]));
  return [
    s.still
      ? { label: 'Harmonics', value: 'None' }
      : { label: 'Harmonics', value: s.lo === s.hi ? ORDINAL[s.lo] : `${ORDINAL[s.lo]} – ${ORDINAL[s.hi]}`, tone: 'accent' },
    { label: '', value: even >= 99 ? 'Even only' : even <= 1 ? 'Odd only' : `Even ${even} % · odd ${100 - even} %` },
  ];
}

/** The leaves' angles from upright, degrees (− left): evens left, odds right, outward with the order. */
const ANGLE: Readonly<Record<number, number>> = { 2: -12, 3: 14, 4: -34, 5: 38, 6: -56, 7: 62, 8: -78 };
const LOBE = 0.15;
/** Room kept right of the rosette. */
const MARGIN = 0.12;
/** The ground line, and the figure's lowest point just above it. */
const GROUND = 0.09;
const FLOOR = 0.1;
/** The largest the rosette is drawn: its own extent is then about 0.7 of the plot's height. */
const K_MAX = 1.1;

/** One leaf of a rosette at `root`, `k` its size. */
function leafOf(n: number, root: Point, k: number) {
  const th = (ANGLE[n] * Math.PI) / 180;
  const d: Point = [Math.sin(th), Math.cos(th)];
  const length = k * (0.5 - (0.22 * Math.abs(ANGLE[n])) / 78);
  const bend = k * 0.04 * Math.sign(ANGLE[n]);
  const P: Point = [root[0] + d[0] * length, root[1] + d[1] * length];
  const mid: Point = [root[0] + d[0] * length * 0.5 + d[1] * bend, root[1] + d[1] * length * 0.5 - d[0] * bend];
  return { d, P, mid };
}

/** Every point the rosette can reach (traps shut and wide open), at size 1 from (0, 0). */
const cloudOf = (): Point[] => HARMONICS.flatMap((n) => {
  const { d, P, mid } = leafOf(n, [0, 0], 1);
  return [mid, P, ...[0, 1].flatMap((open) => trap(P, d, LOBE, open, 'accent', 'fg').flatMap((item) => item.pts ?? []))];
});
/** The cloud's extent at size 1, built on first use (not when the catalog loads the module). */
let extent: { lo: number; hi: number; bottom: number; top: number } | null = null;
const extentOf = () => {
  if (!extent) {
    const cloud = cloudOf();
    extent = {
      lo: Math.min(...cloud.map((p) => p[0])), hi: Math.max(...cloud.map((p) => p[0])),
      bottom: Math.min(...cloud.map((p) => p[1])), top: Math.max(...cloud.map((p) => p[1])),
    };
  }
  return extent;
};

export interface Rosette { root: Point; k: number }
const fitted = new Map<number, Rosette>();

/**
 * The rosette at half-width `H`: `K_MAX` of the design's size, smaller only where ±0.7 (or the box,
 * when narrower) is narrower than it; its lowest point on `FLOOR`, its highest under 0.92. It does not
 * stretch with the width: it is centred on the box.
 */
export function rosetteAt(H: number): Rosette {
  const key = Math.round(H * 100) / 100;
  const known = fitted.get(key);
  if (known) return known;
  const { lo, hi, bottom, top } = extentOf();
  const right = Math.min(key - MARGIN, FIGURE_HALF);
  const left = -right;
  const k = Math.min(K_MAX, (right - left) / (hi - lo), (0.92 - FLOOR) / (top - bottom));
  const root: Point = [(left + right) / 2 - (k * (lo + hi)) / 2, FLOOR - k * bottom];
  const best = { root, k };
  fitted.set(key, best);
  return best;
}

/** A harmonic that is heard: its trap is lit. */
const litOf = (s: ShapeState, n: number): boolean => !s.still && s.rel[n] >= SHOWN;
/** The traps that can take a fly, the most open first. */
const openTraps = (s: ShapeState): number[] =>
  HARMONICS.filter((n) => litOf(s, n)).sort((a, b) => s.show[b] - s.show[a] || a - b);

/** A fly on its way, where its visit is. */
interface FlyNow { n: number; side: number; v: FlyVisit }

/**
 * Flytrap at the screen's half-width `half`. `breath` (0.82 … 1) opens the traps together with the
 * input's level while sound plays (1 at rest); `t` is the unit's clock then (null: still), `flies`
 * the stream's flies under way.
 */
export function flytrapScene(s: ShapeState, half: number, t: number | null, breath = 1, flies: readonly Fly[] = [], unit?: number): SceneItem[] {
  const H = half;
  const ink = (i: Ink): Ink => (s.still ? 'muted' : i);
  // A fly under way finishes its visit, even if a knob has since shut its trap.
  const now: FlyNow[] = t === null ? [] : flies.flatMap((f) => {
    const v = visitAt(t - f.start);
    return v ? [{ n: f.n, side: f.side, v }] : [];
  });
  const shutOf = (n: number): number => now.reduce((m, x) => (x.n === n ? Math.max(m, x.v.shut) : m), 0);
  // A trap a fly is heading for opens wide to take it (at least 0.75, so the snap reads at any Amount).
  const lureOf = (n: number): number => now.reduce((m, x) => (x.n !== n ? m : Math.max(m,
    x.v.phase === 'in' ? 0.75 * x.v.f : x.v.phase === 'sit' || x.v.phase === 'shut' ? 0.75 : 0)), 0);

  const { root, k } = rosetteAt(H);
  // The ground, a faint soil under its line, with a few tufts: between the rails, never over the meter.
  const gx = Math.min(H - 0.05, figureBox(H, unit).right);
  const scene: SceneItem[] = [
    { pts: [[-gx, 0.02], [gx, 0.02], [gx, GROUND], [-gx, GROUND]], close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 },
    { pts: [[-gx, GROUND], [gx, GROUND]], ink: ink('accent'), w: 1.4 },
  ];
  [-0.33, -0.17, 0.2, 0.4, 0.5].forEach((x, i) => {
    const at = root[0] + k * x;
    scene.push({ pts: [[at, GROUND], [at + (i % 2 ? 0.01 : -0.01), GROUND + 0.04 + (i % 3) * 0.015]], ink: ink('accent'), w: 1, op: 0.7 });
  });
  const mouths: Record<number, Point> = {};
  for (const n of HARMONICS) {
    const { d, P, mid } = leafOf(n, root, k);
    scene.push({ pts: [root, mid, P], curve: true, ink: ink('fg'), w: 1.2 });
    // A trap with a fly on its way is in play even if its harmonic is off.
    const lure = lureOf(n);
    const shut = shutOf(n);
    const lit = litOf(s, n);
    const on = lit || lure > 0 || shut > 0;
    const open = (lit ? Math.max(s.show[n] * breath, lure) : lure) * (1 - shut);
    // A trap is a solid: a faint fill under its outline, the accent one a little deeper.
    scene.push(...trap(P, d, k * LOBE, open, on ? ink('accent') : 'muted', on ? ink('fg') : 'muted')
      .map((item) => (item.close ? { ...item, fill: item.ink, fillOp: on && !s.still ? 0.12 : 0.07 } : item)));
    mouths[n] = [P[0] + d[0] * 0.07 * k, P[1] + d[1] * 0.07 * k];
  }
  // Each fly, from the top corner of its side to its trap's mouth; once the trap has shut on it, gone.
  for (const { n, side, v } of now) {
    if (!v.shown) continue;
    const mouth = mouths[n];
    const from: Point = [side * 0.95 * H, 0.95];
    const x = from[0] + (mouth[0] - from[0]) * v.f;
    const y = from[1] + (mouth[1] - from[1]) * v.f + (v.f < 1 ? 0.05 * Math.sin(Math.PI * v.f) : 0);
    // The wings beat up and down from one reading to the next (the clock moves in tenths: a sine
    // of it would flicker at random); folded while it sits.
    const flap = v.phase === 'sit' || v.phase === 'shut' ? 0.3 : Math.round((t ?? 0) * 10) % 2 ? 0.9 : -0.6;
    scene.push(...fly(x, y, flap, 'fg'));
  }
  // Amount, the dot numeral left of the rosette, growing with the plot, never into it (a digit is four cells wide).
  const text = String(Math.round(s.amount * 100));
  scene.push(...screenNumeral(text, H, unit, !s.still));
  return scene;
}

/** The traps breathe together with the input's level while sound plays: 0.82 … 1. */
export const breathOf = (level: number): number => 0.82 + 0.18 * clamp(level, 0, 1);

export function waveshaperScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const s = shapeState(values);
  const t = !options.bypassed ? liveClock(options) : null;
  const level = t === null ? 0 : liveLevel(options.readings);
  // The stream runs on the unit's clock while sound plays, kept by what the panel keeps for this
  // unit (its context); no sound (or Amount 0), no new flies. Without an owner, no flies.
  const lit = openTraps(s);
  const flies = t === null || !options.context
    ? []
    : flyStream(options.context, t, s.heard, (busy) => lit.find((n) => !busy.has(n)) ?? null, level > 0);
  const breath = t === null ? 1 : breathOf(level);
  return {
    label: 'Harmonics',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.still ? 'neutral' : 'engaged', stateLabel: wordOf(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    // The meter: Dry/wet (the left rail's foot).
    scene: ({ half, unit }: ModuleScreenSceneFrame) => [...flytrapScene(s, half, t, breath, flies, unit), ...screenMeter(half, unit, s.mix, { lit: !s.still })],
    readouts: readoutsOf(s),
  };
}

export default waveshaperScreen;
