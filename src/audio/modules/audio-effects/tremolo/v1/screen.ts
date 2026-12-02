/**
 * The Tremolo's screen, Conversation: two plants of fixed height, their heads level on one axis, and
 * between them the pulse the two sides send each other. A picture of the parameters and of the unit's
 * own phase (the `lfo` reading), drawn for play's landscape box (1.5 to 3:1): the heads and bands as
 * large as the plot's height allows, each head a solid disc and each band a solid (a faint fill under
 * its edges, the left in the accent), the heads' glow the one lit part. Only the bands grow with the
 * width (the same time scale, so a wider box shows more of it).
 *
 *   level      each head's glow: that side's level now; the outer dashed ring the input's level, the
 *              inner one the trough (1 − Depth). Only the heads breathe.
 *   bands      each side's level over the last half second, as wide as the level, from its head to
 *              the middle: the LFO it reads (one of the Orbiter's nine) draws the band's form (its
 *              Shape at its Depth) and how many pulses it holds (its rate: ½ … 6); Depth how far it
 *              narrows
 *   Spread     the gap where the bands would meet (the right head answers later: the delay on the
 *              bands' own time scale), and two hands over it: one line at 0°, a right angle at 90°
 *   Beats      an LFO on the tempo: a tick under each band for every beat in it (up to 12)
 *   Depth      the dot numeral bottom left (0 %: faint)
 *   stems      steady, a leaf each: the set, nothing mapped
 *
 * Calm: the heads pulse at the true rate up to 1.2 Hz and at 1.2 Hz above it (a tremolo runs at 4 Hz
 * often, faster than a panel can draw); the true rate is in the readout and in the bands. A new rate
 * is taken up once it rests. Nothing moves at rest or with the LFO off.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { lfoRateBeats, lfoRateName } from '../../../../../sync/lfoClock';
import { connectionLfo, lfoCyclesAt, settledLfo } from '../../../sections';
import { STARS, dbText, hull, liveLfo, onBeats, panelTime, rateHzText, ring, FIGURE_HALF, figureBox, screenMeter, screenNumeral, clearOfRails } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** Spread ("30°"). */
export const degText = (v: number): string => `${Math.round(v)}°`;
const msText = (s: number): string => (s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(s < 10 ? 1 : 0)} s`);

/** The fastest a head pulses, Hz. */
const VIS_HZ = 1.2;
/** Where a still picture rests: just past the cycle's start, open on the left. */
const REST = 0.62;

export interface TremState {
  /** The dip heard (Depth × Dry/wet, nothing with the LFO off), and the Depth knob itself (the numeral). */
  sync: boolean; depth: number; knob: number; shape: number; still: boolean;
  /** The rate as the picture shows it (taken up on release), Hz, and its cycle in beats (on the tempo). */
  hz: number; cycleBeats: number; label: string;
  /** Spread, degrees and cycles. */
  spreadDeg: number; spread: number;
  /** The phase the picture draws, and each side's gain there. */
  ph: number; gL: number; gR: number;
  /** A side's gain at phase `q` (the right trails by Spread), as the .dsp computes it. */
  gAt: (q: number, right?: boolean) => number;
}

/**
 * What the picture reads: the knobs and the LFO the module reads (the context's bank), at phase `ph`.
 * While `playing`, a new rate is taken up on release (sections `settledLfo`, remembered per `owner`).
 */
export function tremState(values: ParamValues, context: PanelContext = {}, ph = REST, playing = false, owner?: object): TremState {
  const lfo = connectionLfo(values, context, 'lfo');
  const { sync, hz, beats } = settledLfo(owner, lfo, context, playing);
  const cycleBeats = sync ? lfoRateBeats(beats, context.meter ? context.meter.n / context.meter.d : 4) : 0;
  const on = values.lfoOn !== 'off';
  // What the ear hears dip: Depth scaled by Dry/wet (the trough is 1 − Depth·Dry/wet).
  const depth = on ? (clamp(num(values.depth, 0), 0, 100) / 100) * (clamp(num(values.mix, 100), 0, 100) / 100) : 0;
  const knob = clamp(num(values.depth, 0), 0, 100) / 100;
  const spreadDeg = clamp(num(values.spread, 0), 0, 90);
  const spread = spreadDeg / 360;
  const drawn = { ...lfo, hz };
  const still = depth <= 0 || lfo.values.depth <= 0;
  const gAt = (q: number, right = false): number => (still ? 1 : 1 - (depth * (1 + lfoCyclesAt(drawn, q - (right ? spread : 0), context))) / 2);
  return {
    sync, depth, knob, shape: lfo.values.shape, still, hz, cycleBeats, label: sync ? lfoRateName(beats) : rateHzText(hz),
    spreadDeg, spread, ph, gL: gAt(ph), gR: gAt(ph, true), gAt,
  };
}

/** The same state at another phase. */
export const atPhase = (s: TremState, ph: number): TremState => ({ ...s, ph, gL: s.gAt(ph), gR: s.gAt(ph, true) });

const clocks = new WeakMap<object, { t: number; ph: number }>();
/**
 * The phase a head pulses at: the unit's own (`lfo`) while the rate is slow enough to draw, so a
 * synced pulse lands on the beat; above `VIS_HZ` the picture's own clock at `VIS_HZ`, per panel,
 * picked up from the unit's phase whenever it hasn't run for a quarter second.
 */
export function calmPhase(owner: object | undefined, lfo: number, hz: number, now = panelTime()): number {
  if (hz <= VIS_HZ || !owner) return lfo;
  let c = clocks.get(owner);
  // A new panel, or one that hasn't drawn calm for a moment (the rate was slow, the sound stopped):
  // start again from the unit's phase rather than adding the gap in one step.
  if (!c || now - c.t > 0.25) {
    c = { t: now, ph: lfo };
    clocks.set(owner, c);
  }
  c.ph = (c.ph + clamp(now - c.t, 0, 0.5) * VIS_HZ) % 1;
  c.t = now;
  return c.ph;
}

/**
 * What the pulse is, by the LFO's Shape: Swell (sine), Ramp (triangle and the ramps), Chop (square),
 * Flutter (random), Throb between a ramp and the square; or Still · 0 % (Still · dry at Dry/wet 0 %
 * or with the LFO off).
 */
export const stateWord = (s: TremState): string => {
  if (s.still) return s.knob > 0 ? 'Still · dry' : 'Still · 0 %';
  const stop = s.shape * 5;
  if (stop < 0.5) return 'Swell';
  if (stop > 4.5) return 'Flutter';
  if (Math.abs(stop - 3) < 0.5) return 'Chop';
  return Math.abs(stop - Math.round(stop)) < 0.25 ? 'Ramp' : 'Throb';
};

export function readoutsOf(s: TremState): ModulePanelScreen['readouts'] {
  const dips = s.still ? 'Steady' : s.depth >= 0.995 ? 'to silence' : `dips ${dbText(20 * Math.log10(1 - s.depth))}`;
  return [
    { label: 'Rate', value: `${s.label} · ${msText(1 / s.hz)}`, tone: 'accent' },
    { label: '', value: `${dips}${!s.still && s.spreadDeg >= 1 ? ` · R +${degText(s.spreadDeg)}` : ''}` },
  ];
}

//---------------------------------- the picture ------------------------------------------------

/** Points along a band. */
const BAND = 120;

/** Conversation at the screen's half-width `half`; `t` the panel's time while sound plays (null: still). */
export function conversationScene(s: TremState, half: number, t: number | null, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.still ? 'muted' : i);
  const gy = 0.1;
  const ay = 0.5;
  const A = 0.26;
  const Ah = 0.18;
  // Centred on the box, ±0.7 plot heights: the heads at the ends, the bands between.
  const text = String(Math.round(s.knob * 100));
  const xR = FIGURE_HALF - Ah;
  const xL = -xR;
  const xm = (xL + xR) / 2;
  // The reference band (half 1.05) holds `cycles`; a longer one holds proportionally more.
  const refHalfW = 0.335;
  const cycles = (clamp(s.hz / 2, 0.5, 6) * (xR - xL - 2 * Ah)) / 2 / refHalfW;
  const scene: SceneItem[] = STARS.filter((c) => (c[0] < -0.4 || c[1] > 0.93) && clearOfRails([c[0] * H, c[1]], H, unit)).map((c) => ({ c: [c[0] * H, c[1]] as const, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  // The ground, a few tufts.
  // The ground between the rails: never under the number or the meter.
  const box = figureBox(half, unit);
  scene.push({ pts: [[box.left, gy], [box.right, gy]], ink: 'muted', w: 1, op: 0.45 });
  [0.1, 0.3, 0.45, 0.62, 0.8, 0.95].forEach((f, i) => {
    const x = xL + (xR - xL) * f;
    scene.push({ pts: [[x, gy], [x + (i % 2 ? 0.01 : -0.01), gy + 0.035 + (i % 3) * 0.012]], ink: 'muted', w: 1, op: 0.45 });
  });
  // The axis through the heads, and the input's level either side of it (dotted).
  scene.push({ pts: [[xL, ay], [xR, ay]], ink: 'muted', w: 1, op: 0.35 });
  for (const sd of [-1, 1]) scene.push({ pts: [[xL + Ah, ay + sd * A], [xR - Ah, ay + sd * A]], ink: 'muted', w: 1, op: 0.6, dash: '1 3' });
  // The bands: each leaves its head (newest there), as wide as the level, and runs to the middle: half a
  // second each. Spread: the right head answers later, so the bands no longer meet; the gap is that
  // delay on the bands' own time scale (Spread / 360 of a cycle), at most 70 % of a half.
  const halfW = (xR - xL - 2 * Ah) / 2;
  const gap = s.still ? 0 : Math.min(0.7 * halfW, (halfW * s.spread) / Math.max(0.01, cycles));
  const band = (right: boolean): Point[][] => {
    const up: Point[] = [];
    const dn: Point[] = [];
    const x0 = right ? xR - Ah : xL + Ah;
    const x1 = right ? xm + gap / 2 : xm - gap / 2;
    for (let k = 0; k < BAND; k++) {
      const f = k / (BAND - 1);
      const g = s.gAt(s.ph - (cycles * f * Math.abs(x1 - x0)) / halfW, right);
      const x = x0 + (x1 - x0) * f;
      // It leaves the head as wide as the glow and widens to the band's own scale over its first 15 %.
      const w = (Ah + (A - Ah) * Math.min(1, f / 0.15)) * g;
      up.push([x, ay + w]);
      dn.push([x, ay - w]);
    }
    return [up, dn];
  };
  // Each band a solid: a faint fill between its two edges.
  for (const right of [true, false]) {
    const [up, dn] = band(right);
    scene.push({ pts: [...up, ...[...dn].reverse()], close: true, ink: 'none', fill: ink(right ? 'fg' : 'accent'), fillOp: right || s.still ? 0.07 : 0.12 });
    scene.push({ pts: up, ink: ink(right ? 'fg' : 'accent'), w: right ? 1.4 : 1.5 });
    scene.push({ pts: dn, ink: ink(right ? 'fg' : 'accent'), w: right ? 1.4 : 1.5 });
  }
  // Where they meet: one line at 0°; with Spread, a line at each end of the gap.
  for (const x of gap < 0.004 ? [xm] : [xm - gap / 2, xm + gap / 2]) {
    scene.push({ pts: [[x, ay - A - 0.02], [x, ay + A + 0.02]], ink: 'muted', w: 1, op: 0.35 });
  }
  // The Spread hands over the meeting point, from one pivot: the left's (accent) straight up, the
  // right's (foreground) turned by Spread. A dotted quarter arc is the range.
  {
    const dc: Point = [xm, ay + A + 0.04];
    const dr = 0.1;
    const arc: Point[] = Array.from({ length: 9 }, (_, k) => {
      const a = Math.PI / 2 - ((Math.PI / 2) * k) / 8;
      return [dc[0] + 0.8 * dr * Math.cos(a), dc[1] + 0.8 * dr * Math.sin(a)];
    });
    const a = Math.PI / 2 - ((s.still ? 0 : s.spreadDeg) * Math.PI) / 180;
    scene.push({ pts: arc, curve: true, ink: 'muted', w: 1, op: 0.6, dash: '1 3' });
    scene.push({ pts: [dc, [dc[0] + dr * Math.cos(a), dc[1] + dr * Math.sin(a)]], ink: ink('fg'), w: 1.4 });
    scene.push({ pts: [dc, [dc[0], dc[1] + dr]], ink: ink('accent'), w: 1.5 });
    scene.push({ c: dc, r: 2, fill: ink('accent'), ink: 'none' });
  }
  // Synced: a tick under each band for every beat in it, on the bands' own time scale. A panel knows
  // only the phase, so a beat is placed only where every cycle starts on one (a whole number of beats
  // per cycle: 1/4, 1/2, bars); a shorter or dotted cycle shows no ticks rather than wrong ones.
  if (s.sync && onBeats(s.cycleBeats)) {
    const sinceBeat = (((s.ph * s.cycleBeats) % 1) + 1) % 1;
    for (const right of [false, true]) {
      const x0 = right ? xR - Ah : xL + Ah;
      const x1 = right ? xm + gap / 2 : xm - gap / 2;
      // A point `f` along the band shows the level cycles·f·|x1 − x0|/halfW cycles ago.
      const span = (cycles * Math.abs(x1 - x0)) / halfW;
      const beats = span * s.cycleBeats;
      if (beats > 12) continue;
      for (let b = 0; sinceBeat + b <= beats; b++) {
        const x = x0 + ((x1 - x0) * (sinceBeat + b)) / beats;
        scene.push({ pts: [[x, ay - A - 0.06], [x, ay - A - 0.03]], ink: 'muted', w: 1, op: 0.45 });
      }
    }
  }
  // The plants: a stem of fixed height from the ground to its head, a leaf pointing inwards.
  const sway = t !== null && !s.still ? 0.005 * Math.sin(t * 1.7) : 0;
  for (const [X, S, G] of [[xL, -1, s.gL], [xR, 1, s.gR]] as const) {
    const tipY = ay - Ah * 0.3;
    const at = (y: number): Point => [X - S * 0.04 * Math.sin((Math.PI * (y - gy)) / (tipY - gy)) + (sway * (y - gy)) / (tipY - gy), y];
    scene.push({ pts: Array.from({ length: 9 }, (_, k) => at(gy + ((tipY - gy) * k) / 8)), curve: true, ink: ink('fg'), w: 1.4 });
    const [cx, ly] = at(gy + (tipY - gy) * 0.3);
    const leaf: Point[] = [[cx, ly], [cx - S * 0.07, ly + 0.06], [cx - S * 0.15, ly + 0.04], [cx - S * 0.07, ly - 0.015]];
    scene.push({ pts: hull(leaf), close: true, ink: 'none', fill: ink('fg'), fillOp: 0.07 });
    scene.push({ pts: leaf, close: true, curve: true, ink: ink('fg'), w: 1.4 });
    // The head: a solid disc, the input's ring and the trough's ring (dashed), the glow at its level, a dot at its centre.
    const hx = X + sway;
    scene.push({ pts: ring(hx, ay, Ah, 16), close: true, curve: true, ink: 'muted', w: 1, op: 0.6, dash: '2 3', fill: ink('fg'), fillOp: 0.07 });
    if (!s.still) scene.push({ pts: ring(hx, ay, Ah * (1 - s.depth) + 0.004, 16), close: true, curve: true, ink: 'muted', w: 1, op: 0.6, dash: '2 3' });
    // Still (Depth 0), the glow is an outline only: nothing pulses, so nothing is lit.
    scene.push({ pts: ring(hx, ay, Math.max(0.01, Ah * G), 16), close: true, curve: true, ...(s.still ? {} : { fill: 'accent' as const, fillOp: 0.5 }), ink: ink('accent'), w: 1.4 });
    scene.push({ c: [hx, ay], r: 2.6, fill: ink('accent'), ink: 'none' });
  }
  // Depth, the dot numeral left of the left head: lit cells only, faint at 0 %, never into the plant.
  scene.push(...screenNumeral(text, H, unit, !s.still));
  return scene;
}

export function tremoloScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const moving = !options.bypassed && !!options.playing;
  const t = moving ? panelTime() : null;
  const owner = options.context;
  const lfo = moving ? liveLfo(options) : null;
  const still = tremState(values, options.context, REST, moving, owner);
  const s = lfo === null ? still : atPhase(still, calmPhase(owner, lfo, still.hz, t ?? undefined));
  return {
    label: 'Level',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.still ? 'neutral' : 'engaged', stateLabel: stateWord(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    // The meter: Dry/wet (the left rail's foot).
    scene: ({ half, unit }: ModuleScreenSceneFrame) => [...conversationScene(s, half, t, unit), ...screenMeter(Math.max(0.6, half), unit, Math.min(1, Math.max(0, num(values.mix, 100) / 100)), { lit: !s.still, tick: { ink: 'muted', w: 1, op: 0.45 }, needle: { ink: 'fg', w: 1.4 } })],
    readouts: readoutsOf(s),
  };
}

export default tremoloScreen;
