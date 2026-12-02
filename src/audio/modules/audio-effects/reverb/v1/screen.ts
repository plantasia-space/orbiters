/**
 * The Reverb's screen, the Cube: a wireframe cube hanging in a starry sky over the sound, a picture
 * of the parameters (not the DSP), drawn for play's landscape box (1.5 to 3:1): the cube a solid (a
 * faint fill under its edges) about half the plot's height, the rings growing with the width, the
 * ground a ruler of the rings' age (0.1, 0.2, 0.5, 1, 2, 5, 10, 20 s) with Decay's tick lit.
 *
 *   Decay      the cube's size (log, 0.2 → 20 s); each ring's brightness is the tail's level at its age
 *   rings      leave the sound at one fixed speed (radius = age on a log scale, 0 → 20 s), so a short
 *              decay fades near the centre and a long one reaches the edge
 *   Pre-delay  the empty dotted disc in the middle (no ring is younger than the pre-delay)
 *   Damping    sparks rising up the beam to a dotted line at the damping frequency (1 kHz low, 20 kHz at the cube)
 *   cuts       bars closing the beam from its edges, low down / high up; High cut also thins the sparks
 *   Width      the beam's spread and the rings' horizontal spread (0 % = a narrow column)
 *   Dry/wet    the big dot numeral left of the cube (0 … 100); at 0 % the whole picture goes muted
 *   Freeze     the cube stops turning, the rings stop and stay lit, the sparks hang, the beam turns solid
 *
 * Motion comes from the unit's `clock` reading, which the host reads only while the voice plays: the
 * picture moves then (about 9 times a second) and rests otherwise.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { FIGURE_HALF, STARS, figureBox, highCutText, hull, liveClock, lowCutText, solid, screenMeter, screenNumeral, clearOfRails } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;


const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** Seconds: `800 ms` below 1 s, `2.5 s`, `12 s`. */
export const secondsText = (v: number): string => (v < 1 ? `${Math.round(v * 1000)} ms` : v < 10 ? `${v.toFixed(1)} s` : `${Math.round(v)} s`);
/** Milliseconds: `0.0 ms` below 10, `10 ms`. */
export const msText = (v: number): string => (v < 10 ? `${v.toFixed(1)} ms` : `${Math.round(v)} ms`);
export const bassText = (v: number): string => `×${v.toFixed(1)}`;

const AGE_MAX = 20;
/** The ground ruler's ticks, seconds of age; 1 and 10 s drawn long. */
const RULER = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20];
const AGE_K = 0.04;
/** Opacities in quarters, so a slow fade redraws in few steps. */
const q4 = (v: number): number => Math.round(clamp(v, 0, 1) * 4) / 4;
const ellipse = (x0: number, y0: number, ax: number, ay: number, n = 22): Point[] =>
  Array.from({ length: n + 1 }, (_, j) => {
    const th = (2 * Math.PI * j) / n;
    return [x0 + ax * Math.cos(th), y0 + ay * Math.sin(th)] as const;
  });

/** The scene for these values, at the screen's width and the unit's clock (null: at rest). */
export function cubeScene(values: ParamValues, half: number, t: number | null, unit?: number): SceneItem[] {
  const decay = num(values.decay, 2.5);
  const pre = num(values.preDelay, 10) / 1000;
  const damp = num(values.damping, 6000);
  const lc = num(values.lowCut, 20);
  const hc = num(values.highCut, 20000);
  const width = num(values.width, 100) / 100;
  const mix = num(values.mix, 0);
  const frozen = values.freeze === 'on';
  const dampOn = damp < 19990;
  const high = dampOn ? decay / 2 : decay;
  const dry = mix <= 0;
  const highN = hc >= 19990 ? 3 : hc > 7000 ? 2 : 1;
  const moving = t !== null && !frozen;
  const time = t ?? 0;
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (dry ? 'muted' : i);
  // The cube, its beam and its rings centred on the box; the rings and the ruler stop at the rails
  // (never over the meter).
  const cx = 0;
  const sy = 0.17;
  const cy = 0.62;
  const Rmax = Math.max(0.2, Math.min(H - 0.04, FIGURE_HALF, figureBox(H, unit).right));
  const Rmin = 0.035;
  const radiusOf = (age: number) => Rmin + ((Rmax - Rmin) * Math.log(1 + age / AGE_K)) / Math.log(1 + AGE_MAX / AGE_K);
  const spreadX = 0.3 + 0.7 * width;

  const scene: SceneItem[] = STARS.filter((c) => clearOfRails([c[0] * H, c[1]], H, unit)).map((c) => ({ c: [c[0] * H, c[1]] as const, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  // The cube: its size is Decay, as large as the plot's height allows (about half of it at 20 s).
  const size = 0.23 + 0.12 * clamp(Math.log(decay / 0.2) / Math.log(100), 0, 1);
  const cb = solid('cube', size, 0.5 + (moving ? time * 0.35 : 0), { ink: ink('fg') }, {}, cx, cy);
  scene.push({ pts: hull(cb.vertices.map((v) => v.p)), close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
  scene.push(...cb.items);
  const eY = cb.vertices.reduce((a, b) => (b.p[1] < a.p[1] ? b : a)).p[1];
  // The beam, from the cube down to the sound.
  const bw = 0.05 + 0.3 * width;
  const beamHalf = (y: number) => 0.06 + ((bw - 0.06) * (eY - y)) / (eY - sy);
  const beamDash = frozen ? undefined : '2 3';
  scene.push(
    { pts: [[cx - 0.06, eY], [cx - bw, sy]], ink: ink('muted'), w: 1, op: 0.6, ...(beamDash ? { dash: beamDash } : {}) },
    { pts: [[cx + 0.06, eY], [cx + bw, sy]], ink: ink('muted'), w: 1, op: 0.6, ...(beamDash ? { dash: beamDash } : {}) },
  );
  // The cuts: bars closing the beam.
  const lcF = lc <= 20.5 ? 0 : Math.log(lc / 20) / Math.log(50);
  const hcF = hc >= 19990 ? 0 : Math.log(20000 / hc) / Math.log(10);
  for (const [f, y] of [[lcF, sy + (eY - sy) * 0.22], [hcF, sy + (eY - sy) * 0.78]]) {
    if (f <= 0) continue;
    const h = beamHalf(y);
    const e = h * (1 - 0.85 * f);
    scene.push({ pts: [[cx - h, y], [cx - e, y]], ink: ink('fg'), w: 2 }, { pts: [[cx + h, y], [cx + e, y]], ink: ink('fg'), w: 2 });
  }
  // Damping: sparks up the beam to the damping height.
  const dampH = dampOn ? clamp(Math.log(damp / 1000) / Math.log(20), 0.08, 1) : 1;
  const hiOp = (q4(0.4 + 0.6 * Math.min(1, high / 4)) * highN) / 3;
  for (let i = 0; i < 8; i++) {
    const u = frozen ? (i + 0.5) / 8 : (i / 8 + (moving ? time * 0.35 : 0)) % 1;
    if (u > dampH) continue;
    const y = sy + 0.03 + (eY - sy - 0.05) * u;
    const xo = (((i * 0.37) % 1) - 0.5) * beamHalf(y) * 1.2;
    scene.push({ c: [cx + xo, y], r: 2.2, fill: ink('accent'), ink: 'none', fillOp: Math.max(0.5, Math.round(4 * hiOp * (1 - (0.4 * u) / dampH)) / 4) });
  }
  if (dampOn) {
    const y = sy + 0.03 + (eY - sy - 0.05) * dampH;
    const h = beamHalf(y);
    scene.push({ pts: [[cx - h * 0.7, y], [cx + h * 0.7, y]], ink: ink('muted'), w: 1, op: 0.6, dash: '1 2' });
  }
  // The rings.
  const E = Math.max(0.12, decay / 6);
  const K = Math.min(12, Math.ceil(Math.min(AGE_MAX, decay + pre) / E) + 1);
  const phase = moving ? time % E : E * 0.5;
  const level = (age: number, rt: number) => (frozen ? 1 : 1 - (age - pre) / rt);
  if (pre > 0.002) {
    const R = radiusOf(pre);
    scene.push({ pts: ellipse(cx, sy, R * spreadX, R * 0.18, 16), close: true, curve: true, ink: 'muted', w: 1, op: 0.6, dash: '1 2' });
  }
  for (let k = 0; k < K; k++) {
    const age = phase + k * E;
    if (age < pre || age > AGE_MAX) continue;
    const R = radiusOf(age);
    const mid = q4(level(age, decay));
    if (mid > 0) scene.push({ pts: ellipse(cx, sy, R * spreadX, R * 0.16), close: true, curve: true, ink: ink('accent'), w: 1.1, op: mid });
  }
  // The ground: a ruler of the rings' age on both sides, Decay's tick lit (the ring that fades out there).
  const reach = Rmax * spreadX;
  scene.push({ pts: [[cx - reach, sy], [cx + reach, sy]], ink: 'muted', w: 1, op: 0.55 });
  for (const age of RULER) for (const side of [-1, 1]) {
    const x = cx + side * radiusOf(age) * spreadX;
    scene.push({ pts: [[x, sy], [x, sy - (age === 1 || age === 10 ? 0.05 : 0.025)]], ink: 'muted', w: 1, op: 0.55 });
  }
  const decayX = radiusOf(Math.min(AGE_MAX, decay + pre)) * spreadX;
  for (const side of [-1, 1]) scene.push({ pts: [[cx + side * decayX, sy + 0.02], [cx + side * decayX, sy - 0.06]], ink: ink('accent'), w: 1.1, op: 1 });
  scene.push({ c: [cx, sy], r: 3, fill: ink('accent'), ink: 'none' });
  // The number: Decay, the primary, in seconds. The meter: Dry/wet.
  scene.push(...screenNumeral(decayText(decay), H, unit, !dry));
  scene.push(...screenMeter(H, unit, mix / 100, { lit: !dry }));
  return scene;
}

/** Decay on the number: tenths under 10 s ("2.5"), whole seconds above ("12"). */
const decayText = (s: number): string => (s < 10 ? s.toFixed(1) : String(Math.round(s)));

export function reverbScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const decay = num(values.decay, 2.5);
  const pre = num(values.preDelay, 10);
  const low = decay * num(values.bass, 1);
  const damp = num(values.damping, 6000);
  const high = damp < 19990 ? decay / 2 : decay;
  const lc = num(values.lowCut, 20);
  const hc = num(values.highCut, 20000);
  const frozen = values.freeze === 'on';
  const dry = num(values.mix, 0) <= 0;
  const cut = lc > 20.5 || hc < 19990;
  const t = liveClock(options);
  return {
    label: 'Space',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: dry ? 'neutral' : 'engaged', stateLabel: frozen ? 'Frozen' : dry ? 'Dry · 0 %' : decay < 1.2 ? 'Room' : decay < 6 ? 'Hall' : 'Wash' }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => cubeScene(values, half, t, unit),
    readouts: [
      { label: 'Decay', value: secondsText(decay), tone: 'accent' },
      {
        label: '',
        value: frozen
          ? 'Held · input closed'
          : `Dry/wet ${Math.round(num(values.mix, 0))} % · pre ${Math.round(pre)} ms · lows ${secondsText(low)} · highs ${secondsText(high)}${cut ? ` · ${lowCutText(lc)} – ${highCutText(hc)}` : ''}`,
      },
    ],
  };
}

export default reverbScreen;
