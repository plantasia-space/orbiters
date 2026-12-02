/**
 * The Saturator's screen, the Bend: three cycles of a sine as they come out, every one bent by the
 * settings. The clean sine runs dashed under them all; green is what the bending changed, the room
 * between the clean sine and the bent wave (white), the harmonics the curve added.
 *
 *   Character  the bent wave's shape: Soft flattens hard at its top, Warm rounds into a square,
 *              Tube is lopsided (its even harmonics)
 *   Drive      how far the wave is squared off, and the number (top left)
 *   Tone       the low-pass on the bent wave: lower rounds its corners and quiets it (a ladder, top right)
 *   Dry/wet    the clean sine blended back into what comes out (the meter, bottom left)
 *
 * The picture is a 1 kHz sine at −6 dBFS, worked out as the .dsp does it (`shape` mirrors
 * `curveSoft`, `curveWarm` and `curveTube` in ps_mixbus.lib, Tone its 2-pole low-pass). The level
 * is compensated (spec §4), so the bent wave is drawn at its own peak: the shape, not the loudness.
 * The unit reports nothing, so the picture holds still.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { CHARACTERS, type Character } from './manifest';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { dbText, figureBox, screenMeter, screenNumeral } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

/** The test tone: 1 kHz at −6 dBFS, one cycle in N points, its harmonics up to 20 kHz. */
const F0 = 1000;
const LEVEL = 0.5;
const N = 64;
const K = 20;
/** Cycles across the figure. */
const CYCLES = 3;
const SAMPLES = 180;
/** The wave's middle and height, plot heights. */
const CY = 0.5;
const AMP = 0.3;

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const TAU = Math.PI * 2;

/** tanh as ps_mixbus.lib's Padé (7, 6) curve, held at ±1 from where it reaches it. */
export function padeTanh(x: number): number {
  const x2 = x * x;
  const y = (x * (135135 + x2 * (17325 + x2 * (378 + x2)))) / (135135 + x2 * (62370 + x2 * (3150 + 28 * x2)));
  return Math.max(-1, Math.min(1, y));
}
const TUBE_BIAS = 0.3;
const TUBE_CENTRE = 0.2913126124515909;
const TUBE_SLOPE = 0.9151369618266292;

/** One sample through a curve (the shaper's input already driven), as in ps_mixbus.lib. */
export function shape(character: Character, u: number): number {
  if (character === 'soft') return Math.abs(u) < 1 ? u - (u * u * u) / 3 : (2 / 3) * Math.sign(u);
  if (character === 'tube') return (padeTanh(u + TUBE_BIAS) - TUBE_CENTRE) / TUBE_SLOPE;
  return padeTanh(u);
}

const characterOf = (value: unknown): Character => (CHARACTERS.some((c) => c.value === value) ? value as Character : 'warm');

/**
 * The harmonics of the test tone through a curve at `driveDb`, 1st to K-th: each one's cosine and
 * sine parts, at the shaped cycle's own peak (its offset left out, as it is never heard).
 */
export function harmonics(character: Character, driveDb: number): { re: number; im: number }[] {
  const g = 10 ** (driveDb / 20);
  const y = Array.from({ length: N }, (_, j) => shape(character, g * LEVEL * Math.sin((TAU * j) / N)));
  const mean = y.reduce((a, b) => a + b, 0) / N;
  const peak = Math.max(1e-6, ...y.map((v) => Math.abs(v - mean)));
  return Array.from({ length: K }, (_, i) => {
    const k = i + 1;
    let re = 0;
    let im = 0;
    for (let j = 0; j < N; j++) {
      re += (y[j] - mean) * Math.cos((TAU * k * j) / N);
      im += (y[j] - mean) * Math.sin((TAU * k * j) / N);
    }
    return { re: (2 * re) / N / peak, im: (2 * im) / N / peak };
  });
}

/** One cycle of the bent wave after Tone (the .dsp's 2-pole low-pass, by its gain at each harmonic). */
export function bentCycle(character: Character, driveDb: number, tone: number): Float64Array {
  const hs = harmonics(character, driveDb);
  const out = new Float64Array(N);
  hs.forEach(({ re, im }, i) => {
    const k = i + 1;
    const lp = 1 / Math.sqrt(1 + ((k * F0) / tone) ** 4);
    for (let j = 0; j < N; j++) out[j] += lp * (re * Math.cos((TAU * k * j) / N) + im * Math.sin((TAU * k * j) / N));
  });
  return out;
}

interface Settings { character: Character; drive: number; tone: number; mix: number }

const SINE = Float64Array.from({ length: N }, (_, j) => Math.sin((TAU * j) / N));

/** One cycle of what comes out, Drive and Tone applied, dry/wet mixed: worked out once per screen, not per frame. */
export function bendCycle(s: Settings): Float64Array {
  if (s.drive <= 0 || s.mix <= 0) return SINE;
  const wet = bentCycle(s.character, s.drive, s.tone);
  return SINE.map((v, j) => v + s.mix * (wet[j] - v));
}

/** The wave across the figure, `SAMPLES` + 1 points from `xa` to `xb`: the clean sine and what comes out. */
export function bendWave(s: Settings, xa: number, xb: number, cycle: Float64Array = bendCycle(s)): { clean: Point[]; out: Point[] } {
  const at = (c: Float64Array, ph: number): number => {
    const f = ph * N;
    const j = Math.floor(f);
    const t = f - j;
    return c[j % N] * (1 - t) + c[(j + 1) % N] * t;
  };
  const clean: Point[] = [];
  const out: Point[] = [];
  for (let n = 0; n <= SAMPLES; n++) {
    const u = n / SAMPLES;
    const x = xa + (xb - xa) * u;
    const ph = (u * CYCLES) % 1;
    clean.push([x, CY + AMP * at(SINE, ph)]);
    out.push([x, CY + AMP * at(cycle, ph)]);
  }
  return { clean, out };
}

/** The scene: the wave between the rails, the green between clean and bent, the number and the meter. */
export function bendScene(s: Settings, half: number, unit: number | undefined, off: boolean, cycle: Float64Array = bendCycle(s)): SceneItem[] {
  const { left, right, edge } = figureBox(half, unit);
  const { clean, out } = bendWave(s, left + edge, right - edge, cycle);
  const lit = !off && s.drive > 0;
  const scene: SceneItem[] = [
    { pts: [[left + edge, CY], [right - edge, CY]], ink: 'muted', w: 1, op: 0.3 },
    { pts: clean, ink: 'muted', w: 1, op: 0.7, dash: '2 3' },
  ];
  // What the bending changed: the room between the two waves, one closed shape.
  if (lit && s.mix > 0) scene.push({ pts: [...out, ...[...clean].reverse()], close: true, ink: 'none', fill: 'accent', fillOp: 0.35 });
  scene.push({ pts: out, ink: 'fg', w: (unit ?? 115) < 200 ? 1.3 : 1.6, op: 0.9 });
  scene.push(...screenNumeral(driveNumeral(s.drive), half, unit, lit));
  scene.push(...screenMeter(half, unit, s.mix, { lit: s.mix > 0 && !off }));
  return scene;
}

/** Drive as the number shows it: whole dB, a half when it has one ("24", "12.5"). */
const driveNumeral = (db: number): string => (Number.isInteger(db) ? String(db) : db.toFixed(1));

export function saturatorScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false } = options;
  const s: Settings = {
    character: characterOf(values.character),
    drive: num(values.drive, 0),
    tone: num(values.tone, 8000),
    mix: num(values.mix, 100) / 100,
  };
  const on = s.drive > 0 && s.mix > 0;
  const cycle = bendCycle(s);
  return {
    label: 'Bend',
    state: bypassed ? 'bypassed' : on ? 'engaged' : 'neutral',
    stateLabel: on ? (s.character === 'tube' ? 'Odd + even harmonics' : 'Odd harmonics') : 'Off',
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => bendScene(s, half, unit, bypassed, cycle),
    readouts: [{ label: 'Level', value: dbText(num(values.trim, 0)) }],
  };
}

export default saturatorScreen;
