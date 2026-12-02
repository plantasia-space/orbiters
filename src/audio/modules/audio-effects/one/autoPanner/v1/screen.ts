/**
 * The One Auto-panner's screen, the Cuckoo clock: a small chalet with a dial, its pendulum hanging
 * over the sound; the pendulum's angle is where the sound is (±0.6 rad at full travel), from the
 * unit's `lfo` reading. The Chop ticks it from side to side on the beat and rests it there; the Drift
 * sways it slowly. Now and then, at times of its own (not tied to the beat), the cuckoo leans out of
 * its door to call. A
 * dotted scale arc is how far it may swing (Amount), with a lit tick at each end on the Chop's side.
 * At 0 the pendulum hangs still and muted. The numeral, top left, is Amount, signed; the ladder on the
 * right rail is the input's `level`.
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { BYPASSED, liveLevel, type Point, type SceneItem, withNumeral } from '../../scene';
import { draw, liveLfo, panelTime, uAt } from '../../../../screenKit';
import { ACROSS, DOOR, FAINT, OUT, OUTLINE, PIVOT, UP } from './cuckooFigure';

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** The word after Amount's caption: Chop · Off · Drift. */
export const sideWord = (amount: number): string => (amount < 0 ? 'Chop' : amount > 0 ? 'Drift' : 'Off');

/** Amount, signed: "+40 %", "−40 %", "0 %". */
export const signedPercent = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} %`;

/**
 * What Amount moves inside (SPEC §3), as the .dsp computes it. − the Chop: a square, a 2-beat cycle,
 * edges 20 → 3 ms. + the Drift: a sine, free, 0.08 → 0.2 Hz. `travel` is |Amount|.
 */
export function inside(amount: number, bpm = 120): { chop: boolean; travel: number; hz: number; edgeMs: number; G: number } {
  const v = clamp((Number(amount) || 0) / 100, -1, 1);
  const travel = Math.abs(v);
  const chop = v < 0;
  const hz = chop ? Math.max(1, bpm) / 60 / 2 : 0.08 + 0.12 * travel;
  const edgeMs = 20 - 17 * travel;
  const e = Math.min(1, 2 * (edgeMs / 1000) * hz);
  return { chop, travel, hz, edgeMs, G: chop ? 1 / Math.max(1e-4, Math.sin((Math.PI * e) / 2)) : 1 };
}

/** The sound's position (−1 … 1) at the unit's phase `ph`: the Chop read 1 / (2πG) early, the Drift on time. */
export const positionOf = (k: ReturnType<typeof inside>, ph: number): number =>
  k.travel * (k.chop ? uAt(ph, k.G) : uAt(ph, 1, 0, 0));

/** The ladder's steps, level 0 … 1. */
const STEPS = [0.05, 0.1, 0.18, 0.26, 0.34, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

/** Where a still picture rests. */
const REST = 0.12;
/** The arm's widest swing, radians either way. */
const MAX = 0.6;

/** In the clock's front plane, `x` cm across and `z` cm up from `o`, `y` cm out toward the viewer. */
const onFront = (o: Point, x: number, z: number, y = 0): Point =>
  [o[0] + x * ACROSS[0] + z * UP[0] + y * OUT[0], o[1] + x * ACROSS[1] + z * UP[1] + y * OUT[1]];

/** The pendulum's length to the bob's centre and the bob's radius, cm. */
const ROD = 19;
const BOB = 2.1;

/** The chalet's still lines, built once: lit, and muted at 0. */
const bodyOf = (still: boolean): readonly SceneItem[] => [
  ...OUTLINE.map((pts): SceneItem => ({ pts, ink: still ? 'muted' : 'fg', w: 1.2 })),
  ...FAINT.map((pts): SceneItem => ({ pts, ink: 'muted', w: 1, op: still ? 0.35 : 0.6 })),
];
const BODY = bodyOf(false);
const BODY_STILL = bodyOf(true);
/** The sound, on the ground under the pendulum: what its swing pans. */
const GROUND = 0.08;

/**
 * The Cuckoo clock at the unit's phase `ph`: a chalet with a dial (its body drawn on the design
 * library's anatomy kit, cuckooFigure.ts), its pendulum hanging over the sound; the pendulum's angle is
 * where the sound is. Now and then, at times of its own, the cuckoo leans out of its door to call.
 * `t`: the panel's time while the sound plays (null: still); `salt` gives each panel's cuckoo its own times.
 */
export function cuckooScene(amount: number, bpm: number, ph: number, t: number | null, salt = 0): SceneItem[] {
  const k = inside(amount, bpm);
  const still = k.travel <= 0;
  const ink = (i: NonNullable<SceneItem['ink']>): NonNullable<SceneItem['ink']> => (still ? 'muted' : i);
  const line = { ink: ink('fg'), w: 1.2 } as const;
  const scene: SceneItem[] = [...(still ? BODY_STILL : BODY), { c: [0, GROUND], r: 3, fill: still ? 'muted' : 'accent', ink: 'none' }];
  // The pendulum swings in the front plane: its angle is the position.
  const phi = (still ? 0 : positionOf(k, ph)) * MAX;
  const swing = (r: number, a: number): Point => onFront(PIVOT, r * Math.sin(a), -r * Math.cos(a));
  if (!still) {
    // The scale: how far it may swing; on the Chop a lit tick at each end, where it rests.
    const R = ROD + BOB + 1.6;
    scene.push({ pts: Array.from({ length: 11 }, (_, j) => swing(R, -k.travel * MAX + (2 * k.travel * MAX * j) / 10)), curve: true, ink: 'muted', w: 1, op: 0.6, dash: '2 3' });
    if (k.chop) for (const sd of [-1, 1]) scene.push({ pts: [swing(R - 1.1, sd * k.travel * MAX), swing(R + 1.1, sd * k.travel * MAX)], ink: 'accent', w: 1.6 });
  }
  const bob = swing(ROD, phi);
  // The bob: a carved leaf, pointing down the rod.
  const leaf: Point[] = Array.from({ length: 14 }, (_, j) => {
    const a = (2 * Math.PI * j) / 14;
    const along = BOB * 1.25 * Math.cos(a);
    const across = BOB * 0.85 * Math.sin(a) * (1 - 0.35 * Math.cos(a));
    return onFront(bob, across * Math.cos(phi) + along * Math.sin(phi), across * Math.sin(phi) - along * Math.cos(phi));
  });
  scene.push(
    { pts: [PIVOT, swing(ROD - BOB * 1.25, phi)], ink: ink('fg'), w: 1.4 },
    { pts: leaf, close: true, curve: true, ink: ink('accent'), w: 1.4 },
    { c: PIVOT, r: 2.2, fill: ink('accent'), ink: 'none' },
  );
  // The door in the gable, and now and then the cuckoo leaning out of it to call.
  // While it is out, it fills the doorway: the door isn't drawn through it.
  const dw = 1.5;
  const call = still || t === null ? null : cuckooCall(t, salt);
  if (call) scene.push(...cuckoo(call.out, call.beak, ink('accent')));
  else scene.push({ pts: [onFront(DOOR, -dw, -1.9), onFront(DOOR, -dw, 0.7), onFront(DOOR, 0, 2), onFront(DOOR, dw, 0.7), onFront(DOOR, dw, -1.9)], ...line });
  return scene;
}

/** How long a chance for the cuckoo lasts, s, how likely it calls in one, and how long a call is. */
const CHANCE = 9;
const LIKELY = 0.35;
const CALL = 1.8;

/**
 * Whether the cuckoo is out at panel time `t`: in some 9 s stretches, at a time of its own (`salt`, so
 * two panels don't call together), not tied to the beat, so a fast pan doesn't keep it out. `out`
 * 0 … 1 leans it out and back; `beak` opens it twice (cu-ckoo).
 */
export function cuckooCall(t: number, salt = 0): { out: number; beak: number } | null {
  const shifted = t + draw(0, salt + 31) * CHANCE;
  const n = Math.floor(shifted / CHANCE);
  if (draw(n, salt + 1) > LIKELY) return null;
  const u = shifted - n * CHANCE - (1 + draw(n, salt + 2) * (CHANCE - CALL - 2));
  if (u < 0 || u > CALL) return null;
  const out = Math.min(1, u / 0.25, (CALL - u) / 0.25);
  // Two syllables: the beak opens and shuts twice over the call (cu-ckoo).
  const beak = Math.abs(Math.sin(2 * Math.PI * Math.min(1, Math.max(0, (u - 0.3) / 1.1))));
  return { out, beak };
}

/** The cuckoo leaning out of the door, `out` 0 … 1: its head and chest only, its beak open by `beak`. */
function cuckoo(out: number, beak: number, ink: NonNullable<SceneItem['ink']>): SceneItem[] {
  // Drawn in the front plane, cm from the door's centre, leaning out toward the viewer as it comes.
  const lean = 1.6 * out;
  const grow = 1.7 * (0.6 + 0.4 * out);
  const at = (x: number, z: number): Point => onFront(DOOR, x * grow, z * grow - 0.4, lean);
  const head: Point[] = Array.from({ length: 12 }, (_, j) => {
    const a = (2 * Math.PI * j) / 12;
    return at(-0.15 + 0.85 * Math.cos(a), 0.55 + 0.75 * Math.sin(a));
  });
  // The chest, from the door's sill up into the head, and the wing's edge on it.
  const chest: Point[] = [at(-1.1, -1.1), at(-1.0, -0.2), at(-0.7, 0.1)];
  const back: Point[] = [at(1.0, -1.1), at(0.75, -0.1), at(0.55, 0.15)];
  const wing: Point[] = [at(0.85, -0.9), at(0.2, -0.45), at(-0.3, -0.75)];
  // The beak, to the left, opening as it calls.
  const tip = at(-1.85, 0.5);
  const open = 0.32 * beak;
  return [
    { pts: head, close: true, curve: true, ink, w: 1.3 },
    { pts: chest, curve: true, ink, w: 1.3 },
    { pts: back, curve: true, ink, w: 1.3 },
    { pts: wing, curve: true, ink, w: 1 },
    { pts: [at(-0.85, 0.75 + open * 0.3), tip, at(-0.85, 0.3 - open)], ink, w: 1.2 },
  ];
}

/** A panel's own number, so each cuckoo keeps its own times: the same for the same panel. */
const salts = new WeakMap<object, number>();
let nextSalt = 1;
const saltOf = (owner: object | undefined): number => {
  if (!owner) return 0;
  let salt = salts.get(owner);
  if (salt === undefined) salts.set(owner, (salt = nextSalt++ * 7));
  return salt;
};

export function oneAutoPannerScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = clamp(Number(values.amount) || 0, -100, 100);
  const bpm = Math.max(1, Number(options.context?.tempo) || 120);
  const k = inside(amount, bpm);
  const on = k.travel > 0 && !options.bypassed;
  const moving = on && !!options.playing;
  const ph = (moving ? liveLfo(options) : null) ?? REST;
  // The input's level on the right rail's ladder, as on every One screen.
  const level = on && options.playing ? liveLevel(options.readings) : 0;
  const scene = cuckooScene(on ? amount : 0, bpm, ph, moving ? panelTime() : null, saltOf(options.owner));
  return {
    label: 'Position',
    ...(options.bypassed ? BYPASSED : { state: on ? 'engaged' : 'neutral', stateLabel: sideWord(amount) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: withNumeral(scene, String(Math.round(amount)), on, { y0: 0.06, y1: 0.92, steps: STEPS.length, lit: STEPS.filter((s) => level >= s).length }),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export default oneAutoPannerScreen;
