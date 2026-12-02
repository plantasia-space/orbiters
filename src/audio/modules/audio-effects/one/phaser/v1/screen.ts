/**
 * The One Phaser's screen, A Trip to the Moon (after Méliès, 1902): the moon's face between two cloud
 * banks. At 0 the moon before the landing: no capsule, both eyes open, the mouth shut, everything
 * muted and still (a bypass). Amount, either way, brings the capsule in from the top left along one
 * line to the left eye; at ±30 % it lands, its nose buried in the eye, and from there nothing moves
 * with Amount.
 *
 *   Swirl (right)  the lunation: one slow sweep a cycle, the terminator gliding across the face, darker
 *                  with Amount; the right side's terminator faint and dotted, a quarter-turn behind; the
 *                  mouth opens and closes with the sweep (the phaser's vowel); the clouds billow with it
 *   Throb (left)   in flight the mouth is a small O; landed, the moon winces (the open eye squeezed shut,
 *                  a wide grimace); faster than a picture should move, the terminator also shows faint
 *                  at both ends of its swing, and the clouds hold still
 *   On a Moon      the hub at the foot is a ring; the label reads Send
 *
 * The dot numeral is Amount itself, signed; the ladder is the wet's `level`. Motion comes from the
 * unit's `lfo` reading up to the screens' ceiling (screenKit `drawnPhase`), only while it plays.
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { BYPASSED, liveLevel, type Point, type SceneItem, withNumeral } from '../../scene';
import { bullet, cloud, drawnPhase, litPart, liveLfo, ring, settledRate } from '../../../../screenKit';

const TAU = 2 * Math.PI;
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

export interface OneInside {
  a: number; neg: boolean;
  /** The wet, 0 … 1. */
  m: number;
  /** Stages (two a notch), the sweep's rate (Hz), ± octaves, centre (Hz), feedback, the right side's offset (cycles). */
  N: number; rate: number; oct: number; centre: number; fb: number; off: number;
  /** The make-up on the phased band (with the level law, as the `.dsp`'s) and the dry band taken out. */
  k: number; c: number;
}

/** What Amount moves inside (SPEC §3), as the `.dsp` computes it: + the Swirl, − the Throb. */
export function inside(amount: number): OneInside {
  const v = clamp(amount / 100, -1, 1);
  const a = Math.abs(v);
  const m = a ** 0.7;
  const g = 0.2 + 0.4 * a;
  return v < 0
    ? { a, neg: true, m, N: 8, rate: 2 + 4 * a, oct: 0.6 + 0.4 * a, centre: 1000, fb: -g, off: 0, k: 0.66 * (1 - g * g) ** 0.38, c: 0.34 }
    : { a, neg: false, m, N: 4, rate: 0.08 + 0.12 * a, oct: 1.5 + 1.5 * a, centre: 600, fb: g, off: 0.25, k: 0.62 * (1 - g) ** 0.3, c: 0.38 };
}

/** The word after Amount's caption: Throb left of 0, Off at 0, Swirl right. */
export const phaseWord = (amount: number): string => (amount < 0 ? 'Throb' : amount === 0 ? 'Off' : 'Swirl');

/** The ladder's steps, level 0 … 1. */
const STEPS = [0.05, 0.1, 0.18, 0.26, 0.34, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
/** The phase a still picture rests on. */
const REST = 0.2;
/** Where the capsule lands, |Amount| 0 … 1: from here on it stays put. */
export const LAND = 0.3;
/** The capsule's line in: from the top left down to the left eye. */
const DIR: Point = [-0.78, 0.62];

/** A Trip to the Moon at the signed Amount, the sweep's phase `ph` (drawn slower than it sounds: `fast`). */
export function meliesScene(amount: number, on: boolean, moon: boolean, ph: number, fast: boolean): SceneItem[] {
  const k = inside(amount);
  const ink = (i: NonNullable<SceneItem['ink']>): NonNullable<SceneItem['ink']> => (on ? i : 'muted');
  // Centred on the box.
  const cx = 0;
  const cy = 0.5;
  const R = 0.33;
  const swing = on ? Math.PI * (k.neg ? 0.35 + 0.25 * k.a : 0.3 + 0.62 * k.a) : 0;
  const thAt = (q: number): number => swing * (0.5 - 0.5 * Math.cos(TAU * q));
  const sweep = 0.5 - 0.5 * Math.cos(TAU * ph);
  const scene: SceneItem[] = [];
  // The clouds at its sides: they billow with a slow sweep, hold still on the Throb and at 0.
  const drift = on && !k.neg ? ph : 0;
  scene.push(
    { pts: cloud(-0.44, 0.05, -0.1, 0.2, drift), ink: 'muted', w: 1.1, op: 0.6 },
    { pts: cloud(0.42, 0.16, 0.72, 0.04, drift + 0.5, 37), ink: 'muted', w: 1.1, op: 0.6 },
  );
  // The moon and its craters.
  scene.push({ pts: ring(cx, cy, R, 24), close: true, curve: true, ink: ink('fg'), w: 1.3 });
  for (const [x, y, r] of [[-0.06, 0.74, 0.035], [0.08, 0.77, 0.022], [0.27, 0.7, 0.03], [0.36, 0.5, 0.024], [-0.08, 0.33, 0.02]]) {
    scene.push({ pts: ring(x, y, r, 10), close: true, curve: true, ink: 'muted', w: 1, op: 0.6 });
  }
  // The lunation: the lit face; the Throb's both ends when drawn slower; the Swirl's right side faint.
  if (on && fast) {
    for (const th of [0, swing]) {
      const l = litPart(cx, cy, R, -th - 0.001);
      if (l) scene.push({ pts: l, close: true, curve: true, ink: 'accent', fill: 'none', w: 1, op: 0.35 });
    }
  }
  if (on && !k.neg) {
    const l = litPart(cx, cy, R, -thAt(ph + k.off) - 0.001);
    if (l) scene.push({ pts: l, close: true, curve: true, ink: 'fg', fill: 'none', w: 1, op: 0.35, dash: '1 2' });
  }
  const lit = litPart(cx, cy, R, -thAt(ph) - 0.001);
  if (lit) scene.push({ pts: lit, close: true, curve: true, ink: 'none', fill: ink('accent'), fillOp: on ? 0.22 : 0.12 });
  // The face: the brow and the open eye on the right (squeezed shut on the landed Throb), the left eye
  // or the capsule in it, the mouth.
  const eL: Point = [cx - 0.1, cy + 0.06];
  const eR: Point = [cx + 0.11, cy + 0.06];
  scene.push({ pts: [[eR[0] - 0.07, eR[1] + 0.05], [eR[0], eR[1] + 0.085], [eR[0] + 0.07, eR[1] + 0.055]], curve: true, ink: ink('fg'), w: 1.3 });
  const landed = on && k.a >= LAND;
  const fly = clamp(k.a / LAND, 0, 1);
  if (landed && k.neg) {
    scene.push({ pts: [[eR[0] - 0.05, eR[1] + 0.005], [eR[0], eR[1] - 0.012], [eR[0] + 0.05, eR[1] + 0.005]], curve: true, ink: 'fg', w: 1.3 });
  } else {
    scene.push(
      { pts: [[eR[0] - 0.055, eR[1]], [eR[0], eR[1] + 0.03], [eR[0] + 0.055, eR[1]], [eR[0], eR[1] - 0.025]], close: true, curve: true, ink: ink('fg'), w: 1.1 },
      { c: [eR[0] - 0.012, eR[1] + 0.002], r: 2.4, fill: ink('fg'), ink: 'none' },
    );
  }
  if (!landed) scene.push({ c: eL, r: 2.4, fill: ink('fg'), ink: 'none' });
  if (on) {
    // In flight: whole, further out the smaller the Amount, a short trail behind. Landed: its nose sunk
    // 0.07 into the left eye, the eye's socket a rim round it, the same from 30 to 100 %.
    const bury = landed ? 0.07 : 0;
    const gap = landed ? -bury : 0.42 * (1 - fly);
    const tip: Point = [eL[0] + DIR[0] * gap, eL[1] + DIR[1] * gap];
    const capsule = bullet(tip, DIR, bury);
    if (!landed) {
      for (const d of [0.04, 0.1, 0.16, 0.22]) {
        const b = capsule.base;
        scene.push({ pts: [[b[0] + DIR[0] * d, b[1] + DIR[1] * d], [b[0] + DIR[0] * (d + 0.03), b[1] + DIR[1] * (d + 0.03)]], ink: 'muted', w: 1, op: 0.6 });
      }
    } else {
      // The socket round the buried nose; the body hides its far half.
      const c = capsule.at(bury, 0);
      const nx = -DIR[1];
      const ny = DIR[0];
      const w = 0.052;
      scene.push({
        pts: Array.from({ length: 14 }, (_, i) => {
          const a = (TAU * i) / 14;
          return [c[0] + nx * w * 1.3 * Math.cos(a) + DIR[0] * 0.024 * Math.sin(a), c[1] + ny * w * 1.3 * Math.cos(a) + DIR[1] * 0.024 * Math.sin(a)] as const;
        }),
        close: true, curve: true, ink: 'fg', w: 1.1,
      });
    }
    scene.push(...capsule.items);
  }
  // The mouth: shut at 0; the Swirl's opens and closes with the sweep; the Throb's a small O in flight,
  // a wide grimace once landed.
  const my = cy - 0.12;
  if (!on) scene.push({ pts: [[cx - 0.07, my], [cx, my - 0.012], [cx + 0.07, my]], curve: true, ink: 'muted', w: 1.3 });
  else if (k.neg && !landed) scene.push({ pts: ring(cx, my, 0.022, 10), close: true, curve: true, ink: 'fg', w: 1.3 });
  else {
    const wd = k.neg ? 0.08 : 0.05;
    const ht = k.neg ? 0.014 : 0.008 + 0.04 * k.a * sweep;
    scene.push({ pts: Array.from({ length: 14 }, (_, i) => [cx + wd * Math.cos((TAU * i) / 14), my + ht * Math.sin((TAU * i) / 14)] as const), close: true, curve: true, ink: 'fg', w: 1.3 });
  }
  // The hub at the foot: on a Moon a ring (in the capsule plate's look, one path for both).
  scene.push(moon ? { c: [cx, 0.06], r: 3, ink: 'accent', w: 1 } : { c: [cx, 0.06], r: 3, fill: on ? 'accent' : 'muted', ink: 'none' });
  // The number (Amount, signed) and the ladder (the wet's level) are added with the frame.
  return scene;
}

export function onePhaserScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = clamp(Number(values.amount) || 0, -100, 100);
  const k = inside(amount);
  const on = k.a > 0 && !options.bypassed;
  const moon = options.context?.body === 'moon';
  const moving = on && !!options.playing;
  // The inside rate as the picture shows it: taken up on release, so dragging Amount across the ceiling never flickers.
  const hz = settledRate(options.context, 'amount', k.rate, moving);
  const { ph, fast } = drawnPhase(options.context, hz, moving ? liveLfo(options) : null);
  const level = moving ? liveLevel(options.readings) : 0;
  const word = phaseWord(amount);
  return {
    label: 'Sweep',
    ...(options.bypassed
      ? BYPASSED
      : { state: on ? 'engaged' : 'neutral', stateLabel: moon ? `Send · ${word}` : word }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: withNumeral(meliesScene(amount, on, moon, ph ?? REST, on && fast), String(Math.round(amount)), on, { y0: 0.06, y1: 0.92, steps: STEPS.length, lit: STEPS.filter((s) => level >= s).length }),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export default onePhaserScreen;
