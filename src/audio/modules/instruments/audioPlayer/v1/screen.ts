// The audio player's screen, Speed → pitch, as a picture: a plant whose height is the pitch heard, on
// ground that runs at Speed, its head saying how the track is played (a cassette in Tape, a seed pod
// holding the track's wave in Stretch). A picture of the pitch rule in unit.ts, not of the sound.

import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues, TrackReading } from '../../../schema';
import { findParam, isNumberParam } from '../../../schema';
import { positionOf } from '../../../screenControls';
import { MODULE_MANIFEST } from './manifest';
import { figureBox, ring, sway, wrap, screenNumeral, screenMeter } from '../../../screenKit';
import { engineSemitones, snapSpeed } from './unit';

/** Level, on the meter as on its knob. */
const LEVEL = findParam(MODULE_MANIFEST, 'level');

const num = (value: ParamValues[string] | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const sign = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '');

/** "150 %", "−50 %". */
export const percentText = (value: number): string => `${sign(value).replace('+', '')}${Math.abs(Math.round(value))} %`;
/** "+7.02 st". */
export const semitoneText = (value: number): string => `${sign(value)}${Math.abs(value).toFixed(2)} st`;
/** The pitch tape plays at this speed: 12 · log2(|speed| / 100 %); none at a stop. */
export const tapeSemitones = (speed: number): number | null => (Math.abs(speed) < 0.5 ? null : 12 * Math.log2(Math.abs(speed) / 100));
/** Both units on the one Tape knob: "150 % · +7.02 st", "0 % · stop". */
export const speedPitchText = (speed: number): string => {
  const semitones = tapeSemitones(speed);
  return `${percentText(speed)} · ${semitones === null ? 'stop' : semitoneText(semitones)}`;
};

/** Tape with Quantize: speed lands on semitone ratios, to a hundredth of a percent. */
export const snapTapeSpeed = (speed: number, values: ParamValues): number =>
  (values.stretch === 'tape' && values.quantize === 'on' ? Math.round(snapSpeed(speed) * 100) / 100 : speed);

// ---------- The picture

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Half the ground's width, plant units. */
const GROUND = 1.3;
/** The head's height per semitone heard: ±12 st spans ±0.27 (an octave each way, then it waits at the edge). */
const SEMI = 0.0225;
/** The head's height at the song's own pitch. */
const BALANCE = 0.55;

/** Where nothing has loaded yet: a stand-in song, its levels 0 … 1 at track second `s`. */
const standIn = (s: number): number => {
  const body = Math.abs(Math.sin(1.3 * s) * Math.sin(0.37 * s + 1));
  const beat = Math.exp(-wrap(s * 2, 0, 1) * 5);
  return clamp(0.18 + 0.5 * body + 0.35 * beat, 0, 1);
};

/** The track's level at second `s` (wrapping round its length), from its peaks; the stand-in without them. */
function levelAt(wave: readonly number[] | null | undefined, durationSec: number, s: number): number {
  if (!wave?.length || !(durationSec > 0)) return standIn(s);
  const at = (wrap(s, 0, durationSec) / durationSec) * wave.length;
  const i = Math.floor(at) % wave.length;
  const k = at - Math.floor(at);
  return clamp(wave[i] * (1 - k) + wave[(i + 1) % wave.length] * k, 0, 1);
}

/** What the picture draws from: Speed as played, the pitch heard, and how far the track has run. */
function readPicture(values: ParamValues, options: ModuleScreenOptions) {
  const { locks = {}, playing = false, bypassed = false } = options;
  // The head follows the tape the unit actually plays: a stream or a plain buffer is tape whatever the switch says.
  const tape = (locks.stretch?.plays ?? values.stretch) === 'tape';
  const steps = values.stretch === 'tape' && values.quantize === 'on';
  const stored = steps ? snapSpeed(num(values.speed, 100)) : num(values.speed, 100);
  // The speed the unit plays: a stream's lock keeps it forward (below 0 is a stop), or pins it at 100 %.
  const speedLock = locks.speed;
  const speed = !speedLock ? stored : speedLock.range ? clamp(stored, speedLock.range[0], speedLock.range[1]) : 100;
  const heard = tape ? tapeSemitones(speed) : engineSemitones({ ...values, stretch: 'stretch' }, 1);
  const stopped = Math.abs(speed) < 0.5 || heard === null;
  const sounding = playing && !bypassed;
  // Motion only while sound plays: at rest it's a still picture of the values, at the track's start.
  // Reduced motion doesn't hold it: the motion is the sound's, as on every module screen.
  const live = sounding;
  const track: TrackReading | null = options.track?.reading ?? null;
  return {
    speed, tape, stopped, live,
    st: stopped ? 0 : heard,
    r: speed / 100,
    /** The pitch ratio heard; 0 at a stop. */
    pr: stopped ? 0 : Math.pow(2, (heard ?? 0) / 12),
    /** The audio clock, seconds, for the sway and the wave's phase. */
    t: live ? track?.nowSec ?? 0 : 0,
    /**
     * Where the track is, seconds: the ground scrolls with it, backwards in reverse, still at a stop
     * or paused (where it paused).
     */
    run: track?.playheadSec ?? 0,
    /** The track's length, whenever it is known: the pod reads its real peaks at rest too. */
    durationSec: track?.durationSec ?? 0,
    moving: live && !stopped,
    /** Sound is coming out (the tape head's light), motion or not. */
    heardNow: sounding && !stopped,
  };
}

/** Uniform scale around (cx, 0.5), so circles stay round: plant units in, scene units out. */
const place = (cx: number, s: number) => (x: number, y: number): Point => [cx + x * s, 0.5 + (y - 0.5) * s];

type Picture = ReturnType<typeof readPicture>;

/**
 * The plant, its head and the ground, centred on the box at scale `s` (plant units to plot heights),
 * the ground reaching `reach` either side (scene units), never past the rails.
 */
function seedHead(o: Picture, values: ParamValues, options: ModuleScreenOptions, s: number, reach: number): SceneItem[] {
  const lock = options.locks ?? {};
  const P = place(0, s);
  const W = Math.min(GROUND, reach / s);
  // The comb shows what the unit snaps: Speed & pitch on a stored Tape (a stream too), Pitch on a
  // running Stretch engine.
  const quantize = values.quantize === 'on' && (values.stretch === 'tape' || !lock.stretch);
  const h = BALANCE + clamp(o.st, -12, 12) * SEMI;
  const sw = sway(o.t, o.moving, 0.015 + 0.02 * Math.min(2, Math.abs(o.r)), 0.55);
  const hx = sw;
  const neck = h - 0.15;
  const items: SceneItem[] = [
    { pts: [P(-W, 0.06), P(W, 0.06)], ink: 'accent', w: 1.4 },
    // The balance: the song's own pitch; narrower with Quantize, where the comb takes over.
    { pts: [P(quantize ? -0.36 : -0.6, BALANCE), P(quantize ? 0.36 : 0.6, BALANCE)], ink: 'muted', w: 1, op: 0.5, dash: '2 3' },
  ];
  if (quantize) {
    // A semitone comb left of the head (octaves longer, the semitone it sits on lit), octave marks on the right.
    const now = Math.round(clamp(o.st, -12, 12));
    for (let k = -12; k <= 12; k++) {
      const y = BALANCE + k * SEMI;
      const lit = !o.stopped && k === now;
      items.push({ pts: [P(-0.36, y), P(k % 12 === 0 ? -0.46 : -0.41, y)], ...(lit ? { ink: 'accent' as const, w: 1.2 } : { ink: 'muted' as const, w: 1.4, op: 0.6 }) });
    }
    [-12, 0, 12].forEach((k) => items.push({ pts: [P(0.36, BALANCE + k * SEMI), P(0.46, BALANCE + k * SEMI)], ink: 'muted', w: 1.4, op: 0.6 }));
  }
  // Character, in the background (it moves only when a knob does). Tonality: the grass, short at
  // 1 kHz, tall at 16 kHz. Formant: the seeds, bigger for a lower voice body. Keep formants off: the
  // body follows the pitch heard, so the seeds shrink as it rises; on, they hold. What the backend
  // can't play reads as its default.
  const character = (key: string, fallback: number) => (lock[key] ? fallback : num(values[key], fallback));
  const tone = clamp(Math.log(character('tonality', 8000) / 1000) / Math.log(16), 0, 1);
  const keep = values.formantKeep === 'on' && !lock.formantKeep;
  const body = character('formant', 0) + (keep || o.stopped ? 0 : o.st);
  const seedR = clamp(1.8 * Math.pow(2, -body / 12), 0.9, 3.6);
  // The grass as one line, tuft to tuft along the ground (left to right, as they wrap), so 11 tufts
  // cost one item: the runs between them lie on the ground line.
  const tufts = Array.from({ length: 11 }, (_, i) => ({ x: wrap((i * 2 * W) / 11 - o.run * 0.35, -W, W), i })).sort((a, b) => a.x - b.x);
  items.push({
    pts: tufts.flatMap(({ x, i }) => {
      const hh = (0.02 + 0.09 * tone) * (0.7 + (i % 3) * 0.3);
      return [P(x, 0.06), P(x + (i % 2 ? 0.012 : -0.012), 0.06 + hh), P(x, 0.06)];
    }),
    ink: 'accent', w: 1, op: 0.7,
  });
  for (let i = 0; i < 6; i++) {
    const x = wrap((i * 2 * W) / 6 + 0.2 - o.run * 0.5, -W, W);
    const y = 0.2 + ((i * 0.37) % 1) * 0.55;
    if (Math.abs(x - hx) > 0.34 || y < neck - 0.02) items.push({ c: P(x, y), r: seedR, fill: 'fg', ink: 'none' });
  }
  // The leaf grows with the stem, so a low head never sits on it (full size at the song's own pitch).
  const leaf = clamp((neck - 0.06) / 0.34, 0.25, 1);
  const L0 = (x: number, y: number) => P(x * leaf, 0.06 + (y - 0.06) * leaf);
  items.push(
    { pts: [P(0, 0.06), P(sw * 0.3, neck * 0.5), P(hx, neck)], curve: true, ink: 'fg', w: 1.2 },
    { pts: [L0(0.01, 0.16), L0(0.13, 0.25), L0(0.28, 0.22), L0(0.14, 0.14)], curve: true, close: true, ink: 'fg', w: 1 },
  );
  if (o.tape) {
    // The cassette head: shell, window, two hubs turning at Speed, the tape head lit while it plays
    // (at rest it takes the idle numeral's look, so the two share a path).
    const rot = -o.run * TAU * 0.6;
    const box = (x0: number, y0: number, x1: number, y1: number): Point[] => [P(hx + x0, h + y0), P(hx + x1, h + y0), P(hx + x1, h + y1), P(hx + x0, h + y1)];
    const [ax, ay] = P(hx - 0.045, h - 0.15);
    const [bx, by] = P(hx + 0.045, h - 0.115);
    items.push(
      { pts: box(-0.27, -0.15, 0.27, 0.15), close: true, ink: 'fg', w: 1.2 },
      { pts: box(-0.08, -0.045, 0.08, 0.045), close: true, ink: 'fg', w: 1 },
      { rect: [ax, ay, bx, by], ink: 'none', fill: o.heardNow ? 'accent' : 'fg', ...(o.heardNow ? {} : { fillOp: 0.45 }) },
    );
    [-0.16, 0.16].forEach((dx) => {
      const cx = hx + dx;
      items.push({ pts: ring(cx, h, 0.055, 16).map(([x, y]) => P(x, y)), close: true, ink: 'accent', w: 1.2 });
      for (let k = 0; k < 4; k++) {
        const a = rot + (k * TAU) / 4;
        items.push({ pts: [P(cx + 0.018 * Math.cos(a), h + 0.018 * Math.sin(a)), P(cx + 0.055 * Math.cos(a), h + 0.055 * Math.sin(a))], ink: 'accent', w: 1.2 });
      }
    });
  } else {
    // The stretch head: a seed pod with the song inside. The wave's cycles are the pitch heard; the
    // track scrolls through it at Speed (1.1 s of it across the pod at 100 %).
    const n = 48;
    const hw = 0.3;
    const ph = o.live ? o.t * TAU * 0.8 : 0;
    const wave = options.track?.wave;
    const up: Point[] = [];
    const down: Point[] = [];
    const line: Point[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const x = hx - hw + 2 * hw * u;
      const lens = Math.sin(Math.PI * u);
      up.push(P(x, h + 0.15 * lens));
      down.push(P(x, h - 0.15 * lens));
      const e = lens * 0.13 * levelAt(wave, o.durationSec, o.run + (u - 0.5) * 1.1 * o.r);
      line.push(P(x, h + (o.stopped ? 0 : e * Math.sin(TAU * 4 * o.pr * u - ph))));
    }
    items.push(
      { pts: [...up, ...down.reverse()], close: true, ink: 'fg', w: 1 },
      { pts: [P(hx, h - 0.17), P(hx, h + 0.17)], ink: 'muted', w: 1, op: 0.5, dash: '2 3' },
      o.stopped ? { pts: line, ink: 'muted', w: 1.2, op: 0.5 } : { pts: line, ink: 'accent', w: 1.2 },
    );
  }
  return items;
}

/**
 * The whole scene at a screen's width: the plant centred on the box, Speed on the screen's number
 * and Level on its meter (−60 … +6 dB).
 */
export function audioPlayerScene(values: ParamValues, options: ModuleScreenOptions, half: number, o: Picture = readPicture(values, options), unit?: number): SceneItem[] {
  const H = half;
  // The plant by the box's height, centred between the rails: its balance line (±0.6) fits between
  // them, the ground runs to them.
  const room = figureBox(H, unit).right;
  const s = Math.min(0.9, room / 0.6);
  return [
    ...seedHead(o, values, options, s, room),
    ...screenNumeral(String(Math.round(o.speed)), H, unit, !o.stopped),
    ...screenMeter(H, unit, isNumberParam(LEVEL) ? positionOf(LEVEL, num(values.level, Number(LEVEL.default))) : 1),
  ];
}

/**
 * The Audio player's screen: the picture, and in words what it shows (the speed and the pitch it
 * plays, or the tempo while following). Its corners and the plant are its controls (the manifest's
 * `screen`).
 */
export function audioPlayerScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { locks = {}, context = {}, bypassed = false } = options;
  const o = readPicture(values, options);
  const streamed = locks.stretch?.unlock === 'load-full-track';
  return {
    label: 'Speed → pitch',
    state: bypassed ? 'bypassed' : o.speed === 100 && o.st === 0 ? 'neutral' : 'engaged',
    stateLabel: streamed ? 'Streamed · tape only' : o.tape ? 'Tape · speed and pitch together' : 'Stretch · pitch stays',
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => audioPlayerScene(values, options, frame.half, o, frame.unit),
    readouts: [
      { label: 'Speed', value: percentText(o.speed), tone: 'accent' },
      context.following && context.tempo
        ? { label: 'Tempo', value: o.stopped ? 'stopped' : `${context.tempo.toFixed(1)} BPM` }
        : { label: 'Pitch', value: o.stopped ? 'stopped' : semitoneText(o.st) },
    ],
  };
}
