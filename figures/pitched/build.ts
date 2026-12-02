// A test: Pitched percussion's six bodies drawn as hardware on the design library's anatomy kit, for
// the Struck screen to draw as line items (as the One Auto-panner draws its cuckoo clock). Every body is
// the real instrument, at its true proportions, in the same frame: the bar instruments as keyboards
// (naturals in front, sharps behind and higher), so a frame holds fewer wide wooden marimba bars than
// narrow aluminium vibraphone bars, and the whole glockenspiel. Each note is its own part (its key,
// where the striker lands at Position 0 % and 100 %); the screen lights the struck one and swings its
// own striker there.
//   npx ps-anatomy run figures/pitched/build.ts
// Writes src/audio/modules/instruments/pitchedPercussion/v2/bodiesFigure.ts (generated).
//
// Sources for the proportions: marimba bars are wood, wide and graduated, each over its own tuned
// resonator, long in the bass; vibraphone bars are aluminium, narrower and even, over shorter tubes with
// motor-driven fan discs at their tops and a felt damper bar pressing from under; a concert glockenspiel
// is F5 to C8 in steel bars about 31 mm wide, no resonators (Yamaha YG-1210 specs). Tubular bells and
// the kalimba follow the screen's own drawing (screen.ts): 18 tubes C4 … F5 in two rows as a piano;
// a chromatic kalimba (v2/kalimba.ts): 17 natural tines in the classic V, C4 in the middle, 12 sharps off the same bridge.
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { G, k } from "plantasia.space-design/anatomy/build";
import { KALIMBA_HALF_SLOTS, KALIMBA_LOW, KALIMBA_TINES } from "../../src/audio/modules/instruments/pitchedPercussion/v2/kalimba";

type Flat = [number, number];
type Vec3 = [number, number, number];
type Solid = { fill: string; outline: string; crease: string };

/** The view: the kit's iso turn for the keyboards, the kalimba and the bowl; nearly face on, and
 * lower, for the tubular bells, so the tubes read as a hanging rank. Set per body before it is built. */
const TURNED = { origin: [0, 0] as Flat, scale: 1, azimuth: 52, elevation: 24 };
const BELLS = { origin: [0, 0] as Flat, scale: 1, azimuth: 90, elevation: 14 };
let P = TURNED;
const at = (p: Vec3): Flat => k.iso(p, P) as Flat;

/** An SVG path of straight runs (the kit's own) as polylines; a curve's end point stands for it. */
function runs(d: string): Flat[][] {
  const out: Flat[][] = [];
  for (const m of d.matchAll(/([MLZACQS])([^MLZACQS]*)/g)) {
    const nums = (m[2] ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (m[1] === "M") out.push([[nums[0]!, nums[1]!]]);
    else if (m[1] === "Z") { const l = out[out.length - 1]; if (l) l.push(l[0]!); }
    else if (nums.length >= 2) out[out.length - 1]?.push([nums[nums.length - 2]!, nums[nums.length - 1]!]);
  }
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

/** One solid (or lone lines): its silhouette (filled with the background, it hides what is behind), its lines; a note's, its key and hit points. */
interface Part { layer: number; depth: number; fill: Flat[][]; outline: Flat[][]; faint: Flat[][]; note?: number; hit0?: Flat; hit1?: Flat; solid?: number; dim?: boolean }
const mid3 = (pts: Vec3[]): Vec3 => pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length] as Vec3, [0, 0, 0]);
/**
 * Paint order: a layer at a time (what stands under the bars first, then the bars), back to front within
 * it, so a bar's background fill hides the tubes, cords and shafts beneath it.
 */
const UNDER = 0, ON = 1;
class Body {
  parts: Part[] = [];
  /** The layer the next parts go in. */
  layer = ON;
  /** A solid at `ref` (its middle, which orders it back to front), with extra faint lines on it (grain, a sheen). */
  /** `solid`: the part is filled with the ink at that strength (a bar's material); `dim`: drawn faint, behind the bars. */
  take(s: Solid, ref: Vec3, extra: Vec3[][] = [], note?: { note: number; hit0: Vec3; hit1: Vec3 }, { creases = true, solid, dim }: { creases?: boolean; solid?: number; dim?: boolean } = {}) {
    this.parts.push({
      layer: this.layer, depth: k.depthOf(ref, P), fill: runs(s.fill), outline: runs(s.outline), faint: [...(creases ? runs(s.crease) : []), ...extra.map((l) => l.map(at))],
      ...(note ? { note: note.note, hit0: at(note.hit0), hit1: at(note.hit1) } : {}),
      ...(solid ? { solid } : {}), ...(dim ? { dim } : {}),
    });
  }
  line(pts: Vec3[], faint = true) {
    this.parts.push({ layer: this.layer, depth: k.depthOf(mid3(pts), P), fill: [], outline: faint ? [] : [pts.map(at)], faint: faint ? [pts.map(at)] : [] });
  }
  flat(lines: Flat[][], ref: Vec3) { this.parts.push({ layer: this.layer, depth: k.depthOf(ref, P), fill: [], outline: [], faint: lines }); }
}

// ---- keyboards: where each note stands
const SHARP = new Set([1, 3, 6, 8, 10]);
const isSharp = (n: number) => SHARP.has(((n % 12) + 12) % 12);
/** Each note's place along the keyboard, in naturals: a sharp halfway between its neighbours. */
function places(lo: number, hi: number): { note: number; sharp: boolean; at: number }[] {
  const out: { note: number; sharp: boolean; at: number }[] = [];
  let i = -1;
  for (let n = lo; n <= hi; n++) {
    if (isSharp(n)) out.push({ note: n, sharp: true, at: i + 0.5 });
    else out.push({ note: n, sharp: false, at: ++i });
  }
  return out;
}

interface BarKit {
  lo: number; hi: number;
  /** Length, width and thickness of a note's bar, cm. */
  len: (n: number) => number; wide: (n: number) => number; thick: number;
  gap: number;
  /** A note's resonator length, cm (0: none). */
  tube: (n: number) => number;
  look: "wood" | "metal" | "steel";
}

/** A bar's material as how strongly it is filled: wood the darkest, aluminium lighter, steel the brightest. */
const MATERIAL = { wood: 0.45, metal: 0.62, steel: 0.8 } as const;

/** A mallet keyboard: bars (long axis toward the player, +y), naturals in front, sharps behind and higher, on cords; resonators under. */
function keyboard(kit: BarKit): Body {
  const B = new Body();
  const keys = places(kit.lo, kit.hi);
  const pitch = Math.max(...keys.map((p) => kit.wide(p.note))) + kit.gap;
  const naturals = keys.filter((p) => !p.sharp).length;
  const x0 = -((naturals - 1) * pitch) / 2;
  const Z = 30;
  const rowY = (sharp: boolean) => (sharp ? -0.62 : 0.62) * kit.len(kit.lo) * 0.62;
  for (const p of keys) {
    const L = kit.len(p.note), W = kit.wide(p.note), T = kit.thick;
    const x = x0 + p.at * pitch, y = rowY(p.sharp), z = Z + (p.sharp ? 2.2 : 0);
    // Grain on wood (two lines along the bar), a sheen on metal (one), nothing on the small steel bars.
    const extra: Vec3[][] = kit.look === "wood"
      ? [[[x - 0.15 * W, y - L * 0.42, z + T], [x - 0.08 * W, y, z + T], [x - 0.15 * W, y + L * 0.42, z + T]]]
      : kit.look === "metal" ? [[[x - W * 0.18, y - L * 0.44, z + T], [x - W * 0.18, y + L * 0.44, z + T]]] : [];
    B.layer = ON;
    B.take(k.slabOf({ x: x - W / 2, y: y - L / 2, w: W, d: L, r: kit.look === "steel" ? 0.2 : 0.5 }, z, T, P, 1, 0), [x, y, z + T / 2], extra,
      { note: p.note, hit0: [x, y, z + T], hit1: [x, y + 0.46 * L, z + T] }, { creases: kit.look !== "wood", solid: MATERIAL[kit.look] });
    const tube = kit.tube(p.note);
    if (tube > 0) {
      const r = W * 0.38;
      B.layer = UNDER;
      B.take(k.cylinder(x, y, r, z - 1.5 - tube, tube, P, 16, 0), [x, y, z - 1.5 - tube / 2], [], undefined, { creases: false, dim: true });
    }
  }
  // Under the bars: the cords through each row's nodes (0.224 from each end), the damper, the fans, the case.
  B.layer = UNDER;
  const span = (naturals - 1) * pitch + pitch;
  if (kit.look === "metal") {
    // The vibraphone: a felt damper bar under the bars, the fans' shaft along each row's tubes.
    B.take(k.slabOf({ x: x0 - pitch * 0.5, y: -1, w: span, d: 2, r: 0.4 }, Z - 1.4, 1, P, 1, 0), [0, 0, Z - 1.6]);
    for (const sharp of [false, true]) {
      const y = rowY(sharp), z = Z - 4;
      B.line([[x0 - pitch * 0.5, y, z], [x0 + span - pitch * 0.5, y, z]], false);
    }
  }
  if (kit.look === "steel") {
    // The glockenspiel lies in its open case: a low tray under both rows.
    B.take(k.slabOf({ x: x0 - pitch, y: rowY(true) - kit.len(kit.lo) * 0.7, w: span + pitch, d: (rowY(false) - rowY(true)) + kit.len(kit.lo) * 1.4, r: 1 }, Z - 6, 4, P, 2, 0), [0, 0, Z - 60]);
  }
  return B;
}

// A keyboard is drawn as a part of its range; a note outside it lights the nearest octave of its name.
const marimba = (): Body => keyboard({
  lo: 48, hi: 64, thick: 2.2, gap: 0.9, look: "wood",
  len: (n) => 40 * 2 ** (-(n - 48) / 24), wide: (n) => 6 - (n - 48) * 0.05,
  // a quarter wave long, drawn at a quarter (the bass ones the longest)
  tube: (n) => (34300 / (4 * 440 * 2 ** ((n - 69) / 12))) / 4,
});
const vibraphone = (): Body => keyboard({
  lo: 53, hi: 72, thick: 1.3, gap: 0.7, look: "metal",
  len: (n) => 33 * 2 ** (-(n - 53) / 30), wide: (n) => (n < 65 ? 4.6 : 4.1),
  tube: (n) => 12 - (n - 53) * 0.2,
});
const glockenspiel = (): Body => keyboard({
  lo: 77, hi: 108, thick: 0.8, gap: 0.6, look: "steel",
  len: (n) => 17 * 2 ** (-(n - 77) / 40), wide: () => 3.1,
  tube: () => 0,
});

/**
 * The kalimba, chromatic (the layout in v2/kalimba.ts): a box with a sound hole, a bridge, the 17 naturals
 * in the classic V and the 12 sharps off the same bridge, a little higher and shorter, drawn first and faint
 * so the naturals stand in front (a sharp lights when it is played). No tine reaches behind the bridge's back.
 */
function kalimba(): Body {
  const B = new Body();
  const W = 38, D = 22, H = 5;
  B.take(k.slabOf({ x: -W / 2, y: -D / 2, w: W, d: D, r: 1.5 }, 0, H, P, 4, 0.4), [0, 0, -40]);
  B.flat(runs(k.planOutline({ x: -3, y: 2, w: 6, d: 6, r: 3 }, H, P, 10)), [0, 0, -39]);
  const bridgeY = -D / 2 + 4;
  B.take(k.slabOf({ x: -W / 2 + 2.5, y: bridgeY - 0.6, w: W - 5, d: 1.2, r: 0.2 }, H, 1.4, P, 1, 0), [0, bridgeY, H - 20]);
  const dx = (W - 6) / (2 * KALIMBA_HALF_SLOTS);
  for (const { note, slot, sharp } of KALIMBA_TINES) {
    const x = slot * dx;
    const len = 17 * 2 ** (-(note - KALIMBA_LOW) / 36) - (sharp ? 1.2 : 0);
    const top = H + 1.4 + (sharp ? 0.6 : 0);
    const w = sharp ? 0.7 : 0.9;
    B.take(k.slabOf({ x: x - w / 2, y: bridgeY - 2, w, d: len + 2, r: 0.2 }, top, 0.4, P, 1, 0), [x, bridgeY + len / 2, top + 0.2], [],
      { note, hit0: [x, bridgeY + len - 0.6, top + 0.4], hit1: [x, bridgeY + 2.5, top + 0.4] }, sharp ? { dim: true } : {});
  }
  return B;
}

/** Tubular bells: 18 tubes, C4 … F5, in two rows as a piano: the seven sharps behind and higher, the eleven naturals in front and lower, each hung from its row's rail. */
function tubular(): Body {
  const B = new Body();
  const keys = places(60, 77);
  // Lengths drawn at half (a real set runs from about 150 cm down), so the two rows read across the frame.
  const R = 1.9, pitch = 6.2, TOP = 80;
  const naturals = keys.filter((p) => !p.sharp).length;
  const x0 = -((naturals - 1) * pitch) / 2;
  const span = (naturals - 1) * pitch;
  const rowY = (sharp: boolean) => (sharp ? -5 : 5);
  const top = (sharp: boolean) => TOP + (sharp ? 8 : 0);
  for (const sharp of [false, true]) {
    // the row's rail, from post to post
    B.take(k.slabOf({ x: x0 - 5, y: rowY(sharp) - 1, w: span + 10, d: 2, r: 0.3 }, top(sharp) + 2, 2.4, P, 1, 0), [0, rowY(sharp), top(sharp) + 3]);
  }
  for (const x of [x0 - 5, x0 + span + 5]) {
    B.take(k.slabOf({ x: x - 1.2, y: -7, w: 2.4, d: 14, r: 0.3 }, 0, top(true) + 5, P, 1, 0), [x, 0, 40]);
  }
  B.take(k.slabOf({ x: x0 - 10, y: -12, w: span + 20, d: 24, r: 1 }, -3, 3, P, 2, 0), [0, 0, -200]);
  for (const p of keys) {
    const x = x0 + p.at * pitch, y = rowY(p.sharp), t = top(p.sharp);
    const len = 75 * 2 ** (-(p.note - 60) / 24);
    B.line([[x, y, t], [x, y, t + 2]]);
    B.take(k.cylinder(x, y, R, t - len, len, P, 16, 0), [x, y, t - len / 2], [], { note: p.note, hit0: [x + R, y, t - 2], hit1: [x + R, y, t - 14] });
  }
  return B;
}

/** The singing bowl, alone; its pestle meets the outer wall on the side it is drawn from (the right). */
function bowl(): Body {
  const B = new Body();
  const F = G.frameAlong([0, 0, 0], [0, 0, 1]);
  const RIM = 14.6, HIGH = 9.2;
  B.take(G.lathe([[0, 0], [0, 7], [3, 12.5], [6, 14], [HIGH, RIM], [HIGH + 0.1, RIM - 0.4]], F, P, { rims: "last", smooth: false, steps: 40 }) as Solid, [0, 0, 5]);
  // the wall's rightmost side on the drawing
  let best = 0, bx = -Infinity;
  for (let a = 0; a < 2 * Math.PI; a += 0.01) { const x = at([RIM * Math.cos(a), RIM * Math.sin(a), HIGH])[0]; if (x > bx) { bx = x; best = a; } }
  const on = (r: number, z: number): Vec3 => [r * Math.cos(best), r * Math.sin(best), z];
  B.parts[0]!.hit0 = at(on(RIM + 0.2, HIGH - 0.6));
  B.parts[0]!.hit1 = at(on(12.6, 3.2));
  return B;
}

const built = (view: typeof P, make: () => Body) => { P = view; const B = make(); return { B, view }; };
const BODIES: Record<string, { B: Body; view: typeof P }> = {
  marimba: built(TURNED, marimba), vibraphone: built(TURNED, vibraphone), glockenspiel: built(TURNED, glockenspiel),
  kalimba: built(TURNED, kalimba), tubular: built(BELLS, tubular), bowl: built(TURNED, bowl),
};

// To the screen's units (plot heights, y up): each body fitted between the rails, x ±0.42, y 0.2 … 0.84.
const BOX = { x0: -0.42, x1: 0.42, y0: 0.2, y1: 0.84 };
const r4 = (v: number) => +v.toFixed(4);
const boundsOf = (B: Body) => {
  const pts = B.parts.flatMap((p) => [...p.outline, ...p.faint, ...p.fill]).flat();
  return { minX: Math.min(...pts.map((p) => p[0])), maxX: Math.max(...pts.map((p) => p[0])), minY: Math.min(...pts.map((p) => p[1])), maxY: Math.max(...pts.map((p) => p[1])) };
};
/** A body in plot units, fitted to the box. */
function fit(B: Body) {
  const { minX, maxX, minY, maxY } = boundsOf(B);
  const S = Math.min((BOX.x1 - BOX.x0) / (maxX - minX), (BOX.y1 - BOX.y0) / (maxY - minY));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, my = (BOX.y0 + BOX.y1) / 2;
  const toPlot = ([x, y]: Flat): Flat => [r4((x - cx) * S), r4(my - (y - cy) * S)];
  const lines = (ls: Flat[][]) => joined(ls).map((l) => l.map(toPlot));
  // Back to front: each part's background fill, then its lines, hides what stands behind it.
  const parts = [...B.parts].sort((a, b) => a.layer - b.layer || a.depth - b.depth).map((p) => ({
    fill: p.fill.map((l) => l.map(toPlot)), outline: lines(p.outline), faint: lines(p.faint),
    ...(p.note !== undefined ? { note: p.note } : {}),
    ...(p.hit0 ? { hit0: toPlot(p.hit0), hit1: toPlot(p.hit1!) } : {}),
    ...(p.solid ? { solid: p.solid } : {}), ...(p.dim ? { dim: true } : {}),
  }));
  return { parts, half: r4(((maxX - minX) * S) / 2) };
}
const out: Record<string, unknown> = {};
for (const [name, { B }] of Object.entries(BODIES)) out[name] = fit(B);


const file = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/audio/modules/instruments/pitchedPercussion/v2/bodiesFigure.ts");
writeFileSync(file, `// AUTO-GENERATED by figures/pitched/build.ts on the design library's anatomy kit. Do not edit:
// change the script and run \`npx ps-anatomy run figures/pitched/build.ts\`.
type Flat = readonly [number, number];
type Lines = readonly (readonly Flat[])[];

/** One part (plot heights), back to front; a note's carries its key and where the striker lands at Position 0 % and 100 %. */
export interface BodyPart { fill: Lines; outline: Lines; faint: Lines; note?: number; hit0?: Flat; hit1?: Flat; /** filled with the ink at this strength (a bar's material) */ solid?: number; /** drawn faint (under the bars) */ dim?: boolean }
/** A body: its parts back to front, its half width. */
export interface BodyFigure { parts: readonly BodyPart[]; half: number }
export const BODY_FIGURES: Readonly<Record<string, BodyFigure>> = ${JSON.stringify(out)};
`);
for (const [name, f] of Object.entries(out) as [string, { parts: { fill: unknown[]; outline: unknown[]; faint: unknown[]; note?: number }[] }][]) {
  console.log(name, f.parts.filter((p) => p.note !== undefined).length, "notes,", f.parts.reduce((n, p) => n + p.fill.length + p.outline.length + p.faint.length, 0), "items");
}
