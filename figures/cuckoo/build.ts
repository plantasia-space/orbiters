// The One Auto-panner's Cuckoo clock, drawn on the design library's anatomy kit: a Black Forest chalet
// with a dial, a door in its gable and two pine-cone weights on chains. The module screen draws it as
// line items and swings the pendulum and opens the door itself, live; this script writes the still
// body and the planes those parts move in:
//   npx ps-anatomy run figures/cuckoo/build.ts
// Writes src/audio/modules/audio-effects/one/autoPanner/v1/cuckooFigure.ts (generated, committed).
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { G, k, type Profile } from "plantasia.space-design/anatomy/build";

type Flat = [number, number];
type Vec3 = [number, number, number];

// Turned nearly face on, so the pendulum's swing (the sound's place, left to right) reads across the
// screen; a sliver of the right side and the roof's top give the depth.
const P = { origin: [0, 0] as Flat, scale: 1, azimuth: 68, elevation: 16 };

// The chalet, cm: its body, the gable over it, the roof's overhang and thickness.
const W = 10, H = 12, GABLE = 8.5, D = 5, OVER = 2.6, ROOF_T = 0.9, FRONT = D;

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

// The body and its gable: one outline, pushed back from the front.
const depth = G.frameOf([0, -D, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
take(G.prismOf(depth, [[-W, 0], [W, 0], [W, H], [0, H + GABLE], [-W, H]], 0, 2 * D, P));
// The roof: two planks over the gable, out past it on every side.
const slope = GABLE / W;
const eave = W + OVER;
const roofDepth = G.frameOf([0, -D - OVER * 0.6, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
for (const side of [-1, 1]) {
  const plank: Flat[] = [[0, H + GABLE], [side * eave, H - OVER * slope], [side * eave, H - OVER * slope + ROOF_T], [0, H + GABLE + ROOF_T * 1.25]];
  take(G.prismOf(roofDepth, plank, 0, 2 * D + OVER * 1.2, P));
}
// A carved bargeboard under the front eaves: small scallops along each slope.
for (const side of [-1, 1]) {
  const pts: Flat[] = [];
  for (let j = 0; j <= 12; j++) {
    const u = j / 12;
    const x = side * eave * (1 - u) * 0.96;
    const z = H - OVER * slope + (eave - Math.abs(x)) * slope - (j % 2 ? 0.55 : 0.1);
    pts.push(at([x, FRONT + 0.05, z]));
  }
  faint.push(pts);
}
// The dial on the front, its twelve marks; the hands at ten past ten.
const DIAL: Vec3 = [0, FRONT, H * 0.5];
const R = 5.2;
outline.push(...runs(k.sideRing(DIAL, R, "y", P, 40)));
faint.push(...runs(k.sideRing(DIAL, R * 0.82, "y", P, 40)));
for (let j = 0; j < 12; j++) {
  const a = (j / 12) * 2 * Math.PI;
  const r0 = j % 3 ? R * 0.84 : R * 0.7;
  outline.push([at([DIAL[0] + r0 * Math.sin(a), FRONT, DIAL[2] + r0 * Math.cos(a)]), at([DIAL[0] + R * 0.9 * Math.sin(a), FRONT, DIAL[2] + R * 0.9 * Math.cos(a)])]);
}
const hand = (turn: number, r: number): Flat => at([DIAL[0] + r * Math.sin(turn), FRONT, DIAL[2] + r * Math.cos(turn)]);
outline.push([hand(-Math.PI / 3, R * 0.5), at(DIAL), hand(Math.PI / 3 - 0.08, R * 0.7)]);
// The weights: two pine cones on chains, hanging under the body at different heights.
const CONE: Profile = [[0, 0.12], [0.5, 0.9, true], [1.8, 1.25, true], [3.5, 1, true], [4.8, 0.4, true], [5.3, 0.08]];
for (const [x, drop] of [[-8, 1.2], [8, 2.6]] as const) {
  faint.push([at([x, 0, 0]), at([x, 0, -drop])]);
  const F = G.frameAlong([x, 0, -drop], [0, 0, -1]);
  take(G.lathe(CONE, F, P, { rims: "none", smooth: false, steps: 24 }) as never);
  faint.push(...runs(G.ribsOf(F, 0.5, 4.8, 1.15, 6, P, { least: 0.3 })));
}

// To the screen's units: plot heights, y up, the roof's ridge at TOP, the body's foot at FOOT.
const TOP = 0.95, FOOT = 0.57;
const all = [...outline, ...faint].flat();
const ridgeY = Math.min(...[...outline].flat().map((p) => p[1]));
const footY = at([0, FRONT, 0])[1];
const S = (TOP - FOOT) / (footY - ridgeY);
const cx = at([0, FRONT, 0])[0];
const toPlot = ([x, y]: Flat): Flat => [+((x - cx) * S).toFixed(4), +(FOOT + (footY - y) * S).toFixed(4)];
const vec = (v: Vec3): Flat => { const [ax, ay] = at(v); const [ox, oy] = at([0, 0, 0]); return [+((ax - ox) * S).toFixed(5), +(-(ay - oy) * S).toFixed(5)]; };
const lines = (ls: Flat[][]) => joined(ls).map((l) => l.map(toPlot));
void all;

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/audio/modules/audio-effects/one/autoPanner/v1/cuckooFigure.ts");
const json = (v: unknown) => JSON.stringify(v);
writeFileSync(out, `// AUTO-GENERATED by figures/cuckoo/build.ts on the design library's anatomy kit. Do not edit:
// change the script and run \`npx ps-anatomy run figures/cuckoo/build.ts\`.
type Flat = readonly [number, number];

/** The clock's still lines, plot heights: its outline, and its carving and creases (faint). */
export const OUTLINE: readonly (readonly Flat[])[] = ${json(lines(outline))};
export const FAINT: readonly (readonly Flat[])[] = ${json(lines(faint))};
/** Where the pendulum hangs (front, under the body) and the door's centre in the gable. */
export const PIVOT: Flat = ${json(toPlot(at([0, FRONT + 0.4, 0])))};
export const DOOR: Flat = ${json(toPlot(at([0, FRONT, H + GABLE * 0.38])))};
/** One cm across the front (x), up it (z) and out of it (toward the viewer, y), in plot heights. */
export const ACROSS: Flat = ${json(vec([1, 0, 0]))};
export const UP: Flat = ${json(vec([0, 0, 1]))};
export const OUT: Flat = ${json(vec([0, 1, 0]))};
`);
console.log("wrote", out, lines(outline).length, "outline lines,", lines(faint).length, "faint");
