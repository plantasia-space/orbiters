/**
 * The Phaser's screen, Moon phases: a row of moons along the spectrum, low on the left, a picture of
 * what the phaser does at the sweep's phase. Each moon shows how the phased copy meets the dry at its
 * frequency: full where they agree, new (dark) where they cancel: the notches. The moons stay where
 * they are; their phases roll in place as the sweep moves.
 *
 *   axis       one log axis 20 Hz – 20 kHz for the moons, the sun, its path, the notch ticks and the
 *              Low cut. The horizon carries its ticks: 20, 50, 100 (tall), 200, 500, 1 k (tall), 2 k,
 *              5 k, 10 k (tall), 20 k
 *   phases     a moon's light is the real response at its frequency (the power against the dry, capped
 *              at full), waxing or waning by the copy's phase there, 2N·atan(f / fc); at Feedback 0 and
 *              Dry/wet 50 % that is exactly the moon's (1 + cos θ)/2
 *   notches    an accent tick on the horizon under each real dip of the response (below −3 dB): their
 *              count is Notches, and strong negative Feedback moves them where it really dips
 *   Feedback   halos round a moon on a peak, one ring per ~4 dB above 0 dB (up to three); the dial,
 *              bottom right
 *   the sun    the break frequency now, on a fixed dotted arc over the whole axis: Depth (after the
 *              LFO's own) is the solid stretch it travels, Centre the tick in its middle (moving Centre
 *              slides the stretch along the same arc), the LFO it reads (one of the Orbiter's nine) how
 *              it moves there: its Shape and rate. Faster than a picture should move: rings at both ends
 *   Phase      the right side's moons, a smaller row below
 *   Low cut    a dashed line up from the horizon at the cut, the horizon solid to its left; the moons
 *              under it full, small and muted (that band passes dry), no notch ticks there
 *   Dry/wet    the dot numeral, left; at 0 % every moon full and muted · from 95 % the moons
 *              follow the copy's phase alone and the horizon has no notch ticks (Vibe)
 *
 * Drawn for play's landscape box (1.5 to 3:1): the dot numeral on the left, the moons filling the rest
 * of the width (only the spectrum grows with it), each moon a solid (its dark body a faint fill under
 * its lit part), the dial a solid half-disc, the horizon a ruler of the real scale, ticks and notches
 * taller; the lit parts the one accent.
 *
 * Motion comes from the unit's `lfo` reading, read only while the voice plays, up to the screens'
 * ceiling (screenKit `drawnPhase`); above it the picture runs at the ceiling. A new rate is taken up
 * once it rests. At rest the picture holds still.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { drawnPhase, hzText, litPart, liveLfo, rateHzText, ring, sunAt, screenNumeral, screenMeter, figureBox, FIGURE_HALF } from '../../../screenKit';
import { lfoRateName } from '../../../../../sync/lfoClock';
import { connectionLfo, lfoCyclesAt, settledLfo } from '../../../sections';
import { DEFAULT_NOTCHES, NOTCHES } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;


const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const pct = (v: number): string => `${Math.round(v)} %`;

/** Notches' index as its count ("2"). */
export const notchesText = (index: number): string => String(notchCount(index));
const notchCount = (index: unknown): number => NOTCHES[clamp(Math.round(num(index, DEFAULT_NOTCHES)), 0, NOTCHES.length - 1)];

//---------------------------------- the phaser, as the spec computes it (§3) -------------------

/** The level law on the chain's input (SPEC §3.4) for N stages, as `ps_phaser.lib`'s `comp`. */
const LAW_UP = [0.4, 0.34, 0.3, 0.3];
const LAW_DOWN = [0.33, 0.38, 0.38, 0.38];
const comp = (g: number, N: number): number => {
  const n = clamp(Math.round(N / 2) - 1, 0, 3);
  return g >= 0 ? (1 - g) ** LAW_UP[n] : (1 - g * g) ** LAW_DOWN[n];
};

/** The phase the stages put on the copy at f, radians of lag: 2N·atan(f / fc) (the feedback only colours it). */
export const phaseAt = (f: number, fc: number, N: number): number => 2 * N * Math.atan(f / fc);

/**
 * |out / in| at f, dB: `dry` plus `wet` times the fed-back chain, A / (1 − g·A), A = e^(−j·2N·atan(f / fc)),
 * with the level law. Under an active Low cut `lc`, 0 dB (that band passes dry).
 */
export function respDb(f: number, fc: number, N: number, g: number, dry: number, wet: number, lc = 20): number {
  if (lc > 20.5 && f < lc) return 0;
  const th = -phaseAt(f, fc, N);
  const ar = Math.cos(th);
  const ai = Math.sin(th);
  const dr = 1 - g * ar;
  const di = -g * ai;
  const d2 = dr * dr + di * di;
  const yr = (ar * dr + ai * di) / d2;
  const yi = (ai * dr - ar * di) / d2;
  const k = comp(g, N);
  return 20 * Math.log10(Math.max(1e-4, Math.hypot(dry + wet * k * yr, wet * k * yi)));
}

export interface PhaserState {
  sync: boolean;
  /** The rate as the picture shows it (taken up on release), Hz, and its name. */
  hz: number; label: string;
  /** Drawn slower than it sounds (above the screens' ceiling). */
  fast: boolean;
  depth: number; phase: number; N: number; centre: number; fb: number; lc: number; lcOn: boolean;
  /** Dry/wet, 0 … 1. */
  mix: number; dry: boolean;
  /** The sweep's phase, and the break frequency there per side, Hz. */
  ph: number; fcL: number; fcR: number;
  /** The break frequency's two ends, Hz. */
  cMin: number; cMax: number;
  /** The response at f with the break frequency at fc, dB. */
  resp: (f: number, fc: number) => number;
}

/** The break frequency's hold in the `.dsp` (`gOf`): 10 Hz … 0.45·SR. */
const holdFc = (f: number, sampleRate: number): number => clamp(f, 10, 0.45 * sampleRate);

/**
 * What the picture reads (SPEC §3): the knobs and the LFO the module reads (the context's bank), at
 * the sweep's phase `ph`, with the rate `hz` (and on the tempo its note value) as shown. The LFO off:
 * the notches stand at Centre.
 */
export function phaserState(values: ParamValues, context: PanelContext = {}, ph = REST, fast = false, hzShown?: number, beatsShown?: number): PhaserState {
  const lfo = connectionLfo(values, context, 'lfo');
  const sync = lfo.values.rateIn === 'beats';
  const hz = hzShown ?? lfo.hz;
  const on = values.lfoOn === 'off' ? 0 : 1;
  const depth = clamp(num(values.depth, 50), 0, 100) / 100;
  // How far it travels: the module's Depth after the LFO's own.
  const travel = on * depth * lfo.values.depth;
  const drawn = { ...lfo, hz };
  // The stages: two a notch.
  const N = 2 * notchCount(values.notches);
  const centre = clamp(num(values.centre, 700), 100, 4000);
  const fb = clamp(num(values.feedback, 40), -95, 95) / 100;
  const lc = num(values.lowCut, 20);
  const mix = clamp(num(values.mix, 0), 0, 100) / 100;
  const phase = num(values.phase, 90) / 360;
  const sr = num(context.sampleRate, 48000);
  const fcAt = (q: number): number => holdFc(centre * 2 ** (3 * on * depth * lfoCyclesAt(drawn, q, context)), sr);
  return {
    sync, hz, label: sync ? lfoRateName(beatsShown ?? lfo.values.beats) : rateHzText(hz), fast,
    depth: travel, phase, N, centre, fb, lc, lcOn: lc > 20.5, mix, dry: mix <= 0,
    ph, fcL: fcAt(ph), fcR: fcAt(ph + phase), cMin: holdFc(centre * 2 ** (-3 * travel), sr), cMax: holdFc(centre * 2 ** (3 * travel), sr),
    resp: (f, fc) => respDb(f, fc, N, fb, 1 - mix, mix, lc),
  };
}

/** Dry · 0 % · Vibe (Dry/wet ≥ 95 %) · Hollow (Feedback < 0) · Ringing (≥ +60 %) · Throb (≥ 2 Hz) · Swirl. */
export const stateLabelOf = (s: PhaserState): string =>
  (s.dry ? 'Dry · 0 %' : s.mix >= 0.95 ? 'Vibe' : s.fb < -0.05 ? 'Hollow' : s.fb >= 0.6 ? 'Ringing' : s.hz >= 2 ? 'Throb' : 'Swirl');

/** Feedback (the number's unit), then the sweep's range, its real rate when drawn slower, or the band kept dry. */
export function readoutsOf(s: PhaserState): ModulePanelScreen['readouts'] {
  return [
    { label: 'Feedback', value: pct(s.fb * 100), tone: 'accent' },
    s.lcOn
      ? { label: 'Dry under', value: hzText(s.lc) }
      : { label: s.fast ? `Rate ${s.label}` : 'Sweep', value: `${hzText(s.cMin)}–${hzText(s.cMax)}` },
  ];
}

//---------------------------------- the picture ------------------------------------------------

const AX0 = 20;
const AX1 = 20000;
const MOONS = 9;
const AXIS_TICKS: readonly (readonly [number, number])[] = [[20, 1], [50, 1], [100, 2], [200, 1], [500, 1], [1000, 2], [2000, 1], [5000, 1], [10000, 2], [20000, 1]];
/** Points the response is searched on for its dips. */
const GRID = 160;

/** Moon phases for these values at the screen's half-width `half`. */
export function moonsScene(s: PhaserState, half: number, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.dry ? 'muted' : i);
  // The spectrum centred on the box, ±0.7 plot heights, between the rails in a narrow box.
  const x1 = Math.min(FIGURE_HALF, figureBox(H, unit).right);
  const x0 = -x1;
  const yRow = 0.64;
  const yR = 0.47;
  const yHz = 0.34;
  const yArc = 0.76;
  const R = Math.min(0.095, ((x1 - x0) / MOONS) * 0.4);
  const uF = (f: number): number => clamp(Math.log(f / AX0) / Math.log(AX1 / AX0), 0, 1);
  const xF = (f: number): number => x0 + (x1 - x0) * uF(f);
  const arcY = (f: number): number => yArc + 0.12 * Math.sin(Math.PI * uF(f));
  const under = (f: number): boolean => s.lcOn && f < s.lc;
  const arc = (fa: number, fb: number, n = 14): Point[] =>
    Array.from({ length: n }, (_, j) => {
      const f = fa * (fb / fa) ** (j / (n - 1));
      return [xF(f), arcY(f)] as const;
    });
  const scene: SceneItem[] = [];
  // The sky: the fixed arc, Depth the solid stretch on it, Centre its tick, the sun now (drawn slower
  // than it sounds: rings at both ends of its travel).
  scene.push({ pts: arc(AX0, AX1, 16), curve: true, ink: 'muted', w: 1, op: 0.6, dash: '1 2' });
  if (!s.dry && s.depth > 0) scene.push({ pts: arc(clamp(s.cMin, AX0, AX1), clamp(s.cMax, AX0, AX1)), curve: true, ink: 'muted', w: 1, op: 0.6 });
  if (!s.dry) scene.push({ pts: [[xF(s.centre), arcY(s.centre) - 0.025], [xF(s.centre), arcY(s.centre) + 0.025]], ink: 'muted', w: 1, op: 0.6 });
  if (!s.dry && s.fast && s.depth > 0) {
    for (const fc of [s.cMin, s.cMax]) scene.push({ pts: ring(xF(fc), arcY(fc), 0.04, 12), close: true, curve: true, ink: 'accent', w: 1, op: 0.6 });
  }
  const fSun = s.dry ? s.centre : s.fcL;
  scene.push(...sunAt(xF(fSun), arcY(fSun), ink('accent')));
  // The horizon with its frequency ticks (one stroke), the notch ticks, the Low cut.
  const axis: Point[] = [[xF(AX0), yHz]];
  for (const [f, t] of AXIS_TICKS) axis.push([xF(f), yHz], [xF(f), yHz - 0.03 * t], [xF(f), yHz]);
  scene.push({ pts: axis, ink: 'muted', w: 1, op: 0.6 });
  if (!s.dry && s.mix < 0.95) {
    const fg = Array.from({ length: GRID }, (_, j) => AX0 * (AX1 / AX0) ** (j / (GRID - 1)));
    const db = fg.map((f) => s.resp(f, s.fcL));
    for (let j = 1; j < GRID - 1; j++) {
      if (db[j] < -3 && db[j] <= db[j - 1] && db[j] < db[j + 1] && !under(fg[j])) {
        scene.push({ pts: [[xF(fg[j]), yHz - 0.04], [xF(fg[j]), yHz + 0.04]], ink: 'accent', w: 1.6 });
      }
    }
  }
  if (s.lcOn) {
    scene.push(
      { pts: [[xF(AX0), yHz], [xF(s.lc), yHz]], ink: ink('fg'), w: 1.6 },
      { pts: [[xF(s.lc), yHz], [xF(s.lc), 0.76]], ink: ink('fg'), w: 1, op: 0.6, dash: '2 3' },
    );
  }
  // A moon's light: the power there (capped at full), waxing or waning by the copy's phase; from 95 %
  // the phase alone (Vibe).
  const thOf = (f: number, fc: number): number => {
    const th = phaseAt(f, fc, s.N);
    if (s.mix >= 0.95) return th;
    const L = Math.min(1, 10 ** (s.resp(f, fc) / 10));
    return (Math.sin(th) >= 0 ? 1 : -1) * Math.acos(clamp(2 * L - 1, -1, 1));
  };
  for (let i = 0; i < MOONS; i++) {
    const u = (i + 0.5) / MOONS;
    const f = AX0 * (AX1 / AX0) ** u;
    const x = x0 + (x1 - x0) * u;
    const still = s.dry || under(f);
    const th = still ? 0 : thOf(f, s.fcL);
    const thR = still ? 0 : thOf(f, s.fcR);
    const r = still ? R * 0.75 : R;
    const peak = still ? 0 : s.resp(f, s.fcL);
    scene.push({ pts: ring(x, yRow, r, 14), close: true, curve: true, ink: still ? 'muted' : 'fg', w: still ? 1 : 1.1, op: still ? 0.6 : 0.8, ...(still ? {} : { fill: 'fg', fillOp: 0.07 }) });
    const lit = litPart(x, yRow, r, th);
    if (lit) scene.push({ pts: lit, close: true, curve: true, ink: 'none', fill: still ? 'fg' : 'accent', fillOp: still ? 0.45 : 0.85 });
    for (let h = 1; h <= 3 && peak > 4 * h - 3; h++) scene.push({ pts: ring(x, yRow, r * (1 + 0.3 * h), 14), close: true, curve: true, ink: 'accent', w: 1, op: 0.6 });
    // The right side's moon, small, below.
    if (s.phase > 0.01 || still) {
      const rr = r * 0.45;
      const litR = litPart(x, yR, rr, thR);
      scene.push({ pts: ring(x, yR, rr, 10), close: true, curve: true, ink: 'muted', w: 1, op: 0.6 });
      if (litR) scene.push({ pts: litR, close: true, curve: true, ink: 'none', fill: 'fg', fillOp: 0.45 });
    }
  }
  // The number: Feedback, the primary (−95 … +95 %). The meter: Dry/wet.
  scene.push(...screenNumeral(String(Math.round(s.fb * 100)), H, unit, !s.dry));
  scene.push(...screenMeter(H, unit, s.mix, { lit: !s.dry }));
  return scene;
}

/** The phase a still picture rests on. */
const REST = 0.2;

export function phaserScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const moving = !options.bypassed && !!options.playing;
  // The rate as the picture shows it: a new one taken up once it rests.
  const lfo = connectionLfo(values, context, 'lfo');
  const { hz, beats } = settledLfo(options.context, lfo, context, moving);
  const { ph, fast } = drawnPhase(options.context, hz, moving ? liveLfo(options) : null);
  const s = phaserState(values, context, ph ?? REST, fast, hz, beats);
  return {
    label: 'Sweep',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.dry ? 'neutral' : 'engaged', stateLabel: stateLabelOf(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => moonsScene(s, half, unit),
    readouts: readoutsOf(s),
  };
}

export default phaserScreen;
