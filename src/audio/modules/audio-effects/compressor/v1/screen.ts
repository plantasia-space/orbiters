/**
 * The Compressor's screen, the Ring: the sound going round a circle, one spoke per moment, the spoke's
 * length its level. White is what comes out; green, from the white's tip to the input's, is what the
 * compressor took off.
 *
 *   Threshold  the dashed ring, dragged by its dot (in: lower, out: higher)
 *   Knee       the faint band around the dashed ring, its width the knee's
 *   Ratio      the number (top left) and how much of each spoke past the ring turns green
 *   Attack     how late the green comes in on a hit; Release how long it trails after (the crosshair)
 *   Makeup     the white raised by it (a ladder, top right); Dry/wet the meter (bottom left)
 *   reduction  the arc round the outside, growing from the top both ways as the sound is turned down
 *              (ticks at 3, 6, 12 and 24 dB): only while audio runs
 *
 * At rest the ring draws a demo beat (four hits, loud, soft, loud, soft) through the settings, so a
 * change shows what it does. While audio runs it draws the last few seconds from the unit's readings
 * (`levels`: the input's level; `gainReduction`), a head sweeping round once every WINDOW_S.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { STARS, clearOfRails, dbText, panelTime, screenMeter, screenNumeral } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

export const GAIN_REDUCTION = 'gainReduction';
export const LEVELS = 'levels';

/** The ring's level scale, dB: the hub is Threshold's floor, the outer ring a little over 0 dB. */
const DB_MIN = -60;
const DB_MAX = 6;
/** Threshold's range (the manifest's). */
const TH_MIN = -60;
const TH_MAX = 0;
/** The reduction the arc round the outside draws at its ends, dB; the group reading counts past it. */
export const METER_MAX = 24;
const GAUGE_TICKS = [3, 6, 12, 24];
/** The arc's reach each way from the top at METER_MAX, radians. */
const GAUGE_SPAN = (Math.PI * 3) / 4;
/** Under this, nothing is being turned down. */
const LIVE_GR = 0.1;
/** Spokes round the ring, and the seconds a live sweep takes. */
const SPOKES = 72;
const WINDOW_S = 4;

/** The ring's geometry, plot heights: centred on the box, the hub, the level scale's outer edge, the arc. */
const CY = 0.5;
const HUB = 0.1;
const OUTER = 0.42;
const GAUGE = 0.47;

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

export { dbText } from '../../../screenKit';
/** A ratio: one decimal under 10:1, whole from there ("4.0:1", "12:1"). */
export const ratioText = (value: number): string => `${value >= 10 ? Math.round(value) : value.toFixed(1)}:1`;
/** A time in ms: one decimal under 10 ms, whole ms to 1 s, then seconds ("2.5 ms", "180 ms", "1.20 s"). */
export const msText = (value: number): string =>
  (value >= 1000 ? `${(value / 1000).toFixed(2)} s` : value < 10 ? `${value.toFixed(1)} ms` : `${Math.round(value)} ms`);
/** The side-chain high-pass: Off at its floor. */
export const hpText = (value: number): string => (value <= 20.5 ? 'Off' : value >= 1000 ? `${(value / 1000).toFixed(2)} kHz` : `${Math.round(value)} Hz`);

/** The static gain computer, dB in → gain dB (≤ 0), exactly as `gainComputer` in ps_mixbus.lib. */
export function gainDb(level: number, threshold: number, ratio: number, knee: number): number {
  const strength = 1 - 1 / Math.max(1, ratio);
  const over = level > threshold + knee / 2
    ? level - threshold
    : level > threshold - knee / 2
      ? (level - threshold + knee / 2) ** 2 / (2 * Math.max(Number.EPSILON, knee))
      : 0;
  return -strength * Math.max(0, over);
}

/** `levels` unpacked: the detector's and the input's level, dB (tenths above −100, detector · 2048 + input). */
export function unpackLevels(packed: number): { detector: number; input: number } {
  const detector = Math.floor(packed / 2048);
  return { detector: detector / 10 - 100, input: (packed - detector * 2048) / 10 - 100 };
}

interface Settings { threshold: number; ratio: number; knee: number; attack: number; release: number; makeup: number; mix: number }
/** One moment on the ring: the input's level, and what comes out, dB. */
interface Moment { input: number; output: number }

/** What comes out for an input level and a reduction: Makeup on the wet, then Dry/wet. */
function outputOf(input: number, reduction: number, s: Settings): number {
  const wet = input - reduction + s.makeup;
  if (s.mix >= 1) return wet;
  return 20 * Math.log10(Math.max(1e-6, s.mix * 10 ** (wet / 20) + (1 - s.mix) * 10 ** (input / 20)));
}

/**
 * The demo beat through the settings, one moment per spoke over a second: the gain computer, then
 * the attack and release on the reduction. Two laps, the second drawn, so the first spokes carry the
 * release of the hit before.
 */
function demoBeat(s: Settings): Moment[] {
  const hits: readonly (readonly [number, number])[] = [[0.02, 0], [0.27, -9], [0.52, -2], [0.77, -12]];
  const dt = 1 / SPOKES;
  const out: Moment[] = [];
  let gr = 0;
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 0; i < SPOKES; i++) {
      const t = i * dt;
      let a = 0.001;
      for (const [at, db] of hits) if (t >= at) a += 10 ** (db / 20) * Math.min(1, (t - at) / 0.004) * Math.exp(-(t - at) / 0.06);
      const input = 20 * Math.log10(a);
      const target = -gainDb(input, s.threshold, s.ratio, s.knee);
      const tau = (target > gr ? s.attack : s.release) / 1000;
      gr += (target - gr) * (1 - Math.exp(-dt / tau));
      if (lap) out.push({ input, output: outputOf(input, gr, s) });
    }
  }
  return out;
}

/** The last WINDOW_S of readings, per panel (its owner), one slot per spoke: the loudest in each. */
interface History { input: Float32Array; reduction: Float32Array; bin: number }
const histories = new WeakMap<object, History>();

/** Records a reading at `now` s; the bin the head is on. */
function record(owner: object, input: number, reduction: number, now: number): History {
  const bin = Math.floor(now / (WINDOW_S / SPOKES));
  let h = histories.get(owner);
  // A first reading, or one after a pause longer than a lap: a fresh ring.
  if (!h || bin < h.bin || bin - h.bin >= SPOKES) {
    h = { input: new Float32Array(SPOKES).fill(-Infinity), reduction: new Float32Array(SPOKES), bin: bin - 1 };
    histories.set(owner, h);
  }
  // The slots the head passed since the last reading start empty.
  for (let b = h.bin + 1; b <= bin; b++) {
    h.input[b % SPOKES] = -Infinity;
    h.reduction[b % SPOKES] = 0;
  }
  const slot = bin % SPOKES;
  h.input[slot] = Math.max(h.input[slot], input);
  h.reduction[slot] = Math.max(h.reduction[slot], reduction);
  h.bin = bin;
  return h;
}

const radiusOf = (db: number): number => HUB + ((OUTER - HUB) * (clamp(db, DB_MIN, DB_MAX) - DB_MIN)) / (DB_MAX - DB_MIN);
const polar = (r: number, a: number): Point => [r * Math.cos(a), CY + r * Math.sin(a)];
/** Spoke `j`'s angle: from the top, clockwise on the screen (y runs up). */
const angleOf = (j: number): number => Math.PI / 2 - (2 * Math.PI * j) / SPOKES;
const circle = (r: number, n = 48): Point[] => Array.from({ length: n }, (_, i) => polar(r, (2 * Math.PI * i) / n));
const arc = (r: number, a0: number, a1: number, n: number): Point[] =>
  Array.from({ length: n + 1 }, (_, i) => polar(r, a0 + ((a1 - a0) * i) / n));

/**
 * Every spoke in one path, from the hub out to `reach(j)` and back, along the hub between: the hub
 * circle is drawn anyway, so only the spokes show.
 */
function spokes(reach: (j: number) => number | null): Point[] {
  const pts: Point[] = [];
  for (let j = 0; j < SPOKES; j++) {
    const r = reach(j);
    if (r === null || r <= HUB + 0.002) continue;
    const a = angleOf(j);
    pts.push(polar(HUB, a), polar(r, a), polar(HUB, a));
  }
  return pts;
}

/** The scene: the ring for these moments (a head at `head`, or none at rest) and the reduction now. */
export function ringScene(
  s: Settings, moments: readonly (Moment | null)[], head: number | null, reduction: number | null,
  half: number, unit: number | undefined, off: boolean,
): SceneItem[] {
  const lit = !off;
  const scene: SceneItem[] = STARS
    .map((c) => [c[0] * half, c[1]] as const)
    .filter((c) => clearOfRails(c, half, unit) && Math.hypot(c[0], c[1] - CY) > GAUGE + 0.03)
    .map((c) => ({ c, r: 1, fill: 'muted', ink: 'none', fillOp: 0.6 }));
  // The knee: a faint band as wide as the soft region, round the threshold.
  if (s.knee > 0) {
    const r0 = radiusOf(s.threshold - s.knee / 2);
    const r1 = radiusOf(s.threshold + s.knee / 2);
    scene.push({ pts: circle((r0 + r1) / 2), close: true, ink: 'fg', op: 0.07, w: Math.max(1, (r1 - r0) * (unit ?? 115)) });
  }
  // The input's spokes in green, the output's in white over them: green is what was taken off.
  const w = (unit ?? 115) < 200 ? 1.1 : 1.5;
  const green = spokes((j) => (moments[j] ? radiusOf(moments[j]!.input) : null));
  const white = spokes((j) => (moments[j] ? radiusOf(moments[j]!.output) : null));
  if (green.length && lit) scene.push({ pts: green, ink: 'accent', w });
  if (white.length) scene.push({ pts: white, ink: 'fg', w, op: 0.86 });
  scene.push({ pts: circle(HUB, 28), close: true, ink: 'muted', w: 1 });
  // The threshold: the dashed ring (its handle is the screen's slider).
  scene.push({ pts: circle(radiusOf(s.threshold)), close: true, ink: lit ? 'accent' : 'muted', w: 1, op: 0.85, dash: '2 3' });
  // Where now is on the ring: the head.
  if (head !== null) {
    const ha = angleOf(head);
    scene.push({ pts: [polar(HUB, ha), polar(OUTER + 0.02, ha)], ink: 'muted', w: 1, op: 0.55, dash: '1 2' });
  }
  // The reduction now: an arc round the outside, from the top both ways, ticks at 3, 6, 12, 24 dB.
  const top = Math.PI / 2;
  scene.push({ pts: arc(GAUGE, top - GAUGE_SPAN, top + GAUGE_SPAN, 40), ink: 'muted', w: 1, op: 0.35 });
  for (const db of GAUGE_TICKS) {
    for (const side of [-1, 1]) {
      const a = top + side * (GAUGE_SPAN * db) / METER_MAX;
      scene.push({ pts: [polar(GAUGE - 0.012, a), polar(GAUGE + (db === 12 || db === 24 ? 0.022 : 0.012), a)], ink: 'muted', w: 1, op: 0.55 });
    }
  }
  if (reduction !== null && reduction >= LIVE_GR && lit) {
    const span = (GAUGE_SPAN * Math.min(METER_MAX, reduction)) / METER_MAX;
    scene.push({ pts: arc(GAUGE, top - span, top + span, Math.max(2, Math.ceil(span * 12))), ink: 'accent', w: 2.5 });
  }
  // The number: Ratio. The meter: Dry/wet.
  const engaged = s.ratio > 1.001;
  scene.push(...screenNumeral(s.ratio >= 10 ? String(Math.round(s.ratio)) : s.ratio.toFixed(1), half, unit, engaged && lit));
  scene.push(...screenMeter(half, unit, s.mix, { lit: s.mix > 0 && lit }));
  return scene;
}

export function compressorScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, onParamChange, onParamCommit, mappings = {}, playing = false, readings = null, owner } = options;
  const s: Settings = {
    threshold: num(values.threshold, -18),
    ratio: Math.max(1, num(values.ratio, 1)),
    knee: num(values.knee, 6),
    attack: num(values.attack, 12),
    release: num(values.release, 180),
    makeup: num(values.makeup, 0),
    mix: num(values.mix, 100) / 100,
  };
  const on = s.ratio > 1.001;

  // Live: the last seconds of readings, the head where now is. At rest: the demo beat.
  const packed = playing ? readings?.[LEVELS] : undefined;
  const reduction = playing && typeof readings?.[GAIN_REDUCTION] === 'number' ? Math.max(0, readings[GAIN_REDUCTION]) : null;
  let moments: readonly (Moment | null)[];
  let head: number | null = null;
  if (typeof packed === 'number' && owner) {
    const { input } = unpackLevels(packed);
    const h = record(owner, input, reduction ?? 0, panelTime());
    moments = Array.from({ length: SPOKES }, (_, j) => (Number.isFinite(h.input[j]) ? { input: h.input[j], output: outputOf(h.input[j], h.reduction[j], s) } : null));
    head = h.bin % SPOKES;
  } else moments = demoBeat(s);

  // The threshold's handle: its dot on the dashed ring, dragged out from the hub along the right.
  const draggable = !!(onParamChange || onParamCommit) && !mappings.threshold;
  const set = (at: number, commit: boolean): void => {
    const v = Math.round((TH_MIN + (TH_MAX - TH_MIN) * at) * 2) / 2;
    onParamChange?.('threshold', v);
    if (commit) onParamCommit?.('threshold', v);
  };
  const at = (db: number) => (db - TH_MIN) / (TH_MAX - TH_MIN);
  const slider: ModuleScreenSlider = {
    id: 'threshold',
    label: 'Threshold',
    value: dbText(s.threshold),
    from: [radiusOf(TH_MIN), CY],
    to: [radiusOf(TH_MAX), CY],
    at: at(s.threshold),
    reset: at(-18),
    steps: (TH_MAX - TH_MIN) * 2,
    ...(draggable ? { onChange: (v: number) => set(v, false), onCommit: (v: number) => set(v, true) } : {}),
  };

  return {
    label: 'Ring',
    state: bypassed ? 'bypassed' : on ? 'engaged' : 'neutral',
    stateLabel: on ? `${ratioText(s.ratio)} · ${s.knee > 0 ? 'soft knee' : 'hard knee'}` : '1:1 · off',
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => ringScene(s, moments, head, reduction, half, unit, bypassed),
    sliders: [slider],
    readouts: [
      { label: 'Threshold', value: dbText(s.threshold), tone: 'accent' },
      { value: reduction !== null && reduction >= LIVE_GR ? `−${reduction.toFixed(1)} dB` : '' },
    ],
  };
}

export default compressorScreen;
