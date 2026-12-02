/**
 * The Wavetable Synth's screen: a square column at the drawer's full height, two views picked by
 * the glyphs in its top-right corner (`view`, a display choice saved with the rack).
 *
 * - **Rings** (default): each table as growth rings, frame 0 innermost; Osc 1 the left half-disc in
 *   the accent, Osc 2 the right one in the foreground. The played ring grows outward with Position
 *   and breathes with the note; unison copies are faint rings beside Osc 1's; the sub is the
 *   heartwood. A faint spoke shows how far the grid moves the Position.
 * - **Terrain**: each table as a receding stack of its eight frames, Osc 1 above, Osc 2 below. The
 *   played wave rides through its stack at its Position; each stack has a Position rail on its left
 *   (a tick for Position, a faint bar for the grid's reach): tap it to jump to a frame.
 *
 * The rails (the manifest's `screen`): the numeral is the filter's Resonance in %, the meter its Cutoff,
 * the ladder Level. The waves are the rest of the control (screenKit's blockHandle): Osc 1 (the left
 * half, the upper stack) and Osc 2 (the right half, the lower stack) each up or down their Position,
 * sideways their effect's Amount (both at once in one drag), a double tap their switch; the Sub (the heartwood, a dot left of the
 * stacks) up or down its Gain, a double tap its switch. Shift drags finer. An oscillator switched off
 * keeps its frames, without its played wave; the Sub switched off is a faint dashed ring. A picture, not the DSP: tables drawn from the same recipes with 32 harmonics, one voice.
 * It moves with the note that sounds (its envelopes, its LFOs), never faster than the screens'
 * ceiling, and holds still at rest.
 *
 * Drawn for both boxes: the square column (half about 0.5, as before) and play's landscape box (half
 * 0.75 and up, 1.5 to 3:1). In the landscape one the numeral sits left, its cells growing with the
 * plot and never into the figure; the Rings about 0.7 of the plot's height with each half-disc a
 * solid (a faint fill, the accent under Osc 1) and the ground a ruler of the eight frames, the played
 * frame's tick lit; the Terrain's stacks taller, each a slab (a faint fill round its first and last
 * frame), growing with the width.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { findParam, isNumberParam, type EnumParam, type ModuleScreenOptions, type NumberParam, type PanelContext, type ParamValues } from '../../../schema';
import { positionOf } from '../../../screenControls';
import { adsrLevel } from '../../synthEnvelope';
import { connectionAt } from '../../../sections';
import { DRAG_PX, FIGURE_HALF, KNOB_HIT_PX, blockHandle, clipToFigure, dotNumeral, figureBox, hull, screenMeter, screenNumeral, switchFlip, unitOf } from '../../../screenKit';
import { WAVETABLES } from '../../../../wavetables/recipes';
import { renderCycle } from '../../../../wavetables/build';
import { MODULE_MANIFEST, SOURCES as ALL_SOURCES, TARGETS, cellKey } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Number(value) : fallback);
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const frac = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;

// ── The tables, as the picture draws them ──────────────────────────────────
/** Harmonics and points a drawn cycle has: enough for the shape, cheap to draw. */
const H = 32;
const N = 72;
const FRAMES = 8;

const pictures = new Map<string, readonly Float64Array[]>();
/** A table's eight frames, one cycle each (N + 1 points), scaled by one factor per table, as the DSP's. */
export function tableFrames(key: string): readonly Float64Array[] {
  const known = pictures.get(key);
  if (known) return known;
  const recipe = WAVETABLES.find((table) => table.key === key) ?? WAVETABLES[0];
  const raw = Array.from({ length: FRAMES }, (_, k) => {
    const cycle = renderCycle(recipe.frame(k / (FRAMES - 1)), H, N);
    const closed = new Float64Array(N + 1);
    closed.set(cycle);
    closed[N] = cycle[0];
    return closed;
  });
  const peak = Math.max(1e-9, ...raw.map((w) => w.reduce((m, x) => Math.max(m, Math.abs(x)), 0)));
  const frames = raw.map((w) => w.map((x) => (0.9 * x) / peak));
  pictures.set(key, frames);
  return frames;
}

/** The table at frame coordinate P (0 … 7) and phase θ (cycles): linear both ways, as the DSP. */
function readAt(key: string, P: number, th: number): number {
  const W = tableFrames(key);
  const k = Math.min(FRAMES - 2, Math.floor(P));
  const u = P - k;
  const x = frac(th) * N;
  const i = Math.floor(x);
  const f = x - i;
  const r = (w: Float64Array) => w[i] + (w[i + 1] - w[i]) * f;
  return (1 - u) * r(W[k]) + u * r(W[k + 1]);
}

/** One cycle of an oscillator as heard: its table at P through its effect at amount a (0 … 1); `other` the FM source. */
function oscCycle(key: string, P: number, fx: string, a: number, other: ((th: number) => number) | null, n = N): number[] {
  const out: number[] = [];
  const b = 0.5 - 0.45 * a;
  const r = 2 ** (3 * a);
  const fold = Math.min(1, 4 * a);
  for (let i = 0; i <= n; i += 1) {
    const ph = i / n;
    let th = ph;
    if (fx === 'fm' && other && a > 0) th = ph + 2 * a * a * 0.25 * other(ph);
    else if (fx === 'sync') th = frac(ph * r);
    else if (fx === 'warp') th = ph < b ? ph / (2 * b) : 0.5 + (ph - b) / (2 * (1 - b));
    let y = readAt(key, P, th);
    if (fx === 'fold' && a > 0) y = (1 - fold) * y + fold * 0.9 * Math.sin((Math.PI / 2) * (1 + 3 * a) * (y / 0.9));
    out.push(y);
  }
  return out;
}

// ── What the voice does now ────────────────────────────────────────────────
/** LFO n's value at `t` s: the bank's LFO it reads, drawn no faster than the screens' ceiling. */
export const lfoNow = (values: ParamValues, n: 1 | 2, t: number, context: PanelContext = {}) =>
  connectionAt(values, context, `l${n}`, t, n === 2 ? '1y' : '1x');

/** How much of LFO n gets through: its Amount and what the wheel's cell on its row adds, 0 … 1. */
const lfoDepth = (values: ParamValues, n: 1 | 2, context: PanelContext = {}) =>
  clamp((num(values[`l${n}Amount`], 100) + num(values[`m_wheel_lfo${n}`], 0) * (context.wheel ?? 0)) / 100, 0, 1);

/** Full scale of each target, in its own unit (Position and the rest as fractions, pitch st, cutoff oct). */
const SCALE: Readonly<Record<string, number>> = { pitch: 12, pitch2: 12, cutoff: 5 };
// The sources the pictures can follow: the bend and the keyboard's pressure never reach a screen.
const SOURCES = ALL_SOURCES.filter((source) => source.value !== 'bend' && source.value !== 'pressure');

/**
 * Every target's grid sum now (in its unit), and how far its cells could move it at full (the reach),
 * for a note `t` s old, let go at `off` (null while held). At rest the sources are still and the
 * sums 0.
 */
export function gridNow(values: ParamValues, note: { t: number; off: number | null; key?: number } | null, context: PanelContext = {}) {
  const src: Readonly<Record<string, number>> = note ? {
    modEnv: adsrLevel(num(values.mAttack, 1), num(values.mDecay, 800), num(values.mSustain, 0), num(values.mRelease, 300), note.t, note.off,
      [num(values.mAttackCurve, 0), num(values.mDecayCurve, 0), num(values.mReleaseCurve, 0)]),
    // Each LFO by its Amount, with what the wheel adds to it.
    lfo1: lfoDepth(values, 1, context) * lfoNow(values, 1, note.t, context),
    lfo2: lfoDepth(values, 2, context) * lfoNow(values, 2, note.t, context),
    velocity: 100 / 127,
    key: clamp(((note.key ?? 60) - 60) / 60, -1, 1),
    wheel: context.wheel ?? 0,
    // A value per note, as the DSP's draw: the same note draws the same.
    random: 2 * frac(Math.sin((note.key ?? 60) * 78.233) * 43758.5453) - 1,
  } : { wheel: context.wheel ?? 0 };
  const sum: Record<string, number> = {};
  const reach: Record<string, number> = {};
  for (const target of TARGETS) {
    sum[target.value] = 0;
    reach[target.value] = 0;
    const scale = SCALE[target.value] ?? 1;
    for (const source of SOURCES) {
      const amount = num(values[cellKey(source.value, target.value)], 0) / 100;
      if (!amount) continue;
      sum[target.value] += amount * (src[source.value] ?? 0) * scale;
      reach[target.value] += Math.abs(amount) * scale;
    }
  }
  return { sum, reach };
}

/** The voice now, as the pictures need it. */
export function voiceNow(values: ParamValues, note: { t: number; off: number | null; key?: number } | null, context: PanelContext = {}) {
  const { sum, reach } = gridNow(values, note, context);
  const on = (key: string, dflt: string) => String(values[key] ?? dflt) === 'on';
  const pos1 = clamp(num(values.pos1, 0) / 100 + sum.pos1);
  const pos2 = clamp(num(values.pos2, 0) / 100 + sum.pos2);
  const fx1 = clamp(num(values.fxAmt1, 0) / 100 + sum.fx1);
  const fx2 = clamp(num(values.fxAmt2, 0) / 100 + sum.fx2);
  const t1 = String(values.table1 ?? 'sineSaw');
  const t2 = String(values.table2 ?? 'sineSaw');
  const type1 = String(values.fx1 ?? 'fm');
  const type2 = String(values.fx2 ?? 'fm');
  const ratio2 = 2 ** ((num(values.semi2, 0) + num(values.detune2, 0) / 100 + sum.pitch2 - num(values.semi1, 0) - num(values.detune1, 0) / 100) / 12);
  const amp = note ? adsrLevel(num(values.attack, 5), num(values.decay, 300), num(values.sustain, 100), num(values.release, 200), note.t, note.off) : 0;
  const c1 = (th: number) => readAt(t1, pos1 * 7, th);
  const c2 = (th: number) => readAt(t2, pos2 * 7, th * ratio2);
  return {
    pos1, pos2, t1, t2, amp, reach,
    on1: on('osc1On', 'on'),
    on2: on('osc2On', 'off'),
    sub: on('subOn', 'off') ? num(values.subGain, 60) / 100 : 0,
    unison: Math.max(1, Math.min(4, Math.round(num(values.unison, 1)))),
    uAmount: clamp(num(values.unisonAmount, 30) / 100 + sum.unison),
    wave1: (P = pos1, n = N) => oscCycle(t1, P * 7, type1, fx1, c2, n),
    wave2: (P = pos2, n = N) => oscCycle(t2, P * 7, type2, fx2, c1, n),
  };
}
type Voice = ReturnType<typeof voiceNow>;

/** The unison copies' places, −1 … 1 (spec §4.2). */
const copies = (n: number) => (n <= 1 ? [0] : Array.from({ length: n }, (_, j) => (2 * j - (n - 1)) / (n - 1)));
const INK: Readonly<Record<1 | 2, Ink>> = { 1: 'accent', 2: 'fg' };
/** One oscillator as the pictures need it. */
const oscOf = (v: Voice, n: 1 | 2) => (n === 1
  ? { key: v.t1, pos: v.pos1, wave: v.wave1, on: v.on1 }
  : { key: v.t2, pos: v.pos2, wave: v.wave2, on: v.on2 });

// ── The two views ──────────────────────────────────────────────────────────
type Rect = readonly [number, number, number, number];
/** A view's picture and its taps. */
interface View { scene: SceneItem[]; taps: ModuleScreenTap[] }

/** The Sub as a dot at `c`: lit and as large as its level while on, a faint dashed ring while off. */
function subDot(v: Voice, c: Point, t: number | null): SceneItem {
  return v.sub > 0
    ? { c, r: 2 + 4 * v.sub * (t !== null ? 0.6 + 0.4 * v.amp : 1), ink: 'none', fill: 'accent' }
    : { c, r: 4, ink: 'fg', w: 1, op: 0.3, dash: '2 2' };
}


/**
 * Terrain's places, without its waves: the stacks and their Position rails between the screen's rails
 * (the number, the meter and the ladder stand in those), at most ±0.7 plot heights; the rails' frame
 * taps (`stepR` px, as large as the step to the next frame allows); the Sub's dot.
 */
function terrainLayout(half: number, unit: number | undefined) {
  const wide = half > WIDE;
  const box = figureBox(half, unit);
  const left = wide ? Math.max(-FIGURE_HALF, box.left + 0.06) : -half + 0.08;
  const uw = wide ? Math.min(FIGURE_HALF, box.right - 0.02) - left : 2 * half - 0.12;
  const ww = uw * 0.66;
  const dx = (uw * 0.97 - ww) / 7;
  const dy = 0.04;
  const A = 0.05;
  const y0: Readonly<Record<1 | 2, number>> = { 1: wide ? 0.54 : 0.5, 2: wide ? 0.18 : 0.1 };
  const rail = (n: 1 | 2, P: number): Point => [left - 0.04 + P * dx, y0[n] + P * dy];
  const stepR = unit ? Math.max(4, Math.min(9, (Math.hypot(dx, dy) * unit) / 2)) : 9;
  // At the head of the Sub's own line along the foot (its wave while it plays), just right of the rail's
  // edge (the left rail's meter stays its own), under the lower frame rail's first tap.
  const sub: Point = [left + 0.01, SUB_Y[wide ? 'wide' : 'square']];
  return { wide, left, uw, ww, dx, dy, A, y0, rail, stepR, sub };
}

/** Rings' places, without its waves: the disc, its heartwood, a ring's swing, the step between rings. */
function ringsLayout(half: number) {
  const wide = half > WIDE;
  const R = wide ? 0.36 : Math.min(0.44, half - 0.08);
  const r0 = (0.07 * R) / 0.44;
  const A = (0.03 * R) / 0.44;
  return { wide, R, cx: 0.04, cy: wide ? 0.52 : 0.47, r0, A, dr: (R - r0 - 1.6 * A) / 7 };
}

/**
 * Where a view's handles are (cheap: the layout alone, never the waves): each oscillator's box, and the
 * Sub's dot (its centre, its drawn radius and the most its target may grow to, scene units).
 */
function handlesOf(view: 'rings' | 'terrain', half: number, unit: number | undefined): { osc: readonly [Rect, Rect]; sub: { c: Point; r: number; max: number } } {
  const u = unitOf(unit);
  if (view === 'rings') {
    const { R, cx, cy, r0, A } = ringsLayout(half);
    const s0 = r0 * 0.8;
    return { osc: [[cx - R - A, cy - R - A, cx - s0, cy + R + A], [cx + s0, cy - R - A, cx + R + A, cy + R + A]], sub: { c: [cx, cy], r: s0, max: R * 0.2 } };
  }
  const { left, ww, dx, dy, A, y0, rail, stepR, sub } = terrainLayout(half, unit);
  // Each stack right of its frame rail's last tap (the rail keeps its taps), the two parting halfway
  // where they meet; the Sub's target clear of every rail tap.
  const x0 = rail(1, 7)[0] + stepR / u;
  const x1 = left + 7 * dx + ww;
  const mid = (y0[2] + 7 * dy + A + y0[1] - A) / 2;
  const taps = ([1, 2] as const).flatMap((n) => Array.from({ length: FRAMES }, (_, k) => rail(n, k)));
  const max = Math.min(0.12, ...taps.map((c) => Math.max(Math.abs(c[0] - sub[0]), Math.abs(c[1] - sub[1])) - stepR / u));
  return { osc: [[x0, mid, x1, y0[1] + 7 * dy + A], [x0, y0[2] - A, x1, mid]], sub: { c: sub, r: 5 / u, max } };
}

function terrain(values: ParamValues, v: Voice, half: number, unit: number | undefined, t: number | null, set: ((key: string, value: number | string) => void) | null): View {
  const { wide, left, ww, dx, dy, A: amp, y0, rail: railOf, stepR, sub } = terrainLayout(half, unit);
  const swell = t !== null ? 0.35 + 0.65 * v.amp : 0.6;
  const drift = t !== null ? t * 0.4 : 0;
  const scene: SceneItem[] = [];
  const taps: ModuleScreenTap[] = [];
  const stack = (n: 1 | 2, y0: number, dy: number, A: number) => {
    const o = oscOf(v, n);
    const W = tableFrames(o.key);
    const ink = INK[n];
    const k1 = o.pos * 7;
    const near = Math.floor(k1 + FRAME_SNAP);
    const at = (P: number, w: ArrayLike<number>, amp = A): Point[] => Array.from(w, (y, i) => [left + P * dx + (ww * i) / N, y0 + P * dy + amp * y] as const);
    // The finish: the stack a slab, faint under its first and last frame.
    if (wide && o.on) scene.push({ pts: hull([...at(0, W[0]), ...at(7, W[7])]), close: true, ink: 'none', fill: n === 1 ? 'accent' : 'fg', fillOp: n === 1 ? 0.12 : 0.07 });
    for (let k = 0; k < FRAMES; k += 1) scene.push({ pts: at(k, W[k]), ink, w: 1, op: o.on && (k === near || k === near + 1) ? 0.5 : 0.22 });
    const rail = (P: number): Point => railOf(n, P);
    scene.push({ pts: [rail(0), rail(7)], ink: 'fg', w: 1, op: 0.22 });
    const base = (num(values[`pos${n}`], 0) / 100) * 7;
    const r1 = v.reach[`pos${n}`] * 7;
    if (r1 > 0.05) scene.push({ pts: [rail(clamp(base - r1, 0, 7)), rail(clamp(base + r1, 0, 7))], ink: 'fg', w: 3, op: 0.18 });
    const c = rail(k1);
    scene.push({ pts: [[c[0] - 0.05, c[1]], [c[0] + 0.015, c[1]]], ink, w: 1.6 });
    if (n === 1 && v.unison > 1 && o.on) {
      for (const cc of copies(v.unison)) {
        if (!cc) continue;
        const position = values.unisonMode === 'position';
        const P = position ? clamp(v.pos1 + cc * 0.25 * v.uAmount) * 7 : k1;
        const rot = position ? 0 : Math.round(cc * 0.06 * v.uAmount * N);
        const w = v.wave1(P / 7);
        scene.push({ pts: at(P, w.map((_, i) => w[(i + rot + N) % N]), A * swell), ink: 'accent', w: 1, op: 0.35 });
      }
    }
    if (o.on) {
      const w1 = o.wave();
      const rot = Math.round(frac(drift) * N);
      scene.push({ pts: at(k1, t !== null ? w1.map((_, i) => w1[(i + rot) % N]) : w1, A * swell * 1.15), ink, w: 1.6 });
    }
    if (set) {
      for (let k = 0; k < FRAMES; k += 1) {
        // As large as the step to the next frame allows: neighbours never cover each other.
        taps.push({ c: rail(k), r: stepR, label: `Position ${n} to frame ${k + 1}`, onTap: () => set(`pos${n}`, Math.round((k / 7) * 1000) / 10) });
      }
    }
  };
  stack(1, y0[1], dy, amp);
  stack(2, y0[2], dy, amp);
  scene.push(subDot(v, sub, t));
  if (v.sub > 0) {
    const octave = num(values.subOctave, -1) <= -2 ? 0.5 : 1;
    scene.push({
      pts: Array.from({ length: 25 }, (_, i) => [left + (ww * i) / 24, sub[1] + 0.02 * v.sub * Math.sin(TAU * (i / 24) * octave + (t !== null ? t * 2 : 0))] as const),
      ink: 'accent', w: 1, op: 0.35,
    });
  }
  return { scene, taps };
}

function rings(values: ParamValues, v: Voice, half: number, t: number | null): View {
  const { wide, R, cx, cy, r0, A, dr } = ringsLayout(half);
  const M = 64;
  const swell = t !== null ? 0.4 + 0.6 * v.amp : 0.7;
  const spin = t !== null ? t * 0.08 : 0;
  const scene: SceneItem[] = [];
  // side −1: the left half (Osc 1), +1 the right half (Osc 2)
  const ring = (n: 1 | 2, side: number) => {
    const o = oscOf(v, n);
    const W = tableFrames(o.key);
    const ink = INK[n];
    const k1 = o.pos * 7;
    const near = Math.floor(k1 + FRAME_SNAP);
    const x0 = cx + side * 0.012;
    const loop = (P: number, w: ArrayLike<number>, amp = A, turn = 0): Point[] => Array.from({ length: M / 2 + 1 }, (_, i) => {
      const th = i / (M / 2);
      const a = Math.PI / 2 - side * th * Math.PI;
      const r = r0 + P * dr + amp * w[Math.round(frac(th + turn) * N)];
      return [x0 + r * Math.cos(a), cy + r * Math.sin(a)] as const;
    });
    // The finish: the half-disc a solid, faint under its outer ring.
    if (wide && o.on) scene.push({ pts: loop(7, W[7]), close: true, ink: 'none', fill: n === 1 ? 'accent' : 'fg', fillOp: n === 1 ? 0.12 : 0.07 });
    for (let k = 0; k < FRAMES; k += 1) scene.push({ pts: loop(k, W[k]), ink, w: 1, op: o.on && (k === near || k === near + 1) ? 0.5 : 0.22 });
    // The ground: a ruler of the eight frames, the played frame's tick lit.
    if (wide) {
      for (let k = 0; k < FRAMES; k += 1) scene.push({ pts: [[x0 + side * (r0 + k * dr), 0.09], [x0 + side * (r0 + k * dr), 0.12]], ink, w: 1, op: 0.22 });
      if (o.on) scene.push({ pts: [[x0 + side * (r0 + k1 * dr), 0.09], [x0 + side * (r0 + k1 * dr), 0.15]], ink, w: 1.6 });
    }
    const base = (num(values[`pos${n}`], 0) / 100) * 7;
    const r1 = v.reach[`pos${n}`] * 7;
    if (r1 > 0.05) {
      const a = clamp(base - r1, 0, 7);
      const b = clamp(base + r1, 0, 7);
      scene.push({ pts: [[x0 + side * (r0 + a * dr), cy], [x0 + side * (r0 + b * dr), cy]], ink: 'fg', w: 3, op: 0.18 });
    }
    if (n === 1 && v.unison > 1 && o.on) {
      for (const c of copies(v.unison)) {
        if (!c) continue;
        const position = values.unisonMode === 'position';
        const P = position ? clamp(v.pos1 + c * 0.25 * v.uAmount) * 7 : k1;
        scene.push({ pts: loop(P, v.wave1(P / 7), A * 1.5 * swell, spin + (position ? 0 : c * 0.05 * v.uAmount)), ink: 'accent', w: 1, op: 0.35 });
      }
    }
    if (o.on) scene.push({ pts: loop(k1, o.wave(), A * 1.6 * swell, spin * 4), ink, w: 1.6 });
  };
  ring(1, -1);
  ring(2, 1);
  if (wide) scene.push({ pts: [[cx - R, 0.09], [cx + R, 0.09]], ink: 'fg', w: 1, op: 0.22 });
  scene.push(subDot(v, [cx, cy], t));
  return { scene, taps: [] };
}

/** The corner switch: a small stack (Terrain) and two rings (Rings), the active one in the accent. */
function corner(values: ParamValues, half: number, set: ((key: string, value: number | string) => void) | null): View {
  const view = values.view === 'terrain' ? 'terrain' : 'rings';
  const off: Partial<SceneItem> = { ink: 'fg', w: 1, op: 0.22 };
  const lit: Partial<SceneItem> = { ink: 'accent', w: 1.6 };
  const xs = half - 0.17;
  const xr = half - 0.06;
  const y = 0.93;
  const s = 0.022;
  const items: SceneItem[] = [0, 1, 2].map((i) => ({
    pts: [[xs - 1.6 * s + i * 0.6 * s, y - s + i * 0.9 * s], [xs + 0.6 * s + i * 0.6 * s, y - s + i * 0.9 * s]] as Point[],
    ...(view === 'terrain' ? lit : off),
  }));
  for (const r of [1.2, 0.5]) {
    items.push({
      pts: Array.from({ length: 16 }, (_, i) => [xr + r * s * 1.4 * Math.cos((i / 8) * Math.PI), y + r * s * 1.4 * Math.sin((i / 8) * Math.PI)] as const),
      close: true, ...(view === 'rings' ? lit : off),
    });
  }
  const taps: ModuleScreenTap[] = set ? [
    { c: [xs - 0.005, y], r: 11, label: 'Terrain', onTap: () => set('view', 'terrain') },
    { c: [xr, y], r: 11, label: 'Rings', onTap: () => set('view', 'rings') },
  ] : [];
  return { scene: items, taps };
}

/** The Sub's line along Terrain's foot, plot heights: in play's landscape box and in the square column. */
const SUB_Y = { wide: 0.075, square: 0.035 } as const;

/** The view glyphs' taps, px: the handles stay under them. */
const GLYPH_TAP_PX = 11;

const numberParam = (key: string): NumberParam => {
  const param = findParam(MODULE_MANIFEST, key);
  if (!param || !isNumberParam(param)) throw new Error(`wavetable: ${key} is not a number`);
  return param;
};
const PARAM = Object.freeze(Object.fromEntries(['pos1', 'pos2', 'fxAmt1', 'fxAmt2', 'subGain'].map((key) => [key, numberParam(key)])) as Record<string, NumberParam>);
const SWITCH = Object.freeze(Object.fromEntries(['osc1On', 'osc2On', 'subOn'].map((key) => [key, findParam(MODULE_MANIFEST, key) as EnumParam])) as Record<string, EnumParam>);
const CUTOFF = numberParam('cutoff');

/** A Position the rail set (a frame, rounded to 0.1 %) reads as that frame. */
const FRAME_SNAP = 0.005;

/** Past this half-width the box is play's landscape one, not the square column. */
const WIDE = 0.6;

/** The numeral's cell on a full-height screen. */
const NUM_CELL = 0.024;

/** Nothing moves the sound off a sine at the key: the defaults' picture. */
const plain = (values: ParamValues) => num(values.pos1, 0) === 0 && String(values.table1 ?? 'sineSaw') === 'sineSaw'
  && String(values.osc2On ?? 'off') === 'off' && String(values.subOn ?? 'off') === 'off' && num(values.fxAmt1, 0) === 0
  && SOURCES.every((source) => TARGETS.every((target) => !num(values[cellKey(source.value, target.value)], 0)));

const tableName = (key: string) => (WAVETABLES.find((table) => table.key === key) ?? WAVETABLES[0]).caption;

export function wavetableScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const note = options.playing ? context.note ?? null : null;
  const t = note ? note.t : null;
  const v = voiceNow(values, note, context);
  const set = options.onParamCommit ?? null;
  const terrainView = values.view === 'terrain';
  // The square column's half-width is about half its height; play's landscape box is wider.
  const halfOf = (frame: ModuleScreenSceneFrame) => clamp(frame.half, 0.45, 1.9);
  const draw = (frame: ModuleScreenSceneFrame) => {
    const half = halfOf(frame);
    const view = terrainView ? terrain(values, v, half, frame.unit, t, set) : rings(values, v, half, t);
    return { view, corner: corner(values, half, set), half };
  };
  const scene = (frame: ModuleScreenSceneFrame): SceneItem[] => {
    const { view, corner: c, half } = draw(frame);
    // The numeral: the filter's Resonance, in %.
    const res = num(values.resonance, 0);
    const text = String(Math.round(res));
    const lit = res > 0;
    // Landscape: the screen's numeral, left of the figure; play's square tile keeps the top left corner.
    const numeral = half > WIDE ? screenNumeral(text, half, frame.unit, lit) : dotNumeral(text, -half + 0.05, 0.84, NUM_CELL, lit);
    // Landscape, the meter at the left rail's foot: the Cutoff, as its knob stands (the square tile has no rails).
    const cutoff = num(values.cutoff, Number(CUTOFF.default));
    const meter = half > WIDE ? screenMeter(half, frame.unit, positionOf(CUTOFF, cutoff), { lit: cutoff < CUTOFF.max }) : [];
    return [...view.scene, ...c.scene, ...numeral, ...meter];
  };
  const taps = set ? (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => {
    const { view, corner: c } = draw(frame);
    return [...view.taps, ...c.taps];
  } : undefined;
  // The waves as handles (each box grown to a knob's reach where there is room, clear of the left rail
  // and of the view glyphs): Osc 1 and Osc 2 up or down their Position, sideways their effect's Amount,
  // a double tap their switch; the Sub up or down its Gain, a double tap its switch.
  const sliders = (frame: ModuleScreenSceneFrame): ModuleScreenSlider[] => {
    const half = halfOf(frame);
    const u = unitOf(frame.unit);
    const reach = KNOB_HIT_PX / u;
    const span = DRAG_PX / u / 2;
    const top = 0.93 - GLYPH_TAP_PX / u;
    const fit = (a: Rect): Rect => {
      const c = clipToFigure(a, half, frame.unit, half > WIDE);
      return [c[0], c[1], c[2], Math.min(c[3], top)];
    };
    const { osc, sub } = handlesOf(terrainView ? 'terrain' : 'rings', half, frame.unit);
    // The Sub first, the smaller: never under its drawn dot, and grown toward a knob's reach only as far
    // as the rail taps leave room; the oscillators cut round it.
    const sr = Math.max(sub.r, Math.min(reach, sub.max));
    // Position N reads as the oscillator's; the effect's Amount as the knob names it ("FM 1").
    const named: ModuleScreenOptions = { ...options, caption: (param) => (param.key.startsWith('pos') ? `Position ${param.key.slice(3)}` : options.caption?.(param) ?? param.caption) };
    const out = ([1, 2] as const).map((n): ModuleScreenSlider => {
      const o = osc[n - 1];
      const cut: Rect = o[3] <= sub.c[1] - sr || o[1] >= sub.c[1] + sr ? o
        : (o[0] + o[2]) / 2 < sub.c[0] ? [o[0], o[1], Math.min(o[2], sub.c[0] - sr), o[3]] : [Math.max(o[0], sub.c[0] + sr), o[1], o[2], o[3]];
      const area = fit(cut);
      const c = [(area[0] + area[2]) / 2, (area[1] + area[3]) / 2] as const;
      const { resetAll: _reset, ...axes } = blockHandle(PARAM[`pos${n}`], PARAM[`fxAmt${n}`], values, named);
      const flip = switchFlip(SWITCH[`osc${n}On`], values, options);
      return {
        // Position and the effect move together in one drag, as a crosshair's point.
        id: `Osc ${n}`, label: `Osc ${n}`, ...axes, together: true,
        from: [c[0], c[1] - span], to: [c[0], c[1] + span], area, nameWhileHeld: true,
        ...(flip ? { onDoubleTap: flip, doubleTapHint: 'on or off' } : {}),
      };
    });
    const { resetAll: _resetSub, ...subAxes } = blockHandle(PARAM.subGain, undefined, values, { ...options, caption: () => 'Sub' });
    const subFlip = switchFlip(SWITCH.subOn, values, options);
    out.push({
      id: 'Sub', label: 'Sub', ...subAxes,
      from: [sub.c[0], sub.c[1] - span], to: [sub.c[0], sub.c[1] + span], area: fit([sub.c[0] - sr, sub.c[1] - sr, sub.c[0] + sr, sub.c[1] + sr]), nameWhileHeld: true,
      ...(subFlip ? { onDoubleTap: subFlip, doubleTapHint: 'on or off' } : {}),
    });
    return out;
  };

  const quiet = plain(values);
  return {
    label: terrainView ? 'Terrain' : 'Rings',
    state: quiet ? 'neutral' : 'engaged',
    stateLabel: quiet ? 'A sine at the key' : `${tableName(v.t1)} · frame ${1 + Math.min(7, Math.floor(v.pos1 * 7 + FRAME_SNAP))} of 8`,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    sliders,
    ...(taps ? { taps } : {}),
    readouts: [
      { label: '1', value: v.on1 ? `${tableName(v.t1)} · ${Math.round(v.pos1 * 100)} %` : 'off', tone: 'accent' },
      { label: '2', value: v.on2 ? `${tableName(v.t2)} · ${Math.round(v.pos2 * 100)} %` : 'off' },
    ],
  };
}
