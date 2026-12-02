/**
 * The Flanger's screen, the Ring station: a ring tilted towards you round the Orbiter hex, a picture
 * of the parameters (not the DSP), drawn for play's landscape box (1.5 to 3:1): the ring about half the
 * plot's height, a faint solid fill under it (and under the bass cap), and a ruler of ticks on its
 * outside at 500 Hz, 1, 2 and 4 kHz (the log scale the spokes sit on). The comb a flanger
 * carves is drawn as the swept line's comb at the sweep's phase.
 *
 *   spokes     the comb's peaks round the ring on a log-frequency scale (150 Hz … 12 kHz, 8 per side
 *              at most): lows at the top, highs down to the bottom; the left half the left line, the
 *              right half the right line. As the line lengthens they gather at the top; as it
 *              shortens they spread down. Phase shows as the two halves moving apart.
 *   lights     where each spoke meets the ring, lit with |Feedback| (faint under 15 %, full over 60 %);
 *              negative feedback moves every spoke half a step (the comb really flips)
 *   Depth/Time the dotted arc outside the ring: how far the first spoke travels
 *   Low cut    the bass cap: a still slab over the top of the ring, its ends the cut, no spokes
 *              under it (that band passes dry)
 *   Through-zero  a dashed ghost ring (the late dry) stays put while the ring swells and shrinks
 *              through it; at the crossing the spokes are gone and the ring lights: the jet
 *   the LFO    one of the Orbiter's nine: its Shape at its Depth is how the line sweeps (the spokes
 *              move on it), its rate how fast the hub turns
 *   hub        the hex turns once per sweep: the unit's own phase (`lfo`), so a sweep on the tempo turns on the beat
 *   Dry/wet    the dot numeral, bottom left; Feedback on the dial beside it, bottom right. 0 % mutes the picture
 *
 * Motion comes from the unit's `lfo` reading, read only while the voice plays: the picture rests
 * otherwise.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { drawnPhase, hzText, liveLfo, screenNumeral, screenMeter, clearOfRails } from '../../../screenKit';
import { connectionLfo, lfoCyclesAt, settledLfo } from '../../../sections';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

/** The bargraph the unit reports its sweep's phase on, 0 … 1 (the hub turns with it), and its live value. */
export { LFO, liveLfo } from '../../../screenKit';

const TAU = 2 * Math.PI;
const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** Milliseconds, two decimals under 10 ("1.20 ms"). */
export const msText = (v: number): string => `${v < 10 ? v.toFixed(2) : v.toFixed(1)} ms`;
const pct = (v: number): string => `${Math.round(v)} %`;

// The fan's frequency span, log.
const FMIN = 150;
const FMAX = 12000;

export interface FlangeState {
  time: number; depth: number; phase: number; fb: number; lc: number; mix: number; tz: boolean; dry: boolean;
  /** The line's time per side now, ms (Through-zero: relative to the late dry, may be negative). */
  dL: number; dR: number;
  /** The sweep's two ends, ms. */
  range: readonly [number, number];
  /** The sweep's phase, 0 … 1. */
  ph: number;
}

/**
 * What the picture reads (SPEC §3): the line's time per side at the sweep's phase, swept by the LFO
 * the module reads (the context's bank: its Shape at its Depth). The LFO off: the line stands at Time.
 */
export function flangeState(values: ParamValues, ph: number, context: PanelContext = {}): FlangeState {
  const time = num(values.time, 1.2);
  const lfo = connectionLfo(values, context, 'lfo');
  const on = values.lfoOn === 'off' ? 0 : 1;
  const knob = clamp(num(values.depth, 50), 0, 100) / 100;
  // How far it travels: the module's Depth after the LFO's own.
  const depth = on * knob * lfo.values.depth;
  const sweep = (p: number): number => (on ? lfoCyclesAt(lfo, p, context) : 0) * knob;
  const phase = num(values.phase, 90) / 360;
  const fb = clamp(num(values.feedback, 50), -95, 95) / 100;
  const lc = num(values.lowCut, 20);
  const mix = num(values.mix, 0);
  const tz = values.mode === 'throughZero';
  // Classic: d = Time · 2^(2·depth·v); Through-zero: Time · depth · v around the late dry (v the LFO at its Depth).
  const dAt = (p: number): number => (tz ? time * sweep(p) : time * 2 ** (2 * sweep(p)));
  const range: readonly [number, number] = tz ? [-time * depth, time * depth] : [time * 2 ** (-2 * depth), time * 2 ** (2 * depth)];
  return { time, depth, phase, fb, lc, mix, tz, dry: mix <= 0, dL: dAt(ph), dR: dAt(ph + phase), range, ph };
}

/**
 * The comb's peaks for a line `d` ms against the dry, Hz, low first, within the fan: k / d, or
 * (k − ½) / d when the sum flips (negative feedback, or Through-zero's inverted copy, but not both).
 */
export function peaks(d: number, flip: boolean, max = 8): number[] {
  const a = Math.abs(d) / 1000;
  // A non-finite read would never leave the loop below.
  if (!Number.isFinite(a) || a < 1e-5) return [];
  const out: number[] = [];
  for (let k = 1; out.length < max; k++) {
    const f = (flip ? k - 0.5 : k) / a;
    if (f > FMAX) break;
    if (f >= FMIN) out.push(f);
  }
  return out;
}
/** A frequency's place on the fan, 0 (150 Hz) … 1 (12 kHz). */
export const uOf = (f: number): number => clamp(Math.log(f / FMIN) / Math.log(FMAX / FMIN), 0, 1);
const flipOf = (s: FlangeState): boolean => (s.fb < 0) !== s.tz;

/** Through-zero with a side's copy level with the late dry (within 0.06 ms): that side's spokes are gone. */
export const crossingAt = (s: FlangeState, d: number): boolean => s.tz && Math.abs(d) < 0.06;
/** Either side is crossing: the ring lights and the state reads Crossing. */
export const crossingOf = (s: FlangeState): boolean => crossingAt(s, s.dL) || crossingAt(s, s.dR);

/** Swirl · Jet (Feedback ≥ 60 %) · Hollow (below 0) · Through-zero · Crossing · Dry · 0 %. */
export const stateLabelOf = (s: FlangeState, crossing = false): string =>
  (s.dry ? 'Dry · 0 %' : s.tz ? (crossing ? 'Crossing' : 'Through-zero') : s.fb < -0.05 ? 'Hollow' : s.fb >= 0.6 ? 'Jet' : 'Swirl');

/** Short, one line each: Feedback (the number's unit), then the sweep's range or the band kept dry. */
export function readoutsOf(s: FlangeState): ModulePanelScreen['readouts'] {
  const span = (a: number, b: number): string => `${a < 10 ? a.toFixed(2) : a.toFixed(1)}–${msText(b)}`;
  return [
    { label: 'Feedback', value: pct(s.fb * 100), tone: 'accent' },
    s.lc > 20.5
      ? { label: 'Dry under', value: hzText(s.lc) }
      : { label: 'Sweep', value: s.tz ? `±${msText(s.time * s.depth)} · 5 ms late` : span(s.range[0], s.range[1]) },
  ];
}

/**
 * The Orbiter hex as a wireframe prism: circumradius `r`, half-height `h`, spun about the vertical
 * axis and tilted towards the viewer. Back edges faint, front edges full: 18 edges.
 */
export function hexPrism(r: number, h: number, spin: number, front: Partial<SceneItem>, back: Partial<SceneItem>, ox = 0, oy = 0, tilt = 0.42): SceneItem[] {
  const cs = Math.cos(spin); const sn = Math.sin(spin); const ct = Math.cos(tilt); const st = Math.sin(tilt);
  const pv = [h, -h].flatMap((y) => Array.from({ length: 6 }, (_, i) => [Math.cos((TAU * i) / 6), y / r, Math.sin((TAU * i) / 6)])).map(([x, y, z]) => {
    const X = x * cs + z * sn;
    const Z0 = -x * sn + z * cs;
    return { p: [ox + X * r, oy + (y * ct - Z0 * st) * r] as Point, z: y * st + Z0 * ct };
  });
  const fr: SceneItem[] = [];
  const bk: SceneItem[] = [];
  for (let i = 0; i < 6; i++) {
    for (const [a, b] of [[i, (i + 1) % 6], [6 + i, 6 + ((i + 1) % 6)], [i, 6 + i]]) {
      const z = (pv[a].z + pv[b].z) / 2;
      if (z < -0.05) bk.push({ pts: [pv[a].p, pv[b].p], ink: 'muted', w: 1, op: 0.55, ...back });
      else fr.push({ pts: [pv[a].p, pv[b].p], ink: 'fg', w: 1.3, ...front });
    }
  }
  return [...bk, ...fr];
}

const STARS: readonly Point[] = [[-0.82, 0.95], [-0.55, 0.6], [-0.9, 0.42], [0.62, 0.97], [0.86, 0.55], [0.4, 0.42], [-0.3, 0.98], [0.93, 0.36], [-0.72, 0.78], [0.75, 0.8]];

/** The Ring station for these values at the screen's half-width `half` and the sweep's phase `ph`. */
export function stationScene(values: ParamValues, half: number, ph: number, s: FlangeState = flangeState(values, ph), unit?: number): { scene: SceneItem[]; crossing: boolean } {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.dry ? 'muted' : i);
  const flip = flipOf(s);
  // The ring as large as the plot's height allows (it swells to 1.15 in Through-zero); it does not
  // stretch with the width.
  const cy = 0.52;
  const RX = Math.min(0.5, H * 0.5);
  const RY = 0.3;
  const tauF = s.tz ? clamp(s.dL / Math.max(0.2, s.time), -1, 1) : 0;
  const k = 1 + 0.15 * tauF;
  const rx = RX * k;
  const ry = RY * k;
  const crossing = crossingOf(s);
  const ell = (a: number, b: number, n = 28): Point[] => Array.from({ length: n }, (_, j) => [a * Math.cos((TAU * j) / n), cy + b * Math.sin((TAU * j) / n)] as const);
  // The left half (side −1) runs from the top round the left to the bottom, the right half round the right.
  const thOf = (f: number, side: number): number => Math.PI / 2 - side * Math.PI * uOf(f);
  const at = (th: number, m: number): Point => [rx * m * Math.cos(th), cy + ry * m * Math.sin(th)];
  const scene: SceneItem[] = STARS.filter((c) => clearOfRails([c[0] * H, c[1]], H, unit)).map((c) => ({ c: [c[0] * H, c[1]] as const, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  if (s.tz) scene.push({ pts: ell(RX, RY), close: true, curve: true, ink: 'muted', w: 1, op: 0.55, dash: '1 2' });
  // The finish: the ring a solid, faint under its edge (it lights with the crossing).
  scene.push({ pts: ell(rx, ry), close: true, curve: true, ink: 'none', fill: crossing ? ink('accent') : ink('fg'), fillOp: crossing && !s.dry ? 0.12 : 0.07 });
  scene.push({ pts: ell(rx * 0.9, ry * 0.9, 26), close: true, curve: true, ink: 'muted', w: 1, op: 0.3 });
  // The ruler: a tick outside the ring at each octave of the spokes' log scale, both halves.
  for (const f of [500, 1000, 2000, 4000]) {
    for (const side of [-1, 1]) scene.push({ pts: [at(thOf(f, side), 1), at(thOf(f, side), f === 1000 ? 1.1 : 1.06)], ink: 'muted', w: 1, op: 0.55 });
  }
  const ring = Math.abs(s.fb);
  const lcOn = s.lc > 20.5;
  if (lcOn) {
    // The bass cap: the band under the cut, where the lows sit (the top), a still closed slab between
    // the ring and the inner ring, its two ends the cut. Below the fan's 150 Hz it still shows short.
    const uc = Math.max(0.05, uOf(s.lc));
    const a0 = Math.PI / 2 - Math.PI * uc;
    const a1 = Math.PI / 2 + Math.PI * uc;
    const arcAt = (m: number, from: number, to: number): Point[] => Array.from({ length: 11 }, (_, j) => at(from + ((to - from) * j) / 10, m));
    const slab = [...arcAt(1, a0, a1), ...arcAt(0.72, a1, a0)];
    scene.push({ pts: slab, close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
    scene.push({ pts: slab, close: true, ink: ink('fg'), w: 1.6, op: 0.75 });
  }
  for (const [side, d] of [[-1, s.dL], [1, s.dR]] as const) {
    if (crossingAt(s, d)) continue;
    {
      for (const f of peaks(d, flip)) {
        if (lcOn && f < s.lc) continue;
        const th = thOf(f, side);
        const tip = at(th, 1);
        scene.push(
          { pts: [[0.13 * Math.cos(th), cy + 0.13 * (RY / RX) * Math.sin(th)], tip], ink: ink('fg'), w: 1, op: 0.8 },
          { c: tip, r: 2.3, fill: ink(ring > 0.15 ? 'accent' : 'muted'), ink: 'none', fillOp: ring > 0.6 ? 1 : 0.5 },
        );
      }
    }
  }
  // The sweep's range (Classic): the first spoke's travel, a dotted arc outside each half.
  if (!s.tz && s.depth > 0) {
    const f0 = (d: number): number => clamp((flip ? 0.5 : 1) / (d / 1000), FMIN, FMAX);
    for (const side of [-1, 1]) {
      const a0 = thOf(f0(s.range[1]), side);
      const a1 = thOf(f0(s.range[0]), side);
      scene.push({ pts: Array.from({ length: 9 }, (_, j) => at(a0 + ((a1 - a0) * j) / 8, 1.14)), curve: true, ink: 'muted', w: 1, op: 0.55, dash: '1 2' });
    }
  }
  scene.push({ pts: ell(rx, ry), close: true, curve: true, ink: crossing ? 'accent' : ink('fg'), w: 1.3 });
  scene.push(...hexPrism(0.11, 0.04, 0.4 + TAU * s.ph, { ink: ink('accent'), w: 1.3 }, {}, 0, cy));
  scene.push({ c: [0, 0.06], r: 3, fill: ink('accent'), ink: 'none' });
  // The number: Feedback, the primary (−95 … +95 %). The meter: Dry/wet.
  scene.push(...screenNumeral(String(Math.round(s.fb * 100)), H, unit, !s.dry));
  scene.push(...screenMeter(H, unit, s.mix / 100, { lit: !s.dry }));
  return { scene, crossing };
}

/** The phase a still picture rests on: the spokes spread a little off the top. */
const REST = 0.2;

export function flangerScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  // The hub turns with the unit's own phase up to the screens' ceiling, and at the ceiling above it
  // (screenKit `drawnPhase`); a new rate is taken up once it rests.
  const moving = !options.bypassed && !!options.playing;
  const lfo = connectionLfo(values, options.context ?? {}, 'lfo');
  const { hz } = settledLfo(options.context, lfo, options.context ?? {}, moving);
  const ph = drawnPhase(options.context, hz, moving ? liveLfo(options) : null).ph ?? REST;
  const s = flangeState(values, ph, options.context);
  const crossing = crossingOf(s);
  return {
    label: 'Sweep',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.dry ? 'neutral' : 'engaged', stateLabel: stateLabelOf(s, crossing) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => stationScene(values, half, ph, s, unit).scene,
    readouts: readoutsOf(s),
  };
}

export default flangerScreen;
