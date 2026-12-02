/**
 * The FM Synth's screen: the wiring, and its sound coming out of Out. Between the rails, the algorithm
 * in the Dimensions panel's connection style (the design library's RoutingDiagram look): the key
 * comes in to every operator nothing modulates, routes run as S-curves from a modulator into what it
 * modulates, lit and thicker by how hard it modulates now, dashed while silent, and the heard
 * operators merge into Out. Each ring holds a disc as wide as its Level; one switched off or at
 * Level 0 is drawn muted; feedback is a loop over D. Out of Out the sound fans out, one line per
 * partial: higher partials higher, louder ones longer, fading with the note's release.
 *
 * The rails (the manifest's `screen`): Algorithm the number, Feedback the meter; Timbre decay and
 * Release as ladders. A ring is a handle: up or down sets its Level, sideways steps its Ratio (A: its
 * Ratio only), its name and both values above it while it is held.
 *
 * A picture, not the DSP: the maths draws the sound (no alias guard, one voice). The spectrum is
 * worked out only when what it depends on changes, never per frame for nothing.
 */
import type { ModulePanelScreen, ModuleScreenArtPlot, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider } from 'plantasia.space-design/react/module-components';
import { findParam, isNumberParam, type ModuleScreenOptions, type NumberParam, type PanelContext, type ParamValues } from '../../../schema';
import { adsrLevel } from '../../synthEnvelope';
import { connectionAt } from '../../../sections';
import { positionOf, stepsOf, valueAt } from '../../../screenControls';
import { DRAG_PX, KNOB_HIT_PX, figureBox, fitRooms, railBand, screenMeter, screenNumeral, stripHalf, stripPlotHeight, stripTags, type StripTarget } from '../../../screenKit';
import { ALGORITHMS, MODULE_MANIFEST, OPERATORS, algorithmHeard, ratioAt, ratioName, type Operator } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Number(value) : fallback);
const NAME = (op: Operator) => op.toUpperCase();
const TAU = Math.PI * 2;

/** The algorithm's index 0 … 7 from its stored value '1' … '8'. */
export const algorithmIndex = (values: ParamValues): number => Math.max(0, Math.min(7, Math.round(num(values.algorithm, 1)) - 1));

/** An operator's ratio with Fine, as it sounds (A has no Fine). */
export const ratioNow = (values: ParamValues, op: Operator): number => {
  const defaults: Record<Operator, number> = { a: 1, b: 1, c: 2, d: 3 };
  return ratioAt(num(values[`${op}Ratio`], defaults[op])) * (1 + (op === 'a' ? 0 : num(values[`${op}Fine`], 0) / 100));
};

/** One wave cycle, −1 … 1 (spec §4.4), at phase `ph` in cycles. */
export function waveAt(wave: string, ph: number): number {
  const x = ph - Math.floor(ph);
  const s = Math.sin(TAU * x);
  switch (wave) {
    case 'half': return 2 * Math.max(0, s) - 1;
    case 'abs': return 2 * Math.abs(s) - 1;
    case 'alt': return x < 0.5 ? Math.sin(2 * TAU * x) : 0;
    default: return s;
  }
}

/** An operator's level (spec §4.3): 0 while switched off, A always 1. */
const levelOf = (values: ParamValues, op: Operator): number =>
  (op === 'a' ? 1 : values[`${op}On`] === 'off' ? 0 : num(values[`${op}Level`], 0) / 100);

/**
 * Each modulator's index now, 0 … 4 of the deepest at full Level (Level² × Timbre envelope × what the
 * matrix's LFO and wheel add to Timbre, spec §4.3), and each heard operator's loudness. At rest the envelope holds at 1 and the LFO is still.
 */
export function indices(values: ParamValues, note: { t: number; off: number | null } | null, context: PanelContext = {}) {
  const alg = ALGORITHMS[algorithmIndex(values)];
  const wheel = context.wheel ?? 0;
  const env = note
    ? adsrLevel(num(values.tAttack, 1), num(values.tDecay, 600), num(values.tSustain, 100), num(values.tRelease, 300), note.t, note.off,
      [num(values.tAttackCurve, 0), num(values.tDecayCurve, 0), num(values.tReleaseCurve, 0)])
    : 1;
  const lfoDepth = Math.max(0, Math.min(1, (num(values.lfoAmount, 100) + num(values.m_wheel_lfo, 0) * wheel) / 100));
  // The bank's LFO it reads, drawn no faster than the screens' ceiling: a faster rate never looks slower.
  const lfo = note ? connectionAt(values, context, 'lfo', note.t) : 0;
  const timbre = Math.max(0, 1 + (lfoDepth * num(values.m_lfo_timbre, 0) * lfo + num(values.m_wheel_timbre, 0) * wheel) / 100);
  const idx = {} as Record<Operator, number>;
  const heard = {} as Record<Operator, number>;
  for (const op of OPERATORS) {
    const L = levelOf(values, op);
    const isHeard = (alg.heard as readonly Operator[]).includes(op);
    // Up to × 4 of the deepest: the Timbre row's amounts add to it.
    idx[op] = isHeard ? 0 : Math.min(4, L * L * env * timbre);
    heard[op] = isHeard ? L : 0;
  }
  return { idx, heard, alg };
}

/**
 * The voice's output (spec §4), N samples over `cyc` cycles of the key, so the fundamental lands on
 * bin `cyc`. Key sync: every operator starts at phase 0.
 */
export function fmSamples(values: ParamValues, idx: Record<Operator, number>, heard: Record<Operator, number>, N = 1024, cyc = 8): Float64Array {
  const alg = ALGORITHMS[algorithmIndex(values)];
  const on = (from: Operator, to: Operator) => (alg.routes.some(([f, t]) => f === from && t === to) ? 1 : 0);
  const r = { a: ratioNow(values, 'a'), b: ratioNow(values, 'b'), c: ratioNow(values, 'c'), d: ratioNow(values, 'd') };
  const w = (op: Operator) => String(values[`${op}Wave`] ?? 'sine');
  // D off silences its feedback too.
  const beta = values.dOn === 'off' ? 0 : 0.25 * num(values.feedback, 0) / 100;
  const norm = 1 / Math.sqrt(1 + heard.b ** 2 + heard.c ** 2 + heard.d ** 2);
  const out = new Float64Array(N);
  let d1 = 0;
  let d2 = 0;
  for (let n = 0; n < N; n += 1) {
    const ph = (n * cyc) / N;
    const oD = waveAt(w('d'), ph * r.d + beta * (d1 + d2) * 0.5);
    d2 = d1;
    d1 = oD;
    const oC = waveAt(w('c'), ph * r.c + on('d', 'c') * 2 * idx.d * oD);
    const oB = waveAt(w('b'), ph * r.b + on('d', 'b') * 2 * idx.d * oD + on('c', 'b') * 2 * idx.c * oC);
    const oA = waveAt(w('a'), ph * r.a + on('d', 'a') * 2 * idx.d * oD + on('c', 'a') * 2 * idx.c * oC + on('b', 'a') * 2 * idx.b * oB);
    out[n] = (oA + heard.b * oB + heard.c * oC + heard.d * oD) * norm;
  }
  return out;
}

/** |FFT| of `x` (a power of two long). */
function magnitudes(x: Float64Array): Float64Array {
  const n = x.length;
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -TAU / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k += 1) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const ar = re[i + k + len / 2];
        const ai = im[i + k + len / 2];
        const tr = ar * c - ai * s;
        const ti = ar * s + ai * c;
        re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti;
        re[i + k] += tr; im[i + k] += ti;
      }
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, k) => Math.hypot(re[k], im[k]));
}

/** Harmonics drawn, and the window's cycles of the key: the fundamental sits on bin CYC. */
const H = 16;
const CYC = 8;
const spectra = new Map<string, readonly number[]>();
/**
 * The spectrum in dB (0 at the loudest), bins 0 … CYC · H, Hann-windowed. Kept by what it depends on
 * (indices to two decimals): a held note's frames mostly hit a kept one.
 */
export function fmSpectrum(values: ParamValues, idx: Record<Operator, number>, heard: Record<Operator, number>): readonly number[] {
  const q = (v: number) => v.toFixed(2);
  const key = [
    algorithmIndex(values), ...OPERATORS.map((op) => `${q(idx[op])}/${q(heard[op])}/${ratioNow(values, op)}/${values[`${op}Wave`] ?? 'sine'}`),
    values.dOn === 'off' ? 0 : num(values.feedback, 0),
  ].join('|');
  const kept = spectra.get(key);
  if (kept) return kept;
  const N = 1024;
  const x = fmSamples(values, idx, heard, N, CYC).map((v, n) => v * (0.5 - 0.5 * Math.cos((TAU * n) / (N - 1))));
  const mags = magnitudes(x).slice(0, CYC * H + 1);
  const top = Math.max(1e-9, ...mags);
  const db = Array.from(mags, (m) => 20 * Math.log10(Math.max(1e-6, m / top)));
  if (spectra.size > 64) spectra.clear();
  spectra.set(key, db);
  return db;
}

/** The fan's partials stand within this many dB of the loudest. */
const FAN_DB = 40;
/**
 * The partials standing within FAN_DB of the loudest, the fundamental's half and up (a ×½ ratio sounds
 * below the key): [harmonic number, dB], loudest first. Counted, the brightness; drawn, the fan.
 */
export function peaks(db: readonly number[]): [number, number][] {
  const found: [number, number][] = [];
  for (let k = CYC / 2; k < db.length - 1; k += 1) if (db[k] > -FAN_DB && db[k] >= db[k - 1] && db[k] >= db[k + 1]) found.push([k / CYC, db[k]]);
  return found.sort((p, q) => q[1] - p[1]);
}
export const partials = (db: readonly number[]): number => peaks(db).length;

/** Columns by depth (0 = the heard side, right); several in a column stack up and down. */
const COLUMN: readonly Readonly<Record<Operator, number>>[] = [
  { a: 0, b: 1, c: 2, d: 3 }, { a: 0, b: 1, c: 2, d: 2 }, { a: 0, b: 1, c: 2, d: 1 }, { a: 0, b: 1, c: 1, d: 2 },
  { a: 0, b: 1, c: 0, d: 1 }, { a: 0, b: 0, c: 0, d: 1 }, { a: 0, b: 0, c: 0, d: 1 }, { a: 0, b: 0, c: 0, d: 0 },
];

/** The wiring's share of the figure's width, from the left; the sound fans out over the rest. */
const WIRING = 0.64;
/** A ring's radius at most, plot heights, and at least, px. */
const R_MAX = 0.12;
const R_MIN_PX = 6;
/** A ring's letter needs this many px of radius. */
const LETTER_PX = 9;
/** The fan draws the loudest this many partials. */
const FAN_LINES = 14;
/** Narrow, the fan keeps this many px and the wiring takes the rest. */
const FAN_MIN_PX = 18;
/** Narrow, a ring's touch box is this tall, px, where the room allows (up and down is its Level). */
const TALL_HIT_PX = 38;
/** A small picture (the play boxes; a drawer's is 162 px and up) or a narrow one draws its lines this much thinner: thick strokes crowd it. */
const SMALL_PX = 130;
const THIN = 0.6;
/** The plot's px per plot height when the frame doesn't say. */
const unitOf = (unit: number | undefined): number => (unit && unit > 20 ? unit : 115);

/**
 * Where the wiring sits between the rails (scene units): each ring's centre and the radius, the key's
 * x on the left, Out's on the right, the fan's right end and its top, and the room a ring has.
 *
 * Narrow (a tablet's play box), when the rings can't reach their least size in the wiring's share: the
 * wiring takes all but FAN_MIN_PX of the width, and an algorithm whose first column is one operator (on
 * the key's line) starts under the left rail's free middle, between the number and the meter.
 */
export function wiringLayout(alg: number, half: number, unit?: number) {
  const u = unitOf(unit);
  const { left, right, edge } = figureBox(half, unit);
  const fanX = right - edge / 2;
  const col = COLUMN[alg];
  const n = Math.max(...OPERATORS.map((op) => col[op])) + 1;
  const crowd = Math.max(...[0, 1, 2, 3].map((k) => OPERATORS.filter((op) => col[op] === k).length));
  const span = 1 - 2 * edge;
  const band = railBand(half, unit);
  const place = (keyX: number, outX: number) => {
    const dx = (outX - keyX) / (n + 0.9);
    const R = Math.max(R_MIN_PX / u, Math.min(dx * 0.36, (span / crowd) * 0.36, R_MAX));
    const at = {} as Record<Operator, Point>;
    for (const op of OPERATORS) {
      const peers = OPERATORS.filter((q) => col[q] === col[op]);
      at[op] = [outX - dx * (col[op] + 0.7), 1 - edge - (span * (peers.indexOf(op) + 0.5)) / peers.length];
    }
    return { at, R, keyX, outX, dx };
  };
  const wide = place(left + edge / 2, left + (right - left) * WIRING);
  const narrow = wide.dx * 0.36 * u < R_MIN_PX;
  let L = wide;
  if (narrow) {
    const outX = Math.max(wide.outX, fanX - FAN_MIN_PX / u);
    L = place(wide.keyX, outX);
    if (OPERATORS.filter((op) => col[op] === n - 1).length === 1) {
      // Every ring that lands under the rail (D's feedback loop reaching 1.4 R over it) stays in its free middle.
      const under = place(-half + edge, outX);
      const fits = OPERATORS.every((op) => {
        const [x, y] = under.at[op];
        return x - under.R >= left || (y - under.R > band[0] && y + under.R * (op === 'd' ? 1.4 : 1) < band[1]);
      });
      if (fits) L = under;
    }
  }
  return { ...L, narrow, thin: narrow || u < SMALL_PX, band, left, fanX, top: 1 - edge, bottom: edge };
}

/** A horizontal S-curve between two points, as the RoutingDiagram draws it (both handles at the middle x). */
function sCurve(a: Point, c: Point, n = 14): Point[] {
  const m = (a[0] + c[0]) / 2;
  const pts: Point[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const u = 1 - t;
    pts.push([u * u * u * a[0] + 3 * u * u * t * m + 3 * u * t * t * m + t * t * t * c[0], u * u * u * a[1] + 3 * u * u * t * a[1] + 3 * u * t * t * c[1] + t * t * t * c[1]]);
  }
  return pts;
}

const ringPts = (x: number, y: number, r: number): Point[] => Array.from({ length: 20 }, (_, i) => [x + r * Math.cos((i / 20) * TAU), y + r * Math.sin((i / 20) * TAU)] as const);
/** A light in three steps: few distinct paths. */
const step3 = (a: number) => (a > 0.66 ? 1 : a > 0.33 ? 0.6 : 0.35);


const PARAM = (key: string): NumberParam => {
  const param = findParam(MODULE_MANIFEST, key);
  if (!param || !isNumberParam(param)) throw new Error(`FM screen: no number ${key}`);
  return param;
};
const RATIO_PARAM = Object.fromEntries(OPERATORS.map((op) => [op, PARAM(`${op}Ratio`)])) as Record<Operator, NumberParam>;
const LEVEL_PARAM = Object.fromEntries(OPERATORS.filter((op) => op !== 'a').map((op) => [op, PARAM(`${op}Level`)])) as Partial<Record<Operator, NumberParam>>;

export function fmScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, onParamChange, onParamCommit, onParamsCommit, mappings = {}, switches = {} } = options;
  const context = options.context ?? {};
  const note = options.playing ? context.note ?? null : null;
  const a = algorithmIndex(values);
  const { idx, heard, alg } = indices(values, note, context);
  const db = fmSpectrum(values, idx, heard);
  const silent = (op: Operator) => op !== 'a' && levelOf(values, op) === 0;
  // A sine at the key: nothing but A, on Sine, at ×1.
  const plain = OPERATORS.every((op) => op === 'a' || silent(op)) && String(values.aWave ?? 'sine') === 'sine' && ratioAt(num(values.aRatio, 1)) === 1;
  const fb = values.dOn === 'off' ? 0 : num(values.feedback, 0) / 100;
  // The sound fades with the note's release, in quarters (few distinct looks); at rest it stands at full.
  const level = note
    ? adsrLevel(num(values.attack, 5), num(values.decay, 300), num(values.sustain, 100), num(values.release, 200), note.t, note.off,
      [num(values.attackCurve, 0), num(values.decayCurve, 0), num(values.releaseCurve, 0)])
    : 1;
  const amp = Math.ceil(level * 4) / 4;
  const fan = peaks(db).slice(0, FAN_LINES);

  const scene = ({ half, unit }: ModuleScreenSceneFrame): SceneItem[] => {
    const L = wiringLayout(a, half, unit);
    const { at, R } = L;
    const k = L.thin ? THIN : 1;
    const items: SceneItem[] = [];
    // The key comes in: one wire to every operator nothing modulates.
    const sources = OPERATORS.filter((op) => !alg.routes.some(([, to]) => to === op));
    for (const op of sources) items.push({ pts: sCurve([L.keyX, 0.5], [at[op][0] - R, at[op][1]]), ink: 'accent', w: 1.5 * k, op: 0.5 });
    // Modulation: a modulator's right edge into its target's left edge, by how hard it works now.
    for (const [from, to] of alg.routes) {
      const m = idx[from];
      const pts = sCurve([at[from][0] + R, at[from][1]], [at[to][0] - R, at[to][1]]);
      items.push(m > 0.01 ? { pts, ink: 'accent', w: (m > 0.3 ? 2.5 : 1.5) * k, op: m > 0.3 ? 1 : 0.7 } : { pts, ink: 'muted', w: k, op: 0.6, dash: '2 3' });
    }
    // The heard ones merge into Out, a square dot where more than one meet.
    const out: Point = [L.outX, 0.5];
    for (const op of alg.heard) items.push({ pts: sCurve([at[op][0] + R, at[op][1]], out), ink: 'accent', w: 1.5 * k, op: silent(op) ? 0.4 : 1 });
    if (alg.heard.length > 1) items.push({ rect: [out[0] - 0.02, out[1] - 0.02, out[0] + 0.02, out[1] + 0.02], ink: 'none', fill: 'accent' });
    // Feedback on D: an arc over its ring, as thick as it feeds back.
    if (fb > 0) {
      const [x, y] = at.d;
      const loop = Array.from({ length: 13 }, (_, i) => [x + R * 0.85 * Math.cos(Math.PI * (0.1 + (0.8 * i) / 12)), y + R * 0.55 + R * 0.85 * Math.sin(Math.PI * (0.1 + (0.8 * i) / 12))] as const);
      items.push({ pts: loop, ink: 'accent', w: (fb > 0.3 ? 2.5 : 1.5) * k, op: fb > 0.3 ? 1 : 0.7 });
    }
    // The rings: the background inside, an accent edge (muted while off or silent), a disc as wide as its Level.
    for (const op of OPERATORS) {
      const [x, y] = at[op];
      const level = levelOf(values, op);
      items.push({ pts: ringPts(x, y, R), close: true, ink: silent(op) ? 'muted' : 'accent', w: 1.5 * k, op: silent(op) ? 0.8 : 1, fill: 'bg' });
      if (level > 0) {
        const lit = (alg.heard as readonly Operator[]).includes(op) ? 0.3 : 0.15 + 0.35 * step3(Math.min(1, idx[op]));
        items.push({ pts: ringPts(x, y, R * Math.sqrt(level) * 0.8), close: true, ink: 'none', fill: 'accent', fillOp: lit });
      }
    }
    // The sound out of Out: each partial a line, as high as its pitch (×1 at Out, ×16 at the top), as long as it is loud.
    const room = L.fanX - L.outX;
    for (const [hn, d] of fan) {
      const y = Math.max(L.bottom, 0.5 + (Math.log2(hn) / 4) * (L.top - 0.5));
      const loud = (d + FAN_DB) / FAN_DB;
      const end = L.outX + room * loud;
      items.push({ pts: [out, [L.outX + (end - L.outX) * 0.35, y], [end, y]], ink: 'accent', w: (d > -12 ? 2 : 1.2) * k, op: step3(loud) * amp });
    }
    items.push(...screenNumeral(String(a + 1), half, unit, !plain));
    items.push(...screenMeter(half, unit, fb, { lit: fb > 0 }));
    return items;
  };

  // The letters in the rings, where a ring is wide enough for one.
  const art = (plot: ModuleScreenArtPlot) => {
    const half = stripHalf(plot);
    const ph = stripPlotHeight(plot);
    const L = wiringLayout(a, half, plot.width > 0 ? plot.width / 2 / half : undefined);
    if (L.R * (plot.width / 2 / half) < LETTER_PX) return null;
    return { tags: stripTags(OPERATORS.map((op) => ({ x: L.at[op][0], y: L.at[op][1], t: NAME(op), anchor: 'middle' as const, accent: false })), half, ph) };
  };

  // Each ring a handle: up or down its Level, sideways its Ratio; A, its Ratio only.
  const free = (key: string) => !mappings[key] && !switches[key];
  const write = (key: string, param: NumberParam) => (free(key) ? {
    ...(onParamChange ? { onChange: (v: number) => onParamChange(key, valueAt(param, v)) } : {}),
    ...(onParamCommit ? { onCommit: (v: number) => onParamCommit(key, valueAt(param, v)) } : {}),
  } : {});
  const sliders = ({ half, unit }: ModuleScreenSceneFrame): ModuleScreenSlider[] => {
    const L = wiringLayout(a, half, unit);
    const u = unitOf(unit);
    const targets = OPERATORS.map((op): StripTarget & { op: Operator } => ({ op, c: L.at[op], r: L.R, room: Infinity }));
    fitRooms(targets);
    const halfWidth = (t: StripTarget) => Math.min(Math.max(L.R, KNOB_HIT_PX / u), t.room);
    const span = DRAG_PX / u / 2;
    return targets.map(({ op, c, room }): ModuleScreenSlider => {
      const r = halfWidth({ c, r: L.R, room });
      const ratio = RATIO_PARAM[op];
      const ratioIndex = num(values[ratio.key], Number(ratio.default));
      const ratioAxis = { at: positionOf(ratio, ratioIndex), reset: positionOf(ratio, Number(ratio.default)), steps: stepsOf(ratio) };
      // Narrow, taller than wide (the row has height to spare): up to the next ring above or below,
      // and clear of the left rail's number and meter.
      let rv = r;
      if (L.narrow) {
        rv = Math.max(r, TALL_HIT_PX / 2 / u);
        for (const t of targets) if (t.op !== op && Math.abs(t.c[0] - c[0]) < r + halfWidth(t)) rv = Math.min(rv, Math.abs(t.c[1] - c[1]) / 2);
        rv = Math.max(r, c[0] - r < L.left ? Math.min(rv, c[1] - L.band[0], L.band[1] - c[1]) : rv);
      }
      const area = [c[0] - r, c[1] - rv, c[0] + r, c[1] + rv] as const;
      // The ratio as it sounds, Fine and all (×3 at 25 % is ×3.75).
      const sounds = op === 'a' ? ratioName(ratioIndex) : `×${+ratioNow(values, op).toFixed(2)}`;
      const level = LEVEL_PARAM[op];
      if (!level) {
        return { id: op, label: NAME(op), value: sounds, from: [c[0] - span, c[1]], to: [c[0] + span, c[1]], area, nameWhileHeld: true, ...ratioAxis, ...write(ratio.key, ratio) };
      }
      const levelNow = num(values[level.key], Number(level.default));
      const levelFree = free(level.key);
      const ratioFree = free(ratio.key);
      return {
        id: op, label: NAME(op), value: `${sounds} · ${Math.round(levelNow)} %`,
        from: [c[0], c[1] - span], to: [c[0], c[1] + span], area, nameWhileHeld: true,
        at: positionOf(level, levelNow), reset: positionOf(level, Number(level.default)), steps: stepsOf(level),
        ...write(level.key, level),
        across: { ...ratioAxis, ...write(ratio.key, ratio) },
        // One gesture, one commit: the two values together (one undo step, one room update).
        ...(onParamsCommit && (levelFree || ratioFree) ? {
          onCommitBoth: (at: number, side: number) => onParamsCommit({
            ...(levelFree ? { [level.key]: valueAt(level, at) } : {}),
            ...(ratioFree ? { [ratio.key]: valueAt(ratio, side) } : {}),
          }),
        } : {}),
      };
    });
  };

  return {
    label: 'Wiring',
    state: bypassed ? 'bypassed' : plain ? 'neutral' : 'engaged',
    stateLabel: plain ? 'A sine at the key' : `Algorithm ${a + 1}`,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    sliders,
    art,
    readouts: [
      { label: 'Heard', value: algorithmHeard(a), tone: 'accent' },
      { label: 'Partials', value: `${partials(db)} within ${FAN_DB} dB` },
    ],
  };
}
