// The limiters' air compressors, drawn on the design library's anatomy kit in the screens' line
// language, opaque: the lines a nearer part hides are removed here, at build time, so nothing is
// see-through and the screen draws plain lines. The module screens draw them and add what moves, live: the gauges' needles
// (the output level, the reduction), the air the safety valve lets out while it limits, the piston.
// This script writes each one's still body and where those parts are:
//   npx ps-anatomy run figures/compressor/build.ts
// * The Limiter's: a tank on a wheel and a foot, the pump on top (a motor and its finned head), the
//   safety valve, two gauges on a riser. Writes limiter/v1/compressorFigure.ts.
// * The One Limiter's, simpler: a pancake compressor, one round flat tank on three feet, a motor box
//   on top, one gauge and the valve. Writes one/limiter/v1/pancakeFigure.ts.
// Both generated, committed.
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { G, k } from "plantasia.space-design/anatomy/build";

type Flat = [number, number];
type Vec3 = [number, number, number];

// Nearly face on, as the screens' figures are: the tank's side and the gauges' faces read flat, a
// sliver of the top gives the depth. x along the tank, y toward the viewer, z up; cm.
const P = { origin: [0, 0] as Flat, scale: 1, azimuth: 76, elevation: 18 };

/** An SVG path of straight runs (the kit's own) as polylines. */
function runs(d: string): Flat[][] {
  const out: Flat[][] = [];
  for (const m of d.matchAll(/([MLZ])\s*(-?[\d.]+)?\s*(-?[\d.]+)?/g)) {
    if (m[1] === "M") out.push([[+m[2]!, +m[3]!]]);
    else if (m[1] === "L") out[out.length - 1]!.push([+m[2]!, +m[3]!]);
    else if (out.length) out[out.length - 1]!.push(out[out.length - 1]![0]!);
  }
  if (/[ACQS]/.test(d)) throw new Error("a curve in a kit path: only straight runs convert");
  return out.filter((r) => r.length > 1);
}

/** Polylines joined end to start where they meet, so the screen gets few items. */
function joined(lines: Flat[][]): Flat[][] {
  const near = (a: Flat, b: Flat) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  const pool = lines.map((l) => [...l]);
  const out: Flat[][] = [];
  while (pool.length) {
    let line = pool.shift()!;
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const o = pool[i]!;
        if (near(line[line.length - 1]!, o[0]!)) line = [...line, ...o.slice(1)];
        else if (near(line[line.length - 1]!, o[o.length - 1]!)) line = [...line, ...[...o].reverse().slice(1)];
        else if (near(line[0]!, o[o.length - 1]!)) line = [...o, ...line.slice(1)];
        else if (near(line[0]!, o[0]!)) line = [...[...o].reverse(), ...line.slice(1)];
        else continue;
        pool.splice(i, 1);
        grew = true;
        break;
      }
    }
    out.push(line);
  }
  return out;
}

const at = (p: Vec3): Flat => k.iso(p, P) as Flat;
type Gauge3 = { x: number; y: number; z: number; r: number };

/** A part: its silhouette (what it hides of the parts behind it) and its lines. */
type Part = { fill: Flat[][]; outline: Flat[][]; faint: Flat[][] };

/** Whether `p` is inside a closed loop (even-odd). */
function inside(p: Flat, loop: Flat[]): boolean {
  let hit = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i]!, [xj, yj] = loop[j]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * Hidden lines removed: each line cut into the stretches no nearer part's silhouette covers. Sampled
 * every `step` along each segment (the figure is still: this runs once, at build time), so the screen
 * draws plain lines and stays one look each.
 */
function visible(lines: Flat[][], covers: Flat[][], step: number): Flat[][] {
  if (!covers.length) return lines;
  const hidden = (p: Flat) => covers.some((loop) => inside(p, loop));
  const out: Flat[][] = [];
  for (const line of lines) {
    let run: Flat[] = [];
    const flush = () => { if (run.length > 1) out.push(run); run = []; };
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!, b = line[i]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let t = i === 1 ? 0 : 1; t <= n; t++) {
        const p: Flat = [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n];
        if (hidden(p)) flush();
        else run.push(p);
      }
    }
    flush();
  }
  // Straight runs back to their corners: drop the points a run passes straight through.
  return out.map((run) => run.filter((p, i) => {
    if (i === 0 || i === run.length - 1) return true;
    const [a, b] = [run[i - 1]!, run[i + 1]!];
    return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-6;
  }));
}

/**
 * One drawing: its parts, listed back to front (a part hides what the parts before it have behind its
 * silhouette), the helpers that add to them, and the writer of its module file. Nothing is see-through.
 */
function drawing() {
  const parts: Part[] = [];
  /** A new part, painted over every part before it; the lines that follow belong to it. */
  const part = (fill: Flat[][] = []): Part => {
    const next = { fill, outline: [], faint: [] };
    parts.push(next);
    return next;
  };
  const cur = () => parts[parts.length - 1] ?? part();
  /** A solid as a part; `creases: false` keeps its silhouette alone (a part can't hide its own back). */
  const take = (solid: { fill: string; outline: string; crease: string }, creases = true) => {
    const p = part(runs(solid.fill));
    p.outline.push(...runs(solid.outline));
    if (creases) p.faint.push(...runs(solid.crease));
  };
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    take(G.prismOf(G.frameOf([0, y0, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]), [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 0, y1 - y0, P));
  /** A line on the current part: faint (a detail) unless `solid`. */
  const line = (a: Vec3, b: Vec3, solid = false) => (solid ? cur().outline : cur().faint).push([at(a), at(b)]);
  /** A wheel facing the viewer: a filled disc, its rim, its hub. */
  const wheel = (c: Vec3, r: number, hub: number) => {
    const rim = runs(k.sideRing(c, r, "y", P, 24));
    const p = part(rim);
    p.outline.push(...rim);
    p.faint.push(...runs(k.sideRing(c, hub, "y", P, 12)));
  };

  /**
   * Fits the drawing into the room between the screen's rails (plot heights, y up, centred) and writes
   * its module file: the parts, then each anchor as the screen reads it.
   */
  const write = (file: string, what: string, anchors: (P3: (p: Vec3) => Flat, vec: (v: Vec3) => Flat, gaugeOf: (g: Gauge3) => unknown) => Record<string, [string, string, unknown]>) => {
    const HALF_W = 0.62, FOOT = 0.06, TOP = 0.92;
    const pts = parts.flatMap((p) => [...p.fill, ...p.outline, ...p.faint]).flat();
    const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
    const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
    const S = Math.min((2 * HALF_W) / (maxX - minX), (TOP - FOOT) / (maxY - minY));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const toPlot = ([x, y]: Flat): Flat => [+((x - cx) * S).toFixed(4), +((FOOT + TOP) / 2 - (y - cy) * S).toFixed(4)];
    const P3 = (p: Vec3): Flat => toPlot(at(p));
    const vec = (v: Vec3): Flat => { const [ax, ay] = at(v); const [ox, oy] = at([0, 0, 0]); return [+((ax - ox) * S).toFixed(5), +(-(ay - oy) * S).toFixed(5)]; };
    const lines = (ls: Flat[][]) => joined(ls).map((l) => l.map(toPlot));
    const gaugeOf = (g: Gauge3) => ({ c: P3([g.x, g.y + 0.1, g.z]), across: vec([g.r, 0, 0]), up: vec([0, 0, g.r]) });
    const json = (v: unknown) => JSON.stringify(v);
    const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/audio/modules/audio-effects", file);
    // Each part's lines, less what the parts painted after it (nearer) cover.
    const step = Math.max(maxX - minX, maxY - minY) / 600;
    const outline = parts.flatMap((p, i) => visible(p.outline, parts.slice(i + 1).flatMap((q) => q.fill), step));
    const faint = parts.flatMap((p, i) => visible(p.faint, parts.slice(i + 1).flatMap((q) => q.fill), step));
    const extra = Object.entries(anchors(P3, vec, gaugeOf)).map(([name, [doc, type, value]]) => `/** ${doc} */\nexport const ${name}: ${type} = ${json(value)};`).join("\n");
    writeFileSync(out, `// AUTO-GENERATED by figures/compressor/build.ts on the design library's anatomy kit. Do not edit:
// change the script and run \`npx ps-anatomy run figures/compressor/build.ts\`.
type Flat = readonly [number, number];
type Gauge = { c: Flat; across: Flat; up: Flat };

/**
 * ${what}'s still lines, plot heights, y up, hidden lines removed (a nearer part covers a farther
 * one): its outline, and its creases and details (faint).
 */
export const OUTLINE: readonly (readonly Flat[])[] = ${json(lines(outline))};
export const FAINT: readonly (readonly Flat[])[] = ${json(lines(faint))};
${extra}
`);
    console.log("wrote", out, parts.length, "parts,", lines(outline).length, "outline lines,", lines(faint).length, "faint");
  };
  return { parts, part, take, box, line, wheel, write };
}

// ═══ The Limiter's: a tank compressor ═══════════════════════════════════════════════════════════
{
  const { parts, part, take, box, line, wheel, write } = drawing();
  // The tank: a long cylinder with domed ends, lying along x, on a wheel and a foot. The proportions
  // of a 50 L tank: about two and a half times as long as it is wide.
  const TL = 44, TR = 9, TZ = 12;
  const TANK: [number, number][] = [[0, 0.01], [0.8, 4.5], [2.4, 7.4], [4.5, TR], [TL - 4.5, TR], [TL - 2.4, 7.4], [TL - 0.8, 4.5], [TL, 0.01]];
  // Its silhouette, and the one end cap that faces the viewer: the far end's seam would show through.
  take(G.lathe(TANK, G.frameAlong([0, 0, TZ], [1, 0, 0]), P, { rims: "none", smooth: false, steps: 28 }), false);
  parts[parts.length - 1]!.faint.push(...runs(k.sideRing([TL - 1.6, 0, TZ], 6.4, "x", P, 28)));

  // The pump on top, at the left: the plate it stands on, the motor (a short, slim cylinder along x)
  // and the finned cylinder head beside it, clear of each other.
  const PZ = TZ + TR + 0.6;
  box(2, 26, -5, 3, PZ - 1, PZ);
  const MR = 2.6;
  take(G.lathe([[0, 0.01], [0.4, MR], [7.2, MR], [7.6, 0.01]], G.frameAlong([5.5, -1, PZ + MR], [1, 0, 0]), P, { rims: "none", smooth: false, steps: 16 }));
  // The head; the piston works inside it (the screen draws it).
  const HX0 = 15, HX1 = 21, HY0 = -4, HY1 = 2, HZ0 = PZ, HZ1 = PZ + 11;
  box(HX0, HX1, HY0, HY1, HZ0, HZ1);
  for (let j = 1; j <= 5; j++) line([HX0, HY1 + 0.02, HZ0 + 4 + j * 1.3], [HX1, HY1 + 0.02, HZ0 + 4 + j * 1.3]);
  // In front of the tank's bottom: the wheel at the left, its hub; the foot at the right.
  wheel([7, 7.5, 4.2], 4.2, 1.2);
  box(TL - 9, TL - 6, 3, 6.5, 0, TZ - TR + 1.5);

  // The safety valve on the tank's top: it lets the air out when the pressure would pass.
  // Between the plate and the big gauge, clear of both, so its air rises in the open.
  const VX = 27.6, VH = 3;
  take(k.cylinder(VX, 0, 0.9, TZ + TR - 0.3, VH, P, 12));
  const VALVE: Vec3 = [VX, 0, TZ + TR + VH + 0.2];

  // The gauges at the right, each on its own short stem down into the tank's top: the big one
  // (pressure out), the small one (reduction). The screen draws their faces, opaque, over the stems.
  const GY = 3.2;
  const BIG = { x: 34, y: GY, z: TZ + TR + 7, r: 4.6 };
  const SMALL = { x: 41.5, y: GY, z: TZ + TR + 4.6, r: 2.9 };
  part();
  for (const g of [BIG, SMALL]) line([g.x, GY - 0.5, TZ + TR - 0.6], [g.x, GY - 0.5, g.z], true);

  write("limiter/v1/compressorFigure.ts", "The tank compressor", (P3, vec, gaugeOf) => ({
    BIG: ["The big gauge (the output): the centre of its face, its radius across (x) and up (z).", "Gauge", gaugeOf(BIG)],
    SMALL: ["The small gauge (the reduction), as BIG.", "Gauge", gaugeOf(SMALL)],
    VALVE: ["Where the safety valve lets the air out.", "Flat", P3(VALVE)],
    HEAD: ["The cylinder head's front face: bottom-left corner, across and up, whole (the piston's window).", "{ at: Flat; across: Flat; up: Flat }",
      { at: P3([HX0, HY1 + 0.05, HZ0]), across: vec([HX1 - HX0, 0, 0]), up: vec([0, 0, HZ1 - HZ0]) }],
  }));
}

// ═══ The One Limiter's: a pancake compressor, simpler ═══════════════════════════════════════════
{
  const { part, take, box, line, write } = drawing();
  // The tank: one round flat drum, sitting low on its rubber pads (too small to draw).
  const R = 11, H = 6, FZ = 0.6;
  take(G.lathe([[0, 0.01], [0.7, R - 0.8], [1.2, R], [H - 1.2, R], [H - 0.7, R - 0.8], [H, 0.01]], G.frameAlong([0, 0, FZ], [0, 0, 1]), P, { rims: "none", smooth: false, steps: 32 }));
  const TOPZ = FZ + H;
  // The motor box on top, a few vents on its front.
  box(-5, 4, -4, 3, TOPZ, TOPZ + 6);
  for (let j = 0; j < 4; j++) line([-3.5 + j * 1.6, 3.02, TOPZ + 1.5], [-3.5 + j * 1.6, 3.02, TOPZ + 4.5]);
  // The safety valve at the back left, and the one gauge at the front right, on a straight stem down
  // into the tank's top, inside its rim.
  const VALVE: Vec3 = [-8, -2, TOPZ + 2.8];
  take(k.cylinder(-8, -2, 0.8, TOPZ - 0.3, 2.6, P, 12));
  const GAUGE = { x: 9.4, y: 4.2, z: TOPZ + 4.4, r: 3.2 };
  part();
  line([GAUGE.x, GAUGE.y - 0.3, TOPZ], [GAUGE.x, GAUGE.y - 0.3, GAUGE.z], true);

  write("one/limiter/v1/pancakeFigure.ts", "The pancake compressor", (P3, _vec, gaugeOf) => ({
    BIG: ["The gauge (the output): the centre of its face, its radius across (x) and up (z).", "Gauge", gaugeOf(GAUGE)],
    VALVE: ["Where the safety valve lets the air out.", "Flat", P3(VALVE)],
  }));
}
