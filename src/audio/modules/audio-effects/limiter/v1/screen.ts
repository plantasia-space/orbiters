/**
 * The Limiter's screen, an air compressor: the sound is the air. The pump pushes it into the tank
 * (the gain the Threshold gives), the big gauge reads the pressure that comes out (the output level,
 * the ceiling its red mark), the safety valve lets the air out that would pass the ceiling (puffs
 * while it limits, more the harder), and the small gauge reads how much it lets out (the reduction).
 *
 *   Threshold the number (top left); the piston pumps harder the more gain it gives
 *   Ceiling   the meter (bottom left), and the red mark on the big gauge
 *   Release   how fast the small gauge's needle falls back (the unit's own reading)
 *   reduction the small gauge and the ladder in the right rail
 *
 * The still body is generated (compressorFigure.ts, from figures/compressor/build.ts). At rest the
 * needles stand where the settings would put a loud passage, still; while audio runs they read the
 * unit, and the valve and the piston move on the picture clock. Nothing moves at rest.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { dbText, dotNumeral, figureBox, motionCeilingHz, numeralCell, panelTime, screenMeter, screenNumeral, settledRate } from '../../../screenKit';
import * as TANK from './compressorFigure';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Gauge = { c: Point; across: Point; up: Point };
/**
 * A compressor to draw: its still lines, the output gauge and the valve; the reduction gauge and the
 * piston's window when it has them (the Limiter's tank compressor does, the One Limiter's pancake not).
 */
export interface Figure {
  /** The still lines, hidden lines already removed: the outline, the creases. */
  OUTLINE: readonly (readonly Point[])[];
  FAINT: readonly (readonly Point[])[];
  BIG: Gauge;
  VALVE: Point;
  SMALL?: Gauge;
  HEAD?: { at: Point; across: Point; up: Point };
}

export const REDUCTION = 'reduction';
export const LEVELS = 'levels';

/** The big gauge's scale, dB: from its floor at the needle's left stop to 0 dB at its right stop. */
const DB_FLOOR = -30;
/** A gauge's sweep, from the lower left (225°) clockwise to the lower right (−45°). */
const START = (225 * Math.PI) / 180;
const SWEEP = (270 * Math.PI) / 180;
/** The reduction the small gauge, the ladder and the group reading reach at their ends, dB. */
export const METER_MAX = 24;
/** The ladder's dashes, top down. */
const RUNGS = 12;
const RUNG_W = 0.12;
/** Under this, nothing is being turned down, dB. */
const LIVE_GR = 0.1;
/** The valve's puffs: how many at most, how high they rise (plot heights), their cycle (s). */
const PUFFS = 4;
const PUFF_RISE = 0.16;
const PUFF_S = 0.6;
/** The ladder's number holds the deepest reduction of this many seconds, so it can be read. */
const HOLD_S = 1;
/** Under this output level, dB, nothing is coming out: the piston rests. */
const QUIET_DB = -50;

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const toDb = (lin: number): number => 20 * Math.log10(Math.max(1e-6, lin));

/** A time in ms: one decimal under 10 ms, whole ms to 1 s, then seconds ("2.5 ms", "100 ms", "1.00 s"). */
export const msText = (value: number): string =>
  (value >= 1000 ? `${(value / 1000).toFixed(2)} s` : value < 10 ? `${value.toFixed(1)} ms` : `${Math.round(value)} ms`);
/** The ceiling, a true peak: "−1.0 dBTP". */
export const ceilingText = (value: number): string => `${dbText(value).slice(0, -3)} dBTP`;

/** The `reduction` reading (the gain applied, linear) as positive dB. */
export const reductionDb = (g: number): number => Math.max(0, -toDb(clamp(g, 0, 1)));

/** `levels` unpacked: the output's peak, linear (thousandths of full scale). */
export const unpackLevels = (packed: number): { output: number } => ({ output: packed / 1000 });

export interface Settings { ceiling: number; gain: number; release: number; auto: boolean }
/** The left rail: the number's text and whether it is lit, and the meter (0 … 1) or none. */
export interface Rails { numeral: string; lit: boolean; meter: number | null }
/** What the gauges read: the output level and the reduction, dB. */
export interface Reading { output: number; reduction: number }

/** Threshold on the number: one decimal above −10 dB, whole from there ("−7.0", "−13"). */
const thresholdNumeral = (db: number): string => (db <= -10 ? String(Math.round(db)) : db.toFixed(1));
/** The Limiter's rail: Threshold the number (lit while it adds gain), Ceiling the meter on −12 … 0 dB. */
const limiterRails = (threshold: number, s: Settings): Rails =>
  ({ numeral: thresholdNumeral(threshold), lit: s.gain > 0, meter: (s.ceiling + 12) / 12 });

/** At rest: where a loud passage (peaks at −4 dBFS) would put the needles with these settings. */
export const restReading = (s: Settings): Reading => {
  const peak = -4 + s.gain;
  return { output: Math.min(s.ceiling, peak), reduction: Math.max(0, peak - s.ceiling) };
};

/** While it plays: the unit's readings, else null. */
export function liveReading(playing: boolean, readings: Readonly<Record<string, number>> | null | undefined): Reading | null {
  const packed = playing ? readings?.[LEVELS] : undefined;
  const g = playing ? readings?.[REDUCTION] : undefined;
  if (typeof packed !== 'number' || typeof g !== 'number') return null;
  return { output: toDb(unpackLevels(packed).output), reduction: reductionDb(g) };
}

/** A point on a gauge's face: `r` of its radius out, at angle `a`. */
const onGauge = (g: Gauge, r: number, a: number): Point =>
  [g.c[0] + r * (g.across[0] * Math.cos(a) + g.up[0] * Math.sin(a)), g.c[1] + r * (g.across[1] * Math.cos(a) + g.up[1] * Math.sin(a))];
/** The angle of `t` (0 … 1) along a gauge's sweep. */
const angleOf = (t: number): number => START - SWEEP * clamp(t, 0, 1);
const levelT = (db: number): number => (clamp(db, DB_FLOOR, 0) - DB_FLOOR) / -DB_FLOOR;
const reductionT = (db: number): number => Math.sqrt(clamp(db, 0, METER_MAX) / METER_MAX);

/** A point in a gauge's own measure: `[a, b]` with p = c + a·across + b·up (inside its face when a² + b² < 1). */
function inGauge(g: Gauge, p: Point): Point {
  const [ax, ay] = g.across;
  const [ux, uy] = g.up;
  const det = ax * uy - ux * ay;
  const dx = p[0] - g.c[0];
  const dy = p[1] - g.c[1];
  return [(dx * uy - ux * dy) / det, (ax * dy - dx * ay) / det];
}

/** The parts of the segment p0 → p1 (0 … 1 along it) that lie inside a gauge's face, or null. */
function insideSpan(g: Gauge, p0: Point, p1: Point): [number, number] | null {
  const q0 = inGauge(g, p0);
  const q1 = inGauge(g, p1);
  const d = [q1[0] - q0[0], q1[1] - q0[1]];
  const A = d[0] * d[0] + d[1] * d[1];
  const B = 2 * (q0[0] * d[0] + q0[1] * d[1]);
  const C = q0[0] * q0[0] + q0[1] * q0[1] - 1;
  if (A < 1e-12) return C < 0 ? [0, 1] : null;
  const disc = B * B - 4 * A * C;
  if (disc <= 0) return null;
  const r = Math.sqrt(disc);
  const t0 = Math.max(0, (-B - r) / (2 * A));
  const t1 = Math.min(1, (-B + r) / (2 * A));
  return t0 < t1 ? [t0, t1] : null;
}

/** A polyline with what runs inside the gauges' faces taken out: the pieces left outside them. */
function outsideGauges(pts: readonly Point[], gauges: readonly Gauge[]): Point[][] {
  const pieces: Point[][] = [];
  let cur: Point[] = [];
  const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    // The segment's spans inside any face, merged, in order along it.
    const spans = gauges.map((g) => insideSpan(g, p0, p1)).filter((x): x is [number, number] => !!x).sort((x, y) => x[0] - y[0]);
    let t = 0;
    if (!cur.length) cur.push(p0);
    for (const [a, b] of spans) {
      if (b <= t) continue;
      if (a > t) cur.push(lerp(p0, p1, a));
      if (cur.length > 1) pieces.push(cur);
      cur = [];
      t = Math.max(t, b);
      if (t < 1) cur.push(lerp(p0, p1, t));
    }
    if (t < 1) cur.push(p1);
  }
  if (cur.length > 1) pieces.push(cur);
  return pieces;
}

/**
 * A figure's still lines with what runs behind its gauges taken out (once per figure). The faces are
 * not filled, so the picture stays see-through wherever it is shown; the lines stop at their rims.
 */
const clippedBodies = new WeakMap<Figure, { OUTLINE: Point[][]; FAINT: Point[][] }>();
function bodyLines(fig: Figure): { OUTLINE: Point[][]; FAINT: Point[][] } {
  let lines = clippedBodies.get(fig);
  if (!lines) {
    const gauges = fig.SMALL ? [fig.BIG, fig.SMALL] : [fig.BIG];
    const clip = (all: readonly (readonly Point[])[]) => all.flatMap((pts) => outsideGauges(pts, gauges));
    lines = { OUTLINE: clip(fig.OUTLINE), FAINT: clip(fig.FAINT) };
    clippedBodies.set(fig, lines);
  }
  return lines;
}

/** A gauge: its face's rim, its ticks (longer every other one) and its needle at `t`. */
function gaugeItems(g: Gauge, t: number, ticks: number, lit: boolean, small: boolean): SceneItem[] {
  const ring = (r: number): Point[] => Array.from({ length: 29 }, (_, i) => onGauge(g, r, (i / 28) * Math.PI * 2));
  const items: SceneItem[] = [
    { pts: ring(1), close: true, ink: 'fg', w: 1.1, op: 0.75 },
    { pts: ring(0.86), ink: 'muted', w: 1, op: 0.45 },
  ];
  for (let i = 0; i <= ticks; i++) {
    const a = angleOf(i / ticks);
    items.push({ pts: [onGauge(g, 0.72, a), onGauge(g, i % 2 ? 0.66 : 0.6, a)], ink: 'muted', w: 1, op: 0.6 });
  }
  const a = angleOf(t);
  items.push({ pts: [onGauge(g, -0.12, a), onGauge(g, small ? 0.62 : 0.68, a)], ink: lit ? 'accent' : 'muted', w: small ? 1.2 : 1.5 });
  items.push({ c: g.c, r: small ? 1.4 : 1.8, fill: lit ? 'accent' : 'muted', ink: 'none' });
  return items;
}

/** What moves while sound plays: the valve's puffs and the piston (phases 0 … 1), the ladder's held number. */
export interface Motion { puff: number; piston: number; held: number }

const pistons = new WeakMap<object, { t: number; ph: number }>();
const holds = new WeakMap<object, { v: number; t: number }>();

/**
 * The motion of one panel's machine (MDS §13): the piston runs at 1.5 Hz plus a quarter Hz for every
 * dB of gain, taken up on release (`settledRate`), held at the tier's ceiling (`motionCeilingHz`), on
 * its own clock per panel so a new rate never jumps its phase; it rests while nothing comes out. The
 * puffs keep their fixed cycle. The ladder's number holds the deepest reduction of the last second.
 */
export function motionOf(owner: object | undefined, s: Settings, reading: Reading, playing: boolean): Motion {
  const now = panelTime();
  const hz = Math.min(motionCeilingHz(), settledRate(owner, 'piston', 1.5 + Math.max(0, s.gain) / 4, playing, now));
  let piston = 0;
  if (owner && reading.output > QUIET_DB) {
    let c = pistons.get(owner);
    if (!c || now - c.t > 0.5 || now < c.t) pistons.set(owner, (c = { t: now, ph: 0 }));
    c.ph = (c.ph + hz * (now - c.t)) % 1;
    c.t = now;
    piston = c.ph;
  }
  let held = reading.reduction;
  if (owner) {
    const h = holds.get(owner);
    if (h && h.v >= held && now - h.t < HOLD_S && now >= h.t) held = h.v;
    else holds.set(owner, { v: held, t: now });
  }
  return { puff: (now / PUFF_S) % 1, piston, held };
}

/** The scene: the compressor and its moving parts, the ladder and its number, the number and the meter. */
export function limiterScene(
  fig: Figure, s: Settings, reading: Reading, motion: Motion | null, half: number, unit: number | undefined, off: boolean, rails: Rails,
): SceneItem[] {
  const live = !!motion;
  const { BIG, SMALL, HEAD, VALVE } = fig;
  const { OUTLINE, FAINT } = bodyLines(fig);
  const lit = !off;
  const box = figureBox(half, unit);
  const small = (unit ?? 115) < 90;
  const scene: SceneItem[] = [];
  // The body (its hidden lines removed at build time, and what runs behind the gauges): outline, then
  // its creases (left out when small).
  for (const pts of OUTLINE) scene.push({ pts, ink: 'fg', w: 1.1, op: 0.75 });
  if (!small) for (const pts of FAINT) scene.push({ pts, ink: 'muted', w: 1, op: 0.45 });
  const limiting = lit && reading.reduction >= LIVE_GR;
  // The valve's air while it limits: more puffs the more it lets out, rising on their cycle. One look
  // for them all.
  if (limiting) {
    const n = Math.min(PUFFS, 1 + Math.floor(reading.reduction / 3));
    for (let i = 0; i < n; i++) {
      const phase = motion ? (motion.puff + i / n) % 1 : (i + 0.5) / n;
      const side = (i % 2 ? 1 : -1) * 0.025 * phase;
      scene.push({ c: [VALVE[0] + side, VALVE[1] + PUFF_RISE * phase], r: 2, ink: 'accent', w: 1, op: 0.8, fill: 'none' });
    }
  }
  // The big gauge: the output level, the ceiling its red mark.
  scene.push(...gaugeItems(BIG, levelT(reading.output), small ? 6 : 10, lit, false));
  const mark = angleOf(levelT(s.ceiling));
  scene.push({ pts: [onGauge(BIG, 0.74, mark), onGauge(BIG, 0.52, mark)], ink: lit ? 'accent' : 'muted', w: 2.2 });
  // The small gauge: the reduction.
  if (SMALL) scene.push(...gaugeItems(SMALL, reductionT(reading.reduction), small ? 4 : 6, limiting, true));
  // The piston in the head's front face: it pumps while sound plays, the stroke growing with the gain.
  if (HEAD) {
    const stroke = 0.15 + 0.35 * clamp(s.gain / 12, 0, 1);
    const y = 0.45 + (motion && lit ? stroke * 0.5 * Math.sin(motion.piston * Math.PI * 2) : 0);
    const p0: Point = [HEAD.at[0] + HEAD.across[0] * 0.18 + HEAD.up[0] * y, HEAD.at[1] + HEAD.across[1] * 0.18 + HEAD.up[1] * y];
    const p1: Point = [HEAD.at[0] + HEAD.across[0] * 0.82 + HEAD.up[0] * y, HEAD.at[1] + HEAD.across[1] * 0.82 + HEAD.up[1] * y];
    scene.push({ pts: [p0, p1], ink: lit && s.gain > 0 ? 'accent' : 'muted', w: 2 });
  }
  // The right rail: the reduction ladder, top down, and under it the deepest reduction of the last
  // second (only while audio runs).
  const top = 1 - box.edge;
  const text = motion ? motion.held.toFixed(1) : '0.0';
  const cell = numeralCell('00.0', half, unit);
  const textX = half - box.edge - (4 * text.length - 3) * cell;
  const foot = box.edge + 5 * cell + 0.06;
  const deep = live && lit ? Math.ceil(RUNGS * reductionT(reading.reduction) - 0.05) : 0;
  for (let i = 0; i < RUNGS; i++) {
    const yy = top - ((top - foot) * i) / (RUNGS - 1);
    const on = i < deep;
    scene.push({ pts: [[box.ladderX - RUNG_W / 2, yy], [box.ladderX + RUNG_W / 2, yy]], ink: on ? 'accent' : 'muted', w: on ? 2 : 1.4, op: on ? 1 : 0.35 });
  }
  if (motion) scene.push(...dotNumeral(text, textX, box.edge, cell, lit && motion.held >= LIVE_GR, false));
  // The left rail: the number, and the meter when the module has one.
  scene.push(...screenNumeral(rails.numeral, half, unit, rails.lit && lit));
  if (rails.meter !== null) scene.push(...screenMeter(half, unit, rails.meter, { lit }));
  return scene;
}

export function limiterScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, playing = false, readings = null, owner } = options;
  const threshold = num(values.threshold, -1);
  const ceiling = num(values.ceiling, -1);
  const s: Settings = {
    ceiling, gain: ceiling - threshold,
    release: Math.max(1, num(values.release, 100)),
    auto: values.releaseMode !== 'manual',
  };
  const live = liveReading(playing, readings);
  const reading = live ?? restReading(s);
  const motion = live ? motionOf(owner, s, live, playing) : null;
  const limiting = !!live && live.reduction >= LIVE_GR;
  return {
    label: 'Pressure',
    state: bypassed ? 'bypassed' : limiting ? 'engaged' : 'neutral',
    stateLabel: bypassed ? 'Bypassed' : limiting ? 'limiting' : 'idle',
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => limiterScene(TANK, s, reading, motion, half, unit, bypassed, limiterRails(threshold, s)),
    readouts: [
      { label: 'Gain', value: dbText(s.gain), tone: 'accent' },
      { label: 'Release', value: `${msText(s.release)}${s.auto ? ' · Auto' : ''}` },
    ],
  };
}

export default limiterScreen;
