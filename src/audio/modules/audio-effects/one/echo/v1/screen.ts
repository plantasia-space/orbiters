/**
 * The One Echo's screen, the Corridor: two rails from the screen's bottom edges to a vanishing point,
 * an octahedron over the sound, and the echoes as diamonds receding up the corridor. One depth scale
 * for both sides (4 s).
 *
 *   right of 0  the dub echo: diamonds zigzagging up, left, right, left (1/8D of the tempo); Amount
 *               grows the craft and lets more echoes up, the High cut falling with it dims each next one
 *   left of 0   the slapback: one or two diamonds straight up the middle, close to the craft (80 → 140 ms)
 *   0           the rails, and the craft over the sound, still and muted: no echoes
 *   on a Moon   the sound is hollow: the unit returns its echoes alone
 *
 * The numeral is Amount, signed: the screen's one control; the ladder is the louder side's level (`wetL`, `wetR`), and the
 * nearest echoes light on the side that rings. Motion comes from the unit's `clock`, while it plays.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { figureBox, liveClock, solid, screenNumeral } from '../../../../screenKit';
import { BYPASSED, ladder, type Point, type SceneItem } from '../../scene';
import { WET_L, WET_R, delayOf, repeats, toneOf } from '../../../delay/v1/screen';
import { EFFECT_RATES } from '../../../../../notes/timing';

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const q4 = (v: number): number => Math.round(clamp(v, 0, 1) * 4) / 4;

/**
 * What Amount moves inside (SPEC §3), as the .dsp computes it. Right: the dub echo's level, feedback
 * and loop high cut; left: the slap's level, feedback and time.
 */
export function inside(amount: number): { a: number; up: boolean; m: number; feedback: number; highCut: number; lowCut: number; slapMs: number } {
  const v = clamp(Number.isFinite(amount) ? amount : 0, -100, 100);
  const a = Math.abs(v) / 100;
  const m = a ** 0.8;
  return v < 0
    ? { a, up: false, m, feedback: 0.2 * a, highCut: 12000, lowCut: 120, slapMs: 80 + 60 * a }
    : { a, up: true, m, feedback: 0.15 + 0.45 * a, highCut: 9000 * (2500 / 9000) ** a, lowCut: 150, slapMs: 0 };
}

/** The word after Amount's caption: which side of the knob it is on. */
export const echoWord = (amount: number): string =>
  (amount < 0 ? 'Slap' : amount === 0 ? 'Off' : amount < 50 ? 'Soft' : 'Trail');

/** The dub side's time, fixed (SPEC §5 decision 1): a dotted eighth, as oneEcho.dsp's `tm.samples(3, 4)`. */
export const ONE_ECHO_RATE = EFFECT_RATES.findIndex((rate) => rate.id === '1/8D');

/** The ladder's steps, level 0 … 1. */
const STEPS = [0.05, 0.1, 0.18, 0.26, 0.34, 0.42, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
/** One depth scale for both sides, seconds: the slap sits close to the craft, the dub trail climbs. */
const DEPTH = 4;
/** A small diamond: one echo, the octahedron's silhouette. */
const diamond = (x: number, y: number, r: number): Point[] => [[x, y + r], [x + r * 0.62, y], [x, y - r], [x - r * 0.62, y]];

/** The echoes the picture draws for an Amount at a tempo, and the time between them. */
function echoes(amount: number, tempo: number | null | undefined) {
  const k = inside(amount);
  const sec = k.up ? delayOf({ sync: 'on', rate: ONE_ECHO_RATE }, tempo).sec : k.slapMs / 1000;
  // The High cut darkens each repeat as on the Relay; no thinning (the low cut is fixed).
  const tone = { dark: toneOf(k.lowCut, k.highCut).dark, thin: 1 };
  // The slapback is centred (both sides at once), the dub echo bounces (left first).
  return { k, sec, amount, list: repeats(sec, k.feedback, k.up, false, tone, 8) };
}
type Echoes = ReturnType<typeof echoes>;

/** The scene for an Amount, at the screen's width, the tempo, the unit's clock and its wet readings. */
export function corridorScene(amount: number, half: number, tempo: number | null | undefined, t: number | null, moon: boolean, wetL: number, wetR: number, unit?: number): SceneItem[] {
  return drawCorridor(echoes(amount, tempo), half, t, moon, wetL, wetR, unit);
}

function drawCorridor({ k, list, amount }: Echoes, half: number, t: number | null, moon: boolean, wetL: number, wetR: number, unit?: number, bypassed = false): SceneItem[] {
  const on = k.a > 0;
  // Bypassed, the craft and the number dim as on every One screen.
  const lit = on && !bypassed;
  const level = Math.max(wetL, wetR);
  const H = Math.max(0.6, half);
  const sy = 0.06;
  const cy = 0.27;
  const vy = 0.97;
  const yOf = (z: number) => cy + 0.08 + ((vy - cy - 0.12) * (1 - 1 / (1 + 2.4 * z))) / (1 - 1 / 3.4);
  const scene: SceneItem[] = [];
  for (const side of [-1, 1]) scene.push({ pts: [[side * 0.97 * H, sy], [side * 0.05, vy]], ink: 'muted', w: 1, op: on ? 0.55 : 0.3, dash: '2 3' });
  if (on) {
    for (const e of list.slice().reverse()) {
      const z = e.t / DEPTH;
      if (z > 1) continue;
      const y = yOf(z);
      const x = e.side * 0.97 * H * (1 - (y - sy) / (vy - sy)) * 0.6;
      const r = (0.06 + 0.03 * k.a) * (1 - 0.7 * z);
      const lit = e.k <= 2 && (e.side < 0 ? wetL : e.side > 0 ? wetR : level) > 0.3;
      scene.push(lit
        ? { pts: diamond(x, y, r * 1.2), close: true, ink: 'accent', fill: 'accent', w: 1.2, fillOp: 1 }
        : { pts: diamond(x, y, r), close: true, ink: 'fg', w: 1.1, op: Math.max(0.25, q4(e.level)) });
    }
  }
  // The craft: at 0 it rests over the sound, still and muted, so the picture is there before Amount
  // brings the echoes.
  const spin = on && t !== null ? t * 0.3 : 0;
  scene.push(...solid('octa', 0.1 + 0.06 * k.a, 0.6 + spin, lit ? { ink: 'fg', w: 1.3 } : { ink: 'muted', w: 1.2, op: 0.7 }, lit ? {} : { op: 0.3 }, 0, cy, 0.42).items);
  scene.push({ pts: [[0, sy], [0, cy - 0.1 - 0.06 * k.a]], ink: 'muted', w: 1, op: on ? 0.6 : 0.35, dash: '2 3' });
  scene.push(moon ? { c: [0, sy], r: 3.5, ink: 'accent', fill: 'none', w: 1.2 } : { c: [0, sy], r: 3.5, fill: on ? 'accent' : 'muted', ink: 'none' });
  // The numeral is the screen's one control: Amount, signed, as the knob reads it.
  scene.push(...screenNumeral(String(Math.round(amount)), half, unit, lit));
  // The ladder (the louder side's level), centred in the right rail.
  scene.push(...ladder(figureBox(H, unit).ladderX - 0.06, 0.06, 0.92, STEPS.length, STEPS.filter((s) => level >= s).length));
  return scene;
}

export function oneEchoScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = clamp(Number(values.amount) || 0, -100, 100);
  const tempo = options.context?.tempo;
  const moon = options.context?.body === 'moon';
  const found = echoes(amount, tempo);
  const { k } = found;
  const on = k.a > 0;
  const live = !options.bypassed && options.playing;
  const wetL = live ? Number(options.readings?.[WET_L]) || 0 : 0;
  const wetR = live ? Number(options.readings?.[WET_R]) || 0 : 0;
  const t = options.bypassed ? null : liveClock(options);
  const word = echoWord(amount);
  return {
    label: 'Echoes',
    ...(options.bypassed
      ? BYPASSED
      : { state: on ? 'engaged' : 'neutral', stateLabel: moon ? `Send · ${word}` : word }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => drawCorridor(found, half, t, moon, wetL, wetR, unit, !!options.bypassed),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export default oneEchoScreen;
