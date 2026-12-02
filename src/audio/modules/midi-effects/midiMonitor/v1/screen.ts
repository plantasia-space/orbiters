/**
 * The MIDI Monitor's two screens, both a picture, drawn for play's landscape box (1.5 to 3:1). Keys: a
 * keyboard over a window of octaves that follows the notes (held keys in the accent, brighter with
 * velocity in quarters), Bend and Mod under it as faint tracks with a ruler of ticks on their real
 * scales (Bend -100 … +100 %, Mod 0 … 100 %), the last controller, and two readouts, Note and Chord.
 * The keyboard spans the width and stays at the height of a real key; the rest is a utility screen,
 * kept literal. Log: every message that reaches it, newest first.
 * Freeze is the feed's (it hands the screen the context it kept), so both screens are pure functions
 * of their props. Nothing here may throw on an empty list.
 */
import type { ModulePanelScreen, ModuleScreenArtTag, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { noteName } from '../../../../notes/noteNames';
import { edgeGap, screenKeys } from '../../../screenKit';
import { scaleMask } from '../../../../../sync/tonality';
import { tonalityName } from '../../scale/v1/notes';
import {
  agoText, ccName, chordOf, eventsOf, newestOf, notesOf, percentText, rowOf, sourceText, velocityText, windowOf,
} from './monitor';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

/** Half the plot's width when the plot isn't measured yet (a 240 px panel is about ±1.05). */
const HALF = 1.05;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const frozenTag = (values: ParamValues) => (values.freeze === 'on' ? 'Frozen · ' : '');

const S = {
  track: { ink: 'none', fill: 'fg', fillOp: 0.08 },
  fill: { ink: 'none', fill: 'accent', fillOp: 0.35 },
  handle: { ink: 'accent', w: 2 },
  rest: { ink: 'fg', w: 2, op: 0.55 },
  hinge: { ink: 'none', fill: 'muted' },
  pedalBase: { ink: 'none', fill: 'muted', fillOp: 0.7 },
  tick: { ink: 'muted', w: 1, op: 0.6 },
  bar: { ink: 'none', fill: 'accent', fillOp: 0.85 },
  dot: { ink: 'none', fill: 'accent' },
  ring: { ink: 'accent', w: 1.1 },
  arrow: { ink: 'none', fill: 'fg', fillOp: 0.7 },
  pedal: { ink: 'none', fill: 'fg', fillOp: 0.75 },
  pedalDown: { ink: 'none', fill: 'accent' },
} as const satisfies Record<string, Partial<Item>>;

const box = (x0: number, x1: number, y0: number, y1: number, style: Partial<Item>): Item => ({
  pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], close: true, ...style,
});

function stateText(values: ParamValues, live: boolean, sounding: number): string {
  if (!live) return `${frozenTag(values)}Example · C maj7`;
  return `${frozenTag(values)}${sounding ? `${sounding} ${sounding === 1 ? 'note' : 'notes'} sounding` : 'Silent'}`;
}

/**
 * The Keys picture's rows under the keys, plot heights: the octave names, the octave arrows, and the
 * row of the key, the pedal and the last controller. The whole picture stands in the plot's vertical
 * middle, inside the screens' margins.
 */
const NAMES = 0.045;
const ROW_OCTAVE = 0.12;
const ROW_PEDAL = 0.25;
const UNDER = 0.36;
/** The wheels: each strip's width and the gap between them and to the keys, plot heights. */
const WHEEL_W = 0.13;
const WHEEL_GAP = 0.04;

/**
 * The Keys picture, as a keyboard is played: Bend and Mod as two touch strips left of the keys (the
 * Drum sequencer's: a faint track, the amount filled, a line on it as its handle, the name and the
 * reading inside), the keys (the screens' keyboard) with the Orbiter's scale dotted on them, under them
 * the octave arrows, then the key, the sustain pedal (side on, its plate down while held) and the last
 * controller. Scene units with the plot's height 1 and `half` half its width; words in 0 … 1 of the plot.
 */
function keysPicture(values: ParamValues, options: ModuleScreenOptions, half: number, unit?: number) {
  const context = options.context ?? {};
  const H = Math.max(0.4, half);
  const edge = edgeGap(unit);
  const { sounding } = notesOf(context);
  const keys = sounding.map((n) => n.k);
  const [follow, count] = windowOf(keys);
  const octave = clamp(Math.round(Number(values.octave) || 0), -4, 4);
  // MIDI ends at 127: the window never draws a key past it.
  const first = clamp(follow + octave, 0, 10 - count);
  const base = first * 12;
  const xa = -H + edge;
  const xb = H - edge;
  const ka = xa + 2 * WHEEL_W + 2 * WHEEL_GAP;
  // The keys' height first (a real key's proportions), then the picture centred in the plot.
  const lit = new Map(sounding.map((n) => [n.k, n.v]));
  const litStyle = (k: number): Partial<Item> | undefined => (lit.has(k)
    ? { ink: 'bg', w: 1, fill: 'accent', fillOp: 0.55 + 0.45 * (Math.round(((lit.get(k) ?? 0) / 127) * 4) / 4) }
    : undefined);
  const room = 1 - 2 * edge;
  const keyH = Math.min(0.42, room - UNDER, ((xb - ka) / (7 * count)) * 5.2);
  const top = 0.5 + (keyH + UNDER) / 2;
  const keyboard = screenKeys(base, count, ka, xb, top, keyH, litStyle);
  const { bot } = keyboard;
  const scene: Item[] = [...keyboard.items];
  // The Orbiter's scale: a dot on each of its keys, the root's ringed.
  const tonality = context.tonality;
  const mask = tonality?.scale ? scaleMask(tonality.scale) : 0;
  if (mask) {
    for (const [k, at] of keyboard.at) {
      const step = (((k - tonality!.root) % 12) + 12) % 12;
      if (!((mask >> step) & 1)) continue;
      scene.push({ c: at, r: 2.2, ...S.dot });
      if (step === 0) scene.push({ c: at, r: 4, ...S.ring });
    }
  }
  // The wheels, as tall as the keys: Bend filled from its centre, Mod from the bottom, a line on each as its handle.
  const expression = context.expression;
  const bend = clamp(expression?.bend ?? 0, -1, 1);
  const mod = clamp(expression?.mod ?? 0, 0, 1);
  const bx = xa;
  const mx = xa + WHEEL_W + WHEEL_GAP;
  const mid = (bot + top) / 2;
  const bendY = mid + (bend * (top - bot)) / 2;
  const modY = bot + mod * (top - bot);
  const bendOn = Math.abs(bend) > 0.005;
  const modOn = mod > 0.005;
  scene.push(box(bx, bx + WHEEL_W, bot, top, S.track), box(mx, mx + WHEEL_W, bot, top, S.track));
  if (bendOn) scene.push(box(bx, bx + WHEEL_W, Math.min(mid, bendY), Math.max(mid, bendY), S.fill));
  if (modOn) scene.push(box(mx, mx + WHEEL_W, bot, modY, S.fill));
  scene.push(
    { pts: [[bx, bendY], [bx + WHEEL_W, bendY]], ...(bendOn ? S.handle : S.rest) },
    { pts: [[mx, modY], [mx + WHEEL_W, modY]], ...(modOn ? S.handle : S.rest) },
  );
  // The octave arrows at both ends of the keys.
  const arrowY = bot - ROW_OCTAVE;
  const rowY = bot - ROW_PEDAL;
  const arrow = (x: number, dir: number): Item => ({ pts: [[x + dir * 0.026, arrowY], [x, arrowY + 0.024], [x, arrowY - 0.024]], close: true, ...S.arrow });
  scene.push(arrow(ka + 0.03, -1), arrow(xb - 0.03, 1));
  // The sustain pedal, side on: a base, the plate hinged at its heel, raised when free, flat and lit while held.
  const down = !!expression?.sustain;
  const pcx = (ka + xb) / 2;
  const pl = 0.2;
  const heel: P = [pcx + pl / 2, rowY - 0.035];
  const tilt = down ? 0.03 : 0.2;
  const toe: P = [heel[0] - pl * Math.cos(tilt), heel[1] + 0.012 + pl * Math.sin(tilt)];
  scene.push(
    box(pcx - pl / 2 - 0.01, pcx + pl / 2 + 0.01, rowY - 0.05, rowY - 0.035, S.pedalBase),
    { pts: [[heel[0], heel[1] + 0.012], toe, [toe[0], toe[1] - 0.012], [heel[0], heel[1]]], close: true, ...(down ? S.pedalDown : S.pedal) },
    { c: [heel[0], heel[1] + 0.006], r: 1.6, ...(down ? S.dot : S.hinge) },
  );
  const fx = (x: number) => (x + H) / (2 * H);
  const fy = (y: number) => Math.min(0.99, 1 - y);
  const ww = keyboard.ww;
  const tags: ModuleScreenArtTag[] = Array.from({ length: count }, (_, o) => ({
    x: fx(ka + o * 7 * ww) + 0.004, y: fy(bot - NAMES), t: noteName(base + o * 12), anchor: 'start' as const,
  }));
  // Inside each strip, as the Drum sequencer's: the name at the top, the reading at the foot.
  tags.push(
    { x: fx(bx + WHEEL_W / 2), y: fy(top - 0.05), t: 'Bend', anchor: 'middle', accent: bendOn },
    { x: fx(mx + WHEEL_W / 2), y: fy(top - 0.05), t: 'Mod', anchor: 'middle', accent: modOn },
    { x: fx(bx + WHEEL_W / 2), y: fy(bot + 0.03), t: percentText(bend), anchor: 'middle', accent: bendOn },
    { x: fx(mx + WHEEL_W / 2), y: fy(bot + 0.03), t: `${Math.round(mod * 100)} %`, anchor: 'middle', accent: modOn },
    { x: fx(pcx), y: fy(arrowY) + 0.005, t: `${noteName(base)} – ${noteName(base + 12 * count - 1)}${octave ? ` · ${octave > 0 ? '+' : '−'}${Math.abs(octave)} oct` : ''}`, anchor: 'middle' },
    { x: fx(ka), y: fy(rowY) + 0.005, t: mask ? tonalityName(tonality) : 'No key', anchor: 'start' },
    // Under the pedal, so the row keeps room for the key and the controller either side.
    { x: fx(pcx), y: fy(rowY - 0.1), t: 'Sustain', anchor: 'middle', accent: down },
  );
  // The last controller that moved, at the right of the pedal's row.
  const lastCc = eventsOf(context).find((e) => e.kind === 'cc');
  tags.push({ x: fx(xb), y: fy(rowY) + 0.005, t: lastCc ? `${ccName(lastCc.cc ?? 0)} · ${lastCc.value ?? 0}` : 'No CC yet', anchor: 'end', accent: !!lastCc });
  // Taps: the arrows move the keys an octave.
  const set = options.onParamCommit;
  const taps: ModuleScreenTap[] = set ? [
    { c: [ka + 0.03, arrowY], r: 9, label: 'Keys an octave down', onTap: () => set('octave', clamp(octave - 1, -4, 4)) },
    { c: [xb - 0.03, arrowY], r: 9, label: 'Keys an octave up', onTap: () => set('octave', clamp(octave + 1, -4, 4)) },
  ] : [];
  return { scene, tags, taps };
}

export function keysScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const off = !!options.bypassed;
  const { live, sounding } = notesOf(context);
  const newest = newestOf(sounding);
  const chord = chordOf(sounding.map((n) => n.k));
  // The scene, its words and its taps read one picture per frame size, built once.
  let kept: { key: string; value: ReturnType<typeof keysPicture> } | null = null;
  const picture = (half: number, unit?: number) => {
    const key = `${half}|${unit}`;
    if (kept?.key !== key) kept = { key, value: keysPicture(values, options, half, unit) };
    return kept.value;
  };
  return {
    label: 'Keys',
    state: off ? 'bypassed' : live && sounding.length && values.freeze !== 'on' ? 'engaged' : 'neutral',
    stateLabel: off ? 'Bypassed' : stateText(values, live, sounding.length),
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => picture(frame.half, frame.unit).scene,
    art: (plot) => ({ tags: picture(plot.width > 0 && plot.height > 0 ? plot.width / (2 * plot.height) : HALF, plot.height || undefined).tags }),
    taps: (frame: ModuleScreenSceneFrame) => picture(frame.half, frame.unit).taps,
    // The screen shows two readouts: the last note with its velocity, and the chord.
    readouts: [
      { label: 'Note', value: newest ? `${noteName(newest.k)} · ${velocityText(newest.v)}` : '—', ...(newest && { tone: 'accent' as const }) },
      { label: 'Chord', value: chord || '—', ...(chord && { tone: 'accent' as const }) },
    ],
  };
}

/** The Log's columns, as 0 … 1 of the plot: Ago · Type · Data · Value · Source. */
const COLUMNS = [0.04, 0.16, 0.33, 0.58, 0.7] as const;
const HEADINGS = ['Ago', 'Type', 'Data', 'Value', 'Source'] as const;
const ROWS = 12;

export function logScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const off = !!options.bypassed;
  const { live, sounding } = notesOf(context);
  const events = live ? eventsOf(context).slice(0, ROWS) : [];
  const tags: ModuleScreenArtTag[] = HEADINGS.map((t, i) => ({ x: COLUMNS[i], y: 0.05, t, anchor: 'start' as const }));
  if (live) {
    events.forEach((e, r) => {
      const y = 0.13 + r * 0.068;
      const accent = r === 0 && values.freeze !== 'on';
      [agoText(e.age), ...rowOf(e), sourceText(e.src)].forEach((t, i) => tags.push({ x: COLUMNS[i], y, t, anchor: 'start', accent }));
    });
  } else tags.push({ x: COLUMNS[0], y: 0.3, t: 'Play a note or move a controller and it lists here', anchor: 'start' });
  const chord = chordOf(sounding.map((n) => n.k));
  return {
    label: 'Log',
    state: off ? 'bypassed' : live && sounding.length && values.freeze !== 'on' ? 'engaged' : 'neutral',
    stateLabel: off ? 'Bypassed' : live ? `${frozenTag(values)}${events.length} ${events.length === 1 ? 'message' : 'messages'}` : `${frozenTag(values)}Example · nothing has arrived`,
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => [{ pts: [[-frame.half, 0.915], [frame.half, 0.915]], ink: 'muted', w: 1, op: 0.4 }],
    art: { tags },
    readouts: [
      { label: 'Sounding', value: String(live ? sounding.length : 0) },
      { label: 'Chord', value: live && chord ? chord : '—' },
    ],
  };
}

/** The screen the View choice picks. */
export const monitorScreen = (values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen =>
  (values.view === 'log' ? logScreen(values, options) : keysScreen(values, options));
