/**
 * The Analog Synth's screen: the Patch, the synth as modules on a bench, in the square column at the
 * panel's left, drawn for play's landscape box (1.5 to 3:1): the bench fills the plot's height and
 * spreads with its width, the numeral keeps the left. The finish: each block a solid (a faint fill
 * under its edges, Filter 1, which carries the cutoff, lit in the accent), a ruler of 100 Hz, 1 kHz
 * and 10 kHz under each filter's knee. Three sources (Osc 1, Osc 2, Noise) wired into the two filters, each filter into its
 * amp, both into the output; a wire is as strong as what it carries (the balances, F1 → F2), a block
 * with nothing in it is dashed. Each block carries its glyph: the wave, the filter's knee at its
 * cutoff now. Osc 2's mode links the oscillators: a tether for Sync, a ring for Ring, a wave for AM.
 * Under the bench, LFO 1 and LFO 2 as two dials with dashed wires to what they move. The open tab's
 * block is outlined. The rails (the manifest's `screen`): the number is Filter 1's cutoff in kHz as it
 * sounds, the meter its Resonance (its Vowel, with Vowel); Glide and Level stand as the right rail's ladders.
 *
 * The bench is the control (`HANDLES`): each block a handle, up or down its first value, sideways its
 * second; a tap opens its tab, a double tap turns a source on or off (any other block back to its
 * defaults). Shift drags finer.
 *
 * A picture, not the DSP. It moves with the note that sounds (its envelopes, its LFOs), at the
 * graphics tier's frame rate: nothing here keeps a timer of its own.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { findParam, isNumberParam, type ModuleScreenOptions, type NumberParam, type PanelContext, type ParamValues } from '../../../schema';
import { connectionAt, connectionLfo, slotLfoName } from '../../../sections';
import type { LfoId } from '../../../../../input/lfoBankModel';
import { DRAG_PX, FIGURE_HALF, KNOB_HIT_PX, blockHandle, clipToFigure, figureBox, hzText, screenMeter, screenNumeral, switchFlip, unitOf } from '../../../screenKit';
import { MODULE_MANIFEST } from './manifest';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];

/** The tabs group and its pages, in the manifest's order: what a block's tap opens. */
export const PATCH_GROUP = 'patch';
export const TABS = Object.freeze(['Filter 1', 'Filter 2', 'Amp 1', 'Amp 2', 'Mod', 'LFO 1', 'LFO 2', 'Voice'] as const);
/** The LFO slots among the tabs: the connection each reads (its prefix, its default). */
const LFO_SLOTS: Partial<Record<(typeof TABS)[number], readonly [string, LfoId]>> = { 'LFO 1': ['lfo1', '1x'], 'LFO 2': ['lfo2', '1y'] };

const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Number(value) : fallback);
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const frac = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;
const MODE: Readonly<Record<string, string>> = { free: 'Free', sync: 'Sync', ring: 'Ring', am: 'AM' };
const LOG20 = Math.log2(20);
const LOG20K = Math.log2(20000);

/** An ADSR at `t` s of a note let go at `off` (null while held), with the loops (spec §4.8). Times ms, sustain %. */
export function loopedAdsr(A: number, D: number, S: number, R: number, loop: string, t: number, off: number | null): number {
  const s = S / 100;
  const a = Math.max(1, A);
  const d = Math.max(1, D);
  const r = Math.max(1, R);
  const held = (ms: number) => {
    const period = loop === 'adr' ? a + d : loop === 'adrr' ? a + d + r : 0;
    const u = period ? ms % period : ms;
    const wrapped = period > 0 && ms >= period;
    if (loop === 'adrr' && u >= a + d) return s * Math.max(0, 1 - (u - a - d) / r);
    if (u < a) return loop === 'adr' && wrapped ? s + (1 - s) * (u / a) : u / a;
    return u < a + d ? 1 - (1 - s) * ((u - a) / d) : s;
  };
  const ms = t * 1000;
  if (off === null || t < off) return held(ms);
  return held(off * 1000) * Math.max(0, 1 - (ms - off * 1000) / r);
}

/** The voice now, as the picture needs it (spec §4): levels, balances, cutoffs, envelopes and LFOs. */
export function voiceNow(values: ParamValues, note: { t: number; off: number | null } | null, context: PanelContext = {}) {
  const a1 = note
    ? loopedAdsr(num(values.attack, 5), num(values.decay, 300), num(values.sustain, 100), num(values.release, 200), String(values.loop ?? 'off'), note.t, note.off)
    : 0;
  const a2 = note
    ? loopedAdsr(num(values.a2Attack, 5), num(values.a2Decay, 300), num(values.a2Sustain, 100), num(values.a2Release, 200), String(values.a2Loop ?? 'off'), note.t, note.off)
    : 0;
  const lfo = (n: 1 | 2) => (note ? connectionAt(values, context, `lfo${n}`, note.t, n === 2 ? '1y' : '1x') : 0);
  const l1 = lfo(1);
  const l2 = lfo(2);
  const wheel = context.wheel ?? 0;
  // What the matrix adds to a cutoff that a screen can follow: its LFOs (each by its Amount, with
  // what the wheel adds to it) and the wheel, in octaves of the row's five.
  const depth = (n: 1 | 2) => clamp((num(values[`lfo${n}Amount`], 100) + num(values[`m_wheel_lfo${n}`], 0) * wheel) / 100, 0, 1);
  const moved = (n: 1 | 2) => 0.05 * (num(values[`m_lfo1_cutoff${n}`], 0) * depth(1) * l1 + num(values[`m_lfo2_cutoff${n}`], 0) * depth(2) * l2 + num(values[`m_wheel_cutoff${n}`], 0) * wheel);
  const cutoff = (n: 1 | 2) => {
    const F = (stage: string) => values[`f${n}${stage}`];
    const e = note ? loopedAdsr(num(F('Attack'), 2), num(F('Decay'), 400), num(F('Sustain'), 0), num(F('Release'), 300), String(F('Loop') ?? 'off'), note.t, note.off) : 0;
    const o = Math.log2(num(F('Cutoff'), 20000)) + num(F('Env'), 0) * e + moved(n);
    return 2 ** clamp(o, LOG20, LOG20K);
  };
  const fc1 = cutoff(1);
  const fc2 = values.f2Follow === 'on' ? clamp(fc1 * 2 ** num(values.f2Offset, 0), 20, 20000) : cutoff(2);
  const open = (f: number) => (Math.log2(f) - LOG20) / (LOG20K - LOG20);
  const g = (key: string) => (num(values[key], 0) / 100) * (Math.PI / 2);
  const on = (key: string, dflt: 'on' | 'off') => String(values[key] ?? dflt) !== 'off';
  const lv1 = on('o1On', 'on') ? num(values.o1Level, 100) / 100 : 0;
  const lv2 = on('o2On', 'off') ? num(values.o2Level, 100) / 100 : 0;
  const nz = on('noiseOn', 'off') ? num(values.noiseLevel, 50) / 100 : 0;
  const db = (v: number) => (v <= -60 ? 0 : 10 ** (v / 20));
  return {
    a1, a2, l1, l2, fc1, fc2, open1: open(fc1), open2: open(fc2), lv1, lv2, nz,
    mode: String(values.o2Mode ?? 'free'),
    // What each source sends to each filter (equal-power balances, §4.3).
    s: [
      [lv1 * Math.cos(g('o1Balance')), lv1 * Math.sin(g('o1Balance'))],
      [lv2 * Math.cos(g('o2Balance')), lv2 * Math.sin(g('o2Balance'))],
      [nz * Math.cos(g('noiseBalance')), nz * Math.sin(g('noiseBalance'))],
    ] as const,
    toF2: num(values.f1ToF2, 0) / 100,
    amp1: db(num(values.amp1Level, 0)),
    amp2: db(num(values.amp2Level, 0)),
  };
}
type Voice = ReturnType<typeof voiceNow>;

/** What reaches filter n (0 … ~1.4): the sources' shares, and for Filter 2 the series feed. */
export const fed = (v: Voice, n: 1 | 2): number =>
  v.s.reduce((sum, s) => sum + s[n - 1], 0) + (n === 2 ? v.toF2 * v.s.reduce((sum, s) => sum + s[0], 0) : 0);

/** The plainest voice: one saw through an open Filter 1, nothing on path 2. */
export const quiet = (values: ParamValues): boolean =>
  String(values.o1On ?? 'on') === 'on' && String(values.o1Shape ?? 'saw') === 'saw' && String(values.f1Type ?? 'lp') === 'lp'
  && (values.o2On !== 'on' || num(values.o2Level, 100) === 0) && (values.noiseOn !== 'on' || num(values.noiseLevel, 50) === 0)
  && num(values.f1Cutoff, 20000) >= 20000 && !num(values.f1Env, 0) && num(values.o1Balance, 0) === 0;

const numeral = (f: number) => {
  const k = f / 1000;
  return k >= 9.95 ? String(Math.round(k)) : k.toFixed(1);
};
const shapeAt = (shape: string, ph: number, w: number) => {
  const x = frac(ph);
  return shape === 'sine' ? Math.sin(TAU * x) : shape === 'pulse' ? (x < w ? 1 : -1) : 2 * x - 1;
};

/**
 * The bench's places: sources, filters, amps, output, the LFO dials, centred on the box at ±0.7
 * plot heights (inside the rails where they are wider: never over the number), filling the plot's
 * height between y 0.09 and 0.84.
 */
function bench(half: number, unit: number | undefined) {
  const x1 = Math.min(FIGURE_HALF, figureBox(half, unit).right);
  const x0 = -x1;
  const W = x1 - x0;
  const xs = x0;
  const xf = x0 + W * 0.4;
  const xa = x0 + W * 0.74;
  const bw = clamp(W * 0.15, 0.13, 0.24);
  const bh = 0.15;
  const ys = [0.69, 0.46, 0.23] as const;
  const yf = [0.53, 0.28] as const;
  const ya = [yf[0] + bh / 2 + 0.015, yf[1] + bh / 2 + 0.015] as const;
  const xo = x1 - 0.02;
  const yo = (ya[0] + ya[1]) / 2;
  const yl = 0.135;
  const xl = [xf + 0.03, xa - 0.02] as const;
  const rl = 0.045;
  const sa = 0.08;
  // One box per tab, in the tabs' order: the sources are always in the table, so Mod (the pitch
  // envelopes, the wheel) outlines both oscillators; Voice the output.
  const boxes: readonly (readonly [number, number, number, number])[] = [
    [xf, yf[0], xf + bw, yf[0] + bh + 0.03], [xf, yf[1], xf + bw, yf[1] + bh + 0.03],
    [xa - sa, ya[0] - sa, xa + sa, ya[0] + sa], [xa - sa, ya[1] - sa, xa + sa, ya[1] + sa],
    [xs, ys[2], xs + bw, ys[0] + bh],
    [xl[0] - rl, yl - rl, xl[0] + rl, yl + rl], [xl[1] - rl, yl - rl, xl[1] + rl, yl + rl],
    [xo - 0.04, yo - 0.04, xo + 0.04, yo + 0.04],
  ];
  return { x0, x1, xs, xf, xa, bw, bh, ys, yf, ya, xo, yo, yl, xl, rl, boxes };
}

/** What each block moves: up or down, sideways, and the switch a double tap flips (the sources). */
const HANDLES = [
  { tab: 4, name: 'Osc 1', up: 'o1Level', side: 'o1Balance', on: 'o1On' },
  { tab: 4, name: 'Osc 2', up: 'o2Level', side: 'o2Balance', on: 'o2On' },
  { tab: 4, name: 'Noise', up: 'noiseLevel', side: 'noiseBalance', on: 'noiseOn' },
  { tab: 0, name: 'Filter 1', up: 'f1Env', side: 'f1Drive' },
  { tab: 1, name: 'Filter 2', up: 'f2Env', side: 'f2Drive' },
  { tab: 2, name: 'Amp 1', up: 'amp1Level', side: 'amp1Pan' },
  { tab: 3, name: 'Amp 2', up: 'amp2Level', side: 'amp2Pan' },
  { tab: 5, name: 'LFO 1', up: 'lfo1Amount' },
  { tab: 6, name: 'LFO 2', up: 'lfo2Amount' },
] as const satisfies readonly { tab: number; name: string; up: string; side?: string; on?: string }[];
/** The output dot's tap, px. */
const VOICE_TAP_PX = 10;
const numberParam = (key: string): NumberParam => {
  const param = findParam(MODULE_MANIFEST, key);
  if (!param || !isNumberParam(param)) throw new Error(`analog: ${key} is not a number`);
  return param;
};
const PARAMS = Object.freeze(Object.fromEntries(HANDLES.flatMap((h) => ('side' in h ? [h.up, h.side] : [h.up])).map((key) => [key, numberParam(key)])) as Record<string, NumberParam>);

/** The handles' drawn boxes, in HANDLES' order: the sources one by one, the filters and amps their tabs' boxes, the LFOs past Mod's. */
const handleBoxes = (b: ReturnType<typeof bench>): (readonly [number, number, number, number])[] =>
  HANDLES.map((_, i) => (i < 3 ? [b.xs, b.ys[i], b.xs + b.bw, b.ys[i] + b.bh] as const : b.boxes[i < 7 ? i - 3 : i - 2]));
/** The output dot's tap: VOICE_TAP_PX, less where a block's drawing comes nearer (a small bench), never under 4 px. */
function voiceTap(b: ReturnType<typeof bench>, u: number): { c: readonly [number, number]; r: number } {
  const o = b.boxes[7];
  const c = [(o[0] + o[2]) / 2, (o[1] + o[3]) / 2] as const;
  const room = Math.min(...handleBoxes(b).map((d) => Math.max(d[0] - c[0], c[0] - d[2], d[1] - c[1], c[1] - d[3])));
  return { c, r: Math.max(4, Math.min(VOICE_TAP_PX, room * u)) };
}

export function analogScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const note = options.playing ? context.note ?? null : null;
  const v = voiceNow(values, note, context);
  const plain = quiet(values);
  const path2 = fed(v, 2) > 0.02;
  const selected = Math.max(0, Math.min(TABS.length - 1, Math.round(options.pages?.[PATCH_GROUP] ?? 0)));
  const setPage = options.onPageChange;

  const scene = ({ half, unit }: ModuleScreenSceneFrame): SceneItem[] => {
    const b = bench(half, unit);
    const { xs, xf, xa, bw, bh, ys, yf, ya, xo, yo, yl, xl, rl } = b;
    const items: SceneItem[] = [];
    const lv = [v.lv1, v.lv2, v.nz];
    // A block is a solid: a faint fill under its edges; Filter 1, which carries the cutoff, lit.
    const block = (x: number, y: number, on: boolean, h = bh, lit = false): SceneItem => ({
      pts: [[x, y], [x + bw, y], [x + bw, y + h], [x, y + h]], close: true, ink: on ? 'fg' : 'muted', w: 1, op: on ? 0.8 : 0.4,
      ...(on ? { fill: lit ? 'accent' : 'fg', fillOp: lit ? 0.12 : 0.07 } : { dash: '2 3' }),
    });
    // The wires first, under the blocks: source → filter, F1 → F2.
    [0, 1, 2].forEach((i) => [0, 1].forEach((j) => {
      const amount = v.s[i][j];
      if (amount < 0.04) return;
      const A: Point = [xs + bw, ys[i] + bh / 2];
      const Z: Point = [xf, yf[j] + bh / 2 + 0.015];
      const strong = amount >= 0.5;
      items.push({ pts: [A, [(A[0] + Z[0]) / 2, (A[1] + Z[1]) / 2 + 0.02], Z], curve: true, ink: strong ? 'accent' : 'fg', w: strong ? 1.4 : 1, op: strong ? 1 : 0.45 });
    }));
    if (v.toF2 > 0.04) {
      const strong = v.toF2 >= 0.5;
      items.push({ pts: [[xf + bw / 2, yf[0]], [xf + bw / 2, yf[1] + bh + 0.03]], ink: strong ? 'accent' : 'fg', w: strong ? 1.4 : 1, op: strong ? 1 : 0.45 });
    }
    // The sources, each with its glyph: the wave, or the noise.
    [0, 1, 2].forEach((i) => {
      items.push(block(xs, ys[i], lv[i] > 0));
      const x0 = xs + 0.02;
      const x1 = xs + bw - 0.02;
      const yc = ys[i] + bh / 2;
      const amp = bh * 0.32;
      const wave = i === 2
        ? (u: number) => Math.sin(u * 91.7) * Math.cos(u * 37.3)
        : (u: number) => shapeAt(String(values[`o${i + 1}Shape`] ?? 'saw'), u * 2, num(values[`o${i + 1}Width`], 50) / 100);
      items.push({ pts: Array.from({ length: 17 }, (_, k) => [x0 + ((x1 - x0) * k) / 16, yc + amp * wave(k / 16)] as const), ink: 'accent', w: 1, op: lv[i] > 0 ? 1 : 0.35 });
    });
    // Osc 2's mode: the link between Osc 1 and Osc 2.
    const lx = xs + bw / 2;
    const ly0 = ys[1] + bh;
    const ly1 = ys[0];
    if (v.mode === 'sync') items.push({ pts: [[lx, ly0], [lx + 0.02, ly0 + 0.025], [lx - 0.02, ly0 + 0.05], [lx + 0.02, ly0 + 0.075], [lx, ly1]], ink: 'accent', w: 1.4 });
    if (v.mode === 'ring') items.push({ c: [lx, (ly0 + ly1) / 2], r: 5, ink: 'accent', w: 1.4 });
    if (v.mode === 'am') items.push({ pts: Array.from({ length: 9 }, (_, k) => [lx + 0.018 * Math.sin(k * 1.6), ly0 + ((ly1 - ly0) * k) / 8] as const), curve: true, ink: 'accent', w: 1.4 });
    // The filters, each with its curve's knee at the cutoff now, over a ruler of 100 Hz, 1 kHz, 10 kHz.
    [0, 1].forEach((j) => {
      const on = fed(v, (j + 1) as 1 | 2) > 0.02;
      const y = yf[j];
      items.push(block(xf, y, on, bh + 0.03, j === 0));
      const place = (f: number) => xf + 0.02 + (bw - 0.04) * ((Math.log2(f) - LOG20) / (LOG20K - LOG20));
      const k = xf + 0.02 + (bw - 0.04) * (j ? v.open2 : v.open1);
      const top = y + bh - 0.01;
      const bottom = y + 0.04;
      items.push({ pts: [[xf + 0.02, top], [Math.max(xf + 0.03, k - 0.01), top], [Math.min(xf + bw - 0.02, k + 0.03), bottom]], ink: 'accent', w: 1, op: on ? 1 : 0.35 });
      for (const f of [100, 1000, 10000]) items.push({ pts: [[place(f), y + 0.01], [place(f), y + 0.03]], ink: 'muted', w: 1, op: on ? 0.55 : 0.35 });
    });
    // The amps: a triangle each, as large as its level; the output dot gathers them.
    [0, 1].forEach((j) => {
      const amp = j ? v.amp2 : v.amp1;
      const on = fed(v, (j + 1) as 1 | 2) > 0.02 && amp > 0;
      const y = ya[j];
      const s = 0.05 + 0.035 * Math.min(1, amp);
      const look = { ink: on ? 'fg' : 'muted', w: 1, op: on ? 0.8 : 0.4, ...(on ? {} : { dash: '2 3' }) } as const;
      items.push({ pts: [[xf + bw, y], [xa - s, y]], ...look });
      items.push({ pts: [[xa - s, y - s], [xa + s, y], [xa - s, y + s]], close: true, ...look, ...(on ? { fill: 'fg', fillOp: 0.07 } : {}) });
      if (on) items.push({ pts: [[xa + s, y], [(xa + xo) / 2, y], [xo, yo]], curve: true, ink: 'fg', w: 1, op: 0.8 });
    });
    items.push({ c: [xo, yo], r: 3, ink: 'none', fill: 'accent' });
    // The LFOs: two dials under the bench, dashed wires to what each moves on its own path.
    [0, 1].forEach((j) => {
      const n = j + 1;
      const P0: Point = [xl[j], yl];
      const moves = (dest: string) => num(values[`lfo${n}${dest}`], 0) > 0;
      const any = moves('Pitch') || moves('Width') || moves('Cutoff') || moves('Level');
      const phase = j ? v.l2 : v.l1;
      items.push({ c: P0, r: 9, ink: any ? 'fg' : 'muted', w: 1, op: any ? 0.8 : 0.4, ...(any ? { fill: 'fg', fillOp: 0.07 } : { dash: '2 3' }) });
      items.push({
        pts: Array.from({ length: 9 }, (_, k) => [xl[j] - rl * 0.6 + (rl * 1.2 * k) / 8, yl + rl * 0.35 * Math.sin((k / 8) * TAU + phase * Math.PI)] as const),
        curve: true, ink: 'accent', w: 1, op: any ? 1 : 0.35,
      });
      const to: Point[] = [];
      if (moves('Pitch') || moves('Width')) to.push([xs + bw, ys[j] + 0.02]);
      if (moves('Cutoff')) to.push([xf + bw / 2, yf[j]]);
      if (moves('Level')) to.push([xa, ya[j] - 0.05]);
      for (const T of to) items.push({ pts: [[P0[0], P0[1] + rl], T], ink: 'accent', w: 1, op: 0.7, dash: '2 3' });
    });
    // The open tab's block, outlined.
    const box = b.boxes[selected];
    const pad = 0.014;
    if (box) items.push({ rect: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad], ink: 'accent', w: 1.4, op: 1 });
    // The left rail: Filter 1's cutoff in kHz as it sounds (its envelope and LFOs too), its Resonance (Vowel, with Vowel) the meter.
    items.push(...screenNumeral(numeral(v.fc1), half, unit, !plain));
    const res = clamp(num(values.f1Type === 'formant' ? values.f1Vowel : values.f1Resonance, 0) / 100);
    items.push(...screenMeter(half, unit, res, { lit: res > 0 }));
    return items;
  };

  // The output dot alone stays a plain tap (Voice); the blocks open their tabs themselves.
  const taps = setPage
    ? ({ half, unit }: ModuleScreenSceneFrame): ModuleScreenTap[] => [{ ...voiceTap(bench(half, unit), unitOf(unit)), label: 'Open Voice', onTap: () => setPage(PATCH_GROUP, 7) }]
    : undefined;

  // Each block a handle (screenKit's blockHandle): up or down its first value, sideways its second; a
  // tap opens its tab; a double tap turns a source on or off, any other block back to its defaults. An
  // LFO's names the bank LFO in its slot (LFO 1 · 1cX).
  const label = (h: (typeof HANDLES)[number]) => {
    const slot = LFO_SLOTS[TABS[h.tab]];
    return slot ? slotLfoName(TABS[h.tab], connectionLfo(values, context, ...slot).id) : h.name;
  };
  const sliders = ({ half, unit }: ModuleScreenSceneFrame): ModuleScreenSlider[] => {
    const b = bench(half, unit);
    const u = unitOf(unit);
    const reach = KNOB_HIT_PX / u;
    const span = DRAG_PX / u / 2;
    const drawn = handleBoxes(b);
    // What a block's target keeps clear of: the other blocks, and the output's tap.
    const v = voiceTap(b, u);
    const vr = v.r / u;
    const clear = [...drawn, [v.c[0] - vr, v.c[1] - vr, v.c[0] + vr, v.c[1] + vr] as const];
    const centre = (r: readonly number[]) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2] as const;
    return HANDLES.map((h, i): ModuleScreenSlider => {
      const [x0, y0, x1, y1] = drawn[i];
      const c = centre(drawn[i]);
      // Grown to a knob's reach, then cut where it meets a neighbour: the two part along the way their
      // drawings are farther apart, at the middle between their facing edges (the same line for both),
      // and short of the output's tap; never into a rail.
      const area = [Math.min(x0, c[0] - reach), Math.min(y0, c[1] - reach), Math.max(x1, c[0] + reach), Math.max(y1, c[1] + reach)];
      clear.forEach((other, j) => {
        if (j === i) return;
        const oc = centre(other);
        const gx = Math.abs(oc[0] - c[0]) - (other[2] - other[0] + x1 - x0) / 2;
        const gy = Math.abs(oc[1] - c[1]) - (other[3] - other[1] + y1 - y0) / 2;
        // The output's tap is fixed: a block stops at its edge.
        const k = j === drawn.length ? 1 : 0.5;
        if (gx >= gy) {
          if (oc[0] > c[0]) area[2] = Math.min(area[2], x1 + (other[0] - x1) * k);
          else area[0] = Math.max(area[0], x0 + (other[2] - x0) * k);
        } else if (oc[1] > c[1]) area[3] = Math.min(area[3], y1 + (other[1] - y1) * k);
        else area[1] = Math.max(area[1], y0 + (other[3] - y0) * k);
      });
      const handle = blockHandle(PARAMS[h.up], 'side' in h ? PARAMS[h.side] : undefined, values, options);
      const on = 'on' in h ? findParam(MODULE_MANIFEST, h.on) : null;
      const flip = on?.type === 'enum' ? switchFlip(on, values, options) : undefined;
      const { resetAll, ...axes } = handle;
      return {
        id: h.name, label: label(h), ...axes,
        from: [c[0], c[1] - span], to: [c[0], c[1] + span], area: clipToFigure(area as [number, number, number, number], half, unit), nameWhileHeld: true,
        ...(setPage ? { onTap: () => setPage(PATCH_GROUP, h.tab) } : {}),
        ...(flip ? { onDoubleTap: flip, doubleTapHint: 'on or off' } : resetAll ? { onDoubleTap: resetAll, doubleTapHint: 'resets' } : {}),
      };
    });
  };

  return {
    label: 'Patch',
    state: plain ? 'neutral' : 'engaged',
    stateLabel: plain ? 'One saw, open' : `${MODE[v.mode] ?? 'Free'} · ${path2 ? 'two paths' : 'one path'}`,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    sliders,
    ...(taps ? { taps } : {}),
    readouts: [
      { label: 'Cutoff', value: hzText(v.fc1), tone: 'accent' },
      { label: 'Path 2', value: path2 ? hzText(v.fc2) : 'silent' },
    ],
  };
}
