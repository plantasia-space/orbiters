/**
 * The Frequency shifter's screen, the Phasor: a frequency shifter turns the sound's phase at the
 * shift's speed, so an icosahedron turns inside a still dodecahedron. A picture of the parameters
 * (not the DSP), drawn for play's landscape box (1.5 to 3:1): the pair about half the plot's height,
 * each solid a faint fill under its edges (the icosahedron's in the accent), the numeral left of the
 * orbit and growing with the plot.
 *
 *   the pair    the dodecahedron shell (the sound as it comes in) stands still; the icosahedron inside
 *               (the shifted sound) turns one way on an upshift and the other on a downshift, faster
 *               the further the knob (0.04 … 0.44 turns a second on the knob's own scale); still at 0
 *   up / down   the orbit leans with the Shift: an upshift lifts its right end, a downshift its left,
 *               level at 0 Hz; 0.34·√|d| rad (d the Shift on the knob's scale, −1 … 1): ≈ 10° at
 *               +50 Hz, ≈ 19° at ±5 kHz. It leans, never moves
 *   Spread      the orbit splits into two concentric rings: the left side outside (dashed, a filled
 *               dot at its left end), the right inside (solid, a hollow dot at its right end); the gap
 *               grows with the Spread on its knob's scale. At 0, one dashed ring and no dots
 *   Spiral      dots climbing (or falling, on a downshift) a helix round the pair, one per repeat still
 *               heard (feedback^k ≥ 1/16, three at most), smaller as they fade; the turns open with Time
 *   Low cut     the feed's bar: below it the sound climbs solid (it stays dry), above it dashed
 *   Dry/wet     the dot numeral, bottom left · Feedback on the dial, bottom right · 0 % mutes the picture
 *
 * Motion comes from the unit's `clock`, read only while the voice plays (and not under reduced
 * motion): the picture rests otherwise.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { hull, hzText, liveClock, solid, screenNumeral, screenMeter } from '../../../screenKit';
import { EFFECT_RATES } from '../../../../notes/timing';
import { DEFAULT_RATE, KNEE } from './manifest';
import { symlogOf } from '../../../schema';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const TAU = 2 * Math.PI;
const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const pct = (v: number): string => `${Math.round(v)} %`;

const SHIFT_MAX = 5000;
const SPREAD_MAX = 1000;
/** The Spiral's window: a synced time longer than this halves until it fits (SPEC §3.4). */
export const WINDOW_SEC = 1;

/** A frequency without its sign: "0.35 Hz", "4.2 Hz", "50 Hz", "1.20 kHz". */
const hzAbs = (v: number): string => {
  const a = Math.abs(v);
  return a >= 1000 ? `${(a / 1000).toFixed(2)} kHz` : a >= 10 ? `${Math.round(a)} Hz` : a >= 1 ? `${a.toFixed(1)} Hz` : `${a.toFixed(2)} Hz`;
};
/** Shift, signed, the unit after the value: "+50 Hz", "−1.20 kHz", "+0.35 Hz", "0.00 Hz". */
export const shiftText = (v: number): string => `${v >= 0.005 ? '+' : v <= -0.005 ? '−' : ''}${hzAbs(v)}`;
/** Spread: "0 Hz", "12 Hz", "0.35 Hz". */
export const spreadText = (v: number): string => (v <= 0 ? '0 Hz' : hzAbs(v));
/** Milliseconds under a second ("120 ms"), seconds from there ("1.00 s"). */
export const msText = (v: number): string => (v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(2)} s`);
/** A rate index as its note value ("1/8"). */
export const rateText = (index: number): string => EFFECT_RATES[clamp(Math.round(num(index, DEFAULT_RATE)), 0, EFFECT_RATES.length - 1)].id;
/** Feedback, "0 %". */
export const feedbackText = pct;
/** Up or Down beside Shift's caption; nothing at 0. */
export const shiftSide = (v: number): string => (Math.abs(v) < 0.005 ? '' : v > 0 ? 'Up' : 'Down');

/** A shift on the knob's own scale, −1 … 1, so what the eye sees follows the hand. */
const knobOf = (hz: number, max: number): number => symlogOf(hz, KNEE) / symlogOf(max, KNEE);

export interface ShiftState {
  hz: number; sp: number; hzL: number; hzR: number;
  /** Shift on the knob's scale, −1 … 1. */
  d: number;
  fb: number;
  /** Repeats drawn: feedback^k ≥ 1/16, three at most. */
  n: number;
  /** The Spiral's time, seconds. */
  sec: number;
  sync: boolean; lc: number; lcOn: boolean; mix: number; dry: boolean;
}

/** What the picture reads (SPEC §2, §3), the tempo for a synced time (120 BPM before one is known). */
export function shiftState(values: ParamValues, tempo?: number | null): ShiftState {
  const hz = clamp(num(values.shift, 50), -SHIFT_MAX, SHIFT_MAX);
  const sp = clamp(num(values.spread, 0), 0, SPREAD_MAX);
  const fb = clamp(num(values.feedback, 0), 0, 95) / 100;
  const lc = num(values.lowCut, 20);
  const mix = num(values.mix, 0);
  const sync = values.sync === 'on';
  const bpm = Math.max(1, num(tempo, 120));
  const rate = EFFECT_RATES[clamp(Math.round(num(values.rate, DEFAULT_RATE)), 0, EFFECT_RATES.length - 1)];
  let sec = sync ? (rate.n / rate.d) * (60 / bpm) : num(values.timeMs, 120) / 1000;
  while (sync && sec > WINDOW_SEC) sec /= 2;
  let n = 0;
  for (let k = 1; k <= 3; k++) if (fb > 0 && fb ** k >= 1 / 16) n = k;
  return { hz, sp, hzL: hz + sp / 2, hzR: hz - sp / 2, d: knobOf(hz, SHIFT_MAX), fb, n, sec, sync, lc, lcOn: lc > 20.5, mix, dry: mix <= 0 };
}

const word = (hz: number): string => {
  const a = Math.abs(hz);
  return a < 10 ? 'Beating' : a < 200 ? 'Metallic' : 'Clang';
};
/** Up · / Down · Beating (under 10 Hz), Metallic (to 200 Hz), Clang; Wide at 0 with Spread; Still at 0; Dry · 0 %. */
export function stateLabelOf(s: ShiftState): string {
  if (s.dry) return 'Dry · 0 %';
  if (Math.abs(s.hz) < 0.005) return s.sp >= 0.005 ? 'Wide' : 'Still';
  return `${s.hz > 0 ? 'Up' : 'Down'} · ${word(s.hz)}`;
}

/** Shift on the number: Hz under 1000, kHz with its point above ("-1.2"), so it keeps three digits' room. */
/** The number: Hz to 999, then kHz with its k (1.0k), so a kilohertz never reads as a hertz. */
export const shiftNumber = (hz: number): string => (Math.abs(hz) < 999.5 ? String(Math.round(hz)) : `${(hz / 1000).toFixed(1)}k`);

/** Short, one line each: Shift (the number's unit), then what it does to an A (220 Hz), or the band kept dry. */
export function readoutsOf(s: ShiftState): ModulePanelScreen['readouts'] {
  const fine = Math.abs(s.hz) < 10 && s.sp < 10;
  const to = (h: number): string => (fine ? Math.abs(220 + h).toFixed(1) : String(Math.round(Math.abs(220 + h))));
  return [
    { label: 'Shift', value: `${s.hz > 0 ? '+' : s.hz < 0 ? '−' : ''}${fine ? Math.abs(s.hz).toFixed(1) : Math.round(Math.abs(s.hz))} Hz`, tone: 'accent' },
    s.lcOn
      ? { label: 'Dry under', value: hzText(s.lc) }
      : { label: 'A', value: `220 → ${s.sp >= 0.005 ? `${to(s.hzL)} / ${to(s.hzR)}` : to(s.hz)} Hz` },
  ];
}

/**
 * The sound and its line up to the shell (the Chorus's feed): solid below the Low cut bar (that band
 * stays dry), dashed above it (what the shifter hears). The bar rises with the cut; none at Off.
 */
function feed(s: ShiftState, x: number, y1: number, y0 = 0.06): SceneItem[] {
  const f = s.lcOn ? clamp(Math.log(s.lc / 20) / Math.log(50), 0, 1) : 0;
  const yc = y0 + (y1 - y0) * 0.55 * f;
  const out: SceneItem[] = [];
  if (f > 0) out.push({ pts: [[x, y0], [x, yc]], ink: 'fg', w: 1.6 }, { pts: [[x - 0.07, yc], [x + 0.07, yc]], ink: 'fg', w: 1.6 });
  out.push({ pts: [[x, yc], [x, y1]], ink: 'muted', w: 1, op: 0.55, dash: '1 2' });
  out.push({ c: [x, y0], r: 3, fill: s.dry ? 'muted' : 'accent', ink: 'none' });
  return out;
}

/** Dry/wet 0 %: the subject in one muted line style (dashes kept) and one muted dot style. */
const muted = (dry: boolean, items: SceneItem[]): SceneItem[] => (!dry ? items : items.map((item): SceneItem => {
  if (item.pts && item.ink === 'none') return item;
  if (item.pts) return { pts: item.pts, close: item.close, curve: item.curve, ink: 'muted', w: 1, op: 0.55, ...(item.dash ? { dash: '1 2' } : {}) };
  if (item.c) return { c: item.c, r: item.r, ink: 'none', fill: 'muted', fillOp: 0.6 };
  return item;
}));

/** The Phasor at these values, the screen's half-width `half` and the unit's clock `t` (null: still). */
export function phasorScene(s: ShiftState, half: number, t: number | null, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.dry ? 'muted' : i);
  const cx = 0;
  const cy = 0.5;
  // The pair as large as the plot allows: a drawn span of about 0.6.
  const RS = 0.3;
  const RC = 0.16;
  // Within ±0.005 Hz the readout says 0.00 Hz and the state Still: the solid stands still too.
  const still = Math.abs(s.hz) < 0.005;
  const dir = still ? 1 : Math.sign(s.hz);
  const turn = t === null || still ? 0 : Math.sign(s.hz) * (0.04 + 0.4 * Math.abs(s.d)) * t;
  const scene: SceneItem[] = [];
  // The orbit: tilted by the Shift, split by the Spread.
  const ox = 0.5;
  const oy = 0.1;
  const oc = cy - 0.02;
  const wide = s.sp >= 0.005;
  const tilt = 0.34 * Math.sign(s.d) * Math.sqrt(Math.abs(s.d));
  const g = wide ? 0.04 + 0.12 * clamp(knobOf(s.sp, SPREAD_MAX), 0, 1) : 0;
  const ring = (k: number): Point[] => Array.from({ length: 28 }, (_, j) => {
    const a = (TAU * j) / 28;
    const x = ox * k * Math.cos(a);
    const y = oy * k * Math.sin(a);
    return [cx + x * Math.cos(tilt) - y * Math.sin(tilt), oc + x * Math.sin(tilt) + y * Math.cos(tilt)] as const;
  });
  const end = (k: number, side: number): Point => [cx + side * ox * k * Math.cos(tilt), oc + side * ox * k * Math.sin(tilt)];
  scene.push({ pts: ring(1 + g), close: true, curve: true, ink: 'muted', w: 1, op: 0.55, dash: '1 2' });
  if (wide) {
    scene.push(
      { pts: ring(1 - g), close: true, curve: true, ink: 'muted', w: 1, op: 0.55 },
      { c: end(1 + g, -1), r: 2.2, fill: ink('accent'), ink: 'none' },
      { c: end(1 - g, 1), r: 2.2, fill: 'none', ink: ink('accent'), w: 1.2 },
    );
  }
  scene.push(...feed(s, cx, cy - RS - 0.01, 0.1));
  const shell = solid('dodeca', RS, 0.3, { ink: ink('fg'), w: 1.1, op: 0.75 }, { ink: 'muted', w: 1, op: 0.3 }, cx, cy, 0.42);
  const core = solid('ico', RC, 0.5 + TAU * turn, { ink: ink('accent'), w: 1.3 }, { ink: 'accent', w: 1, op: 0.4 }, cx, cy, 0.42);
  // The finish: each solid's silhouette filled faintly under its edges; the shifted one is lit.
  scene.push({ pts: hull(shell.vertices.map((v) => v.p)), close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
  scene.push({ pts: hull(core.vertices.map((v) => v.p)), close: true, ink: 'none', fill: ink('accent'), fillOp: s.dry ? 0.07 : 0.12 });
  scene.push(...shell.items, ...core.items);
  // The Spiral: a helix of repeats, climbing on an upshift, falling on a downshift.
  const pitch = 0.08 + 0.06 * clamp(Math.log10(s.sec * 1000) / 3, 0, 1);
  for (let k = 1; k <= s.n; k++) {
    const a = -Math.PI / 2 + 2.1 * k;
    const y = clamp(cy + dir * (RS * 0.6 + pitch * k), 0.1, 0.92);
    scene.push({ c: [cx + (RS + 0.1) * Math.cos(a), y], r: 1.2 + 1.4 * s.fb ** k, fill: ink('accent'), ink: 'none' });
  }
  // The number: Shift, the primary, in Hz. The meter: Dry/wet.
  return [...muted(s.dry, scene), ...screenMeter(H, unit, s.mix / 100, { lit: !s.dry }), ...screenNumeral(shiftNumber(s.hz), H, unit, !s.dry)];
}

export function frequencyShifterScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const s = shiftState(values, options.context?.tempo);
  // The unit runs and reports while bypassed too: a bypassed shifter holds still.
  const t = options.bypassed ? null : liveClock(options);
  return {
    label: 'Shift',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.dry ? 'neutral' : 'engaged', stateLabel: stateLabelOf(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => phasorScene(s, half, t, unit),
    readouts: readoutsOf(s),
  };
}

export default frequencyShifterScreen;
