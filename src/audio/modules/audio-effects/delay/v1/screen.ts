/**
 * The Delay's screen, the Relay: the Merkaba (two tetrahedra, one in the ink, one in the accent) over
 * the sound, a picture of the parameters (not the DSP), drawn for play's landscape box (1.5 to 3:1):
 * the craft about half the plot's height, each tetrahedron a solid (a faint fill under its edges),
 * each repeat filled as deep as its level, the ground a ruler ticked every eighth of the time window.
 *
 *   Stereo     the two tetrahedra through each other at the centre (one star); each repeat leaves on
 *              both sides at once
 *   Ping-pong  the two apart, left and right on a strut; the sound feeds the left one only (the mono
 *              sum goes into the left line), the repeats land left, right, left
 *   Time       how far apart the repeats sit: distance from the sound = time, on a window (0.25 … 30 s)
 *              chosen to fit them; it also sets how fast the star turns (×0.75 … ×1.35)
 *   Feedback   how many repeats (down to −36 dB, 12 at most) and how fast they fade; High cut darkens
 *              each repeat further, Low cut thins it
 *   Dry/wet    the big dot numeral, bottom left, and the star's six front points; 0 % mutes the picture
 *   Freeze     the star stops turning, every repeat holds lit, the strut turns solid
 *
 * The unit's `wetL` / `wetR` readings light the repeats nearest the sound on the side that rings and
 * put a pulse on the strut where the sound is now. Motion comes from the unit's `clock`, read only
 * while the voice plays: the picture moves then and rests otherwise.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { STARS, figureBox, highCutText, hull, liveClock, lowCutText, solid, screenMeter, screenNumeral, clearOfRails } from '../../../screenKit';
import { EFFECT_RATES } from '../../../../notes/timing';
import { DEFAULT_RATE } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

/** The bargraphs the unit reports each line's level on, 0 … 1 in twentieths. */
export const WET_L = 'wetL';
export const WET_R = 'wetR';

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
/** Opacities in thirds, never under a third: a fade redraws in few steps, and three looks keep the
 * busiest picture (twelve repeats, both tetrahedra, a lit side) within its 12 paths. */
const q3 = (v: number): number => Math.max(1, Math.round(clamp(v, 0, 1) * 3)) / 3;

/** Milliseconds under a second ("250 ms"), seconds from there ("1.2 s", "1.25 s", "2 s"). */
export const msText = (ms: number): string =>
  (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')} s`);
/** A rate index as its note value ("1/8D"). */
export const rateText = (index: number): string => EFFECT_RATES[clamp(Math.round(num(index, DEFAULT_RATE)), 0, EFFECT_RATES.length - 1)].id;

/** The window a synced time fits in (SPEC §3.3): 2.5 s at every sample rate up to 104.8 kHz (the line's length above). */
export const WINDOW_SEC = 2.5;

/** The delay time: synced at the tempo (120 BPM before one is known), or free; a synced time over the window halves until it fits. */
export function delayOf(values: ParamValues, tempo: number | null | undefined): { sync: boolean; sec: number; halved: number; label: string } {
  const sync = values.sync !== 'off';
  const bpm = Math.max(1, num(tempo, 120));
  const rate = EFFECT_RATES[clamp(Math.round(num(values.rate, DEFAULT_RATE)), 0, EFFECT_RATES.length - 1)];
  let sec = sync ? (rate.n / rate.d) * (60 / bpm) : num(values.timeMs, 250) / 1000;
  let halved = 0;
  while (sync && sec > WINDOW_SEC) {
    sec /= 2;
    halved += 1;
  }
  return { sync, sec, halved, label: sync ? rate.id : msText(num(values.timeMs, 250)) };
}

/** What the cuts do to each repeat, as the picture draws it: High cut darkens, Low cut thins. */
export function toneOf(lowCut: number, highCut: number): { dark: number; thin: number } {
  const lcF = lowCut <= 20.5 ? 0 : clamp(Math.log(lowCut / 20) / Math.log(100), 0, 1);
  const hcF = highCut >= 19990 ? 0 : clamp(Math.log(20000 / highCut) / Math.log(20), 0, 1);
  return { dark: 1 - 0.35 * hcF, thin: 1 - 0.22 * lcF };
}

export interface Repeat { k: number; t: number; side: -1 | 0 | 1; level: number; size: number }
/**
 * The repeats a picture draws: k = 1 … `max`, each at k × the time, on its side (Ping-pong: left
 * first, then alternating; Stereo: both, side 0), at feedback^(k − 1) times the cuts' darkening,
 * until it falls under −36 dB. Frozen, they hold, all lit.
 */
export function repeats(sec: number, feedback: number, pingPong: boolean, frozen: boolean, tone: { dark: number; thin: number }, max = 12): Repeat[] {
  const out: Repeat[] = [];
  for (let k = 1; k <= max; k++) {
    const level = frozen ? 1 : feedback ** (k - 1) * tone.dark ** (k - 1);
    if (level < 1 / 64) break;
    out.push({ k, t: k * sec, side: pingPong ? (k % 2 ? -1 : 1) : 0, level, size: frozen ? 1 : tone.thin ** (k - 1) });
    if (!frozen && feedback <= 0) break;
  }
  return out;
}

/** The time windows the repeats are drawn on: the smallest that holds them all. */
const WINDOWS = [0.25, 0.5, 1, 2, 4, 8, 16, 30];
/** A small downward triangle: one repeat, the tetrahedron's silhouette. */
const tri = (x: number, y: number, r: number): Point[] => [[x - r * 0.87, y + r * 0.5], [x + r * 0.87, y + r * 0.5], [x, y - r]];

/** What the Relay reads of the values, computed once per render: the time, the switches and the repeats. */
function relayState(values: ParamValues, tempo: number | null | undefined) {
  const d = delayOf(values, tempo);
  const feedback = clamp(num(values.feedback, 35), 0, 95) / 100;
  const pingPong = values.pingPong === 'on';
  const frozen = values.freeze === 'on';
  const mix = num(values.mix, 0);
  const lc = num(values.lowCut, 20);
  const hc = num(values.highCut, 20000);
  const list = repeats(d.sec, feedback, pingPong, frozen, toneOf(lc, hc));
  return { d, feedback, pingPong, frozen, mix, dry: mix <= 0, lc, hc, list };
}
type RelayState = ReturnType<typeof relayState>;

/** The scene for these values, at the screen's width, the tempo, the unit's clock (null: at rest) and its wet readings. */
export function relayScene(values: ParamValues, half: number, tempo: number | null | undefined, t: number | null, wetL: number, wetR: number): SceneItem[] {
  return drawRelay(relayState(values, tempo), half, t, wetL, wetR);
}

function drawRelay({ d, pingPong, frozen, mix, dry, list, feedback }: RelayState, half: number, t: number | null, wetL: number, wetR: number, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const moving = t !== null && !frozen;
  const ink = (i: Ink): Ink => (dry ? 'muted' : i);
  const sy = 0.1;
  const cy = 0.6;
  // The craft as large as the plot's height allows: about half of it.
  const R = 0.27;
  const sep = pingPong ? Math.min(0.62, 0.46 * H) : 0;

  const scene: SceneItem[] = STARS.filter((c) => clearOfRails([c[0] * H, c[1]], H, unit)).map((c) => ({ c: [c[0] * H, c[1]] as const, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  if (pingPong) scene.push({ pts: [[-sep, cy], [sep, cy]], ink: ink('muted'), w: 1, op: 0.6, ...(frozen ? {} : { dash: '2 3' }) });
  const spin = moving ? (t ?? 0) * 0.35 * clamp((0.375 / d.sec) ** 0.2, 0.75, 1.35) : 0;
  const A = solid('tetra', R, 0.4 + spin, { ink: ink('fg'), w: 1.3 }, {}, -sep, cy, 0.42);
  const B = solid('tetra', R, 0.4 + Math.PI / 2 - spin, { ink: ink('accent'), w: 1.2 }, { ink: ink('accent'), w: 1, op: 0.5 }, sep, cy, -0.42);
  // The finish: each tetrahedron a solid, its silhouette filled under its edges.
  scene.push({ pts: hull(A.vertices.map((v) => v.p)), close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
  scene.push({ pts: hull(B.vertices.map((v) => v.p)), close: true, ink: 'none', fill: ink('accent'), fillOp: dry ? 0.07 : 0.12 });
  scene.push(...A.items, ...B.items);
  scene.push({ pts: [[0, sy], [pingPong ? -sep : 0, cy - R * 0.9]], ink: ink('muted'), w: 1, op: 0.6, dash: '2 3' });
  if (pingPong && !dry && wetL + wetR > 0) scene.push({ c: [(sep * (wetR - wetL)) / (wetL + wetR), cy], r: 2.4, fill: 'accent', ink: 'none' });

  // The repeats, out to the box's ends: distance = time.
  const span = Math.max(d.sec, list.length ? list[list.length - 1].t : d.sec);
  const W = WINDOWS.find((w) => w >= span * 1.08) ?? 30;
  // Out to the rails: the ruler never runs over the meter.
  const reach = Math.min(H - 0.08, figureBox(H, unit).right);
  const xOf = (time: number) => 0.1 + ((reach - 0.1) * time) / W;
  const ry = sy + 0.06;
  const gap = (((reach - 0.1) * d.sec) / W) * (pingPong ? 2 : 1);
  const rMax = Math.min(0.09, 0.42 * gap);
  for (const e of list) {
    const x = xOf(e.t);
    if (x > reach + 0.01) continue;
    const r = rMax * e.size;
    for (const side of e.side === 0 ? [-1, 1] : [e.side]) {
      const lit = !dry && e.k <= 2 && (side < 0 ? wetL : wetR) > 0.3;
      scene.push(lit
        ? { pts: tri(side * x, ry + 0.07, r * 1.3), close: true, ink: 'none', fill: 'accent' }
        : { pts: tri(side * x, ry + 0.07, r), close: true, ink: ink('fg'), w: 1.1, op: q3(e.level), fill: ink('fg'), fillOp: 0.3 * q3(e.level) });
    }
  }
  // The ground: a ruler, a tick every eighth of the window on both sides.
  scene.push({ pts: [[-reach, sy], [reach, sy]], ink: 'muted', w: 1, op: 0.55 });
  for (let k = 1; k <= 8; k++) for (const side of [-1, 1]) {
    const x = side * xOf((W * k) / 8);
    scene.push({ pts: [[x, sy], [x, sy - (k % 4 ? 0.025 : 0.05)]], ink: 'muted', w: 1, op: 0.55 });
  }
  scene.push({ c: [0, sy], r: 5, ink: ink('accent'), w: 1, op: 0.5 });
  scene.push({ c: [0, sy], r: 3, fill: ink('accent'), ink: 'none', ...(dry ? { fillOp: 0.6 } : {}) });
  // Dry/wet: the star's six front points, and the meter. The number: Feedback, the primary.
  const lit = Math.round((mix / 100) * 6);
  A.vertices.concat(B.vertices).sort((a, b) => b.z - a.z).slice(0, 6)
    .forEach((v, i) => scene.push(i < lit ? { c: v.p, r: 2.1, fill: 'accent', ink: 'none' } : { c: v.p, r: 2.1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  scene.push(...screenNumeral(String(Math.round(feedback * 100)), H, unit, !dry));
  scene.push(...screenMeter(H, unit, mix / 100, { lit: !dry }));
  return scene;
}

export function delayScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const state = relayState(values, options.context?.tempo);
  const { d, frozen, dry, lc, hc, list } = state;
  const count = list.length;
  const cut = lc > 20.5 || hc < 19990;
  // The unit runs and reports while bypassed too: a bypassed Delay lights nothing and holds still.
  const live = !options.bypassed && options.playing;
  const t = options.bypassed ? null : liveClock(options);
  const wetL = live ? num(options.readings?.[WET_L], 0) : 0;
  const wetR = live ? num(options.readings?.[WET_R], 0) : 0;
  return {
    label: 'Echoes',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: dry ? 'neutral' : 'engaged', stateLabel: frozen ? 'Frozen' : dry ? 'Dry · 0 %' : values.pingPong === 'on' ? 'Ping-pong' : 'Stereo' }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => drawRelay(state, half, t, wetL, wetR, unit),
    readouts: [
      { label: 'Time', value: `${d.label}${d.sync ? ` · ${msText(d.sec * 1000)}` : ''}${d.halved ? ' (halved to fit)' : ''}`, tone: 'accent' },
      {
        label: '',
        value: frozen
          ? 'Held · input closed'
          : `${count} ${count === 1 ? 'echo' : 'echoes'} · Dry/wet ${Math.round(state.mix)} %${cut ? ` · ${lowCutText(lc)} – ${highCutText(hc)}` : ''}`,
      },
    ],
  };
}

export default delayScreen;
