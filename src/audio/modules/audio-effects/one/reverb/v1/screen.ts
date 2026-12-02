/**
 * The One Reverb's screen, the Octopus: it floats over the sound, its arms the room. At 0 % they curl
 * under its head, muted. Turned right they reach down and out over the ground, from a booth to a wide
 * hall; turned left they spread and curl up, a plate blooming. Its echoes ring out on the ground
 * beneath, one per ~0.9 s of the inside Decay, moving with the unit's clock while the voice plays, and
 * its arms sway with it; the spots on its head and the ladder follow the wet's `level`. The dot numeral
 * is Amount, signed: the screen's one control. On a Moon the sound under it is hollow: the dry stays on the World side.
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { BYPASSED, LEVEL, liveLevel, type Point, type SceneItem, withNumeral } from '../../scene';
import { liveClock } from '../../../../screenKit';

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** What Amount moves inside (SPEC §3), as the .dsp computes it: + a room into a hall, − a plate into a bloom. */
export function inside(amount: number): { a: number; plate: boolean; m: number; decay: number; bass: number; damping: number; pre: number; lowCut: number } {
  const plate = amount < 0;
  const a = clamp(Math.abs(amount) / 100, 0, 1);
  return plate
    ? { a, plate, m: 0.35 * a ** 0.8, decay: 0.6 * (6 / 0.6) ** a, bass: 1 - 0.5 * a, damping: 14000 * (20000 / 14000) ** a, pre: 10 + 90 * a, lowCut: 250 + 350 * a }
    : { a, plate, m: 0.35 * a ** 0.8, decay: 0.4 * (4.5 / 0.4) ** a, bass: 1 - 0.4 * a, damping: 12000 * (4500 / 12000) ** a, pre: 25 * a, lowCut: 250 };
}

/** The word after Amount's caption: Off at 0; Room · Hall up, Plate · Bloom down, switching at 50 %. */
export const roomWord = (amount: number): string =>
  (amount === 0 ? 'Off' : amount > 0 ? (amount < 50 ? 'Room' : 'Hall') : (amount > -50 ? 'Plate' : 'Bloom'));

/** The ladder's steps, level 0 … 1. */
const STEPS = [0.05, 0.1, 0.18, 0.26, 0.34, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

const arc = (x0: number, y0: number, ax: number, ay: number, t0: number, t1: number, n = 14): Point[] =>
  Array.from({ length: n + 1 }, (_, j) => {
    const th = t0 + ((t1 - t0) * j) / n;
    return [x0 + ax * Math.cos(th), y0 + ay * Math.sin(th)] as const;
  });

/** The ground the sound and its echoes lie on, and the most an echo reaches: inside the box at any Amount. */
const GROUND = 0.17;
const RING_MAX = 0.55;
/** An echo ring's height over its width: the ground seen a little from above. */
const RING_TILT = 0.2;
/** The head's top: the same at every Amount, under the numeral's line. */
const TOP = 0.86;
/** The arms, left to right under the head. */
const ARMS = 8;

/**
 * One arm as a line, drawn like a turtle: from `start`, heading `angle` (radians, 0 is right), `length`
 * long, bending `bend` radians along its length and curling `curl` more over its last third.
 */
function arm(start: Point, angle: number, length: number, bend: number, curl: number): Point[] {
  const steps = 7;
  const pts: Point[] = [start];
  let [x, y] = start;
  let h = angle;
  for (let j = 1; j <= steps; j++) {
    const v = j / steps;
    h += (bend + (v > 0.66 ? curl * 3 : 0)) / steps;
    x += (Math.cos(h) * length) / steps;
    y += (Math.sin(h) * length) / steps;
    pts.push([x, y]);
  }
  return pts;
}

export function oneReverbScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = Number(values.amount) || 0;
  const k = inside(amount);
  const on = k.a > 0 && !options.bypassed;
  const level = on ? liveLevel(options.readings) : 0;
  const moon = options.context?.body === 'moon';
  const t = liveClock(options);
  // The octopus: its arms are the room. At 0 they curl under its head; turned right they reach down
  // and out over the ground (a booth close, a hall wide); turned left they spread and curl up (a
  // plate blooming). Both sides grow out of the same curled arms, so crossing 0 never jumps.
  const a = k.a ** 0.85;
  const cx = 0;
  const gy = GROUND;
  const R = Math.min(RING_MAX, 0.3 + 0.25 * a);
  // The head: a soft bulb, a little wider as the room grows.
  const hw = 0.15 + 0.03 * a;
  const hh = 0.2;
  const hy = TOP - hh;
  const head: Point[] = Array.from({ length: 20 }, (_, j) => {
    const th = (2 * Math.PI * j) / 20;
    const s = Math.sin(th);
    return [cx + hw * Math.cos(th) * (s > 0 ? 1 - 0.06 * s * s : 1), hy + (s > 0 ? hh * s : 0.3 * hh * s)] as const;
  });
  const ink = on ? 'fg' : 'muted';
  const scene: SceneItem[] = [{ pts: head, close: true, curve: true, ink, w: 1.3, ...(on ? {} : { op: 0.7 }) }];
  // The arms, from under the head. `u` is an arm's place across, −1 … 1.
  const reach = on ? a : 0;
  const sway = t !== null && on ? t * 1.6 : 0;
  const armLook = { curve: true, ink, w: 1.2, ...(on ? {} : { op: 0.7 }) } as const;
  for (let i = 0; i < ARMS; i++) {
    const u = -1 + (2 * i) / (ARMS - 1);
    const side = u < 0 ? -1 : 1;
    const start: Point = [cx + hw * 0.85 * u, hy - 0.3 * hh * Math.sqrt(1 - 0.7 * u * u)];
    const wave = t !== null && on ? 0.12 * Math.sin(sway + i * 1.3) : 0;
    // At rest: short, heading down, curled in under the head.
    let angle = -Math.PI / 2 + 0.35 * u;
    let length = 0.1 + 0.02 * Math.abs(u);
    let bend = -side * 0.6;
    let curl = -side * 1.2;
    if (!k.plate) {
      // Down and out to the ground, the outer arms widest; the tips curl out a little.
      angle += 0.55 * u * reach;
      length += (0.32 - 0.06 * Math.abs(u)) * reach;
      bend += side * 0.9 * reach;
      curl += side * 1.6 * reach;
    } else {
      // Out to the sides, curling up: a bloom.
      angle += 1.0 * u * reach;
      length += (0.2 + 0.06 * Math.abs(u)) * reach;
      bend += side * 2.2 * reach;
      curl += side * 2.4 * reach;
    }
    scene.push({ pts: arm(start, angle + wave * 0.4, length, bend + wave, curl), ...armLook });
  }
  if (on) {
    // The lines down to the sound, from under the head, and the echoes: rings on the ground, one per
    // ~0.9 s of the inside Decay (2 … 6).
    const by0 = hy - 0.3 * hh;
    const n = clamp(Math.round(1 + k.decay / 0.9), 2, 6);
    scene.push(
      { pts: [[cx - hw * 0.3, by0], [cx - R * 0.42, gy]], ink: 'muted', w: 1, op: 0.5, dash: '2 3' },
      { pts: [[cx + hw * 0.3, by0], [cx + R * 0.42, gy]], ink: 'muted', w: 1, op: 0.5, dash: '2 3' },
    );
    // A plate's echoes start past the gap its pre-delay leaves (10 … 100 ms): a dotted ring marks it.
    const gap = k.plate ? 0.12 + 0.5 * ((k.pre - 10) / 90) : 0.12;
    if (k.plate) scene.push({ pts: arc(cx, gy, R * gap, R * gap * RING_TILT, 0, 2 * Math.PI, 16), close: true, curve: true, ink: 'muted', w: 1, op: 0.5, dash: '2 3' });
    const glow = t !== null ? clamp(0.25 + level, 0, 1) : 0.6;
    for (let i = 0; i < n; i++) {
      const ph = t !== null ? (i / n + (t * 0.6) / Math.max(0.6, k.decay * 0.4)) % 1 : (i + 1) / (n + 0.4);
      const r = R * (gap + (1 - gap) * ph);
      // In halves: two looks for every echo, so the picture stays inside its 12 paths.
      const op = Math.round(2 * glow * (1 - ph * 0.85)) / 2;
      if (op > 0) scene.push({ pts: arc(cx, gy, r, r * RING_TILT, 0, 2 * Math.PI, 20), close: true, curve: true, ink: 'accent', w: 1.1, op });
    }
    // Spots on the head: the level, seven of them in an arc on its brow.
    const lit = Math.round(level * 7);
    for (let i = 0; i < 7; i++) {
      const th = Math.PI * (0.2 + (0.6 * i) / 6);
      scene.push({ c: [cx + hw * 0.62 * Math.cos(th), hy + hh * (0.15 + 0.55 * Math.sin(th))], r: 1.6, fill: i < lit ? 'accent' : 'muted', ink: 'none' });
    }
  }
  // The sound: hollow on a Moon (no dry from here).
  scene.push(moon ? { c: [cx, gy], r: 3, ink: 'accent', fill: 'none', w: 1.2 } : { c: [cx, gy], r: 3, fill: on ? 'accent' : 'muted', ink: 'none' });
  const rung = { y0: 0.06, y1: 0.92, steps: STEPS.length, lit: STEPS.filter((s) => level >= s).length };
  const word = roomWord(amount);
  return {
    label: 'Space',
    ...(options.bypassed
      ? BYPASSED
      : { state: on ? 'engaged' : 'neutral', stateLabel: moon ? `Send · ${word}` : word }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: withNumeral(scene, String(Math.round(amount)), on, rung),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export { LEVEL };
export default oneReverbScreen;
