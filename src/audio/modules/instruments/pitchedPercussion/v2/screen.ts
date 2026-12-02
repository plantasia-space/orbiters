/**
 * Pitched Percussion's screen, Struck: the body itself, line art in two inks, drawn for play's landscape box
 * (1.5 to 3:1): the body big at the right of the plot (about half its height or more), every part a faint
 * solid under its lines, the numeral left of it, a ruler of the sounding modes along the bottom.
 *
 *   Body        the drawing: a bar on two cords (a tube under the marimba and the vibraphone), the
 *               chromatic kalimba's tines in a V (the sharps off the same bridge), the tubular bells in two rows as a piano, a singing bowl on a palm
 *   Position    where the striker lands (bars: centre → end; tubes: down from the cap; kalimba: no
 *               mark, the tine lights; bowl: a quarter of the way down → lower)
 *   Hardness    the mallet head's size (big = soft; filled past 66 %), the pestle's felt, the hammer head
 *   Touch       two dashed rings round a round mallet head: its size at the softest and hardest hit
 *   Stretch     the arch cut under a bar, the tines' taper, the tubes' thickness, the bowl's depth
 *   Damping     the felt: pads on the cords, a strip under the tines, the damper bar, the fingers on the bowl
 *   Ring        the numeral (the body's ring time at C3, s) and how fast the ringing dies
 *   FM          rings above the body, one per quarter of Mix; Ratio their spacing, Index their weight
 *   Modes       the ruler along the bottom: octaves of the note as ticks on a log scale, and a mark per mode at
 *               its ratio (Stretch moves them), as tall as it rings now, the loudest lit; between the rails
 *   voices      a column of dots up the left edge, one per voice (Voices); tubes and tines light every
 *               ringing note on its own tube or tine
 *
 * The rails (the manifest's `screen`): Ring the number, Level the meter, Body's list and Stretch's ladder on
 * the right; a crosshair over the body moves Position (across) and Hardness (up), and a tap on the body plays it.
 *
 * The stroke is a wrist stroke (Stevens' Method of Movement): the stick turns round the hand, falls,
 * strikes, rebounds with a little overshoot and waits at the top; the note's velocity is its height.
 * The maths is a picture, not the DSP: the mode tables here are short stand-ins for the voice's twelve.
 * Motion only while notes play, at the central picture frame rate, never faster than its ceiling.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues, PanelContext } from '../../../schema';
import { AUDITION_VELOCITY, figureBox, motionCeilingHz, panelTime, screenMeter, screenNumeral, FIGURE_HALF } from '../../../screenKit';
import { adsrLevel } from '../../synthEnvelope';
import type { BodyFigure, BodyPart } from './bodiesFigure';
import { foldInto, KALIMBA_HALF_SLOTS, KALIMBA_LOW, KALIMBA_TINES, KALIMBA_TOP } from './kalimba';

type SceneItem = ModuleScreenSceneItem;
type P = [number, number];
type Style = Pick<SceneItem, 'ink' | 'w' | 'op'>;

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const cl = (x: number, a = 0, b = 1): number => Math.max(a, Math.min(b, x));
const pct = (v: number): string => `${Math.round(v)} %`;
const secs = (s: number): string => (s < 10 ? s.toFixed(1) : String(Math.round(s)));

interface BodyPicture {
  v: string; label: string; shape: 'bar' | 'tine' | 'tubes' | 'bowl'; t60: number;
  r: readonly number[]; d: readonly number[]; g?: readonly number[]; len?: number; th?: number; tube?: number;
}
/** The six bodies as pictures: r the first modes' ratios, t60 the natural ring time at C3 (s), d each mode's share of it. */
export const BODY_PICTURES: readonly BodyPicture[] = Object.freeze([
  { v: 'marimba', label: 'Marimba', shape: 'bar', t60: 1.2, len: 0.86, th: 0.07, tube: 0.3,
    r: [1, 3.99, 9.2, 10.8, 15.6, 19.9, 24.6, 29.8], d: [1, 0.35, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03] },
  { v: 'vibraphone', label: 'Vibraphone', shape: 'bar', t60: 6, len: 0.8, th: 0.05, tube: 0.22,
    r: [1, 4, 10, 13.5, 20.1, 26.8, 34.5], d: [1, 0.5, 0.3, 0.2, 0.15, 0.1, 0.08] },
  { v: 'glockenspiel', label: 'Glockenspiel', shape: 'bar', t60: 4, len: 0.62, th: 0.035, tube: 0,
    r: [1, 2.756, 5.404, 8.933, 13.34, 18.64, 24.81, 31.86], d: [1, 0.7, 0.5, 0.35, 0.25, 0.18, 0.12, 0.09] },
  { v: 'kalimba', label: 'Kalimba', shape: 'tine', t60: 2, r: [1, 6.267, 17.55, 34.39], d: [1, 0.25, 0.08, 0.04] },
  // Free-free tube modes scaled so the strike tone (modes 4–6, about 2 : 3 : 4) is the key; the two lowest sit under it, faint.
  { v: 'tubular', label: 'Tubular bells', shape: 'tubes', t60: 8,
    r: [0.225, 0.62, 1.21, 2.0, 3.0, 4.19, 5.58, 7.16], d: [0.6, 0.8, 1, 0.9, 0.7, 0.5, 0.35, 0.25], g: [0.15, 0.35, 0.8, 1, 0.8, 0.55, 0.35, 0.2] },
  { v: 'bowl', label: 'Bowl', shape: 'bowl', t60: 12, r: [1, 2.71, 5.15, 8.43, 12.4, 17.1], d: [1, 0.8, 0.6, 0.4, 0.3, 0.2] },
]);
export const bodyOf = (p: ParamValues): BodyPicture => BODY_PICTURES.find((b) => b.v === p.body) ?? BODY_PICTURES[0];

// ---- the sound, as a picture: one note, its strike, its modes ringing down
const C3 = 261.63;
/** The strike's hardness 0 … 1 for a velocity 0 … 127 (the matrix's Vel → Hardness adds to the knob). */
export const hardOf = (p: ParamValues, vel = 100): number => cl(num(p.hardness, 50) / 100 + (num(p.m_velocity_hardness, 0) / 100) * (vel / 127));
/** Contact time, s: 4 ms soft … 0.1 ms hard. */
export const contact = (h: number): number => 0.004 * Math.pow(0.1 / 4, h);
/** How strongly a raised-cosine pulse of length T reaches f (0 … 1). */
function reach(f: number, T: number): number {
  const x = f * T;
  if (x < 1e-4) return 1;
  if (Math.abs(x - 1) < 1e-3) return 0.5;
  return Math.min(1, Math.abs(Math.sin(Math.PI * x) / (Math.PI * x) / (1 - x * x)));
}
export interface Mode { r: number; f: number; a: number; t60: number }
/** Every mode of a body for one strike: its ratio after Stretch, its gain, its T60. */
export function modes(p: ParamValues, key = 60, vel = 100): Mode[] {
  const b = bodyOf(p);
  const st = num(p.stretch, 0) / 100;
  const pos = num(p.position, 0) / 100;
  const ex = num(p.damping, 50) / 50;
  const hz = C3 * Math.pow(2, (key - 60) / 12);
  const T = contact(hardOf(p, vel));
  const keyT = Math.pow(2, -(key - 60) / 24);
  return b.r.map((r0, i) => {
    const r = 1 + (r0 - 1) * (1 + st);
    const f = hz * r;
    // The centre favours the low modes, the edge the upper ones.
    const gc = b.g ? b.g[i] : i === 0 || r0 <= 1 ? 1 : 0.55 / Math.pow(i, 1.1);
    const g = (1 - pos) * gc + pos * (0.45 + 0.5 * (i % 2 ? 1 : 0.7));
    const t60 = ((b.t60 * num(p.ring, 100)) / 100) * keyT * Math.pow(b.d[i], ex);
    // The voice mutes a mode outside 20 Hz … 20 kHz (a Stretch can push the tubular bells' lowest under 0 Hz).
    return { r, f, a: f > 20 && f < 20000 ? g * reach(f, T) : 0, t60 };
  });
}
/** Amplitudes `age` s after the strike, each 0 … 1 of the loudest at the strike. */
export function ringing(p: ParamValues, age = 0, key = 60, vel = 100): (Mode & { now: number })[] {
  const ms = modes(p, key, vel);
  const top = Math.max(1e-9, ...ms.map((m) => m.a));
  return ms.map((m) => ({ ...m, now: (m.a * Math.exp((-6.91 * age) / Math.max(0.01, m.t60))) / top }));
}
/** Modes still sounding (above −40 dB of the strike), at most 12. */
export const audible = (ms: readonly { now: number }[]): number => Math.min(12, ms.filter((m) => m.now > 0.01).length);
/** The ring time at C3, s (the numeral). */
export const ringS = (p: ParamValues): number => (bodyOf(p).t60 * num(p.ring, 100)) / 100;
/** The FM index envelope now: 1 at the strike, falling with Sweep. */
const iEnv = (p: ParamValues, age: number): number => Math.exp((-age * 1000) / Math.max(5, num(p.fmSweep, 400)));
/** The amp envelope now, `age` s after the strike, `rel` s after the key lifted (none while held). */
const ampNow = (p: ParamValues, age: number, rel: number | undefined): number => adsrLevel(
  num(p.attack, 1), num(p.decay, 300), num(p.sustain, 100), num(p.release, 4000), age, rel === undefined ? null : age - rel,
  [num(p.attackCurve, 0), num(p.decayCurve, 0), num(p.releaseCurve, 0)],
);

/** A note the screen draws: key, velocity 0 … 127, seconds since its strike, seconds since its release (none while held). */
export interface Strike { k: number; v: number; age: number; rel: number | undefined }
const strikesOf = (context: PanelContext | undefined): Strike[] => (context?.voices ?? []).map((v) => ({
  k: num(v.key, 60), v: Math.round(num(v.vel, 0.79) * 127), age: Math.max(0, num(v.t, 0)), rel: v.off === null ? undefined : Math.max(0, num(v.t, 0) - num(v.off, 0)),
}));
/** Every note still sounding, newest first, with its level now (0 … 1: the strike's ring-out × the amp envelope). */
export function sounding(p: ParamValues, strikes: readonly Strike[]): (Strike & { level: number })[] {
  return strikes.map((s) => {
    const lv = Math.max(0, ...ringing(p, s.age, s.k, s.v).map((m) => m.now)) * ampNow(p, s.age, s.rel);
    return { ...s, level: Math.min(1, lv) };
  }).filter((s) => s.level > 0.02).sort((a, b) => a.age - b.age);
}
/** The newest strike. */
export const lastStrike = (strikes: readonly Strike[]): Strike | null => (strikes.length ? strikes.reduce((a, b) => (b.age < a.age ? b : a)) : null);

const posWord = (x: number): string => (x < 15 ? 'centre' : x < 60 ? 'off-centre' : 'edge');
const hardWord = (h: number): string => (h < 0.3 ? 'soft mallet' : h < 0.7 ? 'medium mallet' : 'hard mallet');
/** The state line: where and how it is struck, or the FM once it is up. */
export const stateWord = (p: ParamValues, h: number): string => (num(p.mix, 0) > 0
  ? `FM ${pct(num(p.mix, 0))} · ratio ${num(p.fmRatio, 3.5).toFixed(2)}`
  : `${posWord(num(p.position, 0)).replace(/^./, (c) => c.toUpperCase())} · ${p.body === 'kalimba' ? (h < 0.66 ? 'thumb pad' : 'nail') : hardWord(h)}`);

/** The tube a key strikes, 0 (C4) … 17 (F5): keys outside fold in by octaves. */
export const tubeOf = (key: number): number => foldInto(key, 60, 77) - 60;

/** The tine a key plucks, as its note: every key has its own (a chromatic kalimba); keys outside C4 … E6 fold in by octaves. */
export const kalimbaTine = (key: number): number => foldInto(key, KALIMBA_LOW, KALIMBA_TOP);

/**
 * The bodies drawn as hardware (bodiesFigure.ts: about 100 KB of outlines, 18 KB compressed): its own chunk,
 * fetched in the background as this module loads, so it is in before a screen draws (a screen at rest has
 * nothing to redraw it later; loading on first draw would leave it on the 2D stand-in). A failed fetch is
 * tried again by the next screen built. The 2D drawings stand in only while it is on its way.
 */
let figures: Readonly<Record<string, BodyFigure>> | undefined;
let figuresLoading: Promise<void> | null = null;
export function loadFigures(): Promise<void> {
  figuresLoading ??= import('./bodiesFigure').then((m) => { figures = m.BODY_FIGURES; }, () => { figuresLoading = null; });
  return figuresLoading;
}
void loadFigures();

/** A figure's part for each key 0 … 127: its own bar, tube or tine (every drawn range is chromatic); a key outside folds in by octaves. */
const partTables = new WeakMap<BodyFigure, readonly BodyPart[]>();
const partTable = (fig: BodyFigure): readonly BodyPart[] => {
  let table = partTables.get(fig);
  if (!table) {
    const byNote = new Map(fig.parts.filter((pt) => pt.note !== undefined).map((pt) => [pt.note!, pt]));
    const lo = Math.min(...byNote.keys());
    const hi = Math.max(...byNote.keys());
    table = Array.from({ length: 128 }, (_, k) => byNote.get(foldInto(k, lo, hi))!);
    partTables.set(fig, table);
  }
  return table;
};

/** The picture's motion: at most this many cycles a second, and never past the frame rate's ceiling. */
const DRAW_HZ = 1.6;
/** The stroke's height, radians, for a velocity: a louder note starts higher. */
const strokeAt = (s: Strike | null, up: (v: number) => number): number => {
  if (!s) return up(100);
  if (s.age < 0.03) return 0;
  // Falls, strikes, rebounds with a little overshoot (≈ 0.3 s) and waits at the top.
  const u = Math.min(1, (s.age - 0.03) / 0.28);
  const c = 1.2;
  return up(s.v) * (1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2));
};

/** A bar's or tine's centre line, displaced by its first modes: a free bar, or a tine clamped at one end. */
function bend(kind: 'bar' | 'tine', u: number, ms: readonly { now: number }[], ph: number): number {
  let y = 0;
  ms.slice(0, 4).forEach((m, i) => {
    const n = i + 1;
    const s = kind === 'tine' ? Math.pow(u, 1.6 + i) * (i % 2 ? -1 : 1) : Math.cos(Math.PI * (n + 0.5) * u) * (i ? 0.6 : 1);
    y += m.now * s * Math.sin(2 * Math.PI * (ph * (1 + 0.37 * i)));
  });
  return y;
}

/**
 * Struck at the screen's half width `half`. `strikes` are the notes sounding; `t` the panel's time while
 * the picture moves (null: still, at the stroke's top).
 */
export function struckScene(p: ParamValues, strikes: readonly Strike[], half: number, t: number | null, unit?: number): SceneItem[] {
  const b = bodyOf(p);
  const s = lastStrike(strikes);
  const age = s ? s.age : 0;
  const vel = s ? s.v : 100;
  const key = s ? s.k : 60;
  const ms = ringing(p, age, key, vel);
  const amp = s ? ampNow(p, age, s.rel) : 0;
  const snd = sounding(p, strikes);
  // Moving while the newest note still sounds: its ring-out and the amp envelope both.
  const live = !!s && snd.some((v) => v.age === s.age);
  const H = Math.max(0.6, half);
  // The body centred on the box, its width fixed (it never stretches); its top stays under 0.84.
  const numText = secs(ringS(p));
  const W = 1;
  const CX = 0;
  const BY = 0.48;
  const A = live ? 0.06 * amp * Math.min(1, vel / 100) : 0;
  const ph = (s && t !== null ? t : 0) * Math.min(DRAW_HZ, motionCeilingHz());
  const pos = num(p.position, 0) / 100;
  const h = hardOf(p, vel);
  const mix = num(p.mix, 0) / 100;
  const st = num(p.stretch, 0) / 100;
  const dm = num(p.damping, 50) / 100;
  const rest: Style = { ink: 'muted', w: 1, op: 0.45 };
  const body: Style = { ink: 'fg', w: 1.2 };
  const wash: Pick<SceneItem, 'ink' | 'fill' | 'fillOp'> = { ink: 'none', fill: 'fg', fillOp: 0.07 };   // a faint solid under a line figure
  const bodyF: Style & Pick<SceneItem, 'fill' | 'fillOp'> = { ...body, fill: 'fg', fillOp: 0.07 };
  const move: Style = { ink: 'accent', w: 1.4 };
  const older: Style = { ink: 'accent', w: 1.2, op: 0.5 };   // an older note still ringing
  const sc: SceneItem[] = [];
  let hit: P = [CX, BY + 0.05];
  let ringR = 0.45;

  // The body drawn as hardware (bodiesFigure.ts), each note's part lit while it rings and a brief burst
  // where it was struck (no striker); Position moves that point. Until the figures arrive: its 2D drawing.
  const fig = figures?.[b.v];
  if (fig) {
    const notes = fig.parts.some((pt) => pt.note !== undefined);
    const table = notes ? partTable(fig) : undefined;
    const partOf = (kk: number) => table![Math.max(0, Math.min(127, Math.round(kk)))];
    const struck = table ? partOf(key) : fig.parts.find((pt) => pt.hit0);
    const levels = new Map<BodyPart, number>();
    if (table) snd.forEach((v) => { const pt = partOf(v.k); levels.set(pt, Math.max(levels.get(pt) ?? 0, v.level)); });
    // Back to front: each part's silhouette in the background hides what stands behind it, then its lines;
    // the struck note lit while it sounds, older notes still ringing half lit.
    for (const part of fig.parts) {
      const look = part === struck && live ? move : (levels.get(part) ?? 0) > 0.03 ? older : body;
      // A solid part (a bar) is filled in its material over the background; a dim one (a tube) stays faint.
      const lit = look !== body;
      part.fill.forEach((pts) => {
        sc.push({ pts: pts as P[], close: true, ink: 'none', fill: 'bg', fillOp: 1 });
        if (part.solid) sc.push({ pts: pts as P[], close: true, ink: 'none', fill: lit ? 'accent' : 'fg', fillOp: lit ? 0.7 : part.solid });
      });
      part.faint.forEach((pts) => sc.push({ pts: pts as P[], ...rest, ...(part.solid ? { ink: 'bg' as const, op: 0.6 } : {}) }));
      // A dim part (a tube under a bar, a kalimba's sharp) stays faint until its own note lights it.
      part.outline.forEach((pts) => sc.push({ pts: pts as P[], ...(part.dim && !(part.note !== undefined && lit) ? rest : notes ? look : live ? move : body) }));
    }
    const h0 = struck?.hit0 ?? [0, 0.5];
    const h1 = struck?.hit1 ?? h0;
    hit = [h0[0] + (h1[0] - h0[0]) * pos, h0[1] + (h1[1] - h0[1]) * pos];
    ringR = fig.half + 0.04;
  } else if (b.shape === 'bar') {
    const L = ((b.len ?? 0.8) / 0.86) * 0.95 * W;
    const T = (b.th ?? 0.05) * 2;
    const x0 = CX - L / 2;
    const N = 24;
    // Stretch: the arch cut under the bar (how a real bar is tuned), shallow at −50 %, deep at +50 %.
    const arch = T * 0.75 * (0.15 + 0.85 * (st + 0.5));
    const cut = (u: number): number => (u < 0.12 || u > 0.88 ? 0 : arch * Math.pow(Math.sin((Math.PI * (u - 0.12)) / 0.76), 1.4));
    const top: P[] = [];
    const bot: P[] = [];
    const mid: P[] = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const x = x0 + u * L;
      const d = A * bend('bar', u, ms, ph);
      top.push([x, BY + T / 2 + d]);
      bot.push([x, BY - T / 2 + cut(u) + d]);
      mid.push([x, BY + d]);
    }
    const outline = top.concat([...bot].reverse());
    sc.push({ pts: outline, close: true, ...wash });
    sc.push({ pts: outline, close: true, ...body });
    if (live) sc.push({ pts: mid, curve: true, ...move });
    // Damping: felt pads on the cords at the nodes (0.224 from each end), wider with more damping; the tube under the middle.
    const leg = b.tube ? 0.09 : 0.17;   // a tubeless bar (the glockenspiel) hangs its cords lower
    [0.224, 0.776].forEach((u) => {
      const x = x0 + u * L;
      const y = BY - T / 2 + cut(u);
      const fw = 0.025 + 0.09 * dm;
      sc.push({ rect: [x - fw / 2, y - 0.03, x + fw / 2, y], ...body });
      sc.push({ pts: [[x - 0.03, y - leg], [x, y - 0.03], [x + 0.03, y - leg]], ...rest });
    });
    if (b.tube) sc.push({ rect: [CX - 0.06, BY - T / 2 - 0.12 - b.tube * 0.3, CX + 0.06, BY - T / 2 - 0.12], ...rest });
    hit = [x0 + L * (0.5 - 0.46 * pos), BY + T / 2 + A * bend('bar', 0.5 - 0.46 * pos, ms, ph)];
    ringR = L / 2 + 0.04;
  } else if (b.shape === 'tine') {
    // The kalimba from the front: the box with its sound hole, the Z-bracket on top, the bridge under it,
    // a chromatic kalimba's 29 tines (kalimba.ts): the 17 naturals C4 … E6 in the classic V and the 12 sharps
    // off the same bridge, faint, each in the gap just outside its natural. Every key has its own tine.
    // No striker and no motion: the note's tine lights while it sounds.
    const bx0 = CX - 0.42 * W;
    const bx1 = CX + 0.42 * W;
    const BT = 0.84;
    const BB = 0.22;
    const ZY = 0.78;
    const BRY = 0.73;
    const dxk = (bx1 - bx0 - 0.1) / (2 * KALIMBA_HALF_SLOTS);
    const cxk = (bx0 + bx1) / 2;
    const box: P[] = [[bx0, BB + 0.04], [bx0, BT - 0.03], [bx0 + 0.03, BT], [bx1 - 0.03, BT], [bx1, BT - 0.03], [bx1, BB + 0.04], [bx1 - 0.04, BB], [bx0 + 0.04, BB]];
    sc.push({ pts: box, close: true, curve: false, ...wash });
    sc.push({ pts: box, close: true, curve: false, ...rest });
    sc.push({ c: [cxk, BB + 0.1], r: 16, ...rest });
    const struckN = kalimbaTine(key);
    const lit: Record<number, number> = {};
    snd.forEach((v) => { const n = kalimbaTine(v.k); lit[n] = Math.max(lit[n] ?? 0, v.level); });
    const taper = 0.25 + 0.6 * (st + 0.5);
    for (const tn of KALIMBA_TINES) {
      const tw0 = tn.sharp ? 0.016 : 0.02;
      const x = cxk + tn.slot * dxk;
      // A sharp comes off the same bridge, a little shorter: its tip a little higher.
      const len = 0.46 * Math.pow(2, -(tn.note - KALIMBA_LOW) / 36) - (tn.sharp ? 0.03 : 0);
      const top = BT - 0.02;
      const y1 = BRY - len;
      const struck = tn.note === struckN;
      const wb = tw0 * (1 - taper * 0.5);
      const pts: P[] = [[x - tw0 / 2, top], [x - tw0 / 2, BRY], [x - wb / 2, y1 + wb / 2], [x, y1 - wb * 0.2], [x + wb / 2, y1 + wb / 2], [x + tw0 / 2, BRY], [x + tw0 / 2, top]];
      sc.push({ pts, close: true, curve: false, ...(struck && live ? move : (lit[tn.note] ?? 0) > 0.03 ? older : tn.sharp ? rest : bodyF) });
    }
    sc.push({ rect: [bx0 + 0.02, ZY - 0.012, bx1 - 0.02, ZY + 0.012], ...body });                 // the Z-bracket
    sc.push({ rect: [bx0 + 0.02, BRY - 0.01, bx1 - 0.02, BRY + 0.01], ...body });                // the bridge
    sc.push({ rect: [bx0 + 0.04, BRY - 0.016 - 0.03 * dm, bx1 - 0.04, BRY - 0.012], ...rest });  // the felt strip
    ringR = 0.5 * W;
  } else if (b.shape === 'tubes') {
    // Tubular bells: 18 tubes, C4 … F5, in two rows as a piano: the seven sharps behind and higher, the
    // eleven naturals in front and lower. Each key strikes its own tube; keys outside fold in by octaves.
    // A struck tube barely moves: it lights, and its width breathes very slightly.
    const NAT = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17];
    const SHP = [1, 3, 6, 8, 10, 13, 15];
    const dx = (W - 0.16) / 10;
    const x0 = CX - dx * 5;
    const TOP = 0.78;
    const tw = 0.03 * (1 + 0.5 * st);
    const semi = tubeOf(key);
    const lenOf = (n: number): number => 0.5 * Math.pow(2, -n / 24);
    const xOf = (n: number): number => {
      const k = NAT.indexOf(n);
      if (k >= 0) return x0 + dx * k;
      return x0 + dx * (NAT.filter((m) => m < n).length - 1 + 0.5);
    };
    sc.push({ pts: [[x0 - 0.08, TOP + 0.02], [x0 + dx * 10 + 0.08, TOP + 0.02]], ...body });       // the rail
    const DY = 0.4;
    const gap = 0.035 * (1 - dm);
    const fh = 0.008 + 0.02 * dm;
    const lit: Record<number, number> = {};
    snd.forEach((v) => { const n = tubeOf(v.k); lit[n] = Math.max(lit[n] ?? 0, v.level); });
    const tube = (n: number, top: number): void => {
      const struck = n === semi;
      const w = tw * (struck && live ? 1 + 1.4 * A * Math.sin(2 * Math.PI * ph * 1.5) : 1);
      const x = xOf(n);
      const y1 = top - lenOf(n);
      sc.push({ rect: [x - tw / 2 - 0.005, top - 0.01, x + tw / 2 + 0.005, top + 0.012], ...body });                       // the cap
      sc.push({ rect: [x - w / 2, y1, x + w / 2, top - 0.01], ...(struck && live ? move : (lit[n] ?? 0) > 0.03 ? older : bodyF) });
      if (struck) hit = [x + tw / 2 + 0.006, top - 0.005 - 0.3 * pos];
    };
    SHP.forEach((n) => tube(n, TOP));
    NAT.forEach((n) => tube(n, TOP - 0.06));
    sc.push({ rect: [x0 - 0.06, DY - 0.035, x0 + dx * 10 + 0.06, DY - 0.012], ...body });                    // the damper bar
    sc.push({ rect: [x0 - 0.04, DY - 0.012 + gap - fh, x0 + dx * 10 + 0.04, DY - 0.012 + gap], ...rest });  // its felt strip
    ringR = 0.5 * W;
  } else {
    // A singing bowl, deep and round, the rim turning slightly in, a small flat base, on an open palm. It
    // never deforms: the rim lights and the back halves of two rings spread slowly outward, fewer as it
    // rings out. Damping: how far the fingers wrap up the wall.
    const BX = CX - 0.05;
    const R = 0.3 * W;
    const D = 0.28 * (1 + 0.5 * st);
    const rimY = 0.64;
    const RY = 0.07;
    const by = rimY - D;
    const wall = (v: number): number => R * (0.95 + 0.12 * v * Math.exp(-3 * v)) * Math.sqrt(Math.max(0, 1 - Math.pow(0.82 * v, 2.2)));
    const NW = 12;
    const side = (sgn: number): P[] => Array.from({ length: NW + 1 }, (_, i) => [BX + sgn * wall(i / NW), rimY - D * (i / NW)] as P);
    const vessel = side(-1).concat(side(1).reverse());
    sc.push({ pts: vessel, close: true, curve: true, ...wash });
    sc.push({ pts: vessel, curve: true, ...body });
    const ell = (rx: number, ry: number, y: number, n = 28): P[] => Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n;
      return [BX + rx * Math.cos(a), y + ry * Math.sin(a)] as P;
    });
    sc.push({ pts: ell(wall(0), RY, rimY), close: true, curve: true, ...(live ? move : body) });
    sc.push({ pts: ell(wall(0) - 0.022, RY - 0.012, rimY - 0.004), close: true, curve: true, ...rest });
    if (live) {
      const k = Math.min(1, (ms[0] ? ms[0].now : 0) * amp * 1.6);
      const back = (rx: number, ry: number): P[] => Array.from({ length: 15 }, (_, i) => {
        const a = (Math.PI * i) / 14;
        return [BX + rx * Math.cos(a), rimY + ry * Math.sin(a)] as P;
      });
      [0, 0.5].forEach((o) => {
        const f = (ph * 0.3 + o) % 1;
        if (k > 0.08 + 0.5 * o) sc.push({ pts: back(wall(0) * (1.06 + 0.32 * f), RY * (1.15 + 0.6 * f)), curve: true, ink: 'accent', w: 1, op: 0.35 });
      });
    }
    const cw = wall(1) + 0.06;
    const palm: P[] = [[BX - cw - 0.02, by + 0.025], [BX - cw + 0.02, by - 0.03], [BX, by - 0.045], [BX + cw - 0.02, by - 0.035], [BX + cw + 0.05, by - 0.06], [BX + cw + 0.12, by - 0.1]];
    sc.push({ pts: palm, curve: true, ...body });
    sc.push({ pts: [[BX + cw + 0.05, by - 0.06], [BX + cw + 0.2, by - 0.15]], ...rest });
    const fingers = 0.12 + 0.55 * dm;
    [0, 1, 2].forEach((k) => {
      const o = 0.012 + 0.016 * k;
      const v1 = Math.max(0.05, 1 - fingers * (1 - 0.18 * k));
      const N = 6;
      sc.push({ pts: Array.from({ length: N + 1 }, (_, i) => { const v = 1 - ((1 - v1) * i) / N; return [BX - wall(v) - o, rimY - D * v] as P; }), curve: true, ...body });
    });
    // Struck on the outer wall below the rim, where a bowl sings.
    const v = 0.25 + 0.35 * pos;
    hit = [BX + wall(v), rimY - D * v];
    ringR = R + 0.08;
  }

  // FM: rings above the body, one per quarter of Mix. Ratio sets their spacing (even for whole numbers,
  // uneven for bell ratios), Index their weight; while a note rings they open out and fade with Sweep.
  if (mix > 0) {
    const R = num(p.fmRatio, 3.5);
    const e = Math.min(1, 2 * Math.abs(R - Math.round(R)));
    const w = 0.8 + 0.22 * num(p.fmIndex, 3);
    const n = Math.ceil(mix * 4);
    const fade = s ? iEnv(p, age) : 1;
    const grow = s ? Math.min(1, ((age * 1000) / Math.max(80, num(p.fmSweep, 400))) * 0.5) : 0;
    // The rings stay in the body's box and under the top of the plot: the last one reaches 0.84.
    const cyR = 0.5;
    const rEnd = ringR + 0.04 + n * 0.1;
    const kx = Math.min(1, (W / 2 + 0.04) / (0.89 * rEnd));
    const ky = Math.min(0.75, (0.84 - cyR) / (0.95 * rEnd));
    let r = ringR + 0.04 * grow;
    for (let j = 0; j < n; j++) {
      if (fade * (1 - j * 0.18) < 0.12) break;
      for (const [a0, a1] of [[0.15, 0.4], [0.6, 0.85]]) {
        sc.push({ pts: Array.from({ length: 7 }, (_, i) => { const a = Math.PI * (a0 + ((a1 - a0) * i) / 6); return [CX + r * kx * Math.cos(a), cyR + r * ky * Math.sin(a)] as P; }), curve: true, ink: 'accent', w, op: 0.55 });
      }
      r += 0.06 * (1 + e * 0.8 * Math.sin(2.4 * (j + 1) + R));
    }
  }

  // The striker. On the strike frame a short smear shows the fall and three accent ticks the impact.
  // Still (no strike sounding): the striker waits at the top, nothing flashes.
  const sk = t !== null ? s : null;
  const PX = 0.0042;
  const hr = 9 - 5.5 * h;
  if (fig) {
    // The hardware figures have no striker: the lit note and a brief burst where it was struck show the strike
    // (the kalimba: the lit tine alone).
    if (sk && sk.age < 0.09 && b.shape !== 'tine') [-0.6, 0, 0.6].forEach((d) => { const a = Math.PI / 2 + d; sc.push({ pts: [[hit[0] + Math.cos(a) * 0.03, hit[1] + Math.sin(a) * 0.03], [hit[0] + Math.cos(a) * 0.07, hit[1] + Math.sin(a) * 0.07]], ...move }); });
  } else if (b.shape === 'tubes') {
    // A T-hammer (handle below, head on top) swung sideways into the cap; tubes on the right half are
    // struck from the left, so the hammer never leaves the frame.
    const sT = hit[0] > CX + 0.25 * W ? -1 : 1;
    const Lh = 0.24;
    const a0 = Math.PI / 2 + sT * 0.35;
    const up = (v: number): number => 0.18 + 0.32 * Math.min(1, v / 127);
    const lt = strokeAt(sk, up);
    const hl = 0.045 + 0.03 * (1 - h);
    const hw = 0.016 + 0.01 * (1 - h);
    const hx = sT > 0 ? hit[0] : hit[0] - 0.024 * (1 + 0.5 * st) - 0.012;
    const end0: P = [hx + sT * hw, hit[1]];
    const grip: P = [end0[0] - Lh * Math.cos(a0), end0[1] - Lh * Math.sin(a0)];
    const at = (l: number): P => [grip[0] + Lh * Math.cos(a0 - sT * l), grip[1] + Lh * Math.sin(a0 - sT * l)];
    if (sk && sk.age < 0.07) [0.75, 0.45, 0.2].forEach((f) => sc.push({ pts: [grip, at(up(vel) * f)], ink: 'muted', w: 1, op: 0.55 }));
    if (sk && sk.age < 0.09) [-0.6, 0, 0.6].forEach((d) => sc.push({ pts: [[hx + sT * 0.03 * Math.cos(d), hit[1] + 0.03 * Math.sin(d)], [hx + sT * 0.07 * Math.cos(d), hit[1] + 0.07 * Math.sin(d)]], ...move }));
    const hd = at(lt);
    const ang = a0 - sT * lt;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    sc.push({ pts: [grip, hd], ...body });
    sc.push({ pts: [[hd[0] - ux * hw + uy * hl, hd[1] - uy * hw - ux * hl], [hd[0] + ux * hw + uy * hl, hd[1] + uy * hw - ux * hl],
      [hd[0] + ux * hw - uy * hl, hd[1] + uy * hw + ux * hl], [hd[0] - ux * hw - uy * hl, hd[1] - uy * hw + ux * hl]], close: true, ink: 'fg', w: 1.2, fill: h > 0.66 ? 'accent' : 'none', fillOp: 0.5 });
    sc.push({ pts: [grip, [grip[0] + sT * 0.18, grip[1] - 0.08]], ...rest });   // the forearm
    sc.push({ c: grip, r: 4, ink: 'fg', w: 1.2 });                              // the grip
  } else if (b.shape === 'tine') {
    // No striker on the kalimba: the lit tine alone shows the pluck.
  } else if (b.shape === 'bowl') {
    // A felt pestle held at the top, swung like a pendulum up into the wall, then back out. Velocity is
    // how far out it waits; Hardness the felt (soft = thicker).
    const Lp = 0.24;
    const a0 = -Math.PI / 2 - 0.45;
    const up = (v: number): number => 0.35 + 0.5 * Math.min(1, v / 127);
    const lb = strokeAt(sk, up);
    const end0: P = [hit[0] + 0.022, hit[1]];
    const grip: P = [end0[0] - Lp * Math.cos(a0), end0[1] - Lp * Math.sin(a0)];
    const at = (l: number, f: number): P => [grip[0] + f * Lp * Math.cos(a0 + l), grip[1] + f * Lp * Math.sin(a0 + l)];
    if (sk && sk.age < 0.07) [0.75, 0.45, 0.2].forEach((f) => sc.push({ pts: [grip, at(up(vel) * f, 1)], ink: 'muted', w: 1, op: 0.55 }));
    if (sk && sk.age < 0.09) [-0.6, 0, 0.6].forEach((d) => sc.push({ pts: [[hit[0] + 0.035 * Math.cos(d), hit[1] + 0.035 * Math.sin(d)], [hit[0] + 0.075 * Math.cos(d), hit[1] + 0.075 * Math.sin(d)]], ...move }));
    // The shaft (a thin rod) and the felt (a wider sleeve on the last third), as outlines round the axis.
    const sleeve = (f0: number, f1: number, w: number): P[] => {
      const a = a0 + lb;
      const nx = -Math.sin(a) * w;
      const ny = Math.cos(a) * w;
      const p0 = at(lb, f0);
      const p1 = at(lb, f1);
      return [[p0[0] + nx, p0[1] + ny], [p1[0] + nx, p1[1] + ny], [p1[0] - nx, p1[1] - ny], [p0[0] - nx, p0[1] - ny]];
    };
    sc.push({ pts: sleeve(0, 0.64, 0.011), close: true, ...body });
    sc.push({ pts: sleeve(0.62, 1, 0.022 + 0.022 * (1 - h)), close: true, ink: 'fg', w: 1.2, fill: h > 0.66 ? 'accent' : 'none', fillOp: 0.5 });
    sc.push({ pts: [grip, [grip[0] + 0.12, grip[1] + 0.05]], ...rest });   // the forearm
    sc.push({ c: grip, r: 4, ink: 'fg', w: 1.2 });                       // the grip
  } else {
    // A mallet on a stick, from the right, turning round the hand.
    const TILT = 0.3;
    const Ls = Math.max(0.2, Math.min(0.3, (FIGURE_HALF - 0.1 - hit[0]) / Math.cos(TILT)));
    const up = (v: number): number => 0.25 + 0.6 * Math.min(1, v / 127);
    const lam = strokeAt(sk, up);
    const a0 = Math.PI + TILT;   // the stick's angle at contact, hand to head
    const contactHead: P = [hit[0], hit[1] + hr * PX + 0.004];
    const drop = sk ? 0.025 * (1 - Math.min(1, lam / Math.max(0.01, up(vel)))) : 0;   // the forearm follows the wrist a little
    const hand: P = [contactHead[0] - Ls * Math.cos(a0), contactHead[1] - Ls * Math.sin(a0) - drop];
    const headAt = (l: number): P => [hand[0] + Ls * Math.cos(a0 - l), hand[1] + Ls * Math.sin(a0 - l)];
    const head = headAt(lam);
    if (sk && sk.age < 0.07) [0.75, 0.45, 0.2].forEach((f) => sc.push({ pts: [hand, headAt(up(vel) * f)], ink: 'muted', w: 1, op: 0.55 }));
    if (sk && sk.age < 0.09) [-0.6, 0, 0.6].forEach((d) => {
      const a = Math.PI / 2 + d;
      sc.push({ pts: [[hit[0] + Math.cos(a) * 0.03, hit[1] - 0.005 + Math.sin(a) * 0.03], [hit[0] + Math.cos(a) * 0.07, hit[1] - 0.005 + Math.sin(a) * 0.07]], ...move });
    });
    sc.push({ pts: [head, hand], ...body });
    sc.push({ pts: [hand, [hand[0] + 0.16, hand[1] + 0.05]], ...rest });   // the forearm
    sc.push({ c: hand, r: 4, ink: 'fg', w: 1.2 });                        // the grip
    sc.push({ c: head, r: hr, ink: 'fg', w: 1.2, fill: h > 0.66 ? 'accent' : 'none', fillOp: 1 });
    // Vel → Hardness: the head's size at the softest and the hardest hit, dashed.
    if (num(p.m_velocity_hardness, 0) !== 0) [1, 127].forEach((v) => { const r = 9 - 5.5 * hardOf(p, v); if (Math.abs(r - hr) > 0.6) sc.push({ c: head, r, ink: 'muted', w: 1, op: 1, dash: '2 2' }); });
  }

  // The voices: a column of dots up the left edge, one per voice. Lit from the bottom, newest first:
  // large while a note is fresh, small as it rings out; unlit = free. All lit = the next note steals.
  const nV = Math.max(1, Math.min(16, Math.round(num(p.polyphony, 6))));
  const gx = -H + 0.035;
  for (let i = 0; i < nV; i++) {
    const c: P = [gx, 0.3 + i * 0.036];
    const v = snd[i];
    sc.push(v ? { c, r: v.level > 0.3 ? 2.6 : 1.6, ink: 'none', fill: 'accent' } : { c, r: 2.2, ...rest });
  }
  // The modes: a ruler along the bottom on a log scale of the ratio to the note (octave ticks), a mark per mode
  // as tall as it rings now, the loudest lit. It runs the plot's width.
  // Between the rails: the meter and the right rail's ladder stand outside it.
  const { left, right } = figureBox(H, unit);
  const RX0 = left + 0.02;
  const RX1 = right - 0.02;
  const RY0 = 0.1;
  const LO = Math.log(0.2);
  const rx = (ratio: number): number => RX0 + ((RX1 - RX0) * (Math.log(Math.max(0.2, ratio)) - LO)) / (Math.log(48) - LO);
  // The line and its octave ticks as one path: along the line, down each tick and back up.
  const ruler: P[] = [[RX0, RY0]];
  [0.25, 0.5, 1, 2, 4, 8, 16, 32].forEach((o) => ruler.push([rx(o), RY0], [rx(o), RY0 - (o === 1 ? 0.025 : 0.014)], [rx(o), RY0]));
  ruler.push([RX1, RY0]);
  sc.push({ pts: ruler, ...rest });
  const top = ms.reduce((a, m) => (m.now > a.now ? m : a), ms[0]);
  ms.forEach((m) => {
    if (m.now < 0.02 || m.f <= 20 || m.f >= 20000) return;
    sc.push({ pts: [[rx(m.r), RY0], [rx(m.r), RY0 + 0.015 + 0.075 * Math.min(1, m.now)]], ...(m === top ? move : body) });
  });
  // The numeral: Ring, the body's ring time at C3, left of the body, growing with the plot and never into it;
  // lit while a note sounds.
  sc.push(...screenNumeral(numText, H, unit, live));
  // The meter (the left rail's foot): Level, -60 … +6 dB.
  const level = num(p.level, 0);
  sc.push(...screenMeter(H, unit, cl((level + 60) / 66), { lit: level > -60 }));
  return sc;
}

/** A tapped body sounds at C3. */
const AUDITION_KEY = 60;


export function struckScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  if (!figures) void loadFigures();
  // Live notes (the keys, MIDI) strike it whether or not the transport runs: the voices are the
  // note feed's, followed while they sound, so they alone say when the picture moves.
  const strikes = options.bypassed ? [] : strikesOf(options.context);
  const t = strikes.length ? panelTime() : null;
  const s = lastStrike(strikes);
  const live = !!s && sounding(values, [s]).length > 0;
  const h = hardOf(values, s ? s.v : 100);
  const lit = audible(ringing(values, s ? s.age : 0, s ? s.k : 60, s ? s.v : 100));
  return {
    label: bodyOf(values).label,
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: live ? 'engaged' : 'neutral', stateLabel: stateWord(values, h) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => struckScene(values, strikes, half, t, unit),
    // The body is playable: a tap strikes it at C3, through the chain.
    ...(options.onAudition && !options.bypassed ? {
      taps: ({ unit }: ModuleScreenSceneFrame): ModuleScreenTap[] => [{
        c: [0, 0.5], r: Math.max(18, 0.16 * (unit ?? 120)), plays: true,
        label: `Play the ${bodyOf(values).label.toLowerCase()} at C3`,
        onTap: () => options.onAudition!(AUDITION_KEY, AUDITION_VELOCITY),
      }],
    } : {}),
    readouts: [
      { label: 'Ring', value: `${secs(ringS(values))} s`, tone: 'accent' },
      { label: 'Modes', value: String(lit) },
    ],
  };
}

export default struckScreen;
