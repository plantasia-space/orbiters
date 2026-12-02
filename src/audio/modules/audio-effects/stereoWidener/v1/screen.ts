/**
 * The Stereo widener's screen, Dandelion: a seed head on a stem. Every seed is a band of the sound
 * (14, 50 Hz … 12 kHz, low the short inner seeds, high the long outer ones) and its angle from
 * straight up is where that band sits between the speakers: up is the middle, level with the dotted
 * horizon a speaker, below it out of phase (dashed, drooping). Drawn for play's landscape box (1.5 to 3:1):
 * the dandelion about two thirds of the plot's height, the seed fan a solid (a faint accent fill under the
 * seeds), the leaf filled; the waves reach the plot's top.
 *
 *   a band's place  Width × Bass mono's cut at that band × (the source's place + Spread × the 12 ms
 *                   copy's comb there): the .dsp's maths, sampled at the bands
 *   Width           how far the clock opens; the dot numeral bottom left
 *   Spread          on a mono sound the seeds part, alternately left and right; it tilts the waves
 *   Bass mono       the left leaf slides up the stem: at the ground when Off, under the head at 500 Hz
 *   waves           while a signal plays, a semicircle leaves the head every 0.8 s and rises for 3.2 s:
 *                   its span is the image's width, its start Bass mono's. None at rest, none at the bypass
 *
 * The source's places come from the `imageIn` reading (its real width scales a fixed stand-in pattern,
 * so a mono input reads all 0); without a signal the picture shows a typical stereo mix. The
 * correlation readout is the output's (`image`). The unit's `clock` moves it, as every moving screen:
 * nothing moves at rest.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { hull, hzText, liveClock, lowCutText, percentText as pct, screenMeter, screenNumeral } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** The readings: the input's and the output's mid and side, packed `mid · 32 + side` in twentieths. */
export const IMAGE_IN = 'imageIn';
export const IMAGE = 'image';

/** Bass mono is Off up to here (the .dsp's own threshold), Hz. */
export const BASS_OFF = 20.5;
/** Bass mono: "Off" at 20 Hz. */
export const bassText = lowCutText;
/** A correlation, signed to two places ("+0.14", "−0.21"). */
export const signed2 = (v: number): string => `${v >= 0.005 ? '+' : v <= -0.005 ? '−' : ''}${Math.abs(v).toFixed(2)}`;

//---------------------------------- the bands and the model ------------------------------------
export const NB = 14;
const F_LO = 50;
const F_HI = 12000;
/** Band centres, log-spaced 50 Hz … 12 kHz. */
export const BANDS: readonly number[] = Array.from({ length: NB }, (_, i) => F_LO * (F_HI / F_LO) ** (i / (NB - 1)));
/** A stereo mix's places: spread evenly over −1 … 1 in a fixed shuffled order (mean p² = ⅓: correlation 0.50). */
const MIX: readonly number[] = [0.354, -0.791, 0.074, 0.642, -0.354, 0.931, -0.074, -0.642, 0.503, -0.931, 0.214, -0.503, 0.791, -0.214];
const MIX_RMS = Math.sqrt(1 / 3);
/** The input's mid (twentieths) from which a side of 0 means a mono source. */
const MONO_MID = 4;
/** Spread's copy, seconds. */
const DELAY = 0.012;
/** Bass mono's 4-pole Butterworth high-pass, its magnitude at f (1 when Off). */
export const bassGain = (f: number, fc: number): number => {
  if (fc <= BASS_OFF) return 1;
  const r = (f / fc) ** 4;
  return r / Math.sqrt(1 + r * r);
};

/** A packed reading as its mid and side (0 … 20 each). */
export const unpack = (v: unknown): { mid: number; side: number } => {
  const n = Math.max(0, Math.round(num(v, 0)));
  return { mid: Math.floor(n / 32), side: n % 32 };
};
/** The correlation of a mid and a side level: (mid² − side²) / (mid² + side²). */
const corrOf = (mid: number, side: number): number => (mid * mid - side * side) / Math.max(1e-9, mid * mid + side * side);

export interface ImgState {
  width: number; spread: number; bass: number; w: number; k: number;
  /** The source's places, each band's place out, and the output's correlation. */
  src: number[]; pos: number[]; corr: number;
  /** The bypass (Width 100 %, Spread 0 %, Bass mono Off); a mono input with nothing to open it. */
  still: boolean; monoIn: boolean; bassOn: boolean;
  /** A signal is playing through a working module: the waves run. */
  live: boolean; t: number;
}

/** How fast the picture follows the source's width and the correlation, seconds (one-pole). */
const EASE_S = 0.4;
/** How long the waves keep running after the input last read above silence, seconds. */
const HEARD_S = 0.8;
/** Past this gap between frames a panel starts again from the readings. */
const STALE_S = 2;
const heldBy = new WeakMap<object, { t: number; ratio: number; corr: number | null; heard: number }>();

/**
 * The readings as the picture shows them, per panel (`owner`): the source's width and the output's
 * correlation eased over EASE_S, held through a quiet moment (a note's release, a gap between notes,
 * where the twentieths round down), and the waves kept running for HEARD_S after the sound dips. The raw
 * readings step with every attack and release; drawn as they come, the seeds and the waves jump.
 */
export function heldReadings(owner: object | undefined, ratio: number | null, corr: number | null, sounding: boolean, t: number)
  : { ratio: number | null; corr: number | null; heard: boolean } {
  if (!owner) return { ratio, corr, heard: sounding };
  let h = heldBy.get(owner);
  if (!h || t - h.t > STALE_S || t < h.t) {
    if (ratio === null && !sounding) return { ratio, corr, heard: false };
    h = { t, ratio: ratio ?? MIX_RMS, corr, heard: sounding ? t : -Infinity };
    heldBy.set(owner, h);
  }
  const a = 1 - Math.exp(-Math.min(0.25, t - h.t) / EASE_S);
  if (ratio !== null) {
    h.ratio += (ratio - h.ratio) * a;
    // A mono source settles on exactly mono.
    if (ratio === 0 && h.ratio < 0.01) h.ratio = 0;
  }
  if (corr !== null) h.corr = h.corr === null ? corr : h.corr + (corr - h.corr) * a;
  if (sounding) h.heard = t;
  h.t = t;
  return { ratio: h.ratio, corr: h.corr, heard: t - h.heard < HEARD_S };
}

/**
 * What the picture reads: the knobs, and while a signal plays the readings (`imageIn` for the source's
 * width, `image` for the correlation). `t` is the panel's time while it moves (null: still); with an
 * `owner` (the panel) the readings are eased and held (heldReadings).
 */
export function imgState(values: ParamValues, readings: Readonly<Record<string, number>> | null = null, t: number | null = null, owner?: object): ImgState {
  const width = clamp(num(values.width, 100), 0, 200);
  const spread = clamp(num(values.spread, 0), 0, 100);
  const bass = clamp(num(values.bassMono, 20), 20, 500);
  const w = width / 100;
  const k = spread / 100;
  const still = width === 100 && spread === 0 && bass <= BASS_OFF;
  const moving = t !== null;
  const input = readings ? unpack(readings[IMAGE_IN]) : null;
  const sounding = !!input && input.mid + input.side > 0;
  // The source's width: side / mid of the input (a pure side reads as wide as the picture goes). The
  // reading is in twentieths, so a quiet source's side can round to 0: it reads as mono only once its
  // mid is loud enough (≥ 4/20) for a side of 0 to mean one.
  const known = sounding && (input.side > 0 || input.mid >= MONO_MID);
  const rawRatio = known ? (input.mid > 0 ? Math.min(3, input.side / input.mid) : 3) : null;
  const out = readings && sounding ? unpack(readings[IMAGE]) : null;
  const rawCorr = out && out.mid + out.side > 0 ? corrOf(out.mid, out.side) : null;
  const held = moving ? heldReadings(owner, rawRatio, rawCorr, sounding, t) : { ratio: rawRatio, corr: rawCorr, heard: sounding };
  // Without a reading yet, the stand-in mix as it is.
  const ratio = held.ratio ?? MIX_RMS;
  const mono = ratio === 0;
  const src = MIX.map((b, i) => (b * ratio) / MIX_RMS * (moving && !mono ? 1 + 0.12 * Math.sin(2 * Math.PI * 0.06 * t + i * 1.7) : 1));
  const pos = BANDS.map((f, i) => w * bassGain(f, bass) * (src[i] + k * Math.cos(2 * Math.PI * f * DELAY)));
  // The correlation: the output's own while it sounds, else the model's from the powers (the mid's 1,
  // the side's w² · (the source's + k²) under Bass mono's average gain).
  const hb2 = BANDS.reduce((a, f) => a + bassGain(f, bass) ** 2, 0) / NB;
  const ps = w * w * hb2 * (ratio * ratio + k * k);
  const corr = held.corr ?? (1 - ps) / (1 + ps);
  return {
    width, spread, bass, w, k, src, pos, corr, still,
    monoIn: mono && spread === 0, bassOn: bass > BASS_OFF,
    live: moving && held.heard && !still, t: t ?? 0,
  };
}

const rms = (xs: readonly number[]): number => Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / xs.length);

/** As is · 100 % (the bypass) · Mono in · try Spread · Mono · Phasey · Narrow (narrower, or Bass mono alone) · Wide. */
export const wordOf = (s: ImgState): string =>
  (s.still ? 'As is · 100 %'
    : s.monoIn && s.width > 0 ? 'Mono in · try Spread'
      : s.width === 0 || s.pos.every((q) => Math.abs(q) < 0.02) ? 'Mono'
        : s.corr < 0 ? 'Phasey'
          // The image drawn narrower than the source's (Width under 100 %, or Bass mono alone), or not.
          : rms(s.pos) < rms(s.src) ? 'Narrow' : 'Wide');

export function readoutsOf(s: ImgState): ModulePanelScreen['readouts'] {
  return [
    { label: 'Width', value: `${pct(s.width)}${s.spread > 0 ? ` · Spread ${pct(s.spread)}` : ''}`, tone: 'accent' },
    { label: '', value: `${s.corr < 0 ? 'out of phase' : 'in phase'} ${signed2(s.corr)}${s.bassOn ? ` · mono under ${hzText(s.bass)}` : ''}` },
  ];
}

//---------------------------------- the picture ------------------------------------------------
/** A wave leaves the head every WAVE_S seconds and lives WAVE_LIFE seconds. */
export const WAVE_S = 0.8;
export const WAVE_LIFE = 3.2;
const LMAX = 0.36;
/** The waves rise this far from the head (the plot's top, clear of the corner words). */
const WAVE_REACH = 0.47;

/** Dandelion at the screen's half-width `half`. */
export function dandelionScene(s: ImgState, half: number, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  const ink = (i: Ink): Ink => (s.still ? 'muted' : i);
  const gy = 0.1;
  // Centred on the box.
  const cx = 0;
  const cy = 0.44;
  const sway = s.live ? 0.006 * Math.sin(s.t * 0.9) : 0;
  const hx = cx + sway;
  const scene: SceneItem[] = [];
  scene.push({ pts: [[cx - 0.45, gy], [cx + 0.45, gy]], ink: 'muted', w: 1, op: 0.45 });
  // The stem.
  scene.push({ pts: [[cx, gy], [cx + 0.012, (gy + cy) / 2], [hx, cy - 0.03]], curve: true, ink: ink('fg'), w: 1.3 });
  // Bass mono: the leaf, from the ground (Off) up the stem to just under the head (500 Hz), log in the cut.
  const bf = s.bassOn ? clamp(Math.log(s.bass / 20) / Math.log(25), 0, 1) : 0;
  const ly = gy + 0.03 + (cy - 0.14 - gy - 0.03) * bf;
  const lx = cx + 0.012 * Math.sin((Math.PI * (ly - gy)) / (cy - gy));
  scene.push({ pts: [[lx, ly], [lx - 0.1, ly + 0.085], [lx - 0.21, ly + 0.085], [lx - 0.09, ly + 0.025]], close: true, curve: true, ink: ink('fg'), w: 1.3, fill: ink('fg'), fillOp: 0.07 });
  // The speakers: the dotted horizon through the head; the longest seed's reach as a faint dotted arc.
  scene.push({ pts: [[hx - LMAX - 0.06, cy], [hx + LMAX + 0.06, cy]], ink: 'muted', w: 1, op: 0.55, dash: '1 3' });
  scene.push({
    pts: Array.from({ length: 13 }, (_, k): Point => { const a = -Math.PI / 2 + (Math.PI * k) / 12; return [hx + LMAX * Math.sin(a), cy + LMAX * Math.cos(a)]; }),
    curve: true, ink: 'muted', w: 1, op: 0.35, dash: '1 4',
  });
  // The waves: span from the image's width (the seeds' RMS place), tilt from Spread, start from Bass
  // mono. A wave grows in and thins out by its span, never by its opacity (one stroke style for all).
  if (s.live) {
    const pr = Math.sqrt(s.pos.reduce((a, q) => a + q * q, 0) / NB);
    const spanHalf = clamp((Math.PI / 2) * Math.min(1.9, 1.5 * pr), 0.32, 0.55 * Math.PI);
    const r0 = 0.1 + 0.12 * bf;
    const r1 = WAVE_REACH;
    for (let j = 0; j < Math.ceil(WAVE_LIFE / WAVE_S); j++) {
      const n = Math.floor(s.t / WAVE_S) - j;
      const f = (s.t - n * WAVE_S) / WAVE_LIFE;
      if (f < 0 || f >= 1) continue;
      const env = Math.sin(Math.PI * Math.min(1, f * 1.4)) ** 0.7;
      if (env < 0.04) continue;
      const r = r0 + (r1 - r0) * f;
      const hw = spanHalf * (0.25 + 0.75 * env);
      const tilt = (n % 2 ? 1 : -1) * s.k * 0.24;
      scene.push({
        pts: Array.from({ length: 15 }, (_, k): Point => { const a = tilt - hw + (2 * hw * k) / 14; return [hx + r * Math.sin(a), cy + r * Math.cos(a)]; }),
        curve: true, ink: 'accent', w: 1.2, op: 0.7,
      });
    }
  }
  // The finish: the seed fan a solid, its outline filled under the seeds.
  const tips = s.pos.map((q, i): Point => {
    const a = (clamp(q, -1.9, 1.9) * Math.PI) / 2;
    const L = 0.12 + ((LMAX - 0.12) * i) / (NB - 1);
    return [hx + L * Math.sin(a), cy + L * Math.cos(a)];
  });
  scene.push({ pts: hull([[hx, cy], ...tips]), close: true, ink: 'none', fill: ink('accent'), fillOp: s.still ? 0.07 : 0.12 });
  // The seeds: angle = place × 90°, past ±1 below the horizon (out of phase); length grows with the band.
  s.pos.forEach((q, i) => {
    const r = clamp(q, -1.9, 1.9);
    const a = (r * Math.PI) / 2;
    const L = 0.12 + ((LMAX - 0.12) * i) / (NB - 1);
    const out = Math.abs(r) > 1;
    const tip: Point = [hx + L * Math.sin(a), cy + L * Math.cos(a)];
    scene.push({ pts: [[hx, cy], tip], ink: ink(out ? 'fg' : 'accent'), w: 1.1, ...(out ? { dash: '3 2' } : {}) });
    scene.push({ c: tip, r: 2.6, fill: ink('accent'), ink: 'none' });
  });
  scene.push({ c: [hx, cy], r: 4, fill: ink('fg'), ink: 'none' });
  // Width, the dot numeral left of the dandelion, growing with the plot and never into it (or its waves).
  const text = String(Math.round(s.width));
  scene.push(...screenNumeral(text, H, unit, !s.still));
  return scene;
}

export function stereoWidenerScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  // The unit's clock moves the picture (null at rest, so it holds still), as every moving screen.
  const t = options.bypassed ? null : liveClock(options);
  const readings = options.playing ? options.readings ?? null : null;
  const s = imgState(values, readings, t, options.owner ?? options.context);
  return {
    label: 'Image',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.still ? 'neutral' : 'engaged', stateLabel: wordOf(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    // The meter: Dry/wet (the left rail's foot).
    scene: ({ half, unit }: ModuleScreenSceneFrame) => [...dandelionScene(s, half, unit), ...screenMeter(Math.max(0.6, half), unit, Math.min(1, Math.max(0, num(values.mix, 100) / 100)), { lit: !s.still })],
    readouts: readoutsOf(s),
  };
}

export default stereoWidenerScreen;
