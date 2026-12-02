/**
 * The Filters' screen, the Plant: the sound as one plant, low to high from the bottom up. The roots
 * are the lows (under the dashed ground at 200 Hz), the stem and its five leaves the mids, the flower
 * the highs. Every piece of it is drawn at the filter's level at its height.
 *
 *   Position   the cut, a green line across the plant at the cutoff, dragged up or down. Down from
 *              the top closes a low-pass (the flower goes first); up past the top it comes back at
 *              the roots as a high-pass (the roots go first). At the top, dashed, the sound is dry.
 *              The cutoff is also the number (top left)
 *   Resonance  the boost at the cutoff: the parts there grow past their own size, the growth in green,
 *              the most right at the cut; and the meter (bottom left)
 *   Slope      how fast the parts past the cut fade: 24 dB/oct twice as fast as 12 (top right)
 *   Character  Analog saturates inside the filter, so its growth is rounded off and lower; Clean keeps
 *              the whole sharp peak (bottom right)
 *   Level      in words, under the picture
 *
 * A part the filter lets through is ink; one it is taking away fades and turns green, and one it
 * has removed is gone. While audio runs, the output's spectrum runs up the stem as short lines.
 *
 * The levels are the analog-prototype magnitude of the filter the `.dsp` builds (a TPT state-variable
 * filter keeps the analog response, prewarped at the cutoff), with the same sweep law, dead zone and
 * resonance fade. `tests/audio/modules/filters/filters.test.ts` pins it to the compiled unit: change
 * one without the other and it fails.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { dbText, figureBox, screenMeter, screenNumeral } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

export type FilterSide = 'off' | 'lp' | 'hp';
/** The stored values the screen reads; enums are their option values. */
export type FiltersValues = {
  position: number;
  resonance: number;
  trim: number;
  slope: '12' | '24';
  character: 'clean' | 'analog';
};

/** Dead zone and the point where resonance is full, in |position| — as in the `.dsp`. */
export const DEAD = 0.03;
export const RES_FULL = 0.15;
export const Q_MIN = 0.707;
export const Q_MAX = 10;
const F0 = 20;
const F1 = 20000;

const smoothstep = (e0: number, e1: number, x: number): number => {
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
};

/** Position (−1…1) → which side and the cutoff. Log sweep per side; inside the dead zone the sound is dry. */
export function sweep(position: number): { side: FilterSide; t: number; fc: number | null } {
  const a = Math.abs(position || 0);
  if (a <= DEAD) return { side: 'off', t: 0, fc: null };
  const t = (a - DEAD) / (1 - DEAD);
  return position < 0
    ? { side: 'lp', t, fc: F1 * (F0 / F1) ** t }
    : { side: 'hp', t, fc: F0 * (F1 / F0) ** t };
}

/** The first stage's Q: resonance fades in over the first part of the travel away from centre. */
export function qFor(position: number, resonance: number): number {
  return Q_MIN + (resonance || 0) * smoothstep(DEAD, RES_FULL, Math.abs(position || 0)) * (Q_MAX - Q_MIN);
}

const kHz = (f: number): string => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz` : `${Math.round(f)} Hz`);

/** Position's readout: the cutoff, or Off at the centre. The side goes on the caption line. */
export const formatPosition = (position: number): string => {
  const { side, fc } = sweep(position);
  return side === 'off' || fc === null ? 'Off' : kHz(fc);
};
export const positionSide = (position: number): string => {
  const { side } = sweep(position);
  return side === 'lp' ? 'Low-pass' : side === 'hp' ? 'High-pass' : '';
};

/** The cutoff as the number shows it: whole Hz, then kHz with a k ("250", "1.2k", "16k"); dashes when off. */
export function cutoffNumeral(position: number): string {
  const { fc } = sweep(position);
  if (fc === null) return '--';
  if (fc < 1000) return String(Math.round(fc));
  return fc < 9950 ? `${(fc / 1000).toFixed(1)}k` : `${Math.round(fc / 1000)}k`;
}

/** How much of the filtered signal is heard: 0 inside the dead zone, 1 from twice its width. */
export const wetFor = (position: number): number => Math.max(0, Math.min(1, (Math.abs(position || 0) - DEAD) / DEAD));

type Complex = [re: number, im: number];
const mul = ([a, b]: Complex, [c, d]: Complex): Complex => [a * c - b * d, a * d + b * c];
const div = ([a, b]: Complex, [c, d]: Complex): Complex => {
  const n = c * c + d * d;
  return [(a * c + b * d) / n, (b * c - a * d) / n];
};

/**
 * Magnitude, dB, of the settled module at frequency f, trim included: the analog prototype of each
 * stage, then `dry + (filtered − dry)·wet` in complex terms, so the centre crossfade is drawn as heard.
 */
export function magnitudeDb(f: number, p: Pick<FiltersValues, 'position' | 'resonance' | 'slope' | 'trim'>): number {
  const s = sweep(p.position);
  const trim = p.trim || 0;
  if (s.side === 'off' || s.fc === null) return trim;
  const w = f / s.fc;
  // H(jw) of one stage: 1 / D (low-pass) or −w² / D (high-pass), D = 1 − w² + j·w/Q.
  const stage = (q: number): Complex => div(s.side === 'lp' ? [1, 0] : [-w * w, 0], [1 - w * w, w / q]);
  let h = stage(qFor(p.position, p.resonance));
  if (p.slope !== '12') h = mul(h, stage(Q_MIN));
  const wet = wetFor(p.position);
  const out: Complex = [1 + (h[0] - 1) * wet, h[1] * wet];
  return 20 * Math.log10(Math.max(Math.hypot(out[0], out[1]), 1e-6)) + trim;
}

// The cut's track, 0…1: the low-pass half, then the high-pass half. The dead zone is ±3 % of the knob,
// too thin to find on a screen: the track gives it TRACK_DEAD of each half (so a key press, 1 % of
// the track, moves the knob's 0.01 step there too), and the rest of each half is the sweep.
const TRACK_DEAD = 0.06;

/** Position → where it stands on the track, 0 (low-pass at 20 Hz) … 1 (high-pass at 20 kHz). */
export function trackAt(position: number): number {
  const a = Math.min(1, Math.abs(position || 0));
  const u = a <= DEAD ? (a / DEAD) * TRACK_DEAD : TRACK_DEAD + ((a - DEAD) / (1 - DEAD)) * (1 - TRACK_DEAD);
  return (1 + Math.sign(position || 0) * u) / 2;
}

/** A place on the track → Position, on the knob's 0.01 step. */
export function positionAt(at: number): number {
  const u = Math.max(-1, Math.min(1, 2 * at - 1));
  const b = Math.abs(u);
  const a = b <= TRACK_DEAD ? (b / TRACK_DEAD) * DEAD : DEAD + ((b - TRACK_DEAD) / (1 - TRACK_DEAD)) * (1 - DEAD);
  return (Math.sign(u) * Math.round(a * 100)) / 100 || 0;
}

/** The frequency axis, plot heights: 20 Hz at Y_LO, 20 kHz at Y_HI, log between. */
const Y_LO = 0.04;
const Y_HI = 0.96;
const DECADES3 = Math.log(F1 / F0);
const yOf = (f: number): number => Y_LO + ((Y_HI - Y_LO) * Math.log(f / F0)) / DECADES3;
const fOf = (y: number): number => F0 * Math.exp(((y - Y_LO) / (Y_HI - Y_LO)) * DECADES3);
/** Where the ground is: the roots are the lows under it. */
const GROUND_F = 200;
/** The leaves' heights. */
const LEAVES = [320, 560, 950, 1600, 2700];
/** How much a part grows at its largest boost, of its own size, and the stem's widest swell. */
const GROW = 0.45;
const STEM_SWELL = 0.1;
/** A part grown this much or more is filled green too: the strong growth round the cut. */
const FILL_FROM = 0.35;
/** The growth's scale: Clean grows in step with the boost up to this many dB; Analog saturates. */
const CLEAN_DB = 16;
const CLEAN_MAX = 1.25;
const ANALOG_MAX = 0.55;
const ANALOG_DB = 10;
/** Ink by level, and the green of what is being taken away: a few steps, one path each. */
const INK_OPS = [0.9, 0.6, 0.35, 0.15];
const CUT_OPS = [0.8, 0.5, 0.25];
/** The output spectrum's frequencies (the host probes the slot there), and its lift onto the stem. */
export const SPECTRUM_FREQS: readonly number[] = Object.freeze(Array.from({ length: 49 }, (_, i) => F0 * (F1 / F0) ** (i / 48)));
const SPECTRUM_LIFT_DB = 36;
const FLOOR_DB = -40;

/** How much a boost of `db` grows a part, 0 at or under 0 dB: Analog rounds it off, as its DSP saturates the peak. */
export function growth(db: number, character: FiltersValues['character']): number {
  if (!(db > 0.25)) return 0;
  return character === 'analog' ? ANALOG_MAX * Math.tanh(db / ANALOG_DB) : Math.min(CLEAN_MAX, db / CLEAN_DB);
}

/** The ink step for a level, or null once it is gone. */
function inkStep(db: number): number | null {
  const a = 10 ** (Math.min(0, db) / 20);
  if (a < 0.05) return null;
  return a >= 0.75 ? 0 : a >= 0.47 ? 1 : a >= 0.25 ? 2 : 3;
}
/** The green step for what is being taken away: strongest mid-fade, gone when it is gone. */
function cutStep(db: number): number | null {
  if (db >= 0) return null;
  const a = 10 ** (db / 20);
  const g = (1 - a) * Math.max(0, 1 + db / 42);
  if (g < 0.1) return null;
  return g >= 0.6 ? 0 : g >= 0.35 ? 1 : 2;
}

/** A line split into runs that share a step, each run one item (its ends shared with the next). */
function runs(pts: readonly Point[], step: (y: number) => number | null, look: (s: number) => SceneItem): SceneItem[] {
  const out: SceneItem[] = [];
  let run: Point[] = [];
  let cur: number | null = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const s = step((pts[i][1] + pts[i + 1][1]) / 2);
    if (s !== cur) {
      if (cur !== null && run.length > 1) out.push({ ...look(cur), pts: run });
      run = [pts[i]];
      cur = s;
    }
    run.push(pts[i + 1]);
  }
  if (cur !== null && run.length > 1) out.push({ ...look(cur), pts: run });
  return out;
}

const path = (fn: (t: number) => Point, n: number): Point[] => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
/** `pts` scaled by `k` about `o`. */
const grown = (pts: readonly Point[], o: Point, k: number): Point[] => pts.map(([x, y]): Point => [o[0] + (x - o[0]) * k, o[1] + (y - o[1]) * k]);

/** The plants last drawn, by their settings and size: the spectrum moves every frame, the plant doesn't. */
const PLANTS = new Map<string, readonly SceneItem[]>();
const PLANTS_KEPT = 8;

/**
 * The plant at the filter's levels, the growth at the cut, and the ground: ~1,500 response points, so
 * built once per settings and size and kept (a few, for the drawer and the play monitor at once).
 */
function plantOf(p: FiltersValues, half: number, unit: number | undefined, off: boolean): readonly SceneItem[] {
  const key = `${p.position} ${p.resonance} ${p.slope} ${p.character} ${half} ${unit} ${off}`;
  const kept = PLANTS.get(key);
  if (kept) {
    // The newest again: a resize's passing sizes leave first, not the plants still on show.
    PLANTS.delete(key);
    PLANTS.set(key, kept);
    return kept;
  }
  const items = drawPlant(p, half, unit, off);
  if (PLANTS.size >= PLANTS_KEPT) PLANTS.delete(PLANTS.keys().next().value!);
  PLANTS.set(key, items);
  return items;
}

function drawPlant(p: FiltersValues, half: number, unit: number | undefined, off: boolean): SceneItem[] {
  const { left, right } = figureBox(half, unit);
  const inner = Math.min(-left, right);
  const s = sweep(p.position);
  const engaged = !off && s.side !== 'off';
  const w = (unit ?? 115) < 200 ? 1.2 : 1.5;
  const db = (y: number): number => (off ? 0 : magnitudeDb(fOf(y), { ...p, trim: 0 }));
  const grow = (y: number): number => growth(db(y), p.character);

  const yG = yOf(GROUND_F);
  const top = yOf(19000);
  const bot = yOf(4600);
  const R = Math.min((top - bot) / 2, inner * 0.62);
  const yc = (top + bot) / 2;
  // The parts, each a line (or a closed outline, `o` its root, for the growth).
  type Part = { pts: Point[]; o: Point; close?: boolean };
  const parts: Part[] = [];
  // The stem from the ground to the flower, and the tap root under it.
  const stem = path((t): Point => [Math.sin(t * 5) * 0.004, yG + (yc - R * 0.2 - yG) * t], 40);
  const tap = path((t): Point => [Math.sin(t * 6) * 0.005, yG - (yG - Y_LO - 0.01) * t], 20);
  // Six roots spreading out and down.
  const Wr = inner * 0.66;
  for (const [dir, sp, dp] of [[-1, 0.95, 0.62], [1, 0.9, 0.7], [-1, 0.62, 0.92], [1, 0.58, 0.98], [-1, 0.3, 0.8], [1, 0.34, 0.86]]) {
    parts.push({ pts: path((t): Point => [dir * Wr * sp * (1 - (1 - t) ** 2), yG - 0.01 - (yG - Y_LO - 0.01) * dp * t ** 1.15], 18), o: [0, yG - 0.01] });
  }
  // Five leaves, alternating, smaller up the stem: each one closed outline and its midrib.
  const Lw = Math.min(inner * 0.66, (yc - yG) * 0.62);
  LEAVES.forEach((f, i) => {
    const side = i % 2 ? 1 : -1;
    const y = yOf(f);
    const L = Lw * (1 - i * 0.11);
    const upper = path((t): Point => [side * L * t, y + L * 0.42 * t + Math.sin(Math.PI * t) * L * 0.17], 14);
    const lower = path((t): Point => [side * L * t, y + L * 0.42 * t - Math.sin(Math.PI * t) * L * 0.13], 14);
    parts.push({ pts: [...upper, ...lower.reverse().slice(1)], o: [0, y], close: true });
    parts.push({ pts: path((t): Point => [side * L * 0.85 * t, y + L * 0.36 * t], 6), o: [0, y] });
  });
  // The flower: eight petals round a small heart.
  for (let j = 0; j < 8; j++) {
    const a = (Math.PI * 2 * j) / 8 + Math.PI / 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    parts.push({
      pts: path((t): Point => {
        const th = Math.PI * 2 * t;
        const u = R * 0.5 + Math.cos(th) * R * 0.42;
        const v = Math.sin(th) * R * 0.17;
        return [ca * u - sa * v, yc + sa * u + ca * v];
      }, 22),
      o: [0, yc], close: true,
    });
  }
  parts.push({ pts: path((t): Point => [Math.cos(t * Math.PI * 2) * R * 0.16, yc + Math.sin(t * Math.PI * 2) * R * 0.16], 14), o: [0, yc], close: true });

  const scene: SceneItem[] = [];
  // The growth first, under the plant: the stem swells where the level is over 0 dB, and each part
  // over it is drawn again, larger, from its root: a green outline, filled where it grows most.
  const fills: SceneItem[] = [];
  const edges: SceneItem[] = [];
  const curve = p.character === 'analog';
  if (engaged) {
    // The stem's swell: one outline per stretch over 0 dB (one, round the peak).
    const ys = path((t): Point => [0, Y_LO + (yc - Y_LO) * t], 120).map(([, y]) => y);
    let stretch: number[] = [];
    const swell = (): void => {
      if (stretch.length > 2) {
        const outline: Point[] = [
          ...stretch.map((y): Point => [-(0.006 + STEM_SWELL * grow(y)), y]),
          ...stretch.map((y): Point => [0.006 + STEM_SWELL * grow(y), y]).reverse(),
        ];
        fills.push({ pts: outline, close: true, curve, ink: 'none', fill: 'accent', fillOp: 0.22 });
        edges.push({ pts: outline, close: true, curve, ink: 'accent', w: 1 });
      }
      stretch = [];
    };
    for (const y of ys) {
      if (grow(y) > 0) stretch.push(y);
      else swell();
    }
    swell();
    for (const part of parts) {
      const ym = part.pts.reduce((sum, q) => sum + q[1], 0) / part.pts.length;
      const g = grow(ym);
      if (g <= 0) continue;
      const big = grown(part.pts, part.o, 1 + GROW * g);
      if (part.close && g >= FILL_FROM) fills.push({ pts: big, close: true, curve, ink: 'none', fill: 'accent', fillOp: 0.22 });
      edges.push({ pts: big, close: part.close, curve, ink: 'accent', w });
    }
  }
  scene.push(...fills);

  // The plant at its levels: ink as loud as it is heard, green where it is being taken away.
  const lines: Point[][] = [stem, tap, ...parts.map((part) => (part.close ? [...part.pts, part.pts[0]] : part.pts))];
  const inkStepAt = (y: number): number | null => inkStep(db(y));
  const cutStepAt = (y: number): number | null => cutStep(db(y));
  for (const line of lines) scene.push(...runs(line, cutStepAt, (k) => ({ ink: 'accent', w, op: CUT_OPS[k] })));
  scene.push(...edges);
  for (const line of lines) scene.push(...runs(line, inkStepAt, (k) => ({ ink: 'fg', w, op: INK_OPS[k] })));
  // The ground.
  scene.push({ pts: [[-inner * 0.85, yG], [inner * 0.85, yG]], ink: 'muted', w: 1, op: 0.5, dash: '3 3' });
  return scene;
}

/**
 * The scene: the plant at the filter's levels, the growth at the cut, the cut, the number and the meter.
 * `half`, `unit` are the frame's; `off` (bypassed) draws the plant whole.
 */
export function plantScene(
  p: FiltersValues, spectrum: readonly number[] | null, half: number, unit: number | undefined, off: boolean,
): SceneItem[] {
  const { left, right } = figureBox(half, unit);
  const s = sweep(p.position);
  const engaged = !off && s.side !== 'off';
  const scene: SceneItem[] = [...plantOf(p, half, unit, off)];

  // The sound now: the output's spectrum, a short line across the stem at each probed frequency.
  if (spectrum && spectrum.length === SPECTRUM_FREQS.length && !off) {
    const comb: Point[] = [];
    SPECTRUM_FREQS.forEach((f, i) => {
      const level = Math.max(0, Math.min(1.4, 1 + ((spectrum[i] ?? -120) + SPECTRUM_LIFT_DB - 6) / -FLOOR_DB));
      const h = 0.05 * level;
      const y = yOf(f);
      if (h > 0.003) comb.push([0, y], [-h, y], [h, y], [0, y]);
    });
    if (comb.length) scene.push({ pts: comb, ink: 'fg', w: 1, op: 0.4 });
  }

  // The cut: a line across the plant at the cutoff, teeth on the side it takes away, a handle at its
  // right end. Dry, it rests dashed at the top.
  const x0 = left + 0.02;
  const x1 = right - 0.02;
  if (s.fc !== null && !off) {
    const y = yOf(s.fc);
    const dir = s.side === 'lp' ? 1 : -1;
    const step = 0.06;
    const teeth: Point[] = [[x0, y]];
    for (let x = x0 + 0.03; x < x1 - 0.08; x += step) teeth.push([x, y], [x + 0.022, y + dir * 0.03], [x + 0.022, y]);
    scene.push({ pts: teeth, ink: 'accent', w: 1, op: 0.6 });
    scene.push({ pts: [[x0, y], [x1, y]], ink: 'accent', w: 1.4 });
    scene.push({ c: [x1 - 0.035, y], r: 4.5, fill: 'accent', ink: 'bg', w: 1.5 });
  } else {
    const y = Y_HI + 0.015;
    scene.push({ pts: [[x0, y], [x1, y]], ink: 'muted', w: 1, op: 0.6, dash: '3 3' });
    scene.push({ c: [x1 - 0.035, y], r: 4, fill: 'bg', ink: 'muted', w: 1.3, op: 0.8 });
  }

  // The number: the cutoff. The meter: Resonance, lit once it is heard.
  scene.push(...screenNumeral(cutoffNumeral(p.position), half, unit, engaged));
  scene.push(...screenMeter(half, unit, p.resonance || 0, { lit: engaged && (p.resonance || 0) > 0 && Math.abs(p.position) > DEAD }));
  return scene;
}

/**
 * The cut's drag, along an upright line: the slider's 0…1 is the track's (Position with its widened
 * dead zone), and one sweep side spans the axis, so the cut stays under the finger as it moves.
 */
const CUT_LENGTH = (Y_HI - Y_LO) / (0.5 * (1 - TRACK_DEAD));


const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The screen for a set of stored values (missing keys read as the default). */
export function filtersScreen(values: Partial<FiltersValues> | ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, onParamChange, onParamCommit, mappings = {}, playing = false, spectrum = null } = options;
  const p: FiltersValues = {
    position: Math.max(-1, Math.min(1, num(values.position, 0))),
    resonance: Math.max(0, Math.min(1, num(values.resonance, 0))),
    trim: num(values.trim, 0),
    slope: values.slope === '12' ? '12' : '24',
    character: values.character === 'analog' ? 'analog' : 'clean',
  };
  const s = sweep(p.position);
  const engaged = !bypassed && s.side !== 'off';

  // The cut, dragged anywhere on the plant. An axis driving Position leaves it a reading.
  const draggable = !!(onParamChange || onParamCommit) && !mappings.position;
  const set = (at: number, commit: boolean): void => {
    const v = positionAt(at);
    onParamChange?.('position', v);
    if (commit) onParamCommit?.('position', v);
  };
  const live = playing && spectrum && spectrum.length ? spectrum : null;

  return {
    label: 'Plant',
    state: bypassed ? 'bypassed' : engaged ? 'engaged' : 'neutral',
    stateLabel: bypassed ? 'Bypassed' : s.side === 'lp' ? 'Low-pass' : s.side === 'hp' ? 'High-pass' : 'Off',
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => plantScene(p, live, half, unit, bypassed),
    sliders: ({ half, unit }: ModuleScreenSceneFrame) => {
      const { left, right } = figureBox(half, unit);
      return [{
        id: 'position',
        label: 'Position',
        // Upright, so dragging up raises the cut; the plant between the rails is the target.
        from: [0, 0],
        to: [0, CUT_LENGTH],
        area: [left, 0, right, 1],
        at: trackAt(p.position),
        reset: 0.5,
        steps: 100,
        ...(draggable ? { onChange: (v: number) => set(v, false), onCommit: (v: number) => set(v, true) } : {}),
      }];
    },
    readouts: [{ label: 'Level', value: dbText(p.trim) }],
  };
}

export default filtersScreen;
