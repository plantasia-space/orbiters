/**
 * The Vibrato's screen, Sliding runner bean: a runner bean twining round a vertical string (the note),
 * drawn for play's landscape box (1.5 to 3:1): the bine and its rails fill the plot between the corner
 * words, the dot numeral grows with the plot to the left of it. The finish: the bine's lobes against the
 * string filled faintly in the accent, each leaf a faint solid, a ruler of ticks (30, 100, 300 ct) under
 * the rails.
 * The bine is one finished drawing fixed to the string, and the screen is a window sliding up it at a
 * constant speed: nothing inside the screen is ever redrawn, every frame is the last one moved down.
 * A new setting is built right at the top edge once its knob rests, its phase continuous with the
 * bine below, and comes down into view.
 *
 *   the string   the note (in tune), running off both edges
 *   the LFO      one of the Orbiter's nine: its rate is the wavelength, half a turn on screen per Hz
 *                (¼ turn at 0.5 Hz, 2½ at 5 Hz, 12 at 24 Hz; the slide's speed never changes with it);
 *                its Depth scales the swing (the bine draws a sine's pitch, whatever its Shape)
 *   Depth        how far the bine swings from the string, on the knob's curve (the dashed rails are
 *                ±100 and ±300 ct), held at what
 *                the line allows at the slowest rates; the dot numeral bottom left (0, or the LFO
 *                off: faint, no bine)
 *   leaves       a curl on each crest (sharp), a leaf hanging from each trough (flat); every other turn
 *                above six turns
 *   Beats        an LFO on the tempo: a knot on the string for every beat
 *   Spread       a second, thinner bine (the right side), half a cycle × Spread behind
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { symlogOf, type ModuleScreenOptions, type PanelContext, type ParamValues } from '../../../schema';
import { lfoRateBeats, lfoRateName } from '../../../../../sync/lfoClock';
import { connectionLfo } from '../../../sections';
import { STARS, curl, every, leafDir, liveLfo, panelTime, secondsText, twine, screenMeter, screenNumeral, clearOfRails } from '../../../screenKit';
import { DEPTH_KNEE } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const TAU = 2 * Math.PI;
const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** A free rate, two decimals under 10 Hz ("5.00 Hz", "12.0 Hz"): finer than screenKit's `rateHzText`, as the design. */
export const fineHzText = (v: number): string => `${v < 10 ? v.toFixed(2) : v.toFixed(1)} Hz`;
export const centsText = (v: number): string => `${Math.round(v)} ct`;
const msText = (ms: number): string => `${ms < 1 ? ms.toFixed(2) : ms.toFixed(1)} ms`;

//---------------------------------- the pitch, as the .dsp computes it (SPEC §3.1, §3.2) -------

const CENT = Math.LN2 / 1200;
/** The swing's ceiling, seconds (the .dsp holds it to its line above 96 kHz: 21 ms at 192 kHz; the screen
 * isn't told the rate, so it reads as 30 ms there). */
const AMAX = 0.030;
/** Depth's top, ct. */
const DEPTH_MAX = 300;
/** The interpolator's guard, at 48 kHz. */
const GUARD = 2 / 48000;
/** The cents heard at `hz` for `depth` asked: the speed swing is tanh(cents · CENT), its delay swing held at 30 ms. */
export const heldCents = (depth: number, hz: number): number => Math.min(depth, Math.atanh(Math.min(0.999, TAU * hz * AMAX)) / CENT);
/** The latency, seconds: the base delay, the guard plus the swing. 0 at Depth 0. */
export const latency = (cents: number, hz: number): number => (cents <= 0 ? 0 : GUARD + Math.tanh(cents * CENT) / (TAU * hz));

export interface VibState {
  sync: boolean; still: boolean; held: boolean;
  /** The rate, Hz, and its cycle in beats (synced). */
  hz: number; cycleBeats: number; label: string;
  /** Depth (the knob) and the cents heard (after the LFO's Depth, held), and Spread 0 … 1. */
  depth: number; cents: number; spread: number;
  /** The latency, seconds. */
  lat: number;
}

/**
 * What the picture reads: the knobs and the LFO the module reads (the context's bank: its rate, and
 * its Depth scaling the swing), the tempo and the meter. The LFO off: still.
 */
export function vibState(values: ParamValues, context: PanelContext = {}): VibState {
  const lfo = connectionLfo(values, context, 'lfo');
  const sync = lfo.values.rateIn === 'beats';
  const cycleBeats = sync ? lfoRateBeats(lfo.values.beats, context.meter ? context.meter.n / context.meter.d : 4) : 0;
  const hz = Math.max(1e-3, lfo.hz);
  const depth = clamp(num(values.depth, 0), 0, DEPTH_MAX);
  // The swing asked of the read: Depth after the LFO's own, nothing with the LFO off.
  const asked = values.lfoOn === 'off' ? 0 : depth * lfo.values.depth;
  const cents = heldCents(asked, hz);
  return {
    sync, still: asked <= 0, held: cents < asked - 0.5,
    hz, cycleBeats, label: sync ? lfoRateName(lfo.values.beats) : fineHzText(hz),
    depth, cents, spread: clamp(num(values.spread, 0), 0, 100) / 100,
    lat: latency(cents, hz),
  };
}

/** Wow (slow) · Flutter (fast) · Shimmer · Sing · Warble, or Still · 0 ct. */
export const stateWord = (s: VibState): string =>
  (s.still ? 'Still · 0 ct' : s.hz < 1.5 ? 'Wow' : s.hz > 8 ? 'Flutter' : s.cents < 12 ? 'Shimmer' : s.cents < 40 ? 'Sing' : 'Warble');

export function readoutsOf(s: VibState): ModulePanelScreen['readouts'] {
  return [
    { label: 'Rate', value: `${s.label} · ${secondsText(1 / s.hz)}`, tone: 'accent' },
    { label: '', value: s.still ? 'In tune · no delay' : `±${centsText(s.cents)}${s.held ? ' (held)' : ''} · ${msText(s.lat * 1000)} late` },
  ];
}

//---------------------------------- the bine ---------------------------------------------------

/** The slide, plot heights a second (a screen in about 6 s), the same at every Rate. */
export const SPEED = 0.16;
/** Turns on screen per Hz: Rate is the wavelength. */
const TURNS_PER_HZ = 0.5;
/** How long a new Depth or Spread takes to ease in along the bine, plot heights. */
const EASE = 0.08;
/** How long a setting must rest before the bine takes it up, seconds. */
const SETTLE = 0.3;
/** The window's bottom and top, clear of the corner words: the string and the bine run between them. */
const YB = 0.08;
const YT = 0.92;
/** Leaves and curls are placed this far inside both ends, so they stand in whole. */
const PAD = 0.07;

/** One stretch of the bine, built with one setting, from `w0` (world units along the string) up. */
interface Segment {
  w0: number; q0: number;
  /** The wavelength, the cents, Spread, and the beat's share of a cycle (0 free). */
  lam: number; cents: number; spread: number; per: number;
  /** Where Depth and Spread ease in from. */
  c0: number; s0: number;
}
interface Bine { t: number; scroll: number; sig: string; want: string; since: number; segs: Segment[] }

type Setting = Pick<Segment, 'lam' | 'cents' | 'spread' | 'per'>;
const settingOf = (s: VibState): Setting =>
  ({ lam: 1 / (TURNS_PER_HZ * s.hz), cents: s.still ? 0 : s.cents, spread: s.spread, per: s.sync ? 1 / s.cycleBeats : 0 });
const signature = (g: Setting): string => [g.lam.toFixed(4), g.cents.toFixed(1), g.spread.toFixed(2), g.per].join('|');
const qAt = (g: Segment, w: number): number => g.q0 + (w - g.w0) / g.lam;
/** A value easing from `from` to `to` over the first `EASE` of segment `g` (smoothstep). */
const easeAt = (g: Segment, w: number, from: number, to: number): number => {
  const f = clamp((w - g.w0) / EASE, 0, 1);
  return from + (to - from) * f * f * (3 - 2 * f);
};
const centsAt = (g: Segment, w: number): number => easeAt(g, w, g.c0, g.cents);
const spreadAt = (g: Segment, w: number): number => easeAt(g, w, g.s0, g.spread);

/** Each screen's own bine, kept by what the panel holds for it (its context): two panels never share one. */
const bines = new WeakMap<object, Bine>();

/**
 * The bine the window shows at panel time `t`. Moving, it slides `SPEED` a second and takes a new
 * setting at the top edge once it has rested `SETTLE` s; segments that have left the bottom drop.
 * Still (no sound, or no owner), one segment, its phase `ph` at the top, and the stored bine is
 * dropped: on play the bine starts from the setting shown, not from the one before the pause.
 */
export function slideBine(s: VibState, owner: object | undefined, t: number | null, ph: number): Pick<Bine, 'scroll' | 'segs'> {
  const set = settingOf(s);
  if (!owner || t === null) {
    if (owner) bines.delete(owner);
    return { scroll: 0, segs: [{ w0: -99, q0: ph - (1 + 99) / set.lam, c0: set.cents, s0: set.spread, ...set }] };
  }
  const sig = signature(set);
  let b = bines.get(owner);
  if (!b || t < b.t - 1) {
    b = { t, scroll: 0, sig, want: sig, since: t, segs: [{ w0: -99, q0: -99 / set.lam, c0: set.cents, s0: set.spread, ...set }] };
    bines.set(owner, b);
  }
  b.scroll += clamp(t - b.t, 0, 0.5) * SPEED;
  b.t = t;
  if (sig !== b.want) {
    b.want = sig;
    b.since = t;
  }
  if (b.sig !== b.want && t - b.since >= SETTLE) {
    // Built right at the top edge, its phase, Depth and Spread continuous with the bine below
    // (which may still be easing in).
    const last = b.segs[b.segs.length - 1];
    const w0 = b.scroll + (YT - YB);
    b.segs.push({ w0, q0: qAt(last, w0), c0: centsAt(last, w0), s0: spreadAt(last, w0), ...set });
    b.sig = b.want;
  }
  while (b.segs.length > 1 && b.segs[1].w0 < b.scroll - 0.2) b.segs.shift();
  return { scroll: b.scroll, segs: b.segs.slice() };
}

//---------------------------------- the picture ------------------------------------------------

/** Points up the visible bine. */
const SAMPLES = 220;
/** Where the string stands (the box's centre, between the rails), and how far the deepest swing (300 ct) reaches from it. */
const CX = 0;
const XS = 0.34;
/** The ruler's ticks under the rails, cents. */
const RULER = [30, 100, 300];
/** How far a swing of `c` cents reaches, 0 … 1 of the rails: on the knob's curve, so a small vibrato still shows. */
const reach = (c: number): number => symlogOf(c, DEPTH_KNEE) / symlogOf(DEPTH_MAX, DEPTH_KNEE);

/** The picture of bine `b` at the screen's half-width `half`. */
export function slideScene(s: VibState, b: Pick<Bine, 'scroll' | 'segs'>, half: number, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const segAt = (w: number): Segment => {
    let g = b.segs[0];
    for (const x of b.segs) if (x.w0 <= w) g = x;
    return g;
  };
  const yOf = (w: number): number => YB + w - b.scroll;
  const wOf = (y: number): number => b.scroll + y - YB;
  const xs = (c: number): number => CX + XS * reach(c);
  // Sampled at fixed points of the bine, not of the screen, so a frame is the last one translated.
  const dw = (YT - YB) / (SAMPLES - 1);
  const wa = Math.floor(wOf(YB) / dw) * dw;
  const pts: { y: number; q: number; c: number; sp: number }[] = [];
  for (let j = 0; j <= SAMPLES; j++) {
    const w = wa + j * dw;
    const g = segAt(w);
    pts.push({ y: yOf(w), q: qAt(g, w), c: centsAt(g, w), sp: spreadAt(g, w) });
  }
  const flat = pts.every((o) => o.c < 0.5);
  const ink = (i: Ink): Ink => (flat ? 'muted' : i);
  const scene: SceneItem[] = STARS.filter((c) => c[1] > 0.88 && Math.abs(c[0] * H - CX) > 0.45 && clearOfRails([c[0] * H, c[1]], H, unit))
    .map((c) => ({ c: [c[0] * H, c[1]] as const, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  for (const sd of [-1, 1]) {
    for (const c of RULER) scene.push({ pts: [[CX + sd * XS * reach(c), YB], [CX + sd * XS * reach(c), YB - 0.03]], ink: 'muted', w: 1, op: 0.35 });
    scene.push({ pts: [[CX + sd * XS, YB], [CX + sd * XS, YT]], ink: 'muted', w: 1, op: 0.35, dash: '2 4' });
    scene.push({ pts: [[CX + sd * XS * reach(100), YB], [CX + sd * XS * reach(100), YT]], ink: 'muted', w: 1, op: 0.2, dash: '1 5' });
  }
  const line = (side: number): Point[] => pts.map((o): Point => [CX + XS * reach(o.c) * Math.sin(TAU * (o.q + side * o.sp * 0.5)), o.y]);
  const run = (side: number) => twine(
    line(side),
    // A flat stretch (a Depth 0 setting sliding in) has no front pass: it would light the string.
    pts.map((o) => o.c >= 0.5 && Math.cos(TAU * (o.q + side * o.sp * 0.5)) >= 0),
    side ? { ink: 'fg', w: 1.1, op: 0.75 } : { ink: 'accent', w: 1.7 },
    side ? { ink: 'fg', w: 1, op: 0.3 } : { ink: 'accent', w: 1, op: 0.4 },
  );
  const left = flat ? null : run(0);
  const right = !flat && pts.some((o) => o.sp > 0.02) ? run(1) : null;
  // The finish: the lobes the bine makes against the string, faintly filled under it.
  if (left) scene.push({ pts: [...line(0), [CX, pts[pts.length - 1].y], [CX, pts[0].y]], close: true, ink: 'none', fill: 'accent', fillOp: 0.12 });
  if (left) scene.push(left.back);
  if (right) scene.push(right.back);
  // The string (the note).
  scene.push({ pts: [[CX, YB], [CX, YT]], ink: ink('fg'), w: flat ? 1.5 : 1.6 });
  const w0 = wOf(YB);
  const w1 = wOf(YT);
  // Every phase q0 + k·step + off on the visible bine (beyond the edges by −pad), segment by segment,
  // or on segment `only`.
  const marks = (step: number, off: number, pad = 0, only?: Segment): { y: number; k: number; g: Segment }[] => {
    const o: { y: number; k: number; g: Segment }[] = [];
    b.segs.forEach((g, i) => {
      if (only && g !== only) return;
      const lo = Math.max(w0 + pad, g.w0);
      const hi = Math.min(w1 - pad, i + 1 < b.segs.length ? b.segs[i + 1].w0 : Infinity);
      if (hi <= lo) return;
      const qa = qAt(g, lo);
      const qb = qAt(g, hi);
      for (let k = Math.ceil((qa - off) / step); k * step + off <= qb && o.length < 60; k++) o.push({ y: yOf(g.w0 + (k * step + off - g.q0) * g.lam), k, g });
    });
    return o;
  };
  // Sync: a knot on the string for every beat.
  if (!flat) for (const g of b.segs) if (g.per) for (const o of marks(g.per, 0, 0, g)) scene.push({ c: [CX, o.y], r: 2.2, fill: 'fg', ink: 'none' });
  if (right) scene.push(...right.front);
  if (left) scene.push(...left.front);
  if (!flat) {
    // Each leaf belongs to its own turn of its own segment, so it never flips side as it slides.
    const thin = (o: { k: number; g: Segment }): number => {
      const n = every(1 / o.g.lam);
      return ((o.k % n) + n) % n ? -1 : ((Math.floor(o.k / n) % 2) + 2) % 2;
    };
    const centsOn = (y: number): number => {
      const w = wOf(y);
      return centsAt(segAt(w), w);
    };
    const leafLength = (c: number): number => 0.06 + 0.05 * Math.min(1, reach(c) / reach(60));
    for (const o of marks(1, 0.25, PAD)) {
      const m = thin(o);
      const c = centsOn(o.y);
      if (m >= 0 && c >= 4) scene.push(curl(xs(c), o.y, m ? 0.55 : -0.25, 0.07, m ? 1 : -1, 'fg'));
    }
    for (const o of marks(1, 0.75, PAD)) {
      const m = thin(o);
      const c = centsOn(o.y);
      if (m >= 0 && c >= 4) scene.push({ ...leafDir(xs(-c), o.y, Math.PI + (m ? 0.35 : 0.85), leafLength(c), 'fg'), fill: 'fg', fillOp: 0.25 });
    }
  }
  // Depth, the dot numeral left of the rails: lit cells only, faint at 0; as large as the plot allows,
  // never into the rails (a digit is four cells wide).
  const text = String(Math.round(s.depth));
  scene.push(...screenNumeral(text, H, unit, !s.still));
  return scene;
}

/** Where a still picture's phase rests at the top. */
const REST = 0.15;

export function vibratoScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const moving = !options.bypassed && !!options.playing;
  const s = vibState(values, options.context);
  const b = slideBine(s, options.owner ?? options.context, moving ? panelTime() : null, (moving ? null : liveLfo(options)) ?? REST);
  return {
    label: 'Pitch',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.still ? 'neutral' : 'engaged', stateLabel: stateWord(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    // The meter: Dry/wet (the left rail's foot).
    scene: ({ half, unit }: ModuleScreenSceneFrame) => [...slideScene(s, b, half, unit), ...screenMeter(Math.max(0.6, half), unit, Math.min(1, Math.max(0, num(values.mix, 100) / 100)), { lit: !s.still })],
    readouts: readoutsOf(s),
  };
}

export default vibratoScreen;
