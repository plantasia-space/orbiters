/**
 * The Auto-panner's screen, Flight: a wire across the top, the sound an accent dot on it where it is
 * now; under it the dot's path scrolls down like a pen on a moving roll, 4 s of time. A picture of
 * the parameters and of the unit's own phase (the `lfo` reading), drawn for play's landscape box
 * (1.5 to 3:1): the roll a solid (a faint fill under its frame), the newer half of the path filled
 * to the centre line in the accent, the frequency bar under it ruled at 100 Hz, 1 kHz and 10 kHz.
 *
 *   position   the dot on the wire (the pan law of SPEC §3 and the LFO it reads, at the unit's phase)
 *   Amount     the wire's lit span, the trace's width, and the dot numeral left of the roll (0 %: muted)
 *   the LFO    one of the Orbiter's nine: its Shape at its Depth is the trace's form (a triangle
 *              zigzags evenly, a sine glides, a square is flat runs joined by jumps), its rate how many
 *              trips the 4 s trace holds (taken up only once it rests); on the tempo, a tick at the
 *              trace's left edge for every beat (up to 16): the jumps land on them
 *   Low cut    a frequency bar under the trace, 20 Hz … 20 kHz: up to the cut solid and still (centred),
 *              above it in the accent with arrows (moving); a still line down the trace's middle and
 *              a ring on the wire's centre, bigger as the cut rises: the bass at home; the meter
 *   the bird   lives on the wire by itself (screenKit `birdLife`, on the panel's time): not a meter
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { lfoRateBeats, lfoRateName } from '../../../../../sync/lfoClock';
import { connectionLfo, lfoCyclesAt, settledLfo } from '../../../sections';
import { STARS, bird, birdLife, hzText, liveLfo, onBeats, panelTime, rateHzText, secondsText, screenMeter, screenNumeral, clearOfRails } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

const pct = (v: number): string => `${Math.round(v)} %`;

//---------------------------------- the pan law, as the .dsp computes it ----------------------

/** Constant-power gains at position `p` (−1 hard left … +1 hard right): both 1 in the centre, √2 and 0 at a hard side. */
export const gains = (p: number): { L: number; R: number } =>
  ({ L: Math.SQRT2 * Math.sin((Math.PI / 4) * (1 - p)), R: Math.SQRT2 * Math.sin((Math.PI / 4) * (1 + p)) });

/** Where a still picture rests: a little off the cycle's start. */
const REST = 0.12;

export interface PanState {
  sync: boolean; amount: number; shape: number; lc: number; still: boolean;
  /** The rate as the picture shows it (taken up on release), Hz, and its cycle in beats (on the tempo). */
  hz: number; cycleBeats: number; label: string;
  /** The unit's phase, and the sound's position there (−1 … 1). */
  ph: number; pos: number;
  /** The position at any phase. */
  at: (q: number) => number;
}

/**
 * What the picture reads: the knobs and the LFO the module reads (the context's bank), at the unit's
 * phase `ph`. While `playing`, a new rate is taken up on release (sections `settledLfo`, remembered
 * per `owner`). Amount reads 0 with the LFO's connection off.
 */
export function panState(values: ParamValues, context: PanelContext = {}, ph = REST, playing = false, owner?: object): PanState {
  const lfo = connectionLfo(values, context, 'lfo');
  const { sync, hz, beats } = settledLfo(owner, lfo, context, playing);
  const cycleBeats = sync ? lfoRateBeats(beats, context.meter ? context.meter.n / context.meter.d : 4) : 0;
  const amount = values.lfoOn === 'off' ? 0 : clamp(num(values.amount, 0), 0, 100) / 100;
  const drawn = { ...lfo, hz };
  const at = (q: number): number => amount * lfoCyclesAt(drawn, q, context);
  return {
    sync, amount, shape: lfo.values.shape, lc: num(values.lowCut, 20), still: amount <= 0 || lfo.values.depth <= 0,
    hz, cycleBeats, label: sync ? lfoRateName(beats) : rateHzText(hz),
    ph, pos: at(ph), at,
  };
}

/**
 * How it travels, by the LFO's Shape: Glide (sine), Sweep (triangle and the ramps), Chop (square),
 * Scatter (random), Swing between a ramp and the square; or Still · 0 %.
 */
export const stateWord = (s: PanState): string => {
  if (s.still) return 'Still · 0 %';
  const stop = s.shape * 5;
  if (stop < 0.5) return 'Glide';
  if (stop > 4.5) return 'Scatter';
  if (Math.abs(stop - 3) < 0.5) return 'Chop';
  return Math.abs(stop - Math.round(stop)) < 0.25 ? 'Sweep' : 'Swing';
};

export function readoutsOf(s: PanState): ModulePanelScreen['readouts'] {
  const bass = s.lc > 20.5 ? ` · bass centred < ${hzText(s.lc)}` : '';
  return [
    { label: 'Rate', value: `${s.label} · ${secondsText(1 / s.hz)}`, tone: 'accent' },
    { label: '', value: `${s.still ? 'Centred' : `Travel ${pct(s.amount * 100)}`}${bass}` },
  ];
}

//---------------------------------- the picture ------------------------------------------------

/** Points down the trace. */
const TRACE = 240;

/** Flight at the screen's half-width `half`; `t` the panel's time while sound plays (null: the bird rests). */
export function flightScene(s: PanState, half: number, t: number | null, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.still ? 'muted' : i);
  // Centred on the box; the roll grows with the width.
  const X = 0.5 * H;
  const x0 = 0;
  const ry = 0.8;
  const top = 0.73;
  const bot = 0.13;
  const win = clamp(4 * s.hz, 0.25, 16);
  const lcF = s.lc <= 20.5 ? 0 : clamp(Math.log(s.lc / 20) / Math.log(50), 0, 1);
  const scene: SceneItem[] = STARS.filter((c) => c[1] > 0.94 && clearOfRails([c[0] * H, c[1]], H, unit)).map((c) => ({ c: [c[0] * H, c[1]] as const, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  // The wire, its ends, and the span Amount opens.
  scene.push({ pts: [[x0 - X, ry], [x0 + X, ry]], ink: 'muted', w: 1, op: 0.5 });
  for (const sd of [-1, 1]) scene.push({ pts: [[x0 + sd * X, ry - 0.03], [x0 + sd * X, ry + 0.03]], ink: 'muted', w: 1.2, op: 0.7 });
  if (!s.still) scene.push({ pts: [[x0 - s.amount * X, ry], [x0 + s.amount * X, ry]], ink: 'accent', w: 1.6, op: 0.55 });
  // The roll: a solid under the trace, its frame the wire above and the frequency bar below.
  scene.push({ pts: [[x0 - X, top], [x0 + X, top], [x0 + X, bot], [x0 - X, bot]], close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
  // The centre guide, and the Low cut's still line down it.
  scene.push({ pts: [[x0, top], [x0, bot]], ink: 'muted', w: 1, op: 0.4, dash: '2 3' });
  if (lcF > 0) scene.push({ pts: [[x0, top], [x0, bot]], ink: ink('fg'), w: 1.4 });
  // The Low cut's frequency bar, 20 Hz … 20 kHz: still up to the cut, moving above it.
  const fy = 0.05;
  const fx = (f: number): number => x0 - X + (2 * X * Math.log(f / 20)) / Math.log(1000);
  const cx = fx(Math.max(20, s.lc));
  for (const f of [100, 1000, 10000]) scene.push({ pts: [[fx(f), fy - 0.015], [fx(f), fy + 0.015]], ink: 'muted', w: 1, op: 0.5 });
  if (lcF > 0) scene.push({ pts: [[x0 - X, fy], [cx, fy]], ink: ink('fg'), w: 1.4 }, { pts: [[cx, fy - 0.035], [cx, fy + 0.035]], ink: ink('fg'), w: 1.4 });
  scene.push({ pts: [[cx + (lcF > 0 ? 0.03 : 0), fy], [x0 + X, fy]], ink: ink('accent'), w: 1.4 });
  const mid = (cx + x0 + X) / 2;
  const ah = 0.025;
  for (const d of [-1, 1]) {
    scene.push({ pts: [[mid + d * 0.05 - d * ah, fy + ah * 0.8], [mid + d * 0.05, fy], [mid + d * 0.05 - d * ah, fy - ah * 0.8]], ink: ink('accent'), w: 1.4 });
  }
  // The trace: newest at the top, under the wire; the newer half in the accent.
  const pts: Point[] = [];
  for (let k = 0; k < TRACE; k++) {
    const q = s.ph - (win * k) / (TRACE - 1);
    pts.push([x0 + (s.still ? 0 : s.at(q)) * X, top - ((top - bot) * k) / (TRACE - 1)]);
  }
  const halfway = Math.floor(TRACE / 2);
  // The newer half filled to the centre line: how far the sound has travelled.
  if (!s.still) {
    const newer = pts.slice(0, halfway + 1);
    scene.push({ pts: [...newer, [x0, newer[newer.length - 1][1]], [x0, newer[0][1]]], close: true, ink: 'none', fill: 'accent', fillOp: 0.12 });
  }
  scene.push({ pts: pts.slice(0, halfway + 1), ink: ink('accent'), w: 1.4 }, { pts: pts.slice(halfway), ink: ink('fg'), w: 1.1, op: 0.55 });
  // A tick per beat (synced) at the trace's left edge, so the jumps can be seen landing on them: only
  // where every cycle starts on a beat (screenKit `onBeats`), the only case a phase can place them.
  if (s.sync && onBeats(s.cycleBeats)) {
    const beats = win * s.cycleBeats;
    const first = (((s.ph * s.cycleBeats) % 1) + 1) % 1;
    if (beats <= 16) {
      for (let b = 0; b <= beats; b++) {
        const k = (first + b) / beats;
        if (k > 1) break;
        const y = top - (top - bot) * k;
        scene.push({ pts: [[x0 - X - 0.06, y], [x0 - X, y]], ink: 'muted', w: 1.2, op: 0.7 });
      }
    }
  }
  // The bass at home (Low cut on): a still ring on the wire's centre, bigger as the cut rises.
  if (lcF > 0) scene.push({ c: [x0, ry], r: 3 + 4 * lcF, ink: ink('fg'), w: 1.4 });
  // The sound, on the wire.
  scene.push({ c: [x0 + (s.still ? 0 : s.pos) * X, ry], r: 3.5, fill: ink('accent'), ink: 'none' });
  // The bird, living on the wire by itself.
  const b = birdLife(t ?? 0, t !== null && !s.still, 1);
  scene.push(...bird(x0 + b.x * X * 0.9, ry + 0.012 + b.lift * 0.09, 0.11, b.dir, b.flap, ink('fg')));
  // Amount, the dot numeral left of the roll: lit cells only, faint at 0 %, growing with the plot and
  // never into the roll or the beat ticks (a digit is four cells wide).
  const text = String(Math.round(s.amount * 100));
  scene.push(...screenNumeral(text, H, unit, !s.still));
  // The meter: the Low cut, from 20 Hz (off) to 1 kHz (it has no Dry/wet).
  scene.push(...screenMeter(H, unit, lcF, { lit: lcF > 0 }));
  return scene;
}

export function autoPannerScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const moving = !options.bypassed && !!options.playing;
  const t = moving ? panelTime() : null;
  const s = panState(values, options.context, (moving ? liveLfo(options) : null) ?? REST, moving, options.context);
  return {
    label: 'Position',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.still ? 'neutral' : 'engaged', stateLabel: stateWord(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => flightScene(s, half, t, unit),
    readouts: readoutsOf(s),
  };
}

export default autoPannerScreen;
