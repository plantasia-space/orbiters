/**
 * The Utility's screen: its signal flow, literally, drawn for play's landscape box (1.5 to 3:1), left to
 * right. The L lane above, the R lane under, a column per control with its short name over it (lit while
 * it acts), then Out. No picture metaphor: what each control does is drawn as what it is. The finish:
 * every block a faint solid, a lit one in the accent's fill, the Width and Balance bars and the Out
 * meters filled by their level, a tick every quarter on the Out meters.
 *
 *   Stereo    L · R → Ø (a box per lane) → Chan (Left / Right: that lane into both; Swap: crossed) →
 *             Width (a bar over both lanes, its width Width / 200; "Mono") → Bass mono → Bal (a bar per
 *             lane, its width that side's gain)
 *   Mid/Side  L · R → Enc (M · S) → Solo → Level dB (a box per lane) → Bass mono (HP on S; Audition:
 *             LP on M, the S lane cut) → Dec (L · R)
 *   both      Gain → Mute (a block, both lanes broken open in it) → DC → Out (a bar per lane, its height that side's level)
 *
 * The columns share the plot's width and the blocks keep their size; the figure fills the height
 * (lanes at 0.2 and 0.6, blocks 0.24 tall, the names above). Values are not drawn in the picture: the
 * state word and the readouts carry them, the bars show them. Scene items for the shapes, the screen's
 * art for the words. The lanes, boxes and values come from the parameters; the correlation from the
 * `image` reading and the Out bars from `level` while a signal plays, from a stand-in stereo mix at
 * rest. Nothing moves.
 *
 * Pressed and dragged: a switch's block (or its column, name and all) is its target, the whole shape;
 * an amount's column (Width, Bal, Gain; Level per lane) drags up and down, keys and double-clicks to
 * its default, and the Width block pressed is Mono. The corners stay.
 */
import type { ModulePanelScreen, ModuleScreenArtPlot, ModuleScreenArtTag, ModuleScreenCorners, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { numberCorner } from '../../../screenControls';
import { bySize } from '../../../screenKit';
import { MODULE_MANIFEST } from './manifest';

/** The readings: the output's mid · 32 + side, and its left · 32 + right, each in twentieths. */
export const IMAGE = 'image';
export const LEVEL = 'level';

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** The readouts and the knobs' values. */
export const pct = (v: number): string => `${Math.round(v)} %`;
export const fTxt = (f: number): string => (f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`);
/** A gain, signed, "−∞" at the bottom. */
export const dbTxt = (v: number): string => (v <= -59.95 ? '−∞' : `${v > 0.04 ? '+' : v < -0.04 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`);
/** A level in whole dB, so it fits under a small knob ("+12 dB"). */
export const dbInt = (v: number): string => (v <= -59.5 ? '−∞' : `${v > 0.4 ? '+' : v < -0.4 ? '−' : ''}${Math.round(Math.abs(v))} dB`);
/** Balance as the Star's pan reads: "L 20" · "C" · "R 20". */
export const balTxt = (v: number): string => (Math.abs(v) < 0.5 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v))}`);
const signed2 = (v: number): string => `${v >= 0.005 ? '+' : v <= -0.005 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
const db2g = (d: number): number => (d <= -59.95 ? 0 : 10 ** (d / 20));

/** A packed reading's two halves, 0 … 20 each. */
export const unpack = (packed: number): { a: number; b: number } => {
  const p = Math.max(0, Math.round(packed));
  return { a: Math.floor(p / 32), b: p % 32 };
};

// The stand-in source at rest: a stereo mix in 12 bands (the Stereo widener's pattern), each band's
// place between the speakers; Bass mono's crossover as its magnitudes.
const NB = 12;
const BANDS: readonly number[] = Array.from({ length: NB }, (_, i) => 50 * (12000 / 50) ** (i / (NB - 1)));
const MIX: readonly number[] = [0.354, -0.791, 0.074, 0.642, -0.354, 0.931, -0.074, -0.642, 0.503, -0.931, 0.214, -0.503];
const hiG = (f: number, fc: number): number => { const r = (f / fc) ** 4; return r / (1 + r); };
const loG = (f: number, fc: number): number => 1 / (1 + (f / fc) ** 4);

export interface UtilityState {
  msMode: boolean; ch: string; oneCh: boolean; mono: boolean; bass: number; bassOn: boolean; aud: boolean;
  width: number; midDb: number; sideDb: number; sM: boolean; sS: boolean; bal: number; gainDb: number;
  /** The stored solo switches: both on cancel out (sM, sS false), yet each tap still clears its own. */
  soloMid: boolean; soloSide: boolean;
  mute: boolean; dc: boolean; invL: boolean; invR: boolean;
  /** The output's correlation, −1 … 1. */
  corr: number;
  /** Each side's level, 0 … 1 (the Out bars). */
  lL: number; lR: number;
  /** Nothing acts: the bypass. */
  still: boolean;
  silent: boolean;
}

/** What leaves the module, from the values (and, while a signal plays, its readings). */
export function utilityState(values: ParamValues, readings: Readonly<Record<string, number>> | null = null): UtilityState {
  const on = (k: string) => values[k] === 'on';
  const msMode = values.mode === 'ms';
  const ch = msMode ? 'stereo' : String(values.channel ?? 'stereo');
  const oneCh = ch === 'left' || ch === 'right';
  const mono = !msMode && !oneCh && on('mono');
  const bass = clamp(num(values.bassMono, 120), 50, 500);
  const bassOn = on('bassOn') && !mono && !oneCh;
  const aud = bassOn && on('bassAudition');
  const width = clamp(num(values.width, 100), 0, 200);
  const midDb = clamp(num(values.midLevel, 0), -60, 6);
  const sideDb = clamp(num(values.sideLevel, 0), -60, 12);
  const sM = msMode && on('soloMid') && !on('soloSide');
  const sS = msMode && on('soloSide') && !on('soloMid');
  const bal = msMode ? 0 : clamp(num(values.balance, 0), -50, 50);
  const gainDb = clamp(num(values.gain, 0), -60, 24);
  const mute = on('mute');
  const g = mute ? 0 : db2g(gainDb);
  const b = bal / 50;
  const invL = !msMode && on('invertL');
  const invR = !msMode && on('invertR');
  let corr: number, lL: number, lR: number;
  if (readings && readings[IMAGE] !== undefined && readings[LEVEL] !== undefined) {
    const { a: mid, b: side } = unpack(readings[IMAGE]);
    const { a: left, b: right } = unpack(readings[LEVEL]);
    corr = mid + side > 0 ? (mid * mid - side * side) / (mid * mid + side * side) : 1;
    lL = left / 20;
    lR = right / 20;
  } else {
    // The stand-in mix through the chain, band by band.
    let sLL = 0, sRR = 0, sLR = 0;
    for (const [i, f] of BANDS.entries()) {
      let l = 1 + MIX[i], r = 1 - MIX[i];
      if (invL) l = -l;
      if (invR) r = -r;
      if (ch === 'left') r = l; else if (ch === 'right') l = r; else if (ch === 'swap') [l, r] = [r, l];
      let m = (l + r) / 2, s = (l - r) / 2;
      if (aud) { m *= loG(f, bass); s = 0; } else {
        if (bassOn) s *= hiG(f, bass);
        if (msMode) { m *= db2g(midDb); s *= db2g(sideDb); if (sM) s = 0; if (sS) m = 0; } else { s *= width / 100; if (mono) s = 0; }
      }
      const L = (m + s) * Math.min(1, 1 - b) * g, R = (m - s) * Math.min(1, 1 + b) * g;
      sLL += L * L; sRR += R * R; sLR += L * R;
    }
    corr = sLL > 1e-9 && sRR > 1e-9 ? sLR / Math.sqrt(sLL * sRR) : 1;
    // Half the plot at the mix's own level.
    lL = 0.5 * Math.sqrt(sLL / NB);
    lR = 0.5 * Math.sqrt(sRR / NB);
  }
  const still = !msMode && !invL && !invR && ch === 'stereo' && !on('mono') && !on('bassOn') && width === 100 && !on('dc') && bal === 0 && gainDb === 0 && !mute;
  return { msMode, ch, oneCh, mono, bass, bassOn, aud, width, midDb, sideDb, sM, sS, soloMid: on('soloMid'), soloSide: on('soloSide'), bal, gainDb, mute, dc: on('dc'), invL, invR, corr, lL, lR, still, silent: g === 0 };
}

/** The state word. */
export const wordOf = (s: UtilityState): string => (s.still ? (s.corr < 0 ? 'As is · out of phase' : 'As is')
  : s.silent ? (s.mute ? 'Muted' : 'Silent')
  : s.aud ? 'Audition · Bass mono\'s lows'
  : s.msMode ? (s.sM ? 'Mid only' : s.sS ? 'Side only' : 'Mid / Side')
  : s.ch === 'left' ? 'Left only' : s.ch === 'right' ? 'Right only' : s.ch === 'swap' ? 'Swapped'
  : s.mono || s.width === 0 ? 'Mono' : s.corr < 0 ? 'Out of phase' : s.width > 105 ? 'Wide' : s.width < 95 ? 'Narrow' : 'Adjusted');

type Item = ModuleScreenSceneItem;
type Look = Partial<Item>;
/** The looks (items of one look share a path): wires, boxes with a faint solid fill, bars filled. */
const L = {
  wireF: { ink: 'fg', op: 0.25 },
  wireB: { ink: 'fg', op: 0.5 },
  wireA: { ink: 'accent' },
  boxF: { ink: 'fg', op: 0.25, fill: 'fg', fillOp: 0.07 },
  boxB: { ink: 'fg', op: 0.5, fill: 'fg', fillOp: 0.07 },
  boxS: { ink: 'fg', op: 0.75, fill: 'fg', fillOp: 0.07 },
  boxA: { ink: 'accent', fill: 'accent', fillOp: 0.12 },
  barF: { ink: 'none', fill: 'fg', fillOp: 0.35 },
  barA: { ink: 'none', fill: 'accent', fillOp: 0.5 },
} as const satisfies Record<string, Look>;

type Box = readonly [number, number, number, number];
/**
 * A part of the picture that flips a switch when pressed: its shape as a box (scene units, the
 * whole of it is the target), and what it sets (parameter keys, with the values they take).
 */
export interface Hit { rect: Box; label: string; sets: ReadonlyArray<readonly [string, string]> }
/**
 * A column dragged up and down for an amount: its shape and name as a box (scene units), the
 * parameter, and, for a block that is a switch as well, what a press flips.
 */
export interface Drag { rect: Box; key: string; tap?: Hit }

/** A word of the picture, placed in scene units (the plot's height 1, y up), centred on `y`. */
interface Tag { x: number; y: number; t: string; anchor: 'start' | 'middle' | 'end'; accent: boolean; size?: number }

/** The Ø mark one point over the other words: at 8 px it reads as an O. */
const MARK_PX = 9;

/** Half the plot's width before the first measure (a 240 px panel is about ±1.05). */
const HALF = 1.05;
/** A plot's height before its first measure, px (a Compact drawer's). */
const PLOT_FALLBACK = 100;
/** The scene's inset from the plot's edge, px (the screen's PLOT_PAD). */
const PAD_PX = 3;

/**
 * The signal flow for play's landscape box, left to right: the L lane above, the R lane under, a
 * column per control (its short name over it, lit while it acts), then Out. Scene units: the plot's
 * height 1, `half` half its width; the columns share the width, the blocks stay a hand's size.
 */
export function picture(s: UtilityState, half: number): { scene: Item[]; tags: Tag[]; hits: Hit[]; drags: Drag[] } {
  const H = Math.max(0.7, half);
  const scene: Item[] = [];
  const tags: Tag[] = [];
  const hits: Hit[] = [];
  const drags: Drag[] = [];
  const flipOf = (rect: Box, label: string, key: string, on: boolean): Hit =>
    ({ rect, label: `${label} ${on ? 'off' : 'on'}`, sets: [[key, on ? 'off' : 'on']] });
  const flip = (rect: Box, label: string, key: string, on: boolean) => hits.push(flipOf(rect, label, key, on));
  // The Ø mark one point over the other words.
  const tag = (x: number, y: number, t: string, accent = false, anchor: Tag['anchor'] = 'middle') => tags.push({ x, y, t, anchor, accent, ...(t === 'Ø' ? { size: MARK_PX } : {}) });
  const line = (look: Look, x0: number, y0: number, x1: number, y1: number) => scene.push({ pts: [[x0, y0], [x1, y1]], ...look });
  const box = (look: Look, x0: number, x1: number, y0: number, y1: number) => scene.push({ rect: [x0, y0, x1, y1], ...look });
  // Whole words where a column holds them at Compact; "Wid" read as "WLD" at the names' size.
  const cols = s.msMode ? ['Enc', 'Solo', 'Level', 'Bass', 'Dec', 'Gain', 'Mute', 'DC', 'Out'] : ['Ø', 'Chan', 'Width', 'Bass', 'Bal', 'Gain', 'Mute', 'DC', 'Out'];
  const rows = s.msMode ? ['enc', 'solo', 'level', 'bass', 'dec', 'gain', 'mute', 'dc', 'out'] : ['inv', 'chan', 'width', 'bass', 'bal', 'gain', 'mute', 'dc', 'out'];
  // The input column (the lanes' start) is narrower than a stage.
  const pad = 0.04;
  const cw = (2 * (H - pad)) / (rows.length + 0.6);
  const x0 = -(H - pad);
  const xIn = x0 + 0.3 * cw;
  const cx = (i: number) => x0 + cw * (0.6 + i + 0.5);
  const bh = Math.min(cw * 0.38, 0.15);
  const bm = bh * 0.6;
  const hb = 0.12;
  const yL = 0.6;
  const yR = 0.2;
  const yN = 0.87;
  const yMid = (yL + yR) / 2;
  // The targets: a block's own box; a column with its name, from its blocks' foot to the plot's top.
  const laneBox = (i: number, y: number): Box => [cx(i) - bh, y - hb, cx(i) + bh, y + hb];
  const nameBox = (i: number): Box => [cx(i) - bh, yL + hb, cx(i) + bh, 1];
  const colBox = (i: number): Box => [cx(i) - bh, yR - hb, cx(i) + bh, 1];
  const edge = (i: number) => (rows[i] === 'out' ? bm : bh);
  // A wire into a column is cut after Mute, and faint where a solo or the Audition takes a lane out.
  const live = (row: string): [boolean, boolean] => {
    const cut = s.mute && (row === 'dc' || row === 'out');
    const cM = s.msMode && s.sS && (row === 'level' || row === 'bass');
    const cS = s.msMode && (s.sM || s.aud) && (row === 'level' || row === 'bass' || row === 'dec');
    return [!cut && !cM, !cut && !cS];
  };
  tag(xIn, yL, 'L');
  tag(xIn, yR, 'R');
  rows.forEach((k, i) => {
    const xa = i === 0 ? xIn + 0.05 : cx(i - 1) + edge(i - 1);
    const xb = cx(i) - edge(i);
    const lv = live(k);
    if (xb > xa) { line(lv[0] ? L.wireB : L.wireF, xa, yL, xb, yL); line(lv[1] ? L.wireB : L.wireF, xa, yR, xb, yR); }
  });
  const lane = (i: number, y: number, t: string, acc = false) => {
    box(acc ? L.boxA : L.boxF, cx(i) - bh, cx(i) + bh, y - hb, y + hb);
    if (t) tag(cx(i), y, t, acc);
  };
  const across = (i: number, look: Look) => box(look, cx(i) - bh, cx(i) + bh, yR - hb, yL + hb);
  const lit: boolean[] = rows.map(() => false);
  const at = (row: string) => rows.indexOf(row);
  const set = (row: string, on: boolean) => { lit[at(row)] = on; };

  if (!s.msMode) {
    const iv = at('inv'), ch = at('chan'), wi = at('width'), ba = at('bass'), bl = at('bal');
    lane(iv, yL, s.invL ? 'Ø' : '', s.invL);
    lane(iv, yR, s.invR ? 'Ø' : '', s.invR);
    set('inv', s.invL || s.invR);
    flip(laneBox(iv, yL), 'Ø L', 'invertL', s.invL);
    flip(laneBox(iv, yR), 'Ø R', 'invertR', s.invR);
    // The name flips both lanes: either on turns both off.
    { const on = s.invL || s.invR; hits.push({ rect: nameBox(iv), label: `Ø ${on ? 'off' : 'on'}`, sets: [['invertL', on ? 'off' : 'on'], ['invertR', on ? 'off' : 'on']] }); }
    const a = cx(ch) - bh, b = cx(ch) + bh;
    if (s.ch === 'stereo') { line(L.wireB, a, yL, b, yL); line(L.wireB, a, yR, b, yR); }
    else if (s.ch === 'left') { line(L.wireB, a, yL, b, yL); line(L.wireA, a, yL, b, yR); }
    else if (s.ch === 'right') { line(L.wireB, a, yR, b, yR); line(L.wireA, a, yR, b, yL); }
    else { line(L.wireA, a, yL, b, yR); line(L.wireA, a, yR, b, yL); }
    set('chan', s.ch !== 'stereo');
    {
      const order = ['stereo', 'left', 'right', 'swap'];
      const next = order[(order.indexOf(s.ch) + 1) % order.length];
      hits.push({ rect: colBox(ch), label: `Channel ${next}`, sets: [['channel', next]] });
    }
    const wOn = !s.oneCh && (s.mono || s.width !== 100);
    across(wi, s.oneCh ? L.boxF : wOn ? L.boxA : L.boxB);
    if (!s.oneCh) {
      const w = s.mono ? 0 : s.width / 200, hh = (yL - yR) / 2 + hb * 0.55;
      if (w > 0.002) box(wOn ? L.barA : L.barF, cx(wi) - bh * w, cx(wi) + bh * w, yMid - hh, yMid + hh);
      line(L.wireF, cx(wi) - bh / 2, yMid - hh, cx(wi) - bh / 2, yMid + hh);
      line(L.wireF, cx(wi) + bh / 2, yMid - hh, cx(wi) + bh / 2, yMid + hh);
    }
    set('width', wOn);
    // Dragged for Width; pressed, the block is Mono.
    drags.push({ rect: colBox(wi), key: 'width', ...(!s.oneCh ? { tap: flipOf(colBox(wi), 'Mono', 'mono', s.mono) } : {}) });
    across(ba, s.bassOn ? L.boxA : L.boxF);
    set('bass', s.bassOn);
    if (!s.oneCh && !s.mono) flip(colBox(ba), 'Bass mono', 'bassOn', s.bassOn);
    const balOn = Math.abs(s.bal) >= 0.5;
    for (const [y, g] of [[yL, Math.min(1, 1 - s.bal / 50)], [yR, Math.min(1, 1 + s.bal / 50)]] as const) {
      box(L.boxF, cx(bl) - bh, cx(bl) + bh, y - hb, y + hb);
      if (g > 0.005) box(g < 1 ? L.barA : L.barF, cx(bl) - bh * g, cx(bl) + bh * g, y - hb * 0.5, y + hb * 0.5);
    }
    set('bal', balOn);
    drags.push({ rect: colBox(bl), key: 'balance' });
  } else {
    const en = at('enc'), so = at('solo'), lv = at('level'), ba = at('bass'), de = at('dec');
    across(en, L.boxS);
    tag(cx(en), yL, 'M');
    tag(cx(en), yR, 'S');
    lane(so, yL, s.sM ? 'Solo' : '', s.sM);
    lane(so, yR, s.sS ? 'Solo' : '', s.sS);
    set('solo', s.sM || s.sS);
    flip(laneBox(so, yL), 'Solo M', 'soloMid', s.soloMid);
    flip(laneBox(so, yR), 'Solo S', 'soloSide', s.soloSide);
    // The name: either solo on clears both, else Mid alone.
    hits.push(s.soloMid || s.soloSide
      ? { rect: nameBox(so), label: 'Solo off', sets: [['soloMid', 'off'], ['soloSide', 'off']] }
      : { rect: nameBox(so), label: 'Solo on', sets: [['soloMid', 'on']] });
    // No unit in the lanes: the column is "dB".
    const num2 = (d: number) => dbInt(d).replace(' dB', '');
    lane(lv, yL, num2(s.midDb), s.midDb !== 0);
    lane(lv, yR, num2(s.sideDb), s.sideDb !== 0);
    set('level', s.midDb !== 0 || s.sideDb !== 0);
    // Mid's box with the name, Side's box alone.
    drags.push({ rect: [cx(lv) - bh, yL - hb, cx(lv) + bh, 1], key: 'midLevel' });
    drags.push({ rect: laneBox(lv, yR), key: 'sideLevel' });
    lane(ba, yR, s.bassOn && !s.aud ? 'HP' : '', s.bassOn && !s.aud);
    if (s.aud) lane(ba, yL, 'LP', true);
    else line(!s.sS ? L.wireB : L.wireF, cx(ba) - bh, yL, cx(ba) + bh, yL);
    set('bass', s.bassOn);
    flip(colBox(ba), 'Bass mono', 'bassOn', s.bassOn);
    across(de, L.boxS);
    tag(cx(de), yL, 'L');
    tag(cx(de), yR, 'R');
  }
  const ga = at('gain'), mu = at('mute'), dc = at('dc'), ou = at('out');
  const gOn = s.gainDb !== 0;
  across(ga, gOn ? L.boxA : L.boxF);
  set('gain', gOn);
  drags.push({ rect: colBox(ga), key: 'gain' });
  // Mute: a block like DC's, both lanes broken open in it while muted.
  across(mu, s.mute ? L.boxA : L.boxF);
  for (const y of [yL, yR]) {
    if (s.mute) line(L.wireA, cx(mu) - bh * 0.5, y - hb * 0.6, cx(mu) + bh * 0.5, y + hb * 0.6);
    else line(L.wireB, cx(mu) - bh, y, cx(mu) + bh, y);
  }
  set('mute', s.mute);
  flip(colBox(mu), 'Mute', 'mute', s.mute);
  across(dc, s.dc ? L.boxA : L.boxF);
  set('dc', s.dc);
  flip(colBox(dc), 'DC', 'dc', s.dc);
  // Out: each side's level, a bar up its lane, a tick every quarter.
  for (const [y, v] of [[yL, s.lL], [yR, s.lR]] as const) {
    const h = Math.min(2 * hb, 2 * hb * v);
    box(L.boxF, cx(ou) - bm, cx(ou) + bm, y - hb, y + hb);
    if (h > 0.004) box(s.still ? L.barF : L.barA, cx(ou) - bm, cx(ou) + bm, y - hb, y - hb + h);
    for (const q of [0.25, 0.5, 0.75]) line(L.wireF, cx(ou) + bm, y - hb + 2 * hb * q, cx(ou) + bm + 0.03, y - hb + 2 * hb * q);
  }
  cols.forEach((name, i) => tag(cx(i), yN, name, lit[i]));
  return { scene, tags, hits, drags };
}

/** A picture's words in 0 … 1 of a plot `ph` px tall (a tag's baseline is 3 px under its middle). */
export function tagsOf(tags: readonly Tag[], half: number, ph: number): ModuleScreenArtTag[] {
  const unit = Math.max(1, ph - 2 * PAD_PX);
  return tags.map((g) => ({
    x: clamp(0.5 + g.x / (2 * half), 0, 1), y: clamp((ph - g.y * unit) / ph, 0, 1), t: g.t, anchor: g.anchor, ...(g.accent ? { accent: true } : {}), ...(g.size ? { size: g.size } : {}),
  }));
}

/** Half the plot's width, scene units, as the screen measures it. */
const halfOf = (plot: ModuleScreenArtPlot): number => {
  const ph = plot.height > 0 ? plot.height : PLOT_FALLBACK;
  return plot.width > 0 ? plot.width / 2 / Math.max(1, ph - 2 * PAD_PX) : HALF;
};

/** The readouts: the gain (and the balance), then the phase. */
export const readoutsOf = (s: UtilityState) => [
  { label: '', value: dbTxt(s.gainDb) + (Math.abs(s.bal) >= 0.5 ? ` · ${balTxt(s.bal)}` : ''), tone: 'accent' as const },
  { label: '', value: `${s.corr < 0 ? 'out of phase' : 'in phase'} ${signed2(s.corr)}` },
];

/**
 * The corners: the amounts (the switches are the picture's blocks, pressed). Stereo: Width, Gain,
 * Balance, Bass mono; Mid/Side: Mid, Gain, Side, Bass mono.
 */
function cornersOf(s: UtilityState, options: ModuleScreenOptions): ModuleScreenCorners {
  const live = !options.bypassed;
  const c = (key: string, v: number, text: string) => numberCorner(MODULE_MANIFEST, key, v, text, options, live);
  return s.msMode
    ? { topLeft: c('midLevel', s.midDb, dbTxt(s.midDb)), topRight: c('gain', s.gainDb, dbTxt(s.gainDb)), bottomLeft: c('sideLevel', s.sideDb, dbTxt(s.sideDb)), bottomRight: c('bassMono', s.bass, fTxt(s.bass)) }
    : { topLeft: c('width', s.width, pct(s.width)), topRight: c('gain', s.gainDb, dbTxt(s.gainDb)), bottomLeft: c('balance', s.bal, balTxt(s.bal)), bottomRight: c('bassMono', s.bass, fTxt(s.bass)) };
}

const centre = (r: Box): [number, number] => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];

/** What each dragged column moves: its value as the corners read it. */
const AMOUNTS: Record<string, (s: UtilityState) => [number, string]> = {
  width: (s) => [s.width, pct(s.width)],
  balance: (s) => [s.bal, balTxt(s.bal)],
  gain: (s) => [s.gainDb, dbTxt(s.gainDb)],
  midLevel: (s) => [s.midDb, dbTxt(s.midDb)],
  sideLevel: (s) => [s.sideDb, dbTxt(s.sideDb)],
};

/** Writes a hit's switches together: one gesture, one undo step. */
type Press = (sets: Hit['sets']) => void;

/**
 * The amount columns as sliders: the column (its name and blocks) is the handle, dragged up and down
 * along the plot's height, keyed, double-clicked to its default; nothing drawn of its own (the
 * blocks and bars show the value, the name names it). A column an axis drives is no slider; a press
 * it carries (Width's Mono) is then a tap of its own, in `rest`.
 */
export function slidersOf(s: UtilityState, drags: readonly Drag[], options: ModuleScreenOptions, press: Press): { sliders: ModuleScreenSlider[]; rest: Hit[] } {
  const sliders: ModuleScreenSlider[] = [];
  const rest: Hit[] = [];
  for (const d of drags) {
    const [v, text] = AMOUNTS[d.key](s);
    const corner = numberCorner(MODULE_MANIFEST, d.key, v, text, options, true);
    const c = corner.control;
    const tap = d.tap;
    if (c?.kind !== 'drag') { if (tap) rest.push(tap); continue; }
    const x = (d.rect[0] + d.rect[2]) / 2;
    sliders.push({
      id: d.key, label: corner.label, value: text, from: [x, 0] as const, to: [x, 1] as const, at: c.at, area: d.rect,
      ...(c.reset !== undefined ? { reset: c.reset } : {}),
      ...(c.steps ? { steps: c.steps } : {}),
      ...(c.onChange ? { onChange: c.onChange } : {}),
      ...(c.onCommit ? { onCommit: c.onCommit } : {}),
      ...(tap ? { onTap: () => press(tap.sets) } : {}),
    });
  }
  return { sliders, rest };
}

export function utilityScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const s = utilityState(values, options.playing ? options.readings ?? null : null);
  const { onParamCommit, onParamsCommit, switches = {} } = options;
  const press: Press | undefined = onParamsCommit ? (sets) => onParamsCommit(Object.fromEntries(sets))
    : onParamCommit ? (sets) => { for (const [k, to] of sets) onParamCommit(k, to); }
    : undefined;
  // A switch an axis toggle holds is the toggle's: a press that would flip one is no press.
  const free = (h: Hit) => h.sets.every(([k]) => !switches[k]);
  // The scene, the words, the taps and the sliders all read one picture (and its controls) per plot size.
  const at = bySize((half) => {
    const pic = picture(s, half);
    if (!press) return { pic, taps: [], sliders: [] };
    const { sliders, rest } = slidersOf(s, pic.drags, options, press);
    const taps: ModuleScreenTap[] = [...pic.hits, ...rest].filter(free).map((h) => ({
      c: centre(h.rect), rect: h.rect, label: h.label, onTap: () => press(h.sets),
    }));
    return { pic, taps, sliders: sliders.map((x) => (x.onTap && pic.drags.some((d) => d.key === x.id && d.tap && !free(d.tap)) ? { ...x, onTap: undefined } : x)) };
  });
  return {
    corners: cornersOf(s, options),
    cornersInRows: true,
    ...(press ? {
      taps: (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => at(frame.half).taps,
      sliders: (frame: ModuleScreenSceneFrame): ModuleScreenSlider[] => at(frame.half).sliders,
    } : {}),
    label: s.msMode ? 'Mid / Side' : 'Stereo',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.still ? 'neutral' : 'engaged', stateLabel: wordOf(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => at(frame.half).pic.scene,
    art: (plot: ModuleScreenArtPlot) => {
      const half = halfOf(plot);
      return { tags: tagsOf(at(half).pic.tags, half, plot.height > 0 ? plot.height : PLOT_FALLBACK) };
    },
    readouts: readoutsOf(s),
  };
}

export default utilityScreen;
