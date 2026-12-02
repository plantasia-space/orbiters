/**
 * The One Flanger's screen, the Jellyfish: one bell over the sound. At Amount 0 a still, muted bell
 * with no tendrils. Amount, either way, grows it; it pulses with the inside sweep. Its tendrils
 * are the comb of that sweep (lows in the middle, highs to the rim, one half per side, a quarter-turn
 * apart); they hang as long as the inside feedback rings, their tips lit with the wet's `level`, and
 * sway while it plays.
 *
 *   Jet (right)    a wide bell, long tendrils, a slow sway, lit tips
 *   Hollow (left)  a narrower, taller bell, shorter tendrils half a step over (the flipped comb), a
 *                  quicker sway, ring tips
 *
 * The same bell at 0 morphs into either, and the tendrils grow out of its rim, so crossing 0 never jumps.
 * Its canals and the margin's far edge give the bell its volume; two oral arms hang from its middle as
 * long as the feedback rings.
 *
 * The dot numeral is Amount itself, signed (the screen's one control). On a Moon the sound under the
 * bell is hollow: the dry stays on the World side. Motion comes from the unit's `lfo` reading.
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { BYPASSED, LEVEL, liveLevel, type Point, type SceneItem, withNumeral } from '../../scene';
import { liveLfo, peaks, uOf } from '../../../flanger/v1/screen';

const TAU = 2 * Math.PI;
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const q4 = (v: number): number => Math.round(clamp(v, 0, 1) * 4) / 4;

/** What Amount moves inside (SPEC §3), as the .dsp computes it: + the Jet, − the Hollow. */
export function inside(amount: number): { a: number; neg: boolean; m: number; rate: number; depth: number; fb: number; time: number } {
  const neg = amount < 0;
  const a = clamp(Math.abs(amount) / 100, 0, 1);
  return neg
    ? { a, neg, m: a ** 0.7, rate: 0.4 + 0.4 * a, depth: 0.2 + 0.3 * a, fb: -(0.2 + 0.5 * a), time: 0.6 }
    : { a, neg, m: a ** 0.7, rate: 0.1 + 0.1 * a, depth: 0.3 + 0.5 * a, fb: 0.2 + 0.5 * a, time: 1.5 };
}

/** The word after Amount's caption: Hollow left of 0, Off at 0, Swirl, then Jet from +50 %. */
export const flangeWord = (amount: number): string => (amount < 0 ? 'Hollow' : amount === 0 ? 'Off' : amount < 50 ? 'Swirl' : 'Jet');

/** The ladder's steps, level 0 … 1. */
const STEPS = [0.05, 0.1, 0.18, 0.26, 0.34, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
/** The phase a still picture rests on. */
const REST = 0.2;

export function oneFlangerScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = clamp(Number(values.amount) || 0, -100, 100);
  const k = inside(amount);
  const on = k.a > 0 && !options.bypassed;
  const moon = options.context?.body === 'moon';
  const live = liveLfo(options);
  const playing = live !== null;
  const ph = live ?? REST;
  const level = on && playing ? liveLevel(options.readings) : 0;
  // The bell fills the room between the numeral and the ladder, centred on the box; the tendrils and
  // the arms hang into the room over the sound.
  const cx = 0;
  const base = 0.48;
  const dAt = (off: number): number => k.time * 2 ** (2 * k.depth * Math.sin(TAU * (ph + off)));
  const pos = (d: number): number => clamp((Math.log2(d / k.time) / (2 * k.depth) + 1) / 2, 0, 1);
  const dL = dAt(0);
  const dR = dAt(0.25);
  // One bell at 0 that morphs with the signed Amount, so crossing 0 never jumps: turned right it widens
  // (the Jet), turned left it narrows a little and grows taller (the Hollow). It pulses with the sweep,
  // more as Amount grows: a beat narrows it and lifts its top, as a bell swims.
  const a = on ? k.a : 0;
  const beat = 0.06 * a * ((pos(dL) + pos(dR)) / 2 - 0.5);
  const W = 0.36 + (k.neg ? 0.02 : 0.12) * a + beat;
  const hb = 0.3 + (k.neg ? 0.14 : 0.04) * a - beat * 0.6;
  // The margin seen a little from below: an ellipse, its front edge the hem.
  const my = W * 0.16;
  // The bell's side: round over the top, its margin flaring out a little at the hem.
  const dome: Point[] = Array.from({ length: 17 }, (_, j) => {
    const th = Math.PI * (1 - j / 16);
    const lift = Math.sin(th);
    const flare = 1 + 0.1 * (1 - lift) ** 3;
    return [cx + W * Math.cos(th) * flare, base + hb * lift ** 0.85] as const;
  });
  // The hem: the front of the margin in scalloped lappets, right to left so the outline closes.
  const LAPPETS = 9;
  const hem: Point[] = [];
  for (let i = 0; i <= LAPPETS * 2; i++) {
    const th = Math.PI * (2 - i / (LAPPETS * 2));
    const x = cx + W * 1.1 * Math.cos(th);
    const y = base + my * Math.sin(th) - (i % 2 ? 0.022 : 0);
    hem.push([x, y]);
  }
  const ink = on ? 'fg' : 'muted';
  const scene: SceneItem[] = [];
  const sound: Point = [cx, 0.06];
  // Inside the bell: the margin's far edge through the opening, and its canals running down from the
  // top, faint, so the bell has a volume. Straight segments, so nothing here reads as a tendril.
  const far: Point[] = Array.from({ length: 13 }, (_, j) => {
    const th = Math.PI * (j / 12);
    return [cx + W * 1.06 * Math.cos(th), base + my * 0.8 * Math.sin(th)] as const;
  });
  const faint = { ink: 'muted', w: 1, op: on ? 0.45 : 0.3 } as const;
  scene.push({ pts: far, ...faint });
  for (const m of [-0.62, -0.22, 0.22, 0.62]) {
    scene.push({ pts: dome.slice(1, 8).map(([x, y]) => [cx + (x - cx) * Math.abs(m), y - my * 0.5 * (1 - (y - base) / hb)] as const).concat(dome.slice(8, 9).map(([, y]) => [cx, y] as const)).map(([x, y]) => [m < 0 ? x : 2 * cx - x, y] as const), ...faint });
  }
  if (on) {
    const op = q4(playing ? clamp(0.35 + level, 0, 1) : 0.75);
    // The tendrils grow out of the hem with Amount, so what differs between the sides (the flipped comb,
    // the tips, the sway) starts from nothing at 0. Jet: long, a slow sway, lit tips. Hollow: shorter, a
    // quicker sway, ring tips. Each hangs in a soft S and drifts out with its place on the hem.
    const L = (k.neg ? 0.2 : 0.26) * a;
    // A fixed whole number of sways per sweep: continuous as the phase wraps and as Amount moves.
    const turns = k.neg ? 2 : 4;
    const swA = (k.neg ? 0.022 : 0.036) * a;
    const tipOp = q4(Math.min(1, a / 0.3) * op);
    for (const [side, d] of [[-1, dL], [1, dR]] as const) {
      for (const f of peaks(d, k.neg, 5)) {
        const u = uOf(f);
        const x = cx + side * (0.05 + (W - 0.08) * u);
        const y0 = base - my * Math.sqrt(Math.max(0, 1 - ((x - cx) / (W * 1.1)) ** 2)) - 0.01;
        const sw = playing ? swA * Math.sin(TAU * turns * ph + x * 7) : 0;
        const drift = side * L * 0.12 * u;
        const tip: Point = [x + sw + drift, y0 - L];
        scene.push(
          { pts: [[x, y0], [x - sw * 0.5 + drift * 0.2, y0 - L * 0.35], [x + sw * 0.8 + drift * 0.6, y0 - L * 0.7], tip], curve: true, ink: 'fg', w: 1, op: 0.8 },
          k.neg ? { c: tip, r: 2.6, fill: 'none', ink: 'accent', w: 1, op: tipOp } : { c: tip, r: 2.2, fill: 'accent', ink: 'none', fillOp: tipOp },
        );
      }
    }
    // The oral arms: two ribbons from the middle of the bell, hanging as long as the feedback rings.
    const arm = (0.08 + 0.24 * Math.abs(k.fb)) * Math.min(1, a / 0.3);
    for (const side of [-1, 1] as const) {
      const x0 = cx + side * W * 0.1;
      const y0 = base - my * 0.9;
      const sw = playing ? swA * 0.8 * Math.sin(TAU * turns * ph + side) : 0;
      const pts: Point[] = Array.from({ length: 6 }, (_, j) => {
        const v = j / 5;
        return [x0 + side * 0.03 * v + (0.028 * Math.sin(TAU * (v * 1.2 + (side > 0 ? 0.5 : 0))) + sw * v) * Math.min(1, a / 0.3), y0 - arm * v] as const;
      });
      scene.push({ pts, curve: true, ink: 'fg', w: 1.6, op: 0.55 });
    }
  }
  scene.push({ pts: [...dome, ...hem.slice(1, -1)], close: true, curve: true, ink, w: on ? 1.3 : 1.2, ...(on ? {} : { op: 0.7 }) });
  scene.push(moon ? { c: sound, r: 3, ink: 'accent', fill: 'none', w: 1.2 } : { c: sound, r: 3, fill: on ? 'accent' : 'muted', ink: 'none' });
  // The numeral is Amount, signed (the screen's numeral, added with the frame).
  const text = String(Math.round(amount));
  const rung = { y0: 0.06, y1: 0.92, steps: STEPS.length, lit: STEPS.filter((s) => level >= s).length };
  const word = flangeWord(amount);
  return {
    label: 'Sweep',
    ...(options.bypassed
      ? BYPASSED
      : { state: on ? 'engaged' : 'neutral', stateLabel: moon ? `Send · ${word}` : word }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: withNumeral(scene, text, on, rung),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export { LEVEL };
export default oneFlangerScreen;
