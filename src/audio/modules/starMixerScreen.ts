/**
 * The Main mix's screen: its sound, literally, left to right, in the World channel's language. The
 * World's lane above, the Moon's under, each in a channel strip's order: its glyph and name, its Solo and
 * Mute (the rails' hexagons, filled while on; a lane nothing passes goes faint after them), then its level
 * as a knob (the panel's knob, its value under it, and the axis that drives it), both into Σ and on to
 * the Star's effects.
 * Scene items for the shapes, the screen's art for the words. The knobs are touched where they are
 * drawn: dragged up and down, keys, a double-click to the default, as their panel knobs; the hexagons
 * pressed. The World's
 * and Moon's axes are the panel's, not the screen's.
 */
import type { ModulePanelScreen, ModuleScreenArtPlot, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from './schema';
import { MIXER_DEFAULTS, MIXER_FLOOR_DB, mixerGains, mixerValues } from '../mainBus';
import { numberCorner } from './screenControls';
import { STRIP_HEXAGON as HEXAGON, bySize, fitRooms, sceneKnob, stripHalf, stripPlotHeight, stripSliders, stripTags, stripTaps, type StripTag as Tag, type StripTarget } from './screenKit';
import { MAIN_MIX_MANIFEST } from './starMixerManifest';

/** A level in half dB, Off at the floor ("−3.0 dB", "Off"), as the mixer's knobs read. */
export const mixDbTxt = (v: number): string =>
  (v <= MIXER_FLOOR_DB + 0.05 ? 'Off' : `${v > 0.04 ? '+' : v < -0.04 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`);

const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** How full a level is, 0 … 1 over the knob's range. */
const fill = (db: number) => (clamp(db, MIXER_FLOOR_DB, 6) - MIXER_FLOOR_DB) / (6 - MIXER_FLOOR_DB);

type Item = ModuleScreenSceneItem;
type Look = Partial<Item>;
const L = {
  wireF: { ink: 'fg', op: 0.25 },
  // Solo and Mute: the rails' hexagon, an outline while off, the accent's fill while on.
  hexF: { ink: 'fg', op: 0.6 },
  hexA: { ink: 'accent', fill: 'accent', fillOp: 1 },
  wireB: { ink: 'fg', op: 0.5 },
  sum: { ink: 'fg', op: 0.9 },
  sumF: { ink: 'fg', op: 0.25 },
} as const satisfies Record<string, Look>;

/** A level knob drawn in the picture: its parameter, and its target (`StripTarget`). */
export interface Knob extends StripTarget { key: 'worldLevel' | 'moonLevel' }

/** A body's switch drawn in the picture, pressed: what it writes, and its target (`StripTarget`). */
export interface Hit extends StripTarget { label: string; key: string; to: 'off' | 'on' }

export interface MixState {
  world: number; moon: number;
  drivenBy: Partial<Record<'worldLevel' | 'moonLevel', string>>;
  /** Each body's Solo and Mute, and whether anything of it reaches Σ. */
  solo: { world: boolean; moon: boolean };
  mute: { world: boolean; moon: boolean };
  heard: { world: boolean; moon: boolean };
}

export function mixState(values: ParamValues, options: ModuleScreenOptions = {}): MixState {
  const level = (key: 'worldLevel' | 'moonLevel') => clamp(num(values[key], MIXER_DEFAULTS[key]), MIXER_FLOOR_DB, 6);
  const drivenBy: MixState['drivenBy'] = {};
  for (const key of ['worldLevel', 'moonLevel'] as const) {
    const axis = options.mappings?.[key]?.axis;
    if (axis) drivenBy[key] = axis.toUpperCase();
  }
  const mixer = mixerValues(values as never);
  const gains = mixerGains(mixer);
  return {
    world: level('worldLevel'), moon: level('moonLevel'), drivenBy,
    solo: { world: mixer.worldSolo === 'on', moon: mixer.moonSolo === 'on' },
    mute: { world: mixer.worldMute === 'on', moon: mixer.moonMute === 'on' },
    heard: { world: gains.world > 0, moon: gains.moon > 0 },
  };
}

/** A circle round (cx, cy), r in scene units: Σ. */
const ring = (cx: number, cy: number, r: number, n = 24): [number, number][] =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * Math.PI * 2), cy + r * Math.sin((i / n) * Math.PI * 2)]);

/**
 * The sound for the landscape box: each body's lane, left to right, through its level into Σ, on to
 * the Star. Scene units: the plot's height 1, `half` half its width.
 */
export function picture(s: MixState, half: number, glyphs: PanelContext['glyphs'] = {}): { scene: Item[]; tags: Tag[]; knobs: Knob[]; hits: Hit[] } {
  const H = Math.max(0.7, half);
  const scene: Item[] = [];
  const tags: Tag[] = [];
  const knobs: Knob[] = [];
  const hits: Hit[] = [];
  const tag = (x: number, y: number, t: string, accent = false, anchor: Tag['anchor'] = 'middle') => tags.push({ x, y, t, anchor, accent });
  const line = (look: Look, x0: number, y0: number, x1: number, y1: number) => scene.push({ pts: [[x0, y0], [x1, y1]], ...look });
  const x0 = -(H - 0.08);
  const x1 = H - 0.08;
  const fx = (f: number) => x0 + (x1 - x0) * f;
  const lanes = { world: 0.74, moon: 0.3 } as const;
  // The channel strips' knob size.
  const r = 0.1;
  const xG = x0 + 0.06;
  // A channel strip's order on each lane: Solo, then Mute (what passes at all), then the level. Evenly spaced.
  const hr = 0.06;
  const xS = fx(0.2);
  const xM = fx(0.33);
  const xK = fx(0.53);
  const xSum = fx(0.84);
  const ySum = 0.5;
  const rSum = 0.05;
  const any = s.heard.world || s.heard.moon;
  for (const body of ['world', 'moon'] as const) {
    const key = body === 'world' ? 'worldLevel' : 'moonLevel';
    const y = lanes[body];
    const db = s[body];
    // Past its switches, only what reaches Σ is drawn bright.
    const after = s.heard[body] ? L.wireB : L.wireF;
    // The body's glyph as the rail draws it, its name under it.
    const icon = glyphs?.[body];
    if (icon !== undefined) tags.push({ x: xG, y: y + 0.01, t: body === 'world' ? 'World' : 'Moon', anchor: 'middle', accent: false, icon });
    tag(xG, y - 0.09, body === 'world' ? 'World' : 'Moon');
    line(L.wireB, xG + 0.09, y, xS - hr - 0.02, y);
    line(L.wireB, xS + hr + 0.02, y, xM - hr - 0.02, y);
    const k = hr / 10.5;
    for (const [x, sw, on, name] of [[xS, `${body}Solo`, s.solo[body], 'S'], [xM, `${body}Mute`, s.mute[body], 'M']] as const) {
      scene.push({ pts: HEXAGON.map(([dx, dy]) => [x + dx * k, y - dy * k] as [number, number]), close: true, ...(on ? L.hexA : L.hexF) });
      tag(x, y + hr + 0.05, name, on);
      const what = `${body === 'world' ? 'World' : 'Moon'} ${name === 'S' ? 'solo' : 'mute'}`;
      hits.push({ c: [x, y], r: hr, label: `${what} ${on ? 'off' : 'on'}`, key: sw, to: on ? 'off' : 'on', room: Infinity });
    }
    line(after, xM + hr + 0.02, y, xK - r - 0.02, y);
    sceneKnob(scene, xK, y, r, fill(db));
    knobs.push({ key, c: [xK, y], r, room: Infinity });
    const by = s.drivenBy[key];
    // Its value under it, as a panel knob's: the wire runs on unbroken to Σ.
    tag(xK, y - r - 0.07, `${mixDbTxt(db).replace('.0 dB', ' dB')}${by ? ` · ${by}` : ''}`, s.heard[body]);
    scene.push({ pts: [[xK + r + 0.02, y], [xSum, y], [xSum, body === 'world' ? ySum + rSum : ySum - rSum]], ...after });
  }
  scene.push({ pts: ring(xSum, ySum, rSum), close: true, curve: true, ...(any ? L.sum : L.sumF) });
  tag(xSum, ySum, 'Σ', any);
  line(any ? L.wireB : L.wireF, xSum + rSum, ySum, x1, ySum);
  scene.push({ pts: [[x1 - 0.04, ySum + 0.025], [x1, ySum], [x1 - 0.04, ySum - 0.025]], ...(any ? L.wireB : L.wireF) });
  tag(x1, ySum + 0.07, 'Star', any, 'end');
  // Each target's room: S and M sit closer than a finger on a short plot, and their touches never overlap.
  fitRooms([...knobs, ...hits]);
  return { scene, tags, knobs, hits };
}

/** Each level knob as a bare slider (`stripSliders`), as its panel knob; a mapped one reads only. */
function slidersOf(s: MixState, knobs: readonly Knob[], unit: number, options: ModuleScreenOptions): ModuleScreenSlider[] {
  return stripSliders(knobs, unit, (k) => {
    const db = k.key === 'worldLevel' ? s.world : s.moon;
    return { corner: numberCorner(MAIN_MIX_MANIFEST, k.key, db, mixDbTxt(db), options, true), text: mixDbTxt(db) };
  });
}

export function mainMixScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const s = mixState(values, options);
  const off = !s.heard.world && !s.heard.moon;
  const at = bySize((half) => picture(s, half, options.context?.glyphs));
  const press = options.onParamCommit;
  // A switch a toggle holds is the toggle's: no press.
  const held = options.switches ?? {};
  return {
    label: 'Main mix',
    state: off ? 'neutral' : 'engaged',
    stateLabel: off ? 'Off' : '',
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => at(frame.half).scene,
    sliders: (frame: ModuleScreenSceneFrame) => slidersOf(s, at(frame.half).knobs, frame.unit, options),
    ...(press ? {
      taps: (frame: ModuleScreenSceneFrame) => stripTaps(at(frame.half).hits, frame.unit, held, press),
    } : {}),
    art: (plot: ModuleScreenArtPlot) => {
      const half = stripHalf(plot);
      return { tags: stripTags(at(half).tags, half, stripPlotHeight(plot)) };
    },
    readouts: [{ label: '', value: `World ${mixDbTxt(s.world)}${s.mute.world ? ' · M' : s.solo.world ? ' · S' : ''} · Moon ${mixDbTxt(s.moon)}${s.mute.moon ? ' · M' : s.solo.moon ? ' · S' : ''}`, tone: 'accent' as const }],
  };
}
