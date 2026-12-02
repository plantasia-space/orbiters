/**
 * The One Chorus's screen, Chorus waves (after the waves found in Earth's magnetosphere, which sound
 * like birdsong): a field line runs straight up out of the sound. Round it wind the two copies: the wave, travelling up, and a chain of
 * electrons on the other strand, travelling down and bunching; behind the line they fade. How wide
 * and long they wind is the swing (Sway wide and long, Shimmer tight and short); how fast, the rate.
 * At 0 % they rest still, narrow and muted. The numeral is Amount, signed (the screen's one control), the ladder the wet's
 * `level`. On a Moon the sound under it is hollow: the dry stays on the World side.
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { BYPASSED, liveLevel, type Point, type SceneItem, withNumeral } from '../../scene';
import { liveClock } from '../../../../screenKit';
import { centsOf, visHz } from '../../../chorus/v1/screen';

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** What Amount moves inside (SPEC §3), as the .dsp computes it: + Sway, slow and wide; − Shimmer, fast and shallow. */
export function inside(amount: number): { a: number; shimmer: boolean; m: number; hz: number; swingMs: number; cents: number } {
  const v = clamp((Number(amount) || 0) / 100, -1, 1);
  const a = Math.abs(v);
  const shimmer = v < 0;
  const hz = shimmer ? 2.5 + 3.5 * a : 0.4 + 0.7 * a;
  const swingMs = shimmer ? 0.15 + 0.65 * a : 0.6 + 3.9 * a;
  return { a, shimmer, m: a ** 0.7, hz, swingMs, cents: centsOf(hz, swingMs) };
}

/** The word after Amount's caption: Shimmer · Off · Sway. */
export const sideWord = (amount: number): string => (amount < 0 ? 'Shimmer' : amount > 0 ? 'Sway' : 'Off');

/** Amount, signed: "+40 %", "−40 %", "0 %". */
export const signedPercent = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} %`;

/** The widest swing, ms (Sway at +100 %): the threads' widest spread. */
const SWING_MAX = 4.5;

/** The ladder's steps, level 0 … 1. */
const STEPS = [0.05, 0.1, 0.18, 0.26, 0.34, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1];


const TAU = 2 * Math.PI;

/** A strand winding round the field line: its x and its depth (1 in front, −1 behind) at height `y`, `amp` wide, `wave` long, `phase` turning it. */
const strand = (y: number, amp: number, wave: number, phase: number): { x: number; depth: number } => {
  const a = (TAU * y) / wave + phase;
  return { x: amp * Math.sin(a), depth: Math.cos(a) };
};

/** The Chorus waves at a clock (null at rest: a still picture). */
export function chorusWavesScene(amount: number, t: number | null, moon: boolean): SceneItem[] {
  const k = inside(amount);
  const on = k.a > 0;
  const gy = 0.08;
  const sound: Point = [0, gy];
  const swing = clamp(k.swingMs / SWING_MAX, 0, 1);
  // The field line, straight up out of the sound.
  const faint = { ink: 'muted', w: 1, op: on ? 0.45 : 0.3 } as const;
  const scene: SceneItem[] = [];
  const y0 = gy + 0.08;
  const y1 = 0.92;
  scene.push({ pts: [[0, gy], [0, y1]], ink: on ? 'fg' : 'muted', w: 1, op: on ? 0.7 : 0.4 });
  // The two copies wind round it: the wave (accent) travelling up, the electrons (dots) on the
  // other strand travelling down and bunching. Sway: wide and long, slow; Shimmer: tight, short, fast.
  // At 0 % they rest, still, narrow and muted: what Amount will set winding.
  const amp = on ? 0.05 + 0.2 * swing : 0.06;
  const wave = !on ? 0.3 : k.shimmer ? 0.16 + 0.06 * swing : 0.24 + 0.16 * swing;
  const speed = TAU * 0.35 * visHz(k.hz);
  const up = on && t !== null ? -speed * t : 0;
  const down = on && t !== null ? speed * 0.6 * t : 0;
  // Each strand in runs: in front of the line bright, behind it faint; both grow out of the sound.
  const taper = (y: number): number => Math.min(1, (y - y0) / 0.16);
  const wind = (phase: number, look: (front: boolean) => SceneItem) => {
    const N = 40;
    let run: Point[] = [];
    let front: boolean | null = null;
    const flush = () => { if (run.length > 1) scene.push({ ...look(!!front), pts: run }); };
    for (let j = 0; j <= N; j++) {
      const y = y0 + ((y1 - y0) * j) / N;
      const { x, depth } = strand(y, amp * taper(y), wave, phase);
      const f = depth >= 0;
      if (front !== null && f !== front) {
        run.push([x, y]);
        flush();
        run = [[x, y]];
      } else run.push([x, y]);
      front = f;
    }
    flush();
  };
  wind(up, (f) => (on ? { ink: 'accent', w: 1.5, op: f ? 1 : 0.35 } : { ink: 'muted', w: 1.2, op: f ? 0.6 : 0.25 }));
  wind(up + Math.PI, (f) => (on ? { ink: 'fg', w: 1, op: f ? 0.55 : 0.2 } : { ink: 'muted', w: 1, op: f ? 0.4 : 0.15 }));
  // The electrons: on the opposite strand, bunched where the wave crowds them.
  const count = 11;
  for (let i = 0; i < count; i++) {
    const u = ((i + (t !== null ? (down / TAU) * 2 : 0.3)) % count) / count;
    const y = y1 - (y1 - y0) * Math.min(1, Math.max(0, u + 0.025 * Math.sin(TAU * u * 3 + up)));
    const { x, depth } = strand(y, amp * taper(y), wave, up + Math.PI);
    scene.push({ c: [x, y], r: depth >= 0 ? 2.4 : 1.8, fill: on && depth >= 0 ? 'fg' : 'muted', ink: 'none' });
  }
  // The wave field's turn: a ring round the line, halfway up.
  const ym = (y0 + y1) / 2;
  if (on) scene.push({ pts: Array.from({ length: 16 }, (_, j) => [amp * 1.6 * Math.cos((TAU * j) / 16), ym + 0.018 * Math.sin((TAU * j) / 16)] as const), close: true, curve: true, ...faint });
  // The sound: hollow on a Moon (no dry from here).
  scene.push(moon ? { c: sound, r: 3, ink: 'accent', fill: 'none', w: 1.2 } : { c: sound, r: 3, fill: on ? 'accent' : 'muted', ink: 'none' });
  return scene;
}

export function oneChorusScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = Number(values.amount) || 0;
  const k = inside(amount);
  const on = k.a > 0 && !options.bypassed;
  const level = on ? liveLevel(options.readings) : 0;
  const moon = options.context?.body === 'moon';
  const t = on ? liveClock(options) : null;
  const scene = on ? chorusWavesScene(amount, t, moon) : chorusWavesScene(0, null, moon);
  const rung = { y0: 0.06, y1: 0.92, steps: STEPS.length, lit: STEPS.filter((s) => level >= s).length };
  const word = sideWord(amount);
  return {
    label: 'Voices',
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

export default oneChorusScreen;
