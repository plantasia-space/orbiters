/**
 * The Analog Drum Synth's screen, in the drawer (beside the kit's sections) and in a monitor (play,
 * the Visual step): the kit's sixteen pads, four across, each drawn as its own wave wrapped round a
 * ring. The kit's four that play best live hold the corners (the manifest's `screen`): Tune the
 * number, Decay the meter, Tone and Drive the right rail's ladders, which can be played for a moment
 * (Shift as they're let go, or tap then drag, glides them back).
 *
 * - A ring's edge is the pad's wave over one turn, from its own values with the kit row folded in,
 *   the voice's maths: the oscillators' morph (sine, triangle, saw, square), Osc 2 at its interval and
 *   mix, the noise, the pitch (more waves round the ring as it rises, the pitch envelope's sweep while
 *   it rings), the cutoff (fewer harmonics: a smoother edge) and the drive (the wave squared off).
 * - Idle: the ring in the ink, faint. Sounding: it swells, its wave deepens and it fills in the accent
 *   with the pad's amp envelope (three steps), so Decay is how long it glows.
 * - Selected: an accent circle round it. Muted: dashed and faint, and it never lights.
 * - Tap a ring: the pad is picked (the drawer's Sound shows it) and auditioned. Shift-tap, or hold it:
 *   it mutes, or sounds again.
 *
 * A picture, not the DSP: the wave is drawn from the pad's values, one window per ring.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { KIT_PAD_PAGE, findParam, isNumberParam, type ModuleScreenOptions, type PanelContext, type ParamValues } from '../../../schema';
import { AUDITION_VELOCITY, figureBox, screenMeter, screenNumeral, tuneText } from '../../../screenKit';

export { tuneText };
import { positionOf } from '../../../screenControls';
import { MODULE_MANIFEST } from './manifest';
import { PADS, PAD_COUNT, ampAt, muteKey, nn, padMuted, padName, padNow, padValue } from './pads';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

/** The page the picked pad is kept in (the drawer's Sound shows it). */
export const PAD_GROUP = KIT_PAD_PAGE;

/** Each pad's level now, 0 … 1, and seconds since its strike, from the notes sounding on the instrument (display only). */
export function padLevels(values: ParamValues, context: PanelContext | undefined): { level: number[]; t: number[] } {
  const level = new Array<number>(PAD_COUNT).fill(0);
  const t = new Array<number>(PAD_COUNT).fill(Infinity);
  for (const voice of context?.voices ?? []) {
    const pad = PADS.findIndex((p) => p.key === voice.key);
    if (pad < 0) continue;
    const a = ampAt(padNow(values, pad + 1), voice.t * 1000);
    if (a > level[pad]) {
      level[pad] = a;
      t[pad] = voice.t;
    }
  }
  return { level, t };
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
/** The light in three steps: few distinct looks while a pad rings out. */
const step3 = (a: number): number => (a > 0.66 ? 0.5 : a > 0.33 ? 0.32 : 0.16);
/** Points round a ring: enough for a hat's fast wave at the drawer's size. */
const RING_POINTS = 96;
/** The most harmonics a wave is drawn with (the cutoff takes them away). */
const HARMONICS = 9;

/** The voice's morph (analogDrumSynth.dsp): sine · triangle · saw · square, each weighted by a hat, w = shape · 3; band-limited to `n` harmonics. */
export function morph(ph: number, shape: number, n: number): number {
  const w = clamp(shape, 0, 100) / 100 * 3;
  const hat = (k: number) => Math.max(0, 1 - Math.abs(w - k));
  let tri = 0;
  let saw = 0;
  let sq = 0;
  for (let k = 1; k <= n; k += 1) {
    const s = Math.sin(2 * Math.PI * k * ph);
    saw += (s / k) * 0.6;
    if (k % 2) {
      sq += (s / k) * 1.15;
      tri += (((k - 1) / 2) % 2 ? -1 : 1) * s / (k * k) * 0.81;
    }
  }
  return Math.sin(2 * Math.PI * ph) * hat(0) + tri * hat(1) + saw * hat(2) + sq * hat(3);
}

/** A steady pseudo-random −1 … 1 for an integer (the noise along a ring). */
const noiseAt = (k: number): number => {
  const x = Math.sin(k * 127.1) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

/**
 * Pad n's wave round its ring, −1 … 1 at RING_POINTS phases, `t` seconds into its strike (Infinity:
 * at rest). `seed` moves the noise while it rings.
 */
export function padWave(values: ParamValues, pad: number, t: number, seed: number): number[] {
  const now = padNow(values, pad);
  const v = (base: Parameters<typeof padValue>[2]) => padValue(values, pad, base);
  const ms = Number.isFinite(t) ? t * 1000 : Infinity;
  const sweep = Number.isFinite(ms) ? v('pitch') * Math.exp(-ms / Math.max(1, now.pitchDecay)) : 0;
  const hz = now.tune * 2 ** (sweep / 12);
  // The pitch read as waves round the ring: two for a kick, about a dozen for a hat.
  const cycles = clamp(Math.round(1.5 + Math.log2(Math.max(20, hz) / 30) * 2.2), 1, 18);
  const n = clamp(Math.floor(now.cutoff / Math.max(20, hz)), 1, HARMONICS);
  // Osc 2 turns a whole number of times round the ring, its interval's nearest, so the ring closes.
  const cycles2 = Math.max(1, Math.round(cycles * 2 ** (v('interval') / 12)));
  const shape1 = v('shape1');
  const shape2 = v('shape2');
  const mix = clamp(v('mix'), 0, 100) / 100;
  const noise = clamp(v('noise'), 0, 100) / 100;
  const dark = Math.min(1, now.cutoff / 6000);
  const drive = 1 + (now.drive / 100) * 4;
  const norm = Math.tanh(drive);
  const out: number[] = [];
  for (let k = 0; k < RING_POINTS; k += 1) {
    const ph = k / RING_POINTS;
    const tone = morph((ph * cycles) % 1, shape1, n) * (1 - mix) + morph((ph * cycles2) % 1, shape2, n) * mix;
    const s = tone * (1 - noise) + noiseAt(Math.floor(ph * 90) + seed) * dark * noise;
    out.push(Math.tanh(s * drive) / norm);
  }
  return out;
}

/** The rings' grid between the rails: each pad's centre and the radius, scene units. */
export function ringGrid(half: number, unit: number | undefined): { r: number; at: (pad: number) => P } {
  const { left, right, edge } = figureBox(half, unit);
  const top = 1 - edge;
  const bottom = edge;
  const cw = (right - left) / 4;
  const ch = (top - bottom) / 4;
  const r = Math.min(cw, ch) * 0.36;
  return { r, at: (pad) => { const i = pad - 1; return [left + cw * ((i % 4) + 0.5), top - ch * (Math.floor(i / 4) + 0.5)]; } };
}

/**
 * A pad's wave at rest: it changes only with the values, so it is kept per values object (the host
 * hands the screen a new one when a value changes) and only sounding pads are drawn again each frame.
 */
const resting = new WeakMap<ParamValues, number[][]>();
function restingWave(values: ParamValues, pad: number): number[] {
  let waves = resting.get(values);
  if (!waves) resting.set(values, (waves = []));
  return (waves[pad - 1] ??= padWave(values, pad, Infinity, pad * 13));
}

/** Decay's factor as its knob stands, 0 … 1 on its own curve: where the meter's needle points. */
const DECAY = findParam(MODULE_MANIFEST, 'decayScale');
const decayAt = (values: ParamValues): number => (DECAY && isNumberParam(DECAY) ? positionOf(DECAY, Number(values.decayScale ?? DECAY.default)) : 0.5);


/** The kit as a scene: the rings, the picked one circled (0: none), the number (Tune) and the meter (Decay). */
export function kitScene(values: ParamValues, selected: number, lights: { level: number[]; t: number[] }, frame: ModuleScreenSceneFrame): Item[] {
  const { half, unit } = frame;
  const { r, at } = ringGrid(half, unit);
  const scene: Item[] = [];
  for (let pad = 1; pad <= PAD_COUNT; pad += 1) {
    const [cx, cy] = at(pad);
    const muted = padMuted(values, pad);
    const a = muted ? 0 : lights.level[pad - 1];
    const lit = a > 0.04;
    const t = lit ? lights.t[pad - 1] : Infinity;
    // While it rings the noise moves twenty times a second; at rest it holds still.
    const wave = lit ? padWave(values, pad, t, Math.floor(t * 20) * 7) : restingWave(values, pad);
    const depth = 0.11 + 0.18 * a;
    const R = r * (1 + 0.18 * a);
    const pts = wave.map((w, k): P => {
      const th = (k / RING_POINTS) * 2 * Math.PI + Math.PI / 2;
      const rr = R * (1 + depth * w);
      return [cx + rr * Math.cos(th), cy + rr * Math.sin(th)];
    });
    scene.push({
      pts, close: true, w: lit ? 1.3 : 1,
      ...(muted ? { ink: 'muted', op: 0.5, dash: '2 3' } : lit ? { ink: 'accent', fill: 'accent', fillOp: step3(a) } : { ink: 'fg', op: 0.55 }),
    });
    if (pad === selected) scene.push({ c: [cx, cy], r: r * 1.42 * (unit || 100), ink: 'accent', w: 1 });
  }
  const tune = Number(values.tune ?? 0);
  scene.push(...screenNumeral(tuneText(tune), half, unit, Math.round(tune * 10) !== 0));
  scene.push(...screenMeter(half, unit, decayAt(values)));
  return scene;
}

export function analogDrumScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, pages = {}, onPageChange, onParamCommit, onAudition, context } = options;
  const lights = padLevels(values, context);
  // The picked pad, where the host keeps one (the drawer); a monitor keeps none and names the pad
  // sounding loudest instead.
  const picked = pages[PAD_GROUP] === undefined ? 0 : clamp(Math.round(Number(pages[PAD_GROUP])) + 1, 1, PAD_COUNT);
  const loudest = lights.level.reduce((best, a, i) => (a > 0.04 && a > (lights.level[best - 1] ?? 0) ? i + 1 : best), 0);
  const named = picked || loudest;
  const taps = (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => {
    const { r, at } = ringGrid(frame.half, frame.unit);
    return PADS.map(({ n, key }): ModuleScreenTap => {
      const muted = padMuted(values, n);
      return {
        c: at(n),
        r: Math.max(12, Math.round(r * 1.3 * frame.unit)),
        label: `Pad ${nn(n)} · ${padName(values, n)}${muted ? ' (muted)' : ''}. Tap to play it, Shift-tap or hold to ${muted ? 'unmute' : 'mute'}`,
        plays: true,
        onTap: () => {
          onPageChange?.(PAD_GROUP, n - 1);
          if (!muted) onAudition?.(key, AUDITION_VELOCITY);
        },
        ...(onParamCommit ? { onAlt: () => onParamCommit(muteKey(n), muted ? 0 : 1) } : {}),
      };
    });
  };
  return {
    label: 'Kit',
    state: bypassed ? 'bypassed' : 'engaged',
    stateLabel: named ? `${nn(named)} ${padName(values, named)}` : `${PAD_COUNT} pads`,
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => kitScene(values, picked, lights, frame),
    taps,
  };
}
