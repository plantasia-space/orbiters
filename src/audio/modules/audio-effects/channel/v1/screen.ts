/**
 * The Channel's screen: its signal flow, literally, left to right, drawn for play's landscape box (1.5 to
 * 3:1), in a channel strip's order: In → Solo → Mute → Level → (Pan →) Out. The switches come first,
 * since they decide what leaves at all, the sends too; in the World the sends branch off at Pre (before
 * Level) or Post (after it), both past the switches, one lane per Moon dimension that is on, under the
 * wire, their knobs in a column of their own. Its parts are its controls, drawn as the panel draws them:
 * Level, Pan and each send a knob (a soft disc, its value's wedge and needle in the accent, Pan's from
 * the top; Level and Pan one size on every strip), Solo and Mute the rails' hexagons (filled while on). Scene
 * items for the shapes (they keep their size in plot heights, only the wire's length grows with the
 * width), the screen's art for the words: each stage's name above it, Level's and Pan's value under its
 * knob, a send's name and level beside it.
 *
 * Touched where it is drawn: a knob is dragged up and down (keys, a double-click to its default), the
 * hexagons flip Solo and Mute, the branch point flips Pre and Post; each target stops halfway to the next, so
 * close parts never share a touch. A send is added or removed from the module's own right-click in the
 * rack, not here. No state word and no readouts: Solo and Mute show on their hexagons, the values under
 * their knobs; a word that comes and goes would move the whole picture.
 */
import type { ModulePanelScreen, ModuleScreenArtPlot, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { numberCorner } from '../../../screenControls';
import { STRIP_HEXAGON as HEXAGON, bySize, fitRooms, sceneKnob as knob, stripHalf, stripPlotHeight, stripSliders, stripTags, stripTaps, type StripTag as Tag, type StripTarget } from '../../../screenKit';
import { MODULE_MANIFEST, OFF_DB, SEND_DIMENSIONS, sendKey } from './manifest';

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));

/** A level in whole dB, Off at the floor ("+3 dB", "Off"). */
export const dbTxt = (v: number): string =>
  (v <= OFF_DB + 0.05 ? 'Off' : `${v > 0.04 ? '+' : v < -0.04 ? '−' : ''}${Math.abs(v).toFixed(0)} dB`);

/** A pan as it reads: "C", "L 20", "R 20". */
export const panTxt = (v: number): string => (Math.round(v) === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.abs(Math.round(v))}`);

export interface StripState {
  level: number;
  /** The Moon channel's pan (−50 … 50), or null for the World channel. */
  pan: number | null;
  solo: boolean;
  /** Silent everywhere, its sends too. */
  mute: boolean;
  pre: boolean;
  /** Each Moon dimension's send, dB. */
  sends: { dimension: string; db: number }[];
}

export function stripState(values: ParamValues, dimensions: readonly string[], moon = false): StripState {
  return {
    level: Math.max(OFF_DB, Math.min(6, num(values.level, 0))),
    pan: moon ? Math.max(-50, Math.min(50, num(values.pan, 0))) : null,
    solo: values.solo === 'on',
    mute: values.mute === 'on',
    pre: values.tap === 'pre',
    sends: dimensions.map((dimension) => ({ dimension, db: Math.max(OFF_DB, Math.min(6, num(values[sendKey(dimension)], OFF_DB))) })),
  };
}

const fill = (db: number) => (Math.max(OFF_DB, db) - OFF_DB) / (6 - OFF_DB);

type Item = ModuleScreenSceneItem;
type Look = Partial<Item>;
/** The looks (items of one look share a path). */
const L = {
  wireF: { ink: 'fg', op: 0.25 },
  wireB: { ink: 'fg', op: 0.5 },
  // Solo: the rails' hexagon, an outline while off, the accent's fill while on.
  hexF: { ink: 'fg', op: 0.6 },
  hexA: { ink: 'accent', fill: 'accent', fillOp: 1 },
  // Pre / Post: a solid square, its fill the border's, so the wire never shows through it.
  tap: { ink: 'fg', op: 0.75, fill: 'fg', fillOp: 0.75 },
} as const satisfies Record<string, Look>;

/** A switch drawn in the picture, pressed: what it writes, and its target (`StripTarget`). */
interface Hit extends StripTarget { label: string; key: string; to: string }

/** A knob drawn in the picture: its parameter, and its target (`StripTarget`). */
export interface Knob extends StripTarget { key: string }

/** The wire to the first lane (Level's value fits between), and lane to lane: a send's knob and its name fit between. */
const LANE_GAP = 0.25;
const LANE_STEP = 0.13;
/** A stage's name above it, a knob's value under it. */
const NAME_GAP = 0.1;
const VALUE_GAP = 0.08;
/** A send's knob, and Level's and Pan's, scene units. */
const SEND_R = 0.055;
const KNOB_R = 0.1;
/**
 * The wire's height with `n` sends: the whole figure (names, wire, lanes, the last knob) centred on the
 * plot. With none, its larger knobs and their names centred.
 */
const wireY = (n: number): number => (n ? 0.5 + ((n - 1) * LANE_STEP + LANE_GAP + SEND_R - KNOB_R - NAME_GAP - 0.03) / 2 : 0.5 - (NAME_GAP - VALUE_GAP) / 2);
const laneY = (i: number, n: number) => wireY(n) - LANE_GAP - i * LANE_STEP;

/**
 * The signal flow for the landscape box: the wire left to right (with sends its knobs smaller, the
 * sends' knobs in lanes close under it, the whole block centred). Scene units: the plot's height 1,
 * `half` half its width.
 */
export function picture(s: StripState, half: number): { scene: Item[]; tags: Tag[]; hits: Hit[]; knobs: Knob[] } {
  const H = Math.max(0.7, half);
  const scene: Item[] = [];
  const tags: Tag[] = [];
  const hits: Hit[] = [];
  const knobs: Knob[] = [];
  const tag = (x: number, y: number, t: string, accent = false, anchor: Tag['anchor'] = 'middle') => tags.push({ x, y, t, anchor, accent });
  const line = (look: Look, x0: number, y0: number, x1: number, y1: number) => { if (x1 > x0 || y1 !== y0) scene.push({ pts: [[x0, y0], [x1, y1]], ...look }); };
  const n = s.sends.length;
  const off = s.level <= OFF_DB + 0.05;
  const x0 = -(H - 0.1);
  const x1 = H - 0.1;
  const fx = (f: number) => x0 + (x1 - x0) * f;
  const wy = wireY(n);
  // One knob size on every strip (the World's, the Moon's), as the panel's knobs are one size.
  const rL = KNOB_R;
  // Solo's and Mute's hexagons, half their height.
  const hr = 0.06;
  const nameY = wy + rL + NAME_GAP;
  const valueY = wy - rL - VALUE_GAP;
  // A channel strip's order: its switches first (Solo, Mute: what leaves at all, sends too), then Level,
  // then Pan. Pre branches before Level, Post after it, both after the switches. Evenly spaced.
  // In always reaches Solo by a stretch of wire, as on every strip.
  const [fs, fm, fl, fp] = n ? [0.17, 0.29, 0.47, 0] : s.pan !== null ? [0.16, 0.32, 0.52, 0.72] : [0.2, 0.38, 0.62, 0];
  const xs = fx(fs);
  const xm = fx(fm);
  const xl = fx(fl);
  const xp = fx(fp);
  const gap = 0.02;
  // The wire: In, then each station, then Out; each piece stops short of the parts on either side.
  const nodes: { x: number; r: number }[] = [{ x: x0, r: 0.13 }, { x: xs, r: hr }, { x: xm, r: hr }, { x: xl, r: rL }];
  if (s.pan !== null) nodes.push({ x: xp, r: rL });
  nodes.push({ x: x1, r: 0.16 });
  // Past Mute while it is on, past Level at its floor, nothing leaves.
  nodes.forEach((a, i) => {
    const b = nodes[i + 1];
    if (!b) return;
    const quiet = (s.mute && a.x >= xm) || (off && a.x >= xl);
    line(quiet ? L.wireF : L.wireB, a.x + a.r + gap, wy, b.x - b.r - gap, wy);
  });
  tag(x0 + 0.06, wy, 'In');
  tag(x1 - 0.05, wy, 'Out');
  const k = hr / 10.5;
  for (const [x, key, on, name] of [[xs, 'solo', s.solo, 'Solo'], [xm, 'mute', s.mute, 'Mute']] as const) {
    scene.push({ pts: HEXAGON.map(([dx, dy]) => [x + dx * k, wy - dy * k] as [number, number]), close: true, ...(on ? L.hexA : L.hexF) });
    tag(x, nameY, name, on);
    hits.push({ c: [x, wy], r: hr, label: `${name} ${on ? 'off' : 'on'}`, key, to: on ? 'off' : 'on', room: Infinity });
  }
  knob(scene, xl, wy, rL, fill(s.level));
  knobs.push({ key: 'level', c: [xl, wy], r: rL, room: Infinity });
  tag(xl, nameY, 'Level', !off && !s.mute);
  tag(xl, valueY, dbTxt(s.level), !off && !s.mute);
  if (s.pan !== null) {
    knob(scene, xp, wy, rL, (s.pan + 50) / 100, 'center');
    knobs.push({ key: 'pan', c: [xp, wy], r: rL, room: Infinity });
    tag(xp, nameY, 'Pan', !off && !s.mute);
    tag(xp, valueY, panTxt(s.pan), !off && !s.mute);
  }
  if (n) {
    const live = !(off && !s.pre) && !s.mute;
    // Pre: between Mute and Level; Post: after Level. The branch drops to the lanes of the sends.
    const tapX = s.pre ? (xm + hr + xl - rL) / 2 : xl + rL + 0.1;
    // The sends' knobs in a column of their own past the branch, their names beside them.
    const xk = fx(0.69);
    // A black square under it first: its fill is the border's grey, and the wire never shows through.
    scene.push({ rect: [tapX - 0.025, wy - 0.025, tapX + 0.025, wy + 0.025], ink: 'none', fill: 'bg', fillOp: 1 });
    scene.push({ rect: [tapX - 0.025, wy - 0.025, tapX + 0.025, wy + 0.025], ...L.tap });
    // Its word over the switch, clear of the lanes' names under the wire.
    tag(tapX, wy + 0.065, s.pre ? 'Pre' : 'Post', true);
    hits.push({ c: [tapX, wy], r: 0.05, label: s.pre ? 'Sends Post' : 'Sends Pre', key: 'tap', to: s.pre ? 'post' : 'pre', room: Infinity });
    line(live ? L.wireB : L.wireF, tapX, wy - 0.025, tapX, laneY(n - 1, n));
    s.sends.forEach(({ dimension, db }, i) => {
      const on = db > OFF_DB + 0.05 && live;
      const y = laneY(i, n);
      line(on ? L.wireB : L.wireF, tapX, y, xk - SEND_R - gap, y);
      knob(scene, xk, y, SEND_R, fill(db));
      knobs.push({ key: sendKey(dimension), c: [xk, y], r: SEND_R, room: Infinity });
      tag(xk + SEND_R + 0.04, y, `Moon ${dimension} ${dbTxt(db)}`, on, 'start');
    });
  }
  // Each target's room: no two touches overlap, none smaller than what it draws.
  fitRooms([...knobs, ...hits]);
  return { scene, tags, hits, knobs };
}

/**
 * Each knob as a bare slider (`stripSliders`): dragged up and down, keys, a double-click to its default,
 * as its panel knob. A mapped one (an axis drives it) reads only.
 */
function slidersOf(s: StripState, knobs: readonly Knob[], unit: number, options: ModuleScreenOptions): ModuleScreenSlider[] {
  const values: Record<string, [number, string]> = {
    level: [s.level, dbTxt(s.level)],
    ...(s.pan !== null ? { pan: [s.pan, panTxt(s.pan)] } : {}),
    ...Object.fromEntries(s.sends.map(({ dimension, db }) => [sendKey(dimension), [db, dbTxt(db)]])),
  };
  return stripSliders(knobs, unit, (k) => {
    const [v, text] = values[k.key] ?? [0, ''];
    const dimension = SEND_DIMENSIONS.find((d) => sendKey(d) === k.key);
    return { corner: numberCorner(MODULE_MANIFEST, k.key, v, text, options, !options.bypassed, dimension ? `Moon ${dimension}` : undefined), text };
  });
}

export function channelScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  // As the panel's `placed`: the Moon channel draws no send; a host that doesn't say draws every send.
  const moon = options.context?.body === 'moon';
  const s = stripState(values, moon ? [] : options.context?.moonDimensions ?? SEND_DIMENSIONS, moon);
  const off = s.level <= OFF_DB + 0.05;
  const press = !options.bypassed ? options.onParamCommit : undefined;
  const switches = options.switches ?? {};
  // The scene, the words, the taps and the sliders all read one picture per plot size.
  const pictureAt = bySize((half) => picture(s, half));
  return {
    sliders: (frame: ModuleScreenSceneFrame) => slidersOf(s, pictureAt(frame.half).knobs, frame.unit, options),
    ...(press ? {
      // A switch an axis toggle holds is the toggle's: no press.
      taps: (frame: ModuleScreenSceneFrame) => stripTaps(pictureAt(frame.half).hits, frame.unit, switches, press),
    } : {}),
    label: moon ? 'Moon channel' : 'World channel',
    state: options.bypassed ? 'bypassed' as const : off ? 'neutral' as const : 'engaged' as const,
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => pictureAt(frame.half).scene,
    art: (plot: ModuleScreenArtPlot) => {
      const half = stripHalf(plot);
      return { tags: stripTags(pictureAt(half).tags, half, stripPlotHeight(plot)) };
    },
  };
}

export default channelScreen;
