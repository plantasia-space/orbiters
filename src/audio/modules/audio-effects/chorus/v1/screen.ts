/**
 * The Chorus's screen, Unison: a chorus is one sound sung by a few voices, each a little out of
 * tune, so the picture is the sound's own wave. It comes in on the left as one line and splits into
 * the voices, which drift apart as they go: a braid. A picture of the parameters, not the DSP, drawn
 * for play's landscape box (1.5 to 3:1): the braid about half the plot's height, the ribbon between
 * its outer voices a faint solid, the accent on the middle voice, and under it a ruler ticked every
 * quarter of a wave cycle.
 *
 *   Mode      two voices (Classic) or three (Ensemble, the middle one in the accent)
 *   the LFO   one of the Orbiter's nine: its rate is how fast the wave flows along the braid, one way
 *             (compressed above 2 Hz, capped); its Depth (with the module's) how far the voices drift
 *   Depth     how far the voices drift apart after the split: 0 % (or the LFO off) = they stay one line
 *   Width     how far apart they stand, up and down: 0 % = one line, a mono chorus
 *   Feedback  a faint dotted copy over the braid, stronger and higher with more Feedback
 *   Low cut   the line stays single up to a bar (the bass stays dry) and splits after it
 *   Dry/wet   the meter top left: the dot numeral and a dial from dry to wet; 0 % mutes the picture
 *
 * Motion comes from the unit's `clock` reading, which the host reads only while the voice plays: the
 * wave flows then (about 9 times a second) and rests otherwise.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { STARS, hzText, liveClock, screenNumeral, screenMeter } from '../../../screenKit';
import { lfoRateName } from '../../../../../sync/lfoClock';
import { connectionLfo } from '../../../sections';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const TAU = 2 * Math.PI;
const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
/** Opacities in quarters, so a slow change redraws in few steps. */
const q4 = (v: number): number => Math.round(clamp(v, 0, 1) * 4) / 4;

/** A sway's rate: `0.80 Hz` under 1, `2.5 Hz`, `12 Hz`. */
export const rateHzText = (v: number): string => `${v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v)} Hz`;
/** The sway's speed: the LFO the Chorus reads (its rate in Hz, or a note value or bars of the tempo). */
export function rateOf(values: ParamValues, context: PanelContext = {}): { sync: boolean; hz: number; label: string } {
  const lfo = connectionLfo(values, context, 'lfo');
  const sync = lfo.values.rateIn === 'beats';
  return { sync, hz: lfo.hz, label: sync ? lfoRateName(lfo.values.beats) : rateHzText(lfo.hz) };
}

/** A swaying delay's pitch swing, in cents: 2π · rate · swing (SPEC §3.1). */
export const centsOf = (hz: number, swingMs: number): number => 1200 * Math.log2(1 + (TAU * hz * swingMs) / 1000);

/** The picture's flow speed: the real rate up to 2 Hz, compressed above (the clock comes ~9 times a second). */
export const visHz = (hz: number): number => (hz <= 2 ? hz : 2 + Math.log2(hz / 2) * 0.6);

/** What every Chorus picture reads from the values. */
export function chorusState(values: ParamValues, context: PanelContext = {}) {
  const ensemble = values.mode === 'ensemble';
  const rate = rateOf(values, context);
  // The drift heard: the module's Depth after the LFO's own, nothing with the LFO off.
  const lfoDepth = values.lfoOn === 'off' ? 0 : connectionLfo(values, context, 'lfo').values.depth;
  const knob = clamp(num(values.depth, 50), 0, 100) / 100;
  const depth = knob * lfoDepth;
  const mix = clamp(num(values.mix, 0), 0, 100);
  const swingMs = (ensemble ? 2 : 3) * depth;
  return {
    ensemble,
    rate,
    depth,
    knob,
    feedback: clamp(num(values.feedback, 0), 0, 50) / 100,
    width: clamp(num(values.width, 100), 0, 100) / 100,
    lowCut: num(values.lowCut, 20),
    mix,
    dry: mix <= 0,
    swingMs,
    cents: centsOf(rate.hz, swingMs),
  };
}
type ChorusState = ReturnType<typeof chorusState>;

/** The left rail: Depth, the primary, on the number; Dry/wet on the meter, from dry to wet. */
function railParts(depth: number, mix: number, half: number, unit: number | undefined): SceneItem[] {
  return [...screenNumeral(String(Math.round(depth * 100)), half, unit, mix > 0), ...screenMeter(half, unit, clamp(mix / 100, 0, 1), { lit: mix > 0 })];
}

/** The Unison picture at a screen half-width and clock (null at rest: a still picture). */
export function unisonScene(s: ChorusState, half: number, t: number | null, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.dry ? 'muted' : i);
  // The braid fills the plot's height, centred on the box.
  const cy = 0.5;
  const A = 0.2;
  const x0 = -0.62 * H;
  const x1 = 0.62 * H;
  const span = x1 - x0;
  const scene: SceneItem[] = STARS.filter(([x]) => x > -0.2).map(([x, y]) => ({ c: [x * H, y], r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  // The split: right after the sound at Off, a third of the way along at 1 kHz.
  const cut = s.lowCut <= 20.5 ? 0 : clamp(Math.log(s.lowCut / 20) / Math.log(50), 0, 1);
  const xc = x0 + span * (0.06 + 0.3 * cut);
  // The wave flows one way at the rate (capped at half a cycle a second); at rest it stands still.
  const flow = t !== null ? TAU * Math.min(0.5, 0.25 * visHz(s.rate.hz)) * t : 0;
  const k = (TAU * 2.25) / span;
  const at = (x: number, o: number, dy: number, amp: number): Point => {
    const env = Math.min(1, (x - x0) / (0.1 * span));
    const d = Math.max(0, x - xc);
    const grow = Math.min(1, d / (0.25 * span));
    return [x, cy + dy * grow + amp * env * Math.sin(k * (x - x0) - flow + o * 0.22 * s.depth * k * d)];
  };
  const line = (from: number, to: number, o: number, dy: number, amp: number): Point[] => {
    const n = Math.max(2, Math.round((40 * (to - from)) / span));
    return Array.from({ length: n + 1 }, (_, j) => at(from + ((to - from) * j) / n, o, dy, amp));
  };
  // The finish: the ribbon between the outer voices a faint solid (and the ruler under the braid).
  const upper = line(xc, x1, -1, -0.06 * s.width, A);
  const lower = line(xc, x1, 1, 0.06 * s.width, A);
  scene.push({ pts: [...upper, ...lower.slice().reverse()], curve: true, close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
  for (let i = 0; i <= 9; i++) {
    const x = x0 + (span * i) / 9;
    scene.push({ pts: [[x, 0.1], [x, i % 4 === 0 ? 0.17 : 0.14]], ink: 'muted', w: 1.4, op: 0.6 });
  }
  if (s.feedback > 0) {
    scene.push({ pts: line(xc, x1, 0, 0.12 + (0.08 * s.feedback) / 0.5, A * 0.7), curve: true, ink: ink('accent'), w: 1, op: Math.max(0.3, q4(s.feedback / 0.5)), dash: '1 2' });
  }
  (s.ensemble ? [-1, 0, 1] : [-1, 1]).forEach((o, i) => {
    scene.push({ pts: line(xc, x1, o, 0.06 * s.width * o, A), curve: true, ink: ink(i === 1 ? 'accent' : 'fg'), w: 1.4, op: 0.9 });
  });
  // The sound, one line until the split.
  scene.push({ pts: line(x0, xc, 0, 0, A), curve: true, ink: ink('fg'), w: 1.8 });
  if (cut > 0) {
    const yb = at(xc, 0, 0, A)[1];
    scene.push({ pts: [[xc, yb - 0.08], [xc, yb + 0.08]], ink: ink('fg'), w: 1.6 });
  }
  scene.push({ c: [x0, cy], r: 3, fill: ink('accent'), ink: 'none' });
  scene.push(...railParts(s.knob, s.mix, H, unit));
  return scene;
}

export function chorusScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const s = chorusState(values, options.context);
  const t = options.bypassed ? null : liveClock(options);
  const detail = `${s.ensemble ? '3 voices' : '2 voices'} · ±${Math.round(s.cents)} cents`
    + `${s.feedback > 0 ? ` · Feedback ${Math.round(s.feedback * 100)} %` : ''}${s.lowCut > 20.5 ? ` · Low cut ${hzText(s.lowCut)}` : ''}`;
  return {
    label: 'Voices',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.dry ? 'neutral' : 'engaged', stateLabel: s.dry ? 'Dry · 0 %' : s.ensemble ? 'Ensemble' : 'Classic' }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => unisonScene(s, half, t, unit),
    readouts: [
      { label: 'Rate', value: s.rate.label + (s.rate.sync ? ` · ${rateHzText(s.rate.hz)}` : ''), tone: 'accent' },
      { label: '', value: detail },
    ],
  };
}

export default chorusScreen;
