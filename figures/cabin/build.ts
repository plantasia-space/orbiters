// The Light dialog's two layers, drawn as the Orbiter's craft: the saucer, its glass dome cut open so
// the cabin shows, lamps standing round the cabin floor (the cabin layer: the light of the person's
// room), and outside, through the glass, a planet and its sun (the window layer: what the Orbiter shows).
// The craft's proportions follow the docs' saucer (docs.plantasia.space figures/src/orbiter-saucer),
// with the dome widened so the cabin reads.
//   npx ps-anatomy run figures/cabin/build.ts --preview
//   npx ps-anatomy check figures/cabin
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFigures, G, joined, k, runs, stage, UP, visible, type Figure, type Stage, type Vec3 } from "plantasia.space-design/anatomy/build";

const WIDTH = 480, HEIGHT = 340;
const RING_R = 84, RING_T = 1.8, BODY_R = 54, DOME_R = 42, DOME_S = 8;
// the glass stands on the seat's outer edge, so its outline meets the seat
const GLASS_R = DOME_R + 2.2;
const LAMPS = 7, LAMP_R = DOME_R * 0.74, LAMP_H = 13, BULB_R = 3.2;
// the sun's rays: from the ball's edge out to these lengths, in sun radii, long and short in turn
const RAYS = 12, RAY_LONG = 2.05, RAY_SHORT = 1.75;
const PLANET: Vec3 = [20, -125, 50], PLANET_R = 20;
const SUN: Vec3 = [-125, -20, 65], SUN_R = 9;
// The two layers' colours. The page sets them (the dialog paints the cabin's and the window's light);
// a picture alone falls back to a warm lamp and a pale star.
const CABIN = "var(--anatomy-cabin,oklch(0.8 0.12 70))", WINDOW = "var(--anatomy-window,oklch(0.86 0.1 95))";
const lit = (colour: string, svg: string) => `<g class="hm-acc" style="--lf:${colour}">${svg}</g>`;
const ink = (colour: string, svg: string) => `<g class="lf-ink" style="--lf:${colour}">${svg}</g>`;
/** The sun's rays on the page: each from the ball's edge out, long and short in turn. */
const rayEnds = ([cx, cy]: [number, number], r: number): [number, number][][] => Array.from({ length: RAYS }, (_, i) => {
  const a = (i / RAYS) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), o = i % 2 ? RAY_SHORT : RAY_LONG;
  return [[cx + c * r, cy + s * r], [cx + c * r * o, cy + s * r * o]];
});

function ring(T: Stage, F: ReturnType<typeof UP>) {
  const { S, L, D, P, put } = T;
  put([0, 0, 0], S(G.solidOf([[-RING_T, RING_R - 3], [-0.4, RING_R, 1], [0.4, RING_R, 1], [RING_T, RING_R - 3]], F, P), { tone: "hi", crease: "lo" })
    + L(G.spokesOf(F, RING_T, BODY_R, RING_R - 8, 16, P), { tone: "faint" })
    + L(G.circleOf(F, RING_T, RING_R - 8, P), { tone: "faint" })
    + D(G.dotsOf(F, RING_T, RING_R - 3.6, 32, P, { all: true }), { size: 0.36, tone: "lo" }), -20);
}

function cabin(T: Stage, F: ReturnType<typeof UP>) {
  const { S, L, D, P, put, at } = T;
  // the hull's shoulder up to the dome's seat, and the cabin floor inside it
  put([0, 0, RING_T], S(G.solidOf([[RING_T, BODY_R], [5, BODY_R - 3, 1], [DOME_S, DOME_R + 2]], F, P), { tone: "hi", crease: "lo" }), -10);
  put([0, 0, DOME_S], S(G.disc(DOME_S, DOME_S + 1.2, DOME_R + 2.2, F, P), { tone: "mid" })
    + L(G.circleOf(F, DOME_S + 1.2, DOME_R - 4, P), { tone: "faint" }), -9);
  const floor = DOME_S + 1.2;
  // the lamps standing round the cabin: a stem and a lit bulb each
  for (let i = 0; i < LAMPS; i++) {
    const a = (i / LAMPS) * Math.PI * 2 + 0.3;
    const x = LAMP_R * Math.cos(a), y = LAMP_R * Math.sin(a);
    put([x, y, floor], S(k.cylinder(x, y, 2.2, floor, 1, P, 14), { tone: "mid" })
      + S(k.cylinder(x, y, 0.6, floor + 1, LAMP_H - 1, P, 8), { tone: "mid", crease: "none" })
      + lit(CABIN, S(G.sphereOf([x, y, floor + LAMP_H + BULB_R], BULB_R, P, { steps: 20 }))), 1);
  }
  // the console at the middle, its screen tipped toward the reader
  put([0, 0, floor], S(k.cylinder(0, 0, 6, floor, 9, P, 24, 0.4), { tone: "mid" })
    + S(k.cylinder(0, 0, 9, floor + 9, 1.4, P, 28, 0.3), { tone: "hi" })
    + D([at([0, 0, floor + 10.4])], { size: 0.6, tone: "hi" }), 1.5);
}

function dome(T: Stage) {
  const { L, P, put, at } = T;
  // the dome is the window: glass, tinted faintly in the window's light, and its outline, so the
  // cabin shows through. Seen from any side a half ball outlines as a half circle standing on its base.
  const base = DOME_S + 1.2;
  const [cx, cy] = at([0, 0, base]), r = GLASS_R * G.scaleOf(P);
  const outline = `M${(cx - r).toFixed(1)} ${cy.toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${(cx + r).toFixed(1)} ${cy.toFixed(1)}`;
  const f = (n: number) => n.toFixed(1);
  const glass = `<path d="${outline}A${f(r)} ${f(r / 2)} 0 0 1 ${f(cx - r)} ${f(cy)}Z" style="fill:var(--lf);fill-opacity:.12;stroke:none"/>`;
  put([0, 0, base + DOME_R], ink(WINDOW, glass + L(outline, { tone: "hi" })), 20);
}

function cabinFigure(): Figure {
  const extremes: Vec3[] = [[-RING_R, -RING_R, 0], [RING_R, RING_R, 0], [0, 0, -4], [0, 0, DOME_S + GLASS_R + 4],
    [PLANET[0] - PLANET_R * 1.6, PLANET[1], PLANET[2]], [PLANET[0], PLANET[1], PLANET[2] + PLANET_R], [SUN[0], SUN[1], SUN[2] + SUN_R * 2.2], [SUN[0] - SUN_R * 2.2, SUN[1] + SUN_R * 2.2, SUN[2]]];
  const T = stage(WIDTH, HEIGHT, extremes, { pad: 16 });
  const F = UP([0, 0, 0]);
  // outside: the planet with its ring, and its sun, far behind the craft
  T.world(PLANET, PLANET_R);
  // the star, lit in the window's colour, with short rays all round
  const [sx, sy] = T.at(SUN), sr = SUN_R * G.scaleOf(T.P);
  const rays = rayEnds([sx, sy], sr).map(([[x0, y0], [x1, y1]]) => `M${x0.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}`).join("");
  T.put(SUN, lit(WINDOW, T.S(G.sphereOf(SUN, SUN_R, T.P, { steps: 32 }))) + ink(WINDOW, T.L(rays, { tone: "hi", free: "end" })), -500);
  ring(T, F);
  cabin(T, F);
  dome(T);
  const anchors = { cabin: T.anchor([0, 0, DOME_S + 1.2]), window: T.anchor([0, 0, DOME_S + GLASS_R + 1.2]), planet: T.anchor(PLANET), sun: T.anchor(SUN) };
  return { name: "cabin", width: WIDTH, height: HEIGHT, T, data: { rest: 0, tracks: {}, movers: [], events: [], spin: [], anchors } };
}

buildFigures(import.meta.url, [cabinFigure]);

// ═══ The screen's figure: the same craft in the screens' line language ═══════════════════════════
// Opaque, as the module screens' figures are (figures/compressor): the lines a nearer part hides are
// removed here, at build time, so the screen draws plain lines. The lit things are left out of the
// lines and handed over as shapes, so the screen fills them in the layers' colours: the lamps' bulbs
// (the cabin), the sun and its rays, and the dome's glass (the window). Writes src/light/cabinFigure.ts.
{
  // The screen is wide and short: the star and the planet stand beside the craft, not above it, so
  // the craft takes the whole height.
  const SUN: Vec3 = [-150, 25, -30], PLANET: Vec3 = [25, -150, -35];
  type Flat = [number, number];
  type Part = { fill: Flat[][]; outline: Flat[][]; faint: Flat[][] };
  const P = k.fitProjection([[-RING_R, -RING_R, 0], [RING_R, RING_R, 0], PLANET, SUN], 400, 400);
  const at = (p: Vec3): Flat => k.iso(p, P) as Flat;
  const F = UP([0, 0, 0]);
  const flat = { rims: "none", smooth: false } as const;
  const parts: Part[] = [];
  /** A new part, painted over every part before it. */
  const part = (fill: Flat[][] = []): Part => { const next: Part = { fill, outline: [], faint: [] }; parts.push(next); return next; };
  /** A solid as a part: its silhouette hides what is behind it; `creases: false` keeps the outline alone. */
  const take = (solid: { fill: string; outline: string; crease: string }, creases = true) => {
    const p = part(runs(solid.fill));
    p.outline.push(...runs(solid.outline));
    if (creases) p.faint.push(...runs(solid.crease));
    return p;
  };
  /** A circle in the screen's plane (a ball's outline), as a closed polyline. */
  const disk = ([cx, cy]: Flat, r: number, steps = 40): Flat[] => Array.from({ length: steps + 1 }, (_, i) => [cx + r * Math.cos((i / steps) * Math.PI * 2), cy + r * Math.sin((i / steps) * Math.PI * 2)] as Flat);
  const scale = G.scaleOf(P);

  // the sun, far behind: a filled ball and its rays, all lit (handed over, not in the lines)
  const sunC = at(SUN), sunR = SUN_R * scale;
  part(runs(k.pathOf(disk(sunC, sunR), true)));
  const rays = rayEnds(sunC, sunR);
  // the planet: its ring's far half, the ball, then the ring's near half over it
  const PF = G.frameAlong(PLANET, G.unit3([0.34, -0.2, 1]));
  const ringAt = (a0: number, a1: number) => G.arcPoints(PF, 0, PLANET_R * 1.5, a0, a1, 36).map(at);
  const near = G.angleToward(PF, G.viewOf(P));
  part().outline.push(ringAt(near + Math.PI / 2, near + (3 * Math.PI) / 2));
  const ball = disk(at(PLANET), PLANET_R * scale, 56);
  const planet = part([ball]);
  planet.outline.push(ball);
  planet.faint.push(...[-0.45, 0.2, 0.62].map((f) => G.arcPoints(G.frameOf(G.add3(PLANET, G.mul3(PF.a, f * PLANET_R)), PF.a, PF.u, PF.v), 0, Math.sqrt(1 - f * f) * PLANET_R, near - Math.PI / 2, near + Math.PI / 2, 24).map(at)));
  part().outline.push(ringAt(near - Math.PI / 2, near + Math.PI / 2));

  // the craft: the ring, the hull's shoulder, the dome's seat with the cabin floor
  const ring = take(G.solidOf([[-RING_T, RING_R - 3], [0, RING_R], [RING_T, RING_R - 3]], F, P, flat));
  ring.faint.push(...runs(G.spokesOf(F, RING_T, BODY_R, RING_R - 8, 16, P)), ...runs(G.circleOf(F, RING_T, RING_R - 8, P)));
  take(G.solidOf([[RING_T, BODY_R], [5, BODY_R - 3], [DOME_S, DOME_R + 2]], F, P, flat));
  const seat = take(G.disc(DOME_S, DOME_S + 1.2, DOME_R + 2.2, F, P, flat));
  const floor = DOME_S + 1.2;
  seat.faint.push(...runs(G.circleOf(F, floor, DOME_R - 4, P)));
  // inside, back to front: the lamps (a foot and a stem; the bulb is handed over) and the console
  const lamps = Array.from({ length: LAMPS }, (_, i) => { const a = (i / LAMPS) * Math.PI * 2 + 0.3; return [LAMP_R * Math.cos(a), LAMP_R * Math.sin(a)] as Flat; });
  const bulbs: { c: Flat; r: number }[] = [];
  const things = [...lamps.map((p) => ({ p, lamp: true })), { p: [0, 0] as Flat, lamp: false }].sort((a, b) => (a.p[0] + a.p[1]) - (b.p[0] + b.p[1]));
  for (const { p: [x, y], lamp } of things) {
    if (lamp) {
      take(k.cylinder(x, y, 2.2, floor, 1, P, 14));
      const stem = take(k.cylinder(x, y, 0.6, floor + 1, LAMP_H - 1, P, 8), false);
      const c = at([x, y, floor + LAMP_H + BULB_R]), r = BULB_R * scale;
      // the bulb hides what is behind it like any part; the screen fills it
      stem.fill.push(disk(c, r, 20));
      bulbs.push({ c, r });
    } else {
      take(k.cylinder(0, 0, 6, floor, 9, P, 24, 0.4));
      take(k.cylinder(0, 0, 9, floor + 9, 1.4, P, 28, 0.3));
    }
  }
  // the dome: glass, so it hides nothing. Its outline is a half circle on its base; the glass to tint
  // is that half circle closed by the base's near half.
  const domeC = at([0, 0, floor]), domeR = GLASS_R * scale;
  const arc = (from: number, to: number, rx: number, ry: number, n = 48): Flat[] => Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [domeC[0] + rx * Math.cos(a), domeC[1] + ry * Math.sin(a)] as Flat; });
  const domeLine = arc(Math.PI, 2 * Math.PI, domeR, domeR);
  const glass = [...domeLine, ...arc(0, Math.PI, domeR, domeR / 2).slice(1)];

  // Fit into the plot (plot heights, origin at the bottom centre, y up) and write the module file.
  // HALF_W: the dialog's screen is at least 340 px wide; with ModuleScreen's tallest plot (115 px) that
  // leaves 1.48 plot heights each side, so the figure keeps inside 1.4.
  const FOOT = 0.06, TOP = 0.94, HALF_W = 1.4;
  const pts = [...parts.flatMap((p) => [...p.fill, ...p.outline, ...p.faint]).flat(), ...rays.flat(), ...glass];
  const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
  const S = Math.min((2 * HALF_W) / (maxX - minX), (TOP - FOOT) / (maxY - minY));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const n4 = (v: number) => +v.toFixed(4);
  const toPlot = ([x, y]: Flat): Flat => [n4((x - cx) * S), n4((FOOT + TOP) / 2 - (y - cy) * S)];
  const lines = (ls: Flat[][]) => joined(ls).map((l) => l.map(toPlot));
  const step = Math.max(maxX - minX, maxY - minY) / 600;
  const hide = (pick: (p: Part) => Flat[][]) => parts.flatMap((p, i) => visible(pick(p), parts.slice(i + 1).flatMap((q) => q.fill), step));
  const json = (v: unknown) => JSON.stringify(v);
  const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/light/cabinFigure.ts");
  writeFileSync(out, `// AUTO-GENERATED by figures/cabin/build.ts on the design library's anatomy kit. Do not edit:
// change the script and run \`npx ps-anatomy run figures/cabin/build.ts\`.
// The Light dialog's screen: the Orbiter's craft, its cabin under a glass dome (the cabin layer, lit by
// its lamps) and outside the sun and a planet (the window layer, lit by the star). Plot heights, origin
// at the bottom centre, y up. The lines are still and plain; the lit shapes are for the screen to fill.
type Flat = readonly [number, number];
type Ball = { c: Flat; r: number };

/** The still lines, hidden lines removed (a nearer part covers a farther one): the outline, and the creases and details (faint). */
export const OUTLINE: readonly (readonly Flat[])[] = ${json(lines(hide((p) => p.outline)))};
export const FAINT: readonly (readonly Flat[])[] = ${json(lines(hide((p) => p.faint)))};
/** The cabin's lamps: each bulb, filled in the cabin's colour. Draw the lit shapes (LAMPS, SUN, RAYS, DOME) over the lines. */
export const LAMPS: readonly Ball[] = ${json(bulbs.map(({ c, r }) => ({ c: toPlot(c), r: n4(r * S) })))};
/** The star, filled in the window's colour, and its rays, drawn in it. */
export const SUN: Ball = ${json({ c: toPlot(sunC), r: n4(sunR * S) })};
export const RAYS: readonly (readonly Flat[])[] = ${json(rays.map((l) => l.map(toPlot)))};
/** The dome, the window: its outline (drawn in the window's colour) and its glass (a closed loop, tinted faintly in it). */
export const DOME: { outline: readonly Flat[]; glass: readonly Flat[] } = ${json({ outline: domeLine.map(toPlot), glass: glass.map(toPlot) })};
/** Where to place the layers' words: the cabin's floor, and the dome's top. */
export const CABIN_AT: Flat = ${json(toPlot(at([0, 0, floor])))};
export const WINDOW_AT: Flat = ${json(toPlot(at([0, 0, floor + GLASS_R])))};
`);
  console.log("wrote", out);
}
