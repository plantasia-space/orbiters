/**
 * Picture parts every module screen may use (the One series, the MIDI effects, the Audio player, the
 * delays): a 3 × 5 dot-matrix numeral, a needle dial, a ring, the Platonic solids, and the one motion
 * a still picture may take, as ModuleScreen scene items. Plot-height units, origin at the bottom
 * centre, y up.
 */
import type { ModuleScreenArtPlot, ModuleScreenArtTag, ModuleScreenCorner, ModuleScreenSceneItem, ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { EnumParam, ModuleScreenOptions, NumberParam, ParamValues } from './schema';
import { positionOf, stepsOf, valueAt, writability } from './screenControls';
import { pictureFrame } from '../../config/performance';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

const TAU = Math.PI * 2;

/** 3 × 5 cells, row by row from the top. */
const DIGITS: Readonly<Record<string, string>> = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001011001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
  '.': '000000000000010',
  '-': '000000111000000',
  // A thousand: a number in kHz reads 1.0k, never as 1.
  k: '100101110101101',
};

/**
 * A number in square cells: lit ones in the accent (faint ink when not `lit`), the unlit grid faint
 * behind (`grid` false: lit cells only, for a numeral in a busy picture). Two looks, so two paths
 * however long the number. Starts at `x`, bottom at `y`.
 */
export function dotNumeral(text: string, x: number, y: number, cell: number, lit: boolean, grid = true): SceneItem[] {
  const on: SceneItem[] = [];
  const off: SceneItem[] = [];
  const size = cell * 0.78;
  let left = x;
  for (const ch of text) {
    const cells = DIGITS[ch];
    if (!cells) {
      left += cell * 2;
      continue;
    }
    // The point is one column wide: its middle column.
    const cols = ch === '.' ? 1 : 3;
    const first = ch === '.' ? 1 : 0;
    for (let r = 0; r < 5; r++) {
      for (let c = first; c < first + cols; c++) {
        const x0 = left + (c - first) * cell;
        const y0 = y + (4 - r) * cell;
        (cells[r * 3 + c] === '1' ? on : off).push({ rect: [x0, y0, x0 + size, y0 + size] });
      }
    }
    left += (cols + 1) * cell;
  }
  const litLook: Partial<SceneItem> = lit ? { ink: 'none', fill: 'accent' } : { ink: 'none', fill: 'fg', fillOp: 0.45 };
  return [
    ...on.map((item) => ({ ...item, ...litLook })),
    ...(grid ? off.map((item) => ({ ...item, ink: 'none' as const, fill: 'fg' as const, fillOp: 0.07 })) : []),
  ];
}

/** The cells a three-digit numeral takes across: a longer one shrinks to the same width. */
const NUMERAL_SPAN = 11;
/** The gap between a screen's edge and a rail's part, px: the corner words' inset (`px-2`). */
export const EDGE_PX = 8;
/** A rail's width, plot heights, and the least it is, px. */
export const RAIL = 0.3;
export const RAIL_MIN_PX = 60;

/** A figure's half-width, plot heights (§14): it keeps it, whatever the rails. */
export const FIGURE_HALF = 0.7;

/** How loud a key, pad or body tapped on a screen sounds (0 … 1): every screen's audition. */
export const AUDITION_VELOCITY = 0.8;

/** The plot's px per plot height when the frame doesn't say (a 115 px plot's). */
export const unitOf = (unit: number | undefined): number => (unit && unit > 20 ? unit : 115);

/** EDGE_PX in plot heights, for a frame `unit` px per plot height. */
export const edgeGap = (unit: number | undefined): number => EDGE_PX / unitOf(unit);

/**
 * A screen's box: a rail on each side, RAIL plot heights and at least RAIL_MIN_PX, the figure between
 * them, centred on the box (x 0, y 0.5). The left rail holds the number (top) and the meter (bottom),
 * the right rail a vertical ladder in its middle. A figure keeps its size and may run under a rail,
 * never over a part drawn there. Plot heights, origin at the bottom centre; `half` and `unit` are the
 * scene frame's.
 */
export function figureBox(half: number, unit: number | undefined): {
  rail: number; edge: number; cx: number; cy: number;
  /** The inner edges of the rails: the figure's room without running under one. */
  left: number; right: number;
  /** The width a rail's part takes: the rail less EDGE_PX on each side. */
  part: number;
  /** The right rail's middle, where a vertical ladder stands. */
  ladderX: number;
} {
  const rail = Math.max(RAIL, RAIL_MIN_PX / unitOf(unit));
  const edge = edgeGap(unit);
  return { rail, edge, cx: 0, cy: 0.5, left: -half + rail, right: half - rail, part: rail - 2 * edge, ladderX: half - rail / 2 };
}

/**
 * A point clear of the left rail's parts (the number's and the meter's boxes): where a scattered
 * decoration (a star) may go, so it never covers a drawn part.
 */
export function clearOfRails(p: Point, half: number, unit: number | undefined): boolean {
  const { edge, part } = figureBox(half, unit);
  if (p[0] > -half + edge + part + 0.02) return true;
  // A star keeps a wider berth over the meter than railBand's (a full part, not the ticks' half).
  const meterTop = edge + part + 0.02;
  return p[1] < railBand(half, unit)[1] && p[1] > meterTop;
}

/**
 * The left rail's free middle, bottom to top: from the meter's top ticks (`screenMeter`: its pivot
 * EDGE_PX up, its ticks reaching half the part over it) to the number's bottom row, with a small gap.
 */
export function railBand(half: number, unit: number | undefined): [number, number] {
  const { edge, part } = figureBox(half, unit);
  return [edge + 0.01 + part / 2 + 0.02, 1 - edge - 4.78 * (part / NUMERAL_SPAN) - 0.02];
}

/** How many cells across a numeral's text takes (a point is narrow, a missing glyph a gap). */
const numeralCells = (text: string): number => [...text].reduce((n, ch) => n + (ch === '.' ? 2 : DIGITS[ch] ? 4 : 2), 0) - 1;

/** The cell a numeral is drawn at: three digits span the rail's part; longer text shrinks to it. */
export const numeralCell = (text: string, half: number, unit: number | undefined): number =>
  figureBox(half, unit).part / Math.max(NUMERAL_SPAN, numeralCells(text));

/** A kit's Tune on the numeral: whole semitones as they are, a fraction to one place ("-2.5"). */
export function tuneText(tune: number): string {
  const t = Math.round(tune * 10) / 10;
  const abs = Math.abs(t);
  return `${t < 0 ? '-' : ''}${Number.isInteger(abs) ? abs : abs.toFixed(1)}`;
}

/**
 * The screen's number, the same on every screen: at the top of the left rail, three digits spanning
 * the rail less EDGE_PX on each side (longer text shrinks), its top EDGE_PX under the plot's top, lit
 * cells only (one path; faint ink when not `lit`). `half` and `unit` are the scene frame's.
 */
export function screenNumeral(text: string, half: number, unit: number | undefined, lit: boolean): SceneItem[] {
  const { edge } = figureBox(half, unit);
  const cell = numeralCell(text, half, unit);
  // Lit cells run from the bottom row to the top one's square: 4.78 cells.
  return dotNumeral(text, -half + edge, 1 - edge - 4.78 * cell, cell, lit, false);
}

/**
 * The screen's meter, the same on every screen: a needle on a half ring of five ticks (`dial`'s
 * geometry) at the bottom of the left rail, as wide as the rail less EDGE_PX on each side, its pivot
 * EDGE_PX up from the bottom. A two-sided amount maps onto the same ring, its 0 straight up. Its looks are
 * the screens' guide and edge looks (muted ticks, the needle in the ink, the pivot in the accent), so
 * it adds few paths. Not `lit` (dry, off): the needle and its pivot muted.
 */
export function screenMeter(
  half: number, unit: number | undefined, f: number,
  { lit = true, tick = { ink: 'muted', w: 1, op: 0.55 }, needle = { ink: 'fg', w: 1.3 } }: {
    lit?: boolean;
    /** The screen's own guide and line looks, so the meter adds no path to a full screen. */
    tick?: Partial<SceneItem>; needle?: Partial<SceneItem>;
  } = {},
): SceneItem[] {
  const { edge, part } = figureBox(half, unit);
  const r = part / 2.7;
  const reach = r * 1.35;
  const cx = -half + edge + reach;
  const cy = edge + 0.01;
  const at = (angle: number, k: number): Point => [cx + r * k * Math.cos(angle), cy + r * k * Math.sin(angle)];
  const ticks: SceneItem[] = [0, 0.25, 0.5, 0.75, 1].map((t) => ({ pts: [at(Math.PI * (1 - t), 1.05), at(Math.PI * (1 - t), 1.35)], ...tick }));
  const turn = Math.PI * (1 - Math.max(0, Math.min(1, f)));
  return [
    ...ticks,
    { pts: [[cx, cy], at(turn, 1)], ...(lit ? needle : tick) },
    { c: [cx, cy], r: 1.8, fill: lit ? 'accent' : 'muted', ink: 'none' },
  ];
}

/**
 * A needle dial: ticks on a half ring and a needle at `f`, 0 (left) … 1 (right) over the top. With
 * `bipolar`, `f` runs −1 … +1: the needle rests left at 0 and turns up to 180° either way, over the
 * top for positive values and under the bottom for negative ones; the ticks go all the way round.
 */
export function dial(cx: number, cy: number, r: number, f: number, bipolar = false): SceneItem[] {
  const at = (angle: number, k: number): Point => [cx + r * k * Math.cos(angle), cy + r * k * Math.sin(angle)];
  const marks = bipolar ? [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1] : [0, 0.25, 0.5, 0.75, 1];
  const ticks: SceneItem[] = marks.map((t) => {
    const angle = Math.PI * (1 - t);
    return { pts: [at(angle, 1.05), at(angle, 1.35)], ink: 'muted', w: 1.4, op: 0.6 };
  });
  const angle = Math.PI * (1 - Math.max(bipolar ? -1 : 0, Math.min(1, f)));
  return [...ticks, { pts: [[cx, cy], at(angle, 1)], ink: 'accent', w: 1.5 }, { c: [cx, cy], r: 1.8, fill: 'accent', ink: 'none' }];
}

/** A circle as `n` points, for a closed polygon. */
export const ring = (cx: number, cy: number, r: number, n = 28): Point[] =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * TAU), cy + r * Math.sin((i / n) * TAU)] as const);

/**
 * A moon's lit part at phase angle `th` (0 full … π new … 2π full again), radius `R`, as one closed
 * shape: the limb on the lit side and the terminator, a half-ellipse R·cos φ wide. Waxing (sin th ≥ 0)
 * lit on the right. Null when new (nothing lit).
 */
export function litPart(cx: number, cy: number, R: number, th: number): Point[] | null {
  const phi = Math.acos(Math.cos(th));
  if (phi > Math.PI - 0.06) return null;
  const side = Math.sin(th) >= 0 ? 1 : -1;
  const k = Math.cos(phi);
  const n = 9;
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / n;
    pts.push([cx + side * R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  for (let i = n; i >= 0; i--) {
    const a = -Math.PI / 2 + (Math.PI * i) / n;
    pts.push([cx - side * R * k * Math.cos(a), cy + R * Math.sin(a)]);
  }
  return pts;
}

/** A small sun: a disc and a ring round it (two items). */
export const sunAt = (x: number, y: number, ink: NonNullable<SceneItem['ink']>): SceneItem[] => [
  { c: [x, y], r: 4, fill: ink, ink: 'none' },
  { pts: ring(x, y, 0.04, 12), close: true, curve: true, ink, w: 1, op: 0.6 },
];

/** A cloud bank as Méliès painted them: a scalloped stroke from (xa, ya) to (xb, yb), its puffs drifting by `ph`. */
export const cloud = (xa: number, ya: number, xb: number, yb: number, ph: number, n = 49): Point[] =>
  Array.from({ length: n }, (_, i) => {
    const u = i / (n - 1);
    const b = 3 * u + 0.35 * Math.sin(TAU * ph);
    return [xa + (xb - xa) * u, ya + (yb - ya) * u + 0.06 * Math.sqrt(Math.abs(Math.sin(Math.PI * b)))] as const;
  });

/**
 * The film's bullet, the capsule of *A Trip to the Moon*: an ogive nose 0.1 long, a straight body 0.17
 * long, half-width 0.052, its tip at `tip` pointing along the unit vector `dir`, two riveted bands (the
 * near half of a ring each) and a rimmed base plate facing us. `bury`: how much of the nose is sunk in
 * (it is drawn from there). Five to six items, its body filled with the background so it hides what is
 * behind it.
 */
export function bullet(tip: Point, dir: Point, bury = 0): { items: SceneItem[]; base: Point; at: (u: number, k: number) => Point } {
  const nx = -dir[1];
  const ny = dir[0];
  const Ln = 0.1;
  const Lb = 0.17;
  const L = Ln + Lb;
  const w = 0.052;
  const hw = (u: number): number => (u < Ln ? w * Math.sqrt(Math.max(0, 1 - (1 - u / Ln) ** 2)) : w);
  const at = (u: number, k: number): Point => [tip[0] + dir[0] * u + nx * k * hw(u), tip[1] + dir[1] * u + ny * k * hw(u)];
  const us = [bury, ...[0.002, 0.008, 0.016, 0.027, 0.04, 0.055, 0.072, 0.088, Ln, Ln + Lb / 2, L].filter((u) => u > bury + 0.004)];
  const base: Point = [tip[0] + dir[0] * L, tip[1] + dir[1] * L];
  const items: SceneItem[] = [
    { pts: [...us.map((u) => at(u, 1)), ...us.slice().reverse().map((u) => at(u, -1))], close: true, ink: 'fg', w: 1.3, fill: 'bg', fillOp: 1 },
  ];
  for (const u of [Ln + 0.05, Ln + 0.11]) {
    if (u <= bury) continue;
    const c = at(u, 0);
    items.push({
      pts: Array.from({ length: 7 }, (_, i) => {
        const a = -Math.PI / 2 + (Math.PI * i) / 6;
        return [c[0] + nx * w * Math.sin(a) + dir[0] * 0.018 * Math.cos(a), c[1] + ny * w * Math.sin(a) + dir[1] * 0.018 * Math.cos(a)] as const;
      }),
      curve: true, ink: 'muted', w: 1, op: 0.6,
    });
  }
  const plate = (k: number): Point[] => Array.from({ length: 14 }, (_, i) => {
    const a = (TAU * i) / 14;
    return [base[0] + nx * w * k * Math.cos(a) + dir[0] * 0.02 * k * Math.sin(a), base[1] + ny * w * k * Math.cos(a) + dir[1] * 0.02 * k * Math.sin(a)] as const;
  });
  items.push(
    { pts: plate(1.04), close: true, curve: true, ink: 'fg', w: 1.3, fill: 'bg', fillOp: 1 },
    { pts: plate(0.6), close: true, curve: true, ink: 'accent', w: 1 },
    { c: base, r: 1.6, fill: 'accent', ink: 'none' },
  );
  return { items, base, at };
}

/** `v` folded into [a, b): what scrolls off one side comes back on the other. */
export const wrap = (v: number, a: number, b: number): number => a + ((((v - a) % (b - a)) + (b - a)) % (b - a));

/** A slow sway, `amt` either side at `hz`, while sound plays; 0 otherwise (a still picture). */
export const sway = (t: number, playing: boolean, amt = 0.05, hz = 0.55): number => (playing ? amt * Math.sin(TAU * hz * t) : 0);

/** A beat's kick, 1 on each `period` (s) decaying over `decay` (s), while sound plays; 0 otherwise. */
export const kick = (t: number, playing: boolean, period = 0.5, decay = 0.08): number => (playing ? Math.exp(-(t % period) / decay) : 0);

/** The sky behind a craft: ten faint stars, x in half-widths (scale by the screen's half), y up. */
export const STARS: readonly Point[] = [[-0.82, 0.95], [-0.55, 0.6], [-0.9, 0.34], [0.62, 0.97], [0.86, 0.55], [0.4, 0.42], [-0.3, 0.98], [0.93, 0.3], [-0.68, 0.12], [0.75, 0.1]];

/** A frequency: Hz under 1 kHz, kHz over (one decimal under 10 kHz). */
export const hzText = (f: number): string => (f >= 1000 ? `${(f / 1000).toFixed(f < 10000 ? 1 : 0)} kHz` : `${Math.round(f)} Hz`);
/** A low cut reads Off at its bypass end (20 Hz), a high cut at its own (20 kHz). */
export const lowCutText = (f: number): string => (f <= 20.5 ? 'Off' : hzText(f));
export const highCutText = (f: number): string => (f >= 19990 ? 'Off' : hzText(f));

/** The bargraph a unit reports its own time on, seconds in tenths (ps_mixbus.lib `clock`). */
export const CLOCK = 'clock';

/** The unit's clock while it plays: what a picture moves with. Null at rest, so it holds still. */
export const liveClock = (options: ModuleScreenOptions): number | null =>
  (options.playing && typeof options.readings?.[CLOCK] === 'number' ? options.readings[CLOCK] : null);

// The Platonic solids a picture flies as its craft: vertices on the unit sphere, edges the shortest
// vertex pairs (6, 12, 12, 30 and 30 of them).
type Vec3 = readonly [number, number, number];
const unitVectors = (vs: readonly Vec3[]): Vec3[] => {
  const r = Math.hypot(...vs[0]);
  return vs.map(([x, y, z]) => [x / r, y / r, z / r] as const);
};
const PHI = (1 + Math.sqrt(5)) / 2;
const SIGNS = [-1, 1] as const;
/** (±a, ±b, 0) and its two cyclic turns: the icosahedron's and half the dodecahedron's vertices. */
const cyclic = (a: number, b: number): Vec3[] => SIGNS.flatMap((i) => SIGNS.flatMap((j) => [
  [0, i * a, j * b] as const, [i * a, j * b, 0] as const, [j * b, 0, i * a] as const,
]));
const SOLIDS = {
  tetra: unitVectors([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]),
  cube: unitVectors([-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z] as const)))),
  octa: unitVectors([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]),
  ico: unitVectors(cyclic(1, PHI)),
  dodeca: unitVectors([...SIGNS.flatMap((x) => SIGNS.flatMap((y) => SIGNS.map((z) => [x, y, z] as const))), ...cyclic(1 / PHI, PHI)]),
} as const;
export type SolidKind = keyof typeof SOLIDS;
const edgesOf = (vs: readonly Vec3[]): readonly [number, number][] => {
  const d = (i: number, j: number) => Math.hypot(vs[i][0] - vs[j][0], vs[i][1] - vs[j][1], vs[i][2] - vs[j][2]);
  let shortest = Infinity;
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) shortest = Math.min(shortest, d(i, j));
  const edges: [number, number][] = [];
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) if (d(i, j) < shortest * 1.01) edges.push([i, j]);
  return edges;
};
const EDGES: Readonly<Record<SolidKind, readonly [number, number][]>> = {
  tetra: edgesOf(SOLIDS.tetra), cube: edgesOf(SOLIDS.cube), octa: edgesOf(SOLIDS.octa),
  ico: edgesOf(SOLIDS.ico), dodeca: edgesOf(SOLIDS.dodeca),
};

/**
 * A wireframe solid of circumradius `r` at (`ox`, `oy`): spun `spin` about the vertical axis, tilted
 * `tilt` towards the viewer. Front edges take `front`'s look, back edges `back`'s (faint by default).
 * `vertices` are the projected points with their depth (+ towards the viewer): a picture lights the
 * nearest ones.
 */
export function solid(
  kind: SolidKind, r: number, spin: number, front: Partial<SceneItem> = {}, back: Partial<SceneItem> = {}, ox = 0, oy = 0, tilt = 0.42,
): { items: SceneItem[]; vertices: { p: Point; z: number }[] } {
  const cs = Math.cos(spin);
  const sn = Math.sin(spin);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const vertices = SOLIDS[kind].map(([x, y, z]) => {
    const X = x * cs + z * sn;
    const Z0 = -x * sn + z * cs;
    return { p: [ox + X * r, oy + (y * ct - Z0 * st) * r] as const, z: y * st + Z0 * ct };
  });
  const fronts: SceneItem[] = [];
  const backs: SceneItem[] = [];
  for (const [i, j] of EDGES[kind]) {
    const z = (vertices[i].z + vertices[j].z) / 2;
    const pts = [vertices[i].p, vertices[j].p];
    if (z < -0.05) backs.push({ pts, ink: 'muted', w: 1, op: 0.55, ...back });
    else fronts.push({ pts, ink: 'fg', w: 1.3, ...front });
  }
  return { items: backs.concat(fronts), vertices };
}

/** The outline round a few points (a solid's silhouette, filled faintly under its edges), counter-clockwise. */
export function hull(points: readonly Point[]): Point[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Point[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  const upper: Point[] = [];
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * A bird, `sz` its half-width, `dir` +1 facing right. Flying (`flap` ≠ 0): the gull's M seen from
 * behind, its wings rising and falling with `flap` (−1 … 1), and a small body. Perched (`flap` 0): a
 * side view, body, round head, raised tail, beak and feet. Two or five items, one look.
 */
export function bird(x: number, y: number, sz: number, dir: number, flap: number, ink: NonNullable<SceneItem['ink']>): SceneItem[] {
  const P = (px: number, py: number): Point => [x + dir * px * sz, y + py * sz];
  if (flap !== 0) {
    const mid = 0.32 + 0.22 * flap;
    const tip = 0.08 + 0.48 * flap;
    return [
      { pts: [P(-1, tip), P(-0.45, mid), P(0, 0), P(0.45, mid), P(1, tip)], curve: true, ink, w: 1.6 },
      { pts: [P(0, 0.04), P(0.07, -0.08), P(0, -0.2), P(-0.07, -0.08)], close: true, curve: true, ink, w: 1.6 },
    ];
  }
  return [
    { pts: [P(-0.5, 0.32), P(-0.2, 0.1), P(0.25, 0.12), P(0.42, 0.34), P(0.22, 0.52), P(-0.18, 0.48)], close: true, curve: true, ink, w: 1.6 },
    { c: P(0.36, 0.7), r: 4, ink, w: 1.6 },
    { pts: [P(-0.45, 0.4), P(-0.9, 0.62)], ink, w: 1.6 },
    { pts: [P(0.52, 0.72), P(0.72, 0.68)], ink, w: 1.6 },
    { pts: [P(-0.05, 0.12), P(-0.05, 0), P(0.12, 0.12), P(0.12, 0)], ink, w: 1.6 },
  ];
}

/** A seeded draw in [0, 1) from (i, salt): the same on every replay and every peer. */
export const draw = (i: number, salt: number): number => {
  let h = (Math.imul(i | 0, 0x9e3779b1) ^ Math.imul((salt | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0; h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

export interface BirdPose {
  /** Along its perch line, −1 … 1 (beyond on an outing). */
  x: number;
  /** 0 resting, up to 1 at the top of a flight. */
  lift: number;
  dir: number;
  /** The wingbeat, −1 … 1; 0 perched. */
  flap: number;
  /** An outing out of the picture, 0 … 1 (1: gone), and the side it left by. */
  out: number;
  side: number;
}

/** The bird's life runs in chapters this long, seconds. */
const CHAPTER = 4;

/**
 * Where a picture's bird is at time `t` (seconds, the unit's clock): a life of its own, not a meter.
 * In each 4 s chapter it may fly once to a new spot (60 %), flutter where it sits (30 %) and turn
 * round (50 %); with `roam` it may instead go out of the picture and come back (30 %). It rests about
 * two thirds of the time, and only lives while sound plays. `salt`: one per picture.
 */
export function birdLife(t: number, playing: boolean, salt = 1, roam = false): BirdPose {
  const time = Math.max(0, t);
  const k = Math.floor(time / CHAPTER);
  const u = time - k * CHAPTER;
  const outing = (i: number): boolean => roam && i > 0 && draw(i, salt + 23) < 0.3;
  const flies = (i: number): boolean => i > 0 && !outing(i) && draw(i, salt) < 0.6;
  const xAt = (i: number): number => {
    for (let j = i; j > 0; j--) if (flies(j)) return 2 * draw(j, salt + 7) - 1;
    return 2 * draw(0, salt + 7) - 1;
  };
  const x0 = xAt(k - 1);
  const x1 = xAt(k);
  const flap = (hz: number): number => Math.sin(time * hz) || 0.01;
  const ease = (f: number): number => f * f * (3 - 2 * f);
  // An outing: off the side and up, out of the picture for a second, then back to where it sat.
  const ov = u - (0.3 + 0.9 * draw(k, salt + 29));
  if (playing && outing(k) && ov >= 0 && ov < 2.6) {
    const side = draw(k, salt + 31) < 0.5 ? -1 : 1;
    const out = ov < 0.8 ? ease(ov / 0.8) : ov < 1.8 ? 1 : 1 - ease((ov - 1.8) / 0.8);
    return { x: x0 + side * out * 2.6, lift: out, dir: ov < 1.8 ? side : -side, flap: flap(16), out, side };
  }
  const start = 0.4 + 2.2 * draw(k, salt + 3);
  const FLIGHT = 0.9;
  if (playing && flies(k) && u >= start && u < start + FLIGHT) {
    const f = (u - start) / FLIGHT;
    return { x: x0 + (x1 - x0) * ease(f), lift: Math.sin(Math.PI * f), dir: x1 >= x0 ? 1 : -1, flap: flap(16), out: 0, side: 0 };
  }
  const landed = flies(k) && u >= start + FLIGHT;
  const x = landed ? x1 : x0;
  let dir = landed && x1 !== x0 ? Math.sign(x1 - x0) : draw(k, salt + 11) < 0.5 ? 1 : -1;
  if (draw(k, salt + 13) < 0.5 && u > CHAPTER * 0.75) dir = -dir;
  // A flutter: a short hop where it sits.
  const fs = 0.3 + 3 * draw(k, salt + 17);
  if (playing && draw(k, salt + 19) < 0.3 && u >= fs && u < fs + 0.4) {
    return { x, lift: 0.25 * Math.sin((Math.PI * (u - fs)) / 0.4), dir, flap: flap(22), out: 0, side: 0 };
  }
  return { x, lift: 0, dir, flap: 0, out: 0, side: 0 };
}

/** The panel's own time, seconds: what a picture's life (its bird) and a rate's rest are counted on. */
export const panelTime = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;

/** How long a rate must rest before a picture takes it up, seconds. */
const SETTLE = 0.3;
const settled = new WeakMap<object, { mode: string; want: number; shown: number; since: number }>();

/**
 * A rate as a picture shows it: a new one is taken up only once it has rested `SETTLE` s (on release),
 * so dragging Rate never makes the picture's density or readout race. `owner` is what the panel
 * keeps for this picture while it lives (its screen context, memoized per panel); `mode` a switch
 * that changes what the value means (Sync), taken up at once. Without an owner, or at rest, the
 * value as it is.
 */
export function settledRate(owner: object | undefined, mode: string, value: number, playing: boolean, now = panelTime()): number {
  if (!owner || !playing) return value;
  let entry = settled.get(owner);
  if (!entry || entry.mode !== mode) {
    entry = { mode, want: value, shown: value, since: now };
    settled.set(owner, entry);
  }
  if (entry.want !== value) {
    entry.want = value;
    entry.since = now;
  }
  if (entry.shown !== entry.want && now - entry.since >= SETTLE) entry.shown = entry.want;
  return entry.shown;
}

/**
 * The fastest periodic motion a picture draws, Hz: the screens' central frame rate (the graphics
 * tier's, `pictureFrame`) over 8, as about 8 frames a cycle still read as motion (1.9 / 3 / 3.75 Hz).
 */
export const motionCeilingHz = (): number => pictureFrame().ceilingHz;

const phaseClocks = new WeakMap<object, { t: number; ph: number }>();
/** A clock not read for this long (a stop, a closed panel) starts again from the unit's phase. */
const STALE = 0.5;
/** Within this much of a cycle behind (a lock's pull), the picture waits for the unit instead of going round again. */
const BEHIND = 0.05;

/**
 * The phase a picture draws for a modulator running at `hz` (as the picture shows it: take it through
 * `settledRate`, so a new rate is taken up on release). Up to the ceiling it is the unit's own phase,
 * `lfo` (on the bar when synced and running). Above it the picture runs its own clock at the ceiling,
 * from where the unit's phase was: a faster rate never looks slower. Back under the ceiling the drawn
 * phase catches up with the unit's going forward, at most half the ceiling faster (about a second at
 * LOW), never backwards and never jumping. `fast` says the picture is drawing slower than it sounds
 * (show both ends of the travel, name the real rate). `owner` as `settledRate`'s; null `lfo` (at rest):
 * a still picture.
 */
export function drawnPhase(owner: object | undefined, hz: number, lfo: number | null, now = panelTime()): { ph: number | null; fast: boolean } {
  const ceiling = motionCeilingHz();
  const fast = hz > ceiling;
  if (lfo === null) return { ph: null, fast };
  if (!owner) return { ph: lfo, fast };
  const clock = phaseClocks.get(owner);
  if (!clock || now - clock.t > STALE || now < clock.t) {
    phaseClocks.set(owner, { t: now, ph: lfo });
    return { ph: lfo, fast };
  }
  const dt = now - clock.t;
  clock.t = now;
  if (fast) {
    clock.ph = wrap(clock.ph + dt * ceiling, 0, 1);
    return { ph: clock.ph, fast };
  }
  // Under the ceiling: forward to the unit's phase, at most its own speed plus half the ceiling; a
  // hair behind it (a lock pulling it back), wait for it.
  const ahead = wrap(lfo - clock.ph, 0, 1);
  if (ahead < 1 - BEHIND) clock.ph = wrap(clock.ph + Math.min(ahead, (Math.max(0, hz) + 0.5 * ceiling) * dt), 0, 1);
  return { ph: clock.ph, fast };
}

/** A percentage ("25 %"). */
export const percentText = (v: number): string => `${Math.round(v)} %`;
/** A signed level ("+2.5 dB", "−6.0 dB", "0.0 dB"). */
export const dbText = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`;

/**
 * Whether a synced cycle of `cycleBeats` starts on a beat every time (a whole number of beats): only
 * then can a picture place the beats from the unit's phase alone (1/8 starts on a beat every other cycle).
 */
export const onBeats = (cycleBeats: number): boolean => cycleBeats >= 1 && Math.abs(cycleBeats - Math.round(cycleBeats)) < 1e-9;

/** A free rate ("0.25 Hz", "1.0 Hz"). */
export const rateHzText = (v: number): string => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} Hz`;
/** Degrees, no space ("90°"). */
export const degreesText = (v: number): string => `${Math.round(v)}°`;
/** A duration ("0.50 s", "7.8 s", "16 s"). */
export const secondsText = (s: number): string => `${s < 10 ? s.toFixed(s < 1 ? 2 : 1) : Math.round(s)} s`;

//---------------------------------- a square on a clipped sine ----------------------------------
// The One Auto-panner's Chop, as its .dsp draws it: a picture draws the motion it hears.

const clampTo = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/**
 * The motion at phase `ph`, −1 … 1: −1 at the cycle's start, read `lead` of a cycle early
 * (1 / (2πG): a square's edge ends on the beat). `tri` 0 … 1 crossfades a triangle (the sine's peaks
 * and zero crossings) into the sine before the clip.
 */
export function uAt(ph: number, G: number, tri = 0, lead = 1 / (TAU * G)): number {
  const x = ph + lead;
  const sn = Math.sin(TAU * x);
  const f = x - 0.25 - Math.floor(x - 0.25);
  const tw = 4 * Math.abs(f - 0.5) - 1;
  return -clampTo(G * (sn + (tw - sn) * tri), -1, 1);
}

/** The bargraph a unit reports its modulator's phase on, 0 … 1 (a sweep, a pan): what a picture moves with. */
export const LFO = 'lfo';

/** The unit's phase while it plays, else null (a still picture). */
export const liveLfo = (options: ModuleScreenOptions): number | null =>
  (options.playing && Number.isFinite(options.readings?.[LFO]) ? (options.readings![LFO] as number) : null);

//---------------------------------- climbing plants ---------------------------------------------
// A bine twining round a support (the Vibrato's runner bean): the run, its curls and its leaves.

/** Leaves and curls on every n-th turn, so they never crowd: each turn up to six turns, then every other one, … */
export const every = (turns: number): number => Math.max(1, Math.ceil(turns / 6));

/** A leaf on a short stalk from (x, y), pointing at angle `a` (radians), `L` long: a teardrop, one item. */
export function leafDir(x: number, y: number, a: number, L: number, ink: NonNullable<SceneItem['ink']>): SceneItem {
  const u = (f: number, g: number): Point => [x + Math.cos(a) * f * L - Math.sin(a) * g * L, y + Math.sin(a) * f * L + Math.cos(a) * g * L];
  return { pts: [[x, y], u(0.25, 0.04), u(0.5, 0.3), u(1, 0), u(0.5, -0.3), u(0.25, -0.04)], curve: true, close: true, ink, w: 1.1 };
}

/** A tendril's curl from (x, y): a spiral of 1¼ turns, starting at angle `a`, turning `dir` (+1 anticlockwise). One item. */
export function curl(x: number, y: number, a: number, r: number, dir: number, ink: NonNullable<SceneItem['ink']>): SceneItem {
  const pts: Point[] = [[x, y]];
  let px = x;
  let py = y;
  for (let j = 0; j <= 14; j++) {
    const f = j / 14;
    const th = a + dir * f * 2.5 * Math.PI;
    const rr = r * (1 - 0.75 * f);
    px += Math.cos(th) * rr * 0.32;
    py += Math.sin(th) * rr * 0.32;
    pts.push([px, py]);
  }
  // The same look as `leafDir`'s, so a picture's curls and leaves draw as one path.
  return { pts, curve: true, ink, w: 1.1 };
}

/**
 * A twining run: the curve through `pts`, where `front[j]` says the stem passes in front of its
 * support. The back is one faint item; the front one item per pass. Draw the back first, so the
 * support can sit between.
 */
export function twine(pts: readonly Point[], front: readonly boolean[], frontLook: SceneItem, backLook: SceneItem): { back: SceneItem; front: SceneItem[] } {
  const runs: Point[][] = [];
  let cur: Point[] | null = null;
  pts.forEach((pt, j) => {
    if (front[j]) {
      if (!cur) {
        cur = j ? [pts[j - 1]] : [];
        runs.push(cur);
      }
      cur.push(pt);
    } else if (cur) {
      cur.push(pt);
      cur = null;
    }
  });
  return { back: { ...backLook, pts }, front: runs.filter((r) => r.length > 1).map((r) => ({ ...frontLook, pts: r })) };
}

//---------------------------------- the flytrap and its flies --------------------------------

/**
 * A Venus flytrap's trap at hinge `P` facing `d` (a unit vector), lobes `length` long, opened by
 * `open` (0 … 1: 3° … 43° each side): two lobes like a clam seen from the side, each with a comb of
 * teeth on its rim that interlace when it shuts. Four items: the lobes take `ink`, the teeth `teeth`.
 */
export function trap(P: Point, d: Point, length: number, open: number, ink: NonNullable<SceneItem['ink']>, teeth: NonNullable<SceneItem['ink']>): SceneItem[] {
  const a0 = ((3 + 40 * Math.max(0, Math.min(1, open))) * Math.PI) / 180;
  const items: SceneItem[] = [];
  for (const sg of [1, -1]) {
    const c = Math.cos(sg * a0);
    const sn = Math.sin(sg * a0);
    const ax = d[0] * c - d[1] * sn;
    const ay = d[0] * sn + d[1] * c;
    const nx = -ay * sg;
    const ny = ax * sg;
    const h = 0.36;
    const pt = (u: number, w: number): Point => [P[0] + length * (u * ax + w * h * nx), P[1] + length * (u * ay + w * h * ny)];
    items.push({ pts: [pt(0, 0), pt(0.3, 0.75), pt(0.7, 0.85), pt(1, 0.25), pt(0.98, 0)], curve: true, close: true, ink, w: 1.3 });
    const comb: Point[] = [];
    for (let j = 0; j <= 8; j++) comb.push(pt(0.3 + 0.08 * j, j % 2 ? -0.42 : 0));
    items.push({ pts: comb, ink: teeth, w: 1, op: 0.85 });
  }
  return items;
}

/** A fly: a dot and two small wings, beating with `flap` (−1 … 1). Two items, `ink`. */
export const fly = (x: number, y: number, flap: number, ink: NonNullable<SceneItem['ink']>): SceneItem[] => [
  { c: [x, y], r: 2.2, fill: ink, ink: 'none' },
  { pts: [[x - 0.03, y + 0.012 + 0.012 * flap], [x, y + 0.004], [x + 0.03, y + 0.012 + 0.012 * flap]], ink, w: 1, op: 0.8 },
];

/** Where a fly's visit is: coming in, sitting, the trap shutting on it, shut (digesting), opening again empty. */
export interface FlyVisit {
  phase: 'in' | 'sit' | 'shut' | 'held' | 'open';
  /** How far in it has come, 0 … 1. */
  f: number;
  /** How far its trap has shut, 0 … 1. */
  shut: number;
  /** Once the trap has shut, the fly is gone: never drawn again. */
  eaten: boolean;
  /** The fly is drawn: until its trap is 60 % shut (VISIBLE). */
  shown: boolean;
}

/** One visit, seconds: in 1.4 · sits 0.8 · shuts 0.5 · shut 3 (digesting) · opens again 1.5. */
export const VISIT = 7.2;
/** How long a fly is drawn in one visit: until its trap is 60 % shut (ease(f) = 0.6 at f ≈ 0.567), 2.48 s. */
export const VISIBLE = 2.2 + 0.5 * 0.5670;

const ease = (f: number): number => f * f * (3 - 2 * f);
/** A visit `age` seconds after the fly appeared; null before it and once it is over. */
export function visitAt(age: number): FlyVisit | null {
  if (!(age >= 0) || age > VISIT) return null;
  const shown = age < VISIBLE;
  if (age < 1.4) return { phase: 'in', f: ease(age / 1.4), shut: 0, eaten: false, shown };
  if (age < 2.2) return { phase: 'sit', f: 1, shut: 0, eaten: false, shown };
  if (age < 2.7) return { phase: 'shut', f: 1, shut: ease((age - 2.2) / 0.5), eaten: false, shown };
  if (age < 5.7) return { phase: 'held', f: 1, shut: 1, eaten: true, shown };
  return { phase: 'open', f: 1, shut: 1 - ease((age - 5.7) / 1.5), eaten: true, shown };
}

/** A fly under way: when it appeared, the side it comes in from (−1 left, +1 right), its trap. */
export interface Fly { start: number; side: number; n: number }

interface FlyStreamState { t: number; last: number; k: number; flies: Fly[]; soon: boolean }
const flyStreams = new WeakMap<object, FlyStreamState>();

/**
 * The flies of one picture at time `t` (seconds, the unit's clock), kept per `owner` (what the panel
 * keeps for this unit while it lives): a steady stream with a fly in the picture `amount` (0 … 1) of
 * the time. A fly is drawn for VISIBLE per visit and sent on average every VISIBLE ÷ `amount`; each
 * gap wobbles (seeded) by up to ±20 % of its free part, so two drawn flies never overlap. The next
 * send is counted from the last one at the Amount of now, so turning Amount only moves the next
 * send: nothing drawn jumps. `pick` chooses its trap, given the busy ones (null: that fly isn't
 * sent). A clock that steps back starts the stream again; a pause shifts it. At `amount` 0 no fly
 * is sent and those under way finish. With `send` false (no sound right now) the stream holds: no
 * fly is sent, and one that came due goes out as soon as sound is back.
 */
export function flyStream(owner: object, t: number, amount: number, pick: (busy: ReadonlySet<number>) => number | null, send = true): readonly Fly[] {
  let st = flyStreams.get(owner);
  if (!st || t < st.t - 0.5) {
    // The first fly comes half a second in.
    st = { t, last: t + 0.5 - VISIBLE, k: 0, flies: [], soon: true };
    flyStreams.set(owner, st);
  }
  const dt = t - st.t;
  if (dt > 1) {
    st.last += dt;
    for (const f of st.flies) f.start += dt;
  }
  st.t = t;
  st.flies = st.flies.filter((f) => t - f.start <= VISIT);
  if (amount <= 0) {
    // Resting: once Amount is back, the next fly comes half a second in.
    st.last = Math.max(st.last, t + 0.5 - VISIBLE);
    st.soon = true;
    return st.flies;
  }
  const mean = VISIBLE / Math.min(1, amount);
  const next = st.soon ? st.last + VISIBLE : st.last + mean + (mean - VISIBLE) * 0.4 * (draw(st.k, 3) - draw(st.k - 1, 3));
  if (send && t >= next) {
    // A frame or so late is the frame rate; later than that, Amount was just turned up or sound
    // came back: send now.
    const start = t - next < 0.25 ? next : t;
    const busy = new Set(st.flies.map((f) => f.n));
    const n = pick(busy);
    if (n !== null) st.flies.push({ start, side: draw(st.k, 7) < 0.5 ? -1 : 1, n });
    st.last = start;
    st.k += 1;
    st.soon = false;
  }
  return st.flies;
}

/** The screens' keyboard looks (the MIDI monitor's): solid white keys, black keys over them. One path each. */
export const KEY_LOOKS = {
  white: { ink: 'bg', w: 1, fill: 'fg', fillOp: 0.9 },
  black: { ink: 'fg', w: 1, op: 0.5, fill: 'bg', fillOp: 1 },
} as const satisfies Record<string, Partial<SceneItem>>;

// The white key a black pitch class sits after.
const BLACK_AFTER: Readonly<Record<number, number>> = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };

/** A drawn keyboard: its items, a mark's place on each key, a white key's width, its foot and top. */
export type ScreenKeys = { items: SceneItem[]; at: Map<number, Point>; ww: number; bot: number; top: number };

/**
 * The screens' one keyboard: `octaves` from `lo` (a C), spanning `x0` … `x1`, its top at `top`, in a
 * real key's proportions (about 1 : 5) up to `maxH` tall; `topC` adds the C above. `look` restyles a
 * key (a held note, a scale's note), otherwise KEY_LOOKS. Each key's mark sits near its foot.
 */
export function screenKeys(
  lo: number, octaves: number, x0: number, x1: number, top: number, maxH: number,
  look: (k: number) => Partial<SceneItem> | undefined = () => undefined, topC = false,
): ScreenKeys {
  const whites = 7 * octaves + (topC ? 1 : 0);
  const ww = (x1 - x0) / whites;
  const h = Math.min(maxH, ww * 5.2);
  const bot = top - h;
  const bh = h * 0.62;
  const items: SceneItem[] = [];
  const at = new Map<number, Point>();
  for (let i = 0; i < whites; i += 1) {
    const o = Math.floor(i / 7);
    const pc = [0, 2, 4, 5, 7, 9, 11][i % 7];
    const k = lo + o * 12 + pc;
    const x = x0 + i * ww;
    items.push({ rect: [x, bot, x + ww, top], ...(look(k) ?? KEY_LOOKS.white) });
    at.set(k, [x + ww / 2, bot + h * 0.16]);
  }
  for (let o = 0; o < octaves; o += 1) {
    for (let pc = 0; pc < 12; pc += 1) {
      const w = BLACK_AFTER[pc];
      if (w === undefined) continue;
      const k = lo + o * 12 + pc;
      const cx = x0 + (o * 7 + w + 1) * ww;
      items.push({ rect: [cx - ww * 0.32, top - bh, cx + ww * 0.32, top], ...(look(k) ?? KEY_LOOKS.black) });
      at.set(k, [cx, top - bh * 0.8]);
    }
  }
  return { items, at, ww, bot, top };
}

/**
 * `build` kept for the last few sizes it was asked for (a screen's half-width): the scene, the words
 * and the touch targets of one frame read one picture, and the words' size (measured from the plot)
 * and the frame's may differ before the first measure without rebuilding each call. A hit becomes the
 * newest; the oldest leaves first.
 */
export function bySize<T>(build: (half: number) => T, keep = 3): (half: number) => T {
  const kept = new Map<number, T>();
  return (half) => {
    const hit = kept.get(half);
    if (hit !== undefined) {
      kept.delete(half);
      kept.set(half, hit);
      return hit;
    }
    const made = build(half);
    if (kept.size >= keep) kept.delete(kept.keys().next().value!);
    kept.set(half, made);
    return made;
  };
}

/** The looks of a knob drawn in a scene, as the panel draws it: a soft disc, its value's wedge and its needle in the accent. */
const KNOB_LOOK = {
  dial: { ink: 'fg', op: 0.3, fill: 'fg', fillOp: 0.08 },
  wedge: { ink: 'none', fill: 'accent', fillOp: 0.5 },
  needle: { ink: 'accent', w: 1.5 },
} as const satisfies Record<string, Partial<SceneItem>>;

/** A point on a knob at a clock angle (degrees, 0 at 12 o'clock, clockwise; y up). */
const onDial = (cx: number, cy: number, r: number, deg: number): [number, number] =>
  [cx + r * Math.sin((deg * Math.PI) / 180), cy + r * Math.cos((deg * Math.PI) / 180)];

/**
 * A knob in a screen's scene, as the panel draws it, `f` its place 0 … 1: zero at 6 o'clock and a full
 * turn clockwise; the wedge from zero (`center`: from 12 o'clock) to the needle. Scene units.
 */
export function sceneKnob(scene: SceneItem[], cx: number, cy: number, r: number, f: number, origin: 'start' | 'center' = 'start'): void {
  const disc = Array.from({ length: 20 }, (_, i): [number, number] => [cx + r * Math.cos((i / 20) * Math.PI * 2), cy + r * Math.sin((i / 20) * Math.PI * 2)]);
  scene.push({ pts: disc, close: true, curve: true, ...KNOB_LOOK.dial });
  const needle = 180 + 360 * Math.max(0, Math.min(1, f));
  const from = origin === 'center' ? 360 : 180;
  const [a, b] = needle < from ? [needle, from] : [from, needle];
  if (b - a > 1) {
    const steps = Math.max(2, Math.ceil((b - a) / 12));
    const arc = Array.from({ length: steps + 1 }, (_, i) => onDial(cx, cy, r, a + ((b - a) * i) / steps));
    scene.push({ pts: [[cx, cy], ...arc], close: true, ...KNOB_LOOK.wedge });
  }
  scene.push({ pts: [[cx, cy], onDial(cx, cy, r * 0.9, needle)], ...KNOB_LOOK.needle });
}

// ── Channel strips (the Channel's screen, the Main mix's): their shared geometry and touch ──────────

/** The rails' hexagon (`M13 1.5L22.5 7V17L13 22.5L3.5 17V7Z` in 26×24), round its centre, px y down: Solo, Mute. */
export const STRIP_HEXAGON: readonly (readonly [number, number])[] = [[0, -10.5], [9.5, -5], [9.5, 5], [0, 10.5], [-9.5, 5], [-9.5, -5]];

/** A plot's height before its first measure, px; the scene's inset from its edge (the screen's PLOT_PAD); half its width meanwhile. */
const STRIP_PLOT_FALLBACK = 100;
const STRIP_PAD_PX = 3;
const STRIP_HALF = 1.05;

/** A word of a strip's picture, in scene units (the plot's height 1, y up), centred on `y`; an icon in place of the word. */
export interface StripTag { x: number; y: number; t: string; anchor: 'start' | 'middle' | 'end'; accent: boolean; icon?: unknown }

/**
 * A target drawn in a strip's picture: its centre and radius (scene units), and its room: half the way to
 * the nearest other target, the most its touch may reach (`fitRooms`).
 */
export interface StripTarget { c: readonly [number, number]; r: number; room: number }

/**
 * Each target's room, square boxes apart (a round target fits its box): its own drawn size and half the
 * free gap to its nearest neighbour. On a short plot close parts sit nearer than a finger: no two targets
 * overlap, and none is smaller than what it draws.
 */
export function fitRooms(targets: readonly StripTarget[]): void {
  for (const a of targets) {
    for (const b of targets) {
      if (a !== b) a.room = Math.min(a.room, a.r + Math.max(0, Math.max(Math.abs(a.c[0] - b.c[0]), Math.abs(a.c[1] - b.c[1])) - a.r - b.r) / 2);
    }
  }
}

/** A strip picture's words in 0 … 1 of a plot `ph` px tall (a tag's baseline is 3 px under its middle). */
export function stripTags(tags: readonly StripTag[], half: number, ph: number): ModuleScreenArtTag[] {
  const unit = Math.max(1, ph - 2 * STRIP_PAD_PX);
  const at = (v: number) => Math.max(0, Math.min(1, v));
  return tags.map((g) => ({
    x: at(0.5 + g.x / (2 * half)), y: at((ph - g.y * unit) / ph), t: g.t, anchor: g.anchor, ...(g.accent ? { accent: true } : {}),
    ...(g.icon !== undefined ? { icon: g.icon as ModuleScreenArtTag['icon'], size: 13 } : {}),
  }));
}

/** Half the plot's width, scene units, as the screen measures it; and the plot's height, px. */
export const stripHalf = (plot: ModuleScreenArtPlot): number => {
  const ph = plot.height > 0 ? plot.height : STRIP_PLOT_FALLBACK;
  return plot.width > 0 ? plot.width / 2 / Math.max(1, ph - 2 * STRIP_PAD_PX) : STRIP_HALF;
};
export const stripPlotHeight = (plot: ModuleScreenArtPlot): number => (plot.height > 0 ? plot.height : STRIP_PLOT_FALLBACK);

/** A knob's target at least this many px across each way from its centre; px of travel for its whole range, as a panel knob's. */
export const KNOB_HIT_PX = 12;
export const DRAG_PX = 200;
/** A switch's target at least this many px across. */
const SWITCH_HIT_PX = 10;

/**
 * Each knob as a bare slider: the drawn knob is the handle, dragged up and down (keys, a double-click to
 * its default), written as its panel knob would; its touch within its room. A mapped one (an axis drives
 * it) reads only, as `cornerOf` says (no drag control).
 */
export function stripSliders<K extends StripTarget & { key: string }>(knobs: readonly K[], unit: number, cornerOf: (knob: K) => { corner: ModuleScreenCorner; text: string }): ModuleScreenSlider[] {
  const u = Math.max(1, unit);
  return knobs.flatMap((k) => {
    const { corner, text } = cornerOf(k);
    const c = corner.control;
    if (c?.kind !== 'drag') return [];
    const r = Math.min(Math.max(k.r, KNOB_HIT_PX / u), k.room);
    const span = DRAG_PX / u / 2;
    return [{
      id: k.key, label: corner.label, value: text,
      from: [k.c[0], k.c[1] - span] as const, to: [k.c[0], k.c[1] + span] as const, at: c.at,
      area: [k.c[0] - r, k.c[1] - r, k.c[0] + r, k.c[1] + r] as const,
      ...(c.reset !== undefined ? { reset: c.reset } : {}),
      ...(c.steps ? { steps: c.steps } : {}),
      ...(c.onChange ? { onChange: c.onChange } : {}),
      ...(c.onCommit ? { onCommit: c.onCommit } : {}),
    }];
  });
}

/** Each switch pressed where it is drawn, within its room; one a toggle holds (`held`) is the toggle's: no press. */
export function stripTaps(
  hits: readonly (StripTarget & { key: string; label: string; to: string })[],
  unit: number,
  held: Readonly<Record<string, unknown>>,
  press: (key: string, value: string) => void,
): ModuleScreenTap[] {
  return hits.filter((h) => !held[h.key]).map((h) => ({
    c: h.c, r: Math.min(Math.max(SWITCH_HIT_PX, h.r * unit), h.room * unit), label: h.label, onTap: () => press(h.key, h.to),
  }));
}

/**
 * A drawn block that is a handle (an area slider): up or down `up`, sideways `side`. Written as its
 * knobs are (screenControls' writability), through the screen's sinks, read and named as the knobs read
 * them (the options' `format` and `caption`). One gesture commits once, and only the value it moved.
 * `resetAll` puts the free values back to their defaults, for a double tap.
 */
export function blockHandle(up: NumberParam, side: NumberParam | undefined, values: ParamValues, options: ModuleScreenOptions): Pick<ModuleScreenSlider, 'value' | 'at' | 'reset' | 'steps' | 'onChange' | 'onCommit' | 'across' | 'onCommitBoth'> & { reset: number; resetAll?: () => void } {
  const { onParamChange, onParamCommit, onParamsCommit } = options;
  const { free, held } = writability(options);
  const now = (param: NumberParam) => Number(values[param.key] ?? param.default);
  const write = (param: NumberParam, at: number) => held(param, valueAt(param, at));
  const axis = (param: NumberParam) => ({
    at: positionOf(param, now(param)), reset: positionOf(param, Number(param.default)), steps: stepsOf(param),
    ...(free(param.key) && onParamChange ? { onChange: (at: number) => onParamChange(param.key, write(param, at)) } : {}),
    ...(free(param.key) && onParamCommit ? { onCommit: (at: number) => onParamCommit(param.key, write(param, at)) } : {}),
  });
  const commit = (edit: Record<string, number>) => { if (Object.keys(edit).length) onParamsCommit!(edit); };
  // Its words: each value as its knob reads it (the panel's format), else its name alone.
  const words = (param: NumberParam) => [options.caption?.(param) ?? param.caption, ...(options.format ? [options.format(param, now(param))] : [])].join(' ');
  const any = free(up.key) || (!!side && free(side.key));
  return {
    value: [up, ...(side ? [side] : [])].map(words).join(' · '),
    ...axis(up),
    ...(side ? { across: axis(side) } : {}),
    // The value the gesture moved, of those it may write; the other stays as stored.
    ...(side && onParamsCommit && any ? {
      onCommitBoth: (at: number, across: number, moved: { along: boolean; across: boolean }) => commit({
        ...(moved.along && free(up.key) ? { [up.key]: write(up, at) } : {}),
        ...(moved.across && free(side.key) ? { [side.key]: write(side, across) } : {}),
      }),
    } : {}),
    // Back to the defaults: what differs from them, of those it may write.
    ...(onParamsCommit && any ? {
      resetAll: () => commit(Object.fromEntries([up, ...(side ? [side] : [])]
        .filter((param) => free(param.key) && now(param) !== Number(param.default)).map((param) => [param.key, Number(param.default)]))),
    } : {}),
  };
}

/** An off/on switch flipped from a screen (a block's double tap), when it may be written: undefined otherwise. */
export function switchFlip(param: EnumParam | null, values: ParamValues, options: ModuleScreenOptions): (() => void) | undefined {
  const { onParamCommit } = options;
  if (!param || !writability(options).free(param.key) || !onParamCommit) return undefined;
  return () => onParamCommit(param.key, String(values[param.key] ?? param.default) === 'on' ? 'off' : 'on');
}

/**
 * A handle's target kept to the figure's room: between the rails (the left rail's number and meter, the
 * right rail's ladders keep their presses), or the whole plot where a screen has none (`rails` false).
 */
export function clipToFigure(area: readonly [number, number, number, number], half: number, unit: number | undefined, rails = true): [number, number, number, number] {
  const box = rails ? figureBox(half, unit) : { left: -half, right: half };
  return [Math.max(area[0], box.left), area[1], Math.min(area[2], box.right), area[3]];
}
