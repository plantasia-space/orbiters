// The 8-bit Synth's home computer, drawn on the design library's anatomy kit: a monitor, the
// breadbox keyboard in front of it and a joystick at its right, simplified to the screens' line
// language. The module screen draws it as line items and adds what moves itself, live: the wave on
// the monitor's glass, the keys of the notes sounding, the stick and its fire button. This script
// writes the still body and the planes those parts live in:
//   npx ps-anatomy run figures/c64/build.ts
// Writes src/audio/modules/instruments/sid/v1/c64Figure.ts (generated, committed).
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { G, k } from "plantasia.space-design/anatomy/build";

type Flat = [number, number];
type Vec3 = [number, number, number];

// Nearly face on, as the screens' figures are: the monitor's glass reads flat, a sliver of the right
// sides and the tops give the depth. x across, y toward the viewer, z up; cm.
const P = { origin: [0, 0] as Flat, scale: 1, azimuth: 66, elevation: 24 };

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
const outline: Flat[][] = [];
const faint: Flat[][] = [];
const take = (solid: { outline: string; crease: string }) => {
  outline.push(...runs(solid.outline));
  faint.push(...runs(solid.crease));
};
const rect = (x0: number, z0: number, x1: number, z1: number, y: number): Flat[] =>
  [at([x0, y, z0]), at([x1, y, z0]), at([x1, y, z1]), at([x0, y, z1]), at([x0, y, z0])];

// ── The monitor: a box and its glass, inset in the bezel; a few vents on the top ───────────────
// The proportions of a 1702: about as tall as wide, and deep.
const MW = 16, MH = 30, MD = 24;
// The monitor sits a little right, its middle over the keyboard and joystick's.
const MX = 3;
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  take(G.prismOf(G.frameOf([0, y0, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]), [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 0, y1 - y0, P));
box(MX - MW, MX + MW, -MD, 0, 0, MH);
const GL = { x0: MX - 12, x1: MX + 12, z0: 9, z1: 26 };
outline.push(rect(GL.x0, GL.z0, GL.x1, GL.z1, 0.02));
for (let j = 0; j < 5; j++) faint.push([at([MX - MW + 4 + j * 2, -MD + 4, MH]), at([MX - MW + 4 + j * 2, -MD * 0.5, MH])]);

// ── The keyboard: the breadbox, centred under the monitor and wider; low at the front ─────────
const KY0 = 16, KY1 = 36, KB = 6, KF = 2.6;
// Nearer the viewer draws further left: shift it across until its middle sits under the glass's.
// Then 2 cm to the left, by eye, so the keyboard and the monitor read centred together.
const KSHIFT = (at([0, 0, 0])[0] - at([0, (KY0 + KY1) / 2, 0])[0]) / (at([1, 0, 0])[0] - at([0, 0, 0])[0]) - 2;
const KX0 = -20 + KSHIFT, KX1 = 20 + KSHIFT;
take(G.prismOf(G.frameOf([KX0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]), [[KY0, 0], [KY1, 0], [KY1, KF], [KY0, KB]], 0, KX1 - KX0, P));
/** A point on the keyboard's slope: across x, `u` 0 (back) … 1 (front). */
const slope = (x: number, u: number): Vec3 => [x, KY0 + (KY1 - KY0) * u, KB + (KF - KB) * u + 0.15];
// Four rows of keys and the space bar; the four function keys in a column at the right.
const ROWS = [0.2, 0.36, 0.52, 0.68];
const KEY_X0 = KX0 + 3, KEY_X1 = KX1 - 8;
const keyRows = ROWS.map((u) => [slope(KEY_X0, u), slope(KEY_X1, u)]);
const space = [slope(KSHIFT - 7, 0.84), slope(KSHIFT + 7, 0.84)];
const fkeys = [slope(KX1 - 4, 0.2), slope(KX1 - 4, 0.68)];

// ── The joystick at the keyboard's right: a base, its collar; the stick and the fire button are the screen's ──
const JX = KX1 + 7, JY = 30, JB = 3.2, JH = 2.4;
box(JX - JB, JX + JB, JY - JB, JY + JB, 0, JH);
const STICK_BASE: Vec3 = [JX, JY, JH];
const FIRE: Vec3 = [JX - 2, JY + 2, JH + 0.1];
outline.push(...runs(k.ring(JX, JY, 1.1, JH + 0.05, P, 16)));

// ── To the screen's units: plot heights, y up, centred, fitted into the room between the rails ──
// The figure takes x −HALF_W … HALF_W and y FOOT … TOP of a plot one high.
const HALF_W = 0.56, FOOT = 0.08, TOP = 0.9;
const pts = [...outline, ...faint].flat();
const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
const S = Math.min((2 * HALF_W) / (maxX - minX), (TOP - FOOT) / (maxY - minY));
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
const toPlot = ([x, y]: Flat): Flat => [+((x - cx) * S).toFixed(4), +((FOOT + TOP) / 2 - (y - cy) * S).toFixed(4)];
const P3 = (p: Vec3): Flat => toPlot(at(p));
const vec = (v: Vec3): Flat => { const [ax, ay] = at(v); const [ox, oy] = at([0, 0, 0]); return [+((ax - ox) * S).toFixed(5), +(-(ay - oy) * S).toFixed(5)]; };
const lines = (ls: Flat[][]) => joined(ls).map((l) => l.map(toPlot));

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/audio/modules/instruments/sid/v1/c64Figure.ts");
const json = (v: unknown) => JSON.stringify(v);
writeFileSync(out, `// AUTO-GENERATED by figures/c64/build.ts on the design library's anatomy kit. Do not edit:
// change the script and run \`npx ps-anatomy run figures/c64/build.ts\`.
type Flat = readonly [number, number];

/** The computer's still lines, plot heights, y up: its outline, and its creases and details (faint). */
export const OUTLINE: readonly (readonly Flat[])[] = ${json(lines(outline))};
export const FAINT: readonly (readonly Flat[])[] = ${json(lines(faint))};
/** The monitor's glass: its bottom-left corner, and the vectors across it and up it, whole. */
export const GLASS: { at: Flat; across: Flat; up: Flat } = ${json({ at: P3([GL.x0, 0.03, GL.z0]), across: vec([GL.x1 - GL.x0, 0, 0]), up: vec([0, 0, GL.z1 - GL.z0]) })};
/** The keyboard's four key rows (left end, right end), the space bar and the function keys' column. */
export const KEY_ROWS: readonly (readonly [Flat, Flat])[] = ${json(keyRows.map(([a, b]) => [P3(a), P3(b)]))};
export const SPACE: readonly [Flat, Flat] = ${json(space.map(P3))};
export const FKEYS: readonly [Flat, Flat] = ${json(fkeys.map(P3))};
/** The joystick: where the stick stands, its fire button, and one cm across (x), up (z) and out (y). */
export const STICK: Flat = ${json(P3(STICK_BASE))};
export const FIRE: Flat = ${json(P3(FIRE))};
export const ACROSS: Flat = ${json(vec([1, 0, 0]))};
export const UP: Flat = ${json(vec([0, 0, 1]))};
export const OUT: Flat = ${json(vec([0, 1, 0]))};
`);
console.log("wrote", out, lines(outline).length, "outline lines,", lines(faint).length, "faint");
