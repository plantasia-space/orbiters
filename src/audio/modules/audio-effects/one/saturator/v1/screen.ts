/**
 * The One Saturator's screen, the Bloom: a plant whose petals are the harmonics the curve adds. A
 * closed bud at 0; then the stem grows and it flowers. Warm (right): a star of pointed petals, one
 * pair per odd harmonic that is loud enough, each as long as it is loud, the top end shortening the outer ones. Past half the
 * petals grow teeth and sparks drift off (crunch). The dot numeral is Amount, signed (the screen's one control);
 * the ladder counts the audible harmonics. While it plays, the plant breathes and leans with the
 * input level the unit reports (`level`); at rest it is a still picture.
 *
 * The drawing mirrors `oneSaturator.dsp` settled (smoothers at their targets): the same drive, blend
 * and top end, through tanh (ADAA only takes aliasing off, it adds no harmonics of its own).
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { BYPASSED, liveLevel, type Point, type SceneItem, withNumeral } from '../../scene';
import { ring } from '../../../../screenKit';

/** What Amount moves inside (SPEC §3), as the .dsp computes it. */
/** The .dsp's dead zone around 0, as a share of the travel: the blend is exactly 0 inside it. */
export const DEAD_ZONE = 0.003;

export function inside(amount: number): { blend: number; drive: number; top: number; topIn: number; tube: boolean } {
  const a = Math.min(1, Math.abs(amount) / 100);
  const tube = amount < 0;
  // Warm 0 · 4 · 9 · 20 dB, Tube 0 · 3 · 7 · 12 dB at 0 · 25 · 50 · 100 (the .dsp's drive laws).
  const drive = tube
    ? (a <= 0.25 ? 12 * a : a <= 0.5 ? 3 + 16 * (a - 0.25) : 7 + 10 * (a - 0.5))
    : (a <= 0.25 ? 16 * a : a <= 0.5 ? 4 + 20 * (a - 0.25) : 9 + 22 * (a - 0.5));
  // Tube keeps the top end open.
  const top = tube ? 20000 : a <= 0.5 ? 20000 - 16000 * (Math.max(0.25, a) - 0.25) : 16000 - 14000 * (a - 0.5);
  const topIn = tube ? 0 : Math.max(0, Math.min(1, 4 * (a - 0.25)));
  const blend = Math.max(0, Math.min(1, (4 * a - 4 * DEAD_ZONE) / (1 - 4 * DEAD_ZONE)));
  return { blend, drive: blend > 0 ? drive : 0, top, topIn, tube };
}

/** The test tone the harmonics are measured on: 250 Hz at −6 dBFS, one cycle in 64 points. */
const F0 = 250;
const POINTS = 64;
/** Harmonics drawn per side (Warm makes odd ones only, Tube's bias adds the even), and the level
 * under which one isn't. */
const ODD = [3, 5, 7, 9, 11, 13, 15];
const ALL = [2, 3, 4, 5, 6, 7, 8];
/** Tube's bias and its centre, as the v2 .dsp. */
const TUBE_BIAS = 0.8;
const TUBE_CENTRE = Math.tanh(TUBE_BIAS);
const FLOOR = -58;

/** Each drawn harmonic, its number and level against the fundamental (dB), the audible ones only. */
function harmonicsOf(amount: number): { k: number; db: number }[] {
  const { blend, drive, top, topIn, tube } = inside(amount);
  const g = 10 ** (drive / 20);
  const bias = tube ? TUBE_BIAS : 0;
  const centre = tube ? TUBE_CENTRE : 0;
  // The DC the bias leaves is blocked after the curve: the transform ignores it (k ≥ 1).
  const y = Array.from({ length: POINTS }, (_, j) => Math.tanh(g * 0.5 * Math.sin((2 * Math.PI * j) / POINTS) + bias) - centre);
  const magnitude = (k: number) => {
    let re = 0;
    let im = 0;
    for (let j = 0; j < POINTS; j++) {
      re += y[j] * Math.cos((2 * Math.PI * k * j) / POINTS);
      im -= y[j] * Math.sin((2 * Math.PI * k * j) / POINTS);
    }
    return Math.hypot(re, im);
  };
  const m1 = magnitude(1) || 1e-6;
  // The top end: a one-pole low-pass faded in by topIn.
  const lp = (hz: number) => 1 - topIn + topIn / Math.sqrt(1 + (hz / top) ** 2);
  return (tube ? ALL : ODD).map((k) => ({ k, db: 20 * Math.log10(Math.max(1e-6, (blend * magnitude(k) * lp(k * F0)) / m1)) }))
    .filter(({ db }) => db > FLOOR);
}

/** Each drawn harmonic's level against the fundamental, dB, the audible ones only. */
export function harmonics(amount: number): number[] {
  return harmonicsOf(amount).map(({ db }) => db);
}

// Recomputed only when Amount changes: a redraw at the same Amount reuses it.
let cached: { amount: number; drawn: { k: number; db: number }[] } | null = null;
const harmonicsAt = (amount: number): { k: number; db: number }[] => {
  if (cached?.amount !== amount) cached = { amount, drawn: harmonicsOf(amount) };
  return cached.drawn;
};

const GROUND_TUFTS = [-0.92, -0.6, -0.34, 0.34, 0.52, 0.66, 0.95];

export function oneSaturatorScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = Number(values.amount);
  const on = !options.bypassed;
  const { blend, drive, tube } = inside(amount);
  // Inside the dead zone the unit is the input: the picture is the closed bud.
  const a = blend > 0 ? Math.min(1, Math.abs(amount) / 100) : 0;
  const drawn = harmonicsAt(amount);
  const odd = drawn.map(({ db }) => db);
  const level = on ? liveLevel(options.readings) : 0;
  const scene: SceneItem[] = [
    { pts: [[-1.02, 0.02], [1.02, 0.02]], ink: 'accent', w: 1.4 },
    ...GROUND_TUFTS.map((x, i): SceneItem => ({ pts: [[x, 0.02], [x + (i % 2 ? 0.01 : -0.01), 0.06 + (i % 3) * 0.015]], ink: 'accent', w: 1, op: 0.7 })),
  ];
  // The stem grows over the first half; the head sits at its top.
  const height = 0.16 + 0.36 * Math.min(1, a * 2);
  // The head leans with the level, more the more it is driven.
  // Warm leans right, Tube left: the side reads at a glance.
  const side = tube ? -1 : 1;
  const lean = a > 0 ? side * 0.06 * level * (0.4 + a) : 0;
  const fx = 0.1 + lean;
  const fy = height;
  scene.push({ pts: [[0.1, 0.02], [0.1 + lean * 0.3, height * 0.5], [fx, fy]], curve: true, ink: 'fg', w: 1.2 });
  if (a > 0) {
    const ly = height * 0.38;
    const lx = 0.1 + lean * 0.15;
    scene.push({ pts: [[lx, ly], [lx + side * 0.09, ly + 0.07], [lx + side * 0.2, ly + 0.05], [lx + side * 0.1, ly - 0.01]], curve: true, close: true, ink: 'fg', w: 1 });
  }
  if (a <= 0 || odd.length === 0) {
    // A closed bud: nothing added yet.
    scene.push({ pts: [[fx, fy - 0.02], [fx + 0.05, fy + 0.05], [fx, fy + 0.14], [fx - 0.05, fy + 0.05]], curve: true, close: true, ink: 'muted', w: 1.2, op: 0.7 });
  } else if (tube) {
    // Tube: a tulip. A cup of three broad petals opening upward, as big as the loudest harmonic is
    // loud; inside it a stamen per even harmonic (Tube's own, which Warm never makes). Past half,
    // no teeth and no sparks: a soft glow of rings around the cup.
    // The cup grows with the drive (Tube's 2nd harmonic is held near −12 dB by design, so its level
    // wouldn't move the picture).
    const size = (0.12 + 0.16 * Math.min(1, drive / 12)) * (1 + 0.1 * level);
    const w = size * 0.75;
    const outer = (s: number): SceneItem => ({
      pts: [[fx, fy], [fx + s * w * 1.05, fy + size * 0.35], [fx + s * w * 0.95, fy + size], [fx + s * w * 0.25, fy + size * 0.88]],
      curve: true, close: true, ink: 'accent', w: 1.2,
    });
    scene.push(outer(-1), outer(1));
    scene.push({ pts: [[fx, fy], [fx - w * 0.5, fy + size * 0.45], [fx, fy + size * 1.12], [fx + w * 0.5, fy + size * 0.45]], curve: true, close: true, ink: 'fg', w: 1.2 });
    const even = drawn.filter(({ k }) => !(k % 2));
    even.forEach((_, i) => {
      const x = fx + (even.length > 1 ? (i / (even.length - 1) - 0.5) * w * 0.9 : 0);
      const top: Point = [x, fy + size * 1.3];
      scene.push({ pts: [[fx, fy + size * 0.2], top], ink: 'fg', w: 1.2 });
      scene.push({ c: top, r: 2.6, fill: 'accent', ink: 'none' });
    });
    scene.push({ c: [fx, fy], r: 2.6, fill: 'accent', ink: 'none' });
    const glow = Math.max(0, (a - 0.5) * 2);
    for (let i = 0; i < Math.round(glow * 3); i++) {
      // Around the cup, inside the picture (its top stays under 1, its sides inside the drawer's column).
      scene.push({ pts: ring(fx, fy + size * 0.6, 0.15 + 0.045 * i + 0.02 * level, 32), close: true, ink: 'accent', w: 1, op: 0.35 - 0.08 * i });
    }
  } else {
    // Warm: a pair of pointed petals per harmonic, as long as it is loud; toothed past half.
    const jag = Math.max(0, (a - 0.5) * 2);
    const n = odd.length * 2;
    // The petals breathe with the level.
    const breathe = 1 + 0.1 * level;
    for (let i = 0; i < n; i++) {
      const length = (0.1 + (0.32 * (odd[Math.floor(i / 2)] - FLOOR)) / -FLOOR) * breathe;
      const angle = Math.PI / 2 + (i % 2 ? 1 : -1) * (Math.floor(i / 2) + 0.5) * (Math.PI / (n / 2)) * 0.98;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const width = length * 0.28;
      const at = (s: number, o: number): Point => [fx + ux * length * s - uy * width * o, fy + uy * length * s + ux * width * o];
      if (jag > 0) {
        const edge = (s: number, j: number, side: number) => at(s, side * Math.sin(Math.PI * s) * (1 + (j % 2 ? jag * 0.9 : -jag * 0.4)));
        scene.push({
          pts: [[fx, fy], ...[1, 2, 3, 4].map((j) => edge(j / 5, j, 1)), at(1, 0), ...[4, 3, 2, 1].map((j) => edge(j / 5, j, -1))],
          close: true, ink: 'accent', w: 1.2,
        });
      } else {
        scene.push({ pts: [[fx, fy], at(0.45, 1), at(1, 0), at(0.45, -1)], curve: true, close: true, ink: 'accent', w: 1.2 });
      }
    }
    scene.push({ c: [fx, fy], r: 2.6, fill: 'accent', ink: 'none' });
    // Crunch: sparks off the head, thrown further on a louder input.
    for (let i = 0; i < Math.round(jag * 6); i++) {
      const angle = i * 2.4 + 0.3;
      const d = 0.36 + ((i * 0.13) % 0.14) + 0.08 * level;
      scene.push({ pts: [[fx + Math.cos(angle) * d, fy + Math.sin(angle) * d], [fx + Math.cos(angle) * (d + 0.04), fy + Math.sin(angle) * (d + 0.04)]], ink: 'accent', w: 1.2, op: 0.8 });
    }
  }
  // The numeral is the screen's one control: Amount, signed, as the knob reads it.
  const text = String(Math.round(amount));
  const rung = { y0: 0.12, y1: 0.92, steps: ODD.length, lit: odd.length };
  return {
    label: 'Harmonics',
    ...(on ? { state: a > 0 ? 'engaged' : 'neutral', stateLabel: a <= 0 ? 'Off' : tube ? 'Tube' : a <= 0.5 ? 'Warmth' : 'Crunch' } : BYPASSED),
    range: { min: 0, max: 1 },
    layers: [],
    scene: withNumeral(scene, text, on && a > 0, rung),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export default oneSaturatorScreen;
