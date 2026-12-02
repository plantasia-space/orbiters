// Standard sections shared by module manifests (MODULE_DESIGN_STANDARD.md §1): the same section
// reads the same in every module, so it is built here rather than copied per manifest.

import {
  bankInputKey, bankKey, findParam, isNumberParam, type EnumParam, type ModuleGroup, type ModuleGroupEnum, type ModuleManifest, type NumberParam,
  type PanelContext, type ParamValue, type ParamValues,
} from './schema';
import { DEFAULT_LFO_VALUES, LFO_IDS, dimensionCount, effectiveInput, lfoIndex, lfoName, type LfoId, type LfoValues } from '../../input/lfoBankModel';
import { lfoRateBeats, valueAt } from '../../sync/lfoClock';
import { motionCeilingHz, settledRate } from './screenKit';
import { DIMENSION_IDS } from '../../rack/constants';

type ParamOverrides = Partial<Omit<NumberParam, 'key' | 'type'>>;
/** The first slot can hold another parameter in Dry/wet's place (an EQ's Scale), under its own key. */
type MixOverrides = ParamOverrides & { key?: string };

/**
 * The Output section: two small knobs stacked in one knob-wide column, Dry/wet then Level. The last
 * level of every module reads Level, as an instrument's does; its key stays `trim`. Level fills
 * from 0 dB and reads signed, its unit after the value ("+3.0 dB", "−6.0 dB"), like every other
 * control. Pass `mix: false` for a module without Dry/wet, or a `mix` with its own `key` to put
 * another parameter in its place. A `makeup` puts Makeup first: a gain on the processed signal only,
 * before Dry/wet, so a parallel blend can be levelled on the wet (the Compressor). The three then
 * stand in a row, not a column.
 */
export function outputGroup(
  { mix, trim, makeup }: { mix?: false | MixOverrides; trim?: ParamOverrides; makeup?: ParamOverrides } = {},
): ModuleGroup {
  const params: NumberParam[] = [];
  if (makeup) {
    params.push(Object.freeze({
      key: 'makeup', caption: 'Makeup', unit: 'dB', type: 'float',
      min: 0, max: 24, default: 0, step: 0.01, precision: 1,
      curve: 'lin', display: 'db', reactivity: 'live', control: 'knob-s',
      description: 'Gain on the processed signal, before Dry/wet.',
      mapping: { min: 6, equilibrium: 0, max: 12 },
      ...makeup,
      ...(makeup.knob ? { knob: Object.freeze({ ...makeup.knob }) } : {}),
    }));
  }
  if (mix !== false) {
    params.push(Object.freeze({
      key: 'mix', caption: 'Dry/wet', unit: '%', type: 'float',
      min: 0, max: 100, default: 100, step: 0.01, precision: 0,
      curve: 'lin', display: null, reactivity: 'live', control: 'knob-s',
      description: 'Balance between the dry and the processed signal.',
      // At rest, dry: half wet one way, fully wet the other.
      mapping: { min: 50, equilibrium: 0, max: 100 },
      ...mix,
      ...(mix?.knob ? { knob: Object.freeze({ ...mix.knob }) } : {}),
    }));
  }
  params.push(Object.freeze({
    key: 'trim', caption: 'Level', unit: 'dB', type: 'float',
    min: -24, max: 12, default: 0, step: 0.01, precision: 1,
    curve: 'lin', display: 'db', reactivity: 'live', control: 'knob-s',
    knob: Object.freeze({ origin: 'center' }),
    description: 'Output make-up for the level the module adds or takes away.',
    mapping: { min: -12, equilibrium: 0, max: 6 },
    ...trim,
    // An override's knob is frozen like the rest of the manifest.
    ...(trim?.knob ? { knob: Object.freeze({ ...trim.knob }) } : {}),
  }));
  // Three knobs don't fit one column under a screen: with Makeup they sit in a row.
  return Object.freeze({ id: OUTPUT_GROUP_ID, caption: 'Output', stack: !makeup, params: Object.freeze(params) });
}

const OUTPUT_GROUP_ID = 'output';

// ── An LFO connection: a module parameter reading one of the Orbiter's nine LFOs ─────────────


/** An LFO slot and the bank LFO plugged into it, named apart: `LFO 1 · 1cX` (one-slot `LFO · 1cX`). */
export const slotLfoName = (slot: string, id: LfoId): string => `${slot} · ${lfoName(id)}`;

/**
 * A module's connection to the Orbiter's LFO bank: the module has no LFO of its own, it reads one of
 * the nine. Its two parameters are the connection's: `<prefix>Input` (which LFO; live, never
 * axis-mapped) and `<prefix>On` (its on/off, on the page's tab hexagon). The LFO's own controls (its
 * rate in, rate, Shape and Depth) are the bank's, shown in place (`bank:` keys, `schema.ts`): turning
 * them turns that LFO for every axis and module reading it. The module keeps its own Amount, after
 * the LFO's Depth.
 *
 * `second` makes the connection's default the place's Y LFO (an instrument's LFO 2), else X; a slot
 * takes its dimension's (`lfoPlacement`). `off`: the connection starts off (a module whose LFO is an
 * extra, the Multimode Filter's).
 */
export function lfoConnection({ prefix, title, second = false, off = false }: { prefix: string; title: string; second?: boolean; off?: boolean }) {
  const input = bankInputKey(prefix);
  const on = `${prefix}On`;
  const fallback: LfoId = second ? '1y' : '1x';
  const params: readonly EnumParam[] = Object.freeze([
    Object.freeze({
      key: input, caption: 'LFO', type: 'enum', default: fallback, reactivity: 'live', mappable: false,
      description: `Which of the Orbiter's LFOs ${title} reads: those of its dimensions (bodies of one dimension: 1cX, 1cY, 1cZ). Its rate, Shape and Depth here are that LFO's: turning them turns it for every axis and module that reads it.`,
    } as const),
    Object.freeze({
      key: on, caption: title, type: 'enum', default: off ? 'off' : 'on', reactivity: 'live',
      description: `${title} on or off: the LFO it reads keeps running for whatever else reads it.`,
    } as const),
  ]);
  const enums: readonly ModuleGroupEnum[] = Object.freeze([
    Object.freeze({
      param: input, menu: true, above: true,
      options: LFO_IDS.map((id) => ({ value: id, text: lfoName(id), caption: slotLfoName(title, id) })),
    }),
    Object.freeze({
      param: on, toggle: true, enable: true,
      options: [
        { value: 'off', text: title, caption: `${title} · off` },
        { value: 'on', text: title, caption: `${title} · on` },
      ],
    }),
  ]);
  /** Its tabs page: the input and the LFO's rate in above, then its Rate, Shape and Depth, then the module's own knobs (`hero` drawn large). */
  const page = (own: readonly string[], hero?: string) => Object.freeze({
    title, enable: on, ...(hero ? { hero } : {}),
    menus: Object.freeze([input, bankKey(prefix, 'rateIn')]),
    params: Object.freeze([bankKey(prefix, 'rate'), bankKey(prefix, 'shape'), bankKey(prefix, 'depth'), ...own]),
  });
  return Object.freeze({ input, on, params, enums, page, keys: Object.freeze([input, on]) });
}

/**
 * A module's LFO section: one connection to the bank as a group of its own, one tab (the tab's
 * hexagon is the connection's on/off), the LFO's controls then the module's `own` knobs (its Amount
 * first, then extras such as Spread or Phase). `hero`: one of `own` drawn large (an effect's Depth).
 */
export function lfoGroup({ id = 'lfo', prefix = 'lfo', title = 'LFO', own, hero, fold = false }: {
  id?: string; prefix?: string; title?: string; own: readonly NumberParam[]; hero?: string; fold?: boolean;
}): ModuleGroup {
  const connection = lfoConnection({ prefix, title });
  return Object.freeze({
    id,
    caption: title,
    ...(fold ? { fold: true } : {}),
    enums: connection.enums,
    strip: Object.freeze({ tabs: true, toggle: 'hexagon' as const, pages: Object.freeze([connection.page(own.map((param) => param.key), hero)]) }),
    params: Object.freeze([...connection.params, ...own]),
  });
}

/** Whether a value names one of the bank's LFOs (`1x` … `3z`). */
export const isLfoId = (value: unknown): value is LfoId => (LFO_IDS as readonly string[]).includes(String(value));

/**
 * Where a slot reads the bank from: how many dimensions exist (the body with the most; absent: all three) and the
 * slot's own dimension, 1 … 3 (absent: I). `PanelLfoBank` carries both.
 */
export interface LfoPlace {
  dimensions?: number;
  place?: number;
}

/** A slot's dimension, 1 … 3, from its engine dimension id (`EW::II`, `moon:III`) or its name (`II`); I when none. */
export function dimensionPlace(dimensionId: string | null | undefined): number {
  const name = String(dimensionId ?? '').split(':').pop() as (typeof DIMENSION_IDS)[number];
  return Math.max(0, DIMENSION_IDS.indexOf(name)) + 1;
}

/**
 * The LFO a connection reads at its place: the one it stores while that LFO's dimension exists, else
 * its place's own (`fallback`'s axis, in the slot's dimension), until that dimension exists again
 * (`effectiveInput`, the one rule for every module's connection; an axis has no input).
 */
export function readInput(stored: LfoId, fallback: LfoId, at: LfoPlace | null | undefined): LfoId {
  return effectiveInput(stored, ownInput(fallback, at?.place ?? 1), dimensionCount(at?.dimensions));
}

/** A connection's own LFO in a slot of dimension `place` (1 … 3): its default's axis there (`2x`, `2y`). */
const ownInput = (fallback: LfoId, place: number): LfoId =>
  `${Math.max(1, Math.min(DIMENSION_IDS.length, Math.round(place) || 1))}${fallback[1]}` as LfoId;

/** The LFO a connection stores: its `<prefix>Input`, else the default. */
const storedInput = (values: Readonly<Record<string, ParamValue>>, prefix: string, fallback: LfoId = '1x'): LfoId => {
  const stored = values[bankInputKey(prefix)];
  return isLfoId(stored) ? stored : fallback;
};

/**
 * The LFO a connection reads (`readInput` of what it stores, at the context's place) and that LFO now:
 * its values and the rate it runs at, from the context's bank (its default before the bank has spoken).
 */
export function connectionLfo(values: Readonly<Record<string, ParamValue>>, context: PanelContext, prefix: string, fallback: LfoId = '1x'): { id: LfoId; values: LfoValues; hz: number } {
  const id = readInput(storedInput(values, prefix, fallback), fallback, context.lfoBank);
  return { id, values: context.lfoBank?.lfos[id] ?? DEFAULT_LFO_VALUES, hz: context.lfoBank?.rateHz[id] ?? DEFAULT_LFO_VALUES.hz };
}

/**
 * The LFO a slot's connection reads at `at`: its `<prefix>Input`, else the manifest's default,
 * resolved by `readInput`; null when it has no such connection.
 */
export function connectionInput(manifest: ModuleManifest | null | undefined, values: Readonly<Record<string, ParamValue>> | undefined, prefix: string, at?: LfoPlace | null): LfoId | null {
  const key = bankInputKey(prefix);
  const fallback = findParam(manifest, key)?.default;
  const stored = values?.[key] ?? fallback;
  return isLfoId(stored) && isLfoId(fallback) ? readInput(stored, fallback, at) : null;
}

/** Each LFO input of a manifest, with its default (`lfoConnection`): looked up on every write the units hear. */
const inputDefaults = new WeakMap<ModuleManifest, ReadonlyMap<string, LfoId>>();
export function lfoInputDefaults(manifest: ModuleManifest): ReadonlyMap<string, LfoId> {
  let inputs = inputDefaults.get(manifest);
  if (!inputs) inputDefaults.set(manifest, (inputs = new Map(lfoInputs(manifest).map((param) => [param.key, param.default as LfoId]))));
  return inputs;
}

/**
 * A slot's value as its unit hears it: an LFO input is the LFO its connection reads at `at`
 * (`readInput`: the DSP's `syn.bank` reads its input as it comes), any other value as stored.
 */
export function heardValue(manifest: ModuleManifest, key: string, value: ParamValue, at: LfoPlace | null | undefined): ParamValue {
  const fallback = lfoInputDefaults(manifest).get(key);
  return fallback && isLfoId(value) ? readInput(value, fallback, at) : value;
}

/**
 * A connection's LFO rate as a playing picture shows it: a new rate taken up once it rests (screenKit
 * `settledRate`, per `owner`). On the tempo the note value rests, not the Hz, so a tempo change is
 * taken up at once and the note value, the period and the beat ticks all come from one rate.
 */
export function settledLfo(owner: object | undefined, lfo: { values: LfoValues; hz: number }, context: PanelContext, playing: boolean): { sync: boolean; hz: number; beats: number } {
  const sync = lfo.values.rateIn === 'beats';
  if (!sync) return { sync, hz: settledRate(owner, 'free', lfo.hz, playing), beats: lfo.values.beats };
  const beats = settledRate(owner, 'sync', lfo.values.beats, playing);
  const perBar = context.meter ? context.meter.n / context.meter.d : 4;
  return { sync, hz: (lfo.hz * lfoRateBeats(lfo.values.beats, perBar)) / lfoRateBeats(beats, perBar), beats };
}

/**
 * A connection's LFO `t` s in, as a screen draws it: the LFO's Shape at its Depth (its random stop
 * drawing what the audio draws), at its rate but no faster than the screens' ceiling (a faster rate
 * never looks slower); 0 while the connection is off. −1 … 1.
 */
export function connectionAt(values: Readonly<Record<string, ParamValue>>, context: PanelContext, prefix: string, t: number, fallback: LfoId = '1x'): number {
  if (values[`${prefix}On`] === 'off') return 0;
  const lfo = connectionLfo(values, context, prefix, fallback);
  return lfoCyclesAt(lfo, Math.max(0, t) * Math.min(motionCeilingHz(), lfo.hz), context);
}

/** An LFO (`connectionLfo`) `x` cycles in: its Shape at its Depth, its random stop drawing what the audio draws. −1 … 1. */
export function lfoCyclesAt(lfo: { id: LfoId; values: LfoValues; hz: number }, x: number, context: PanelContext): number {
  const cycle = Math.floor(x);
  return valueAt({ hz: lfo.hz, shape: lfo.values.shape, amplitude: lfo.values.depth, start: 0 }, { phase: x - cycle, cycle: cycle & 65535 }, context.room ?? 0, lfoIndex(lfo.id));
}

/**
 * Where each connection of a module starts in a new slot: its place's LFO, dimension n's X (Y for a
 * second connection), so with nothing changed a module in dimension II reads LFO 2 X.
 */
function lfoPlacement(manifest: ModuleManifest, dimension: number): ParamValues {
  const out: Record<string, string> = {};
  for (const param of lfoInputs(manifest)) {
    const own = ownInput(param.default as LfoId, dimension);
    if (own !== param.default) out[param.key] = own;
  }
  return out;
}

/** A module's LFO connections' inputs (`lfoConnection`). */
const lfoInputs = (manifest: ModuleManifest): EnumParam[] => manifest.groups.flatMap((group) => group.params
  .filter((param): param is EnumParam => param.type === 'enum' && param.key.endsWith('Input') && (LFO_IDS as readonly string[]).includes(param.default)));

/** Where the Output section's Dry/wet starts on a World: half wet (audio effects standard §3). */
const WORLD_MIX = 50;

/**
 * What a slot of this module stores when it lands on a body (audio effects standard §3), keyed on
 * the Output section's Dry/wet, and the LFO each of its connections reads there: dimension n's
 * (`dimension` 1 … 3, the slot's dimension of its body). A Moon is a parallel return, so the effect starts fully wet there.
 * A World is an insert: an effect whose Dry/wet rests at 0 % (its bypass) starts at 50 %, so it is
 * heard as soon as it is added. A Star keeps the manifest's default. Empty when the module has no
 * Dry/wet, or when its default already reads that value (a rack stores only what differs).
 */
export function placementParams(manifest: ModuleManifest, body: 'world' | 'moon' | 'star', dimension = 1): ParamValues {
  const lfos = lfoPlacement(manifest, dimension);
  const mix = manifest.groups.find((group) => group.id === OUTPUT_GROUP_ID)?.params.find((param) => param.key === 'mix');
  if (!isNumberParam(mix)) return lfos;
  if (body === 'moon') return mix.default !== mix.max ? { ...lfos, mix: mix.max } : lfos;
  if (body === 'world') return mix.default === mix.min ? { ...lfos, mix: WORLD_MIX } : lfos;
  return lfos;
}

/**
 * A loaded preset's values in the place a new slot lands. A Moon is a parallel return: its effect is
 * fully wet whatever the preset says. Elsewhere the preset's own Dry/wet wins over the starting one.
 * The LFOs a module reads are the Orbiter's wiring, not the patch's: the place's, whatever the preset
 * read where it was saved.
 */
export function placedParams(manifest: ModuleManifest, body: 'world' | 'moon' | 'star', params: ParamValues, dimension = 1): ParamValues {
  const placement = placementParams(manifest, body, dimension);
  const inputs = new Set(lfoInputs(manifest).map((param) => param.key));
  const own = Object.fromEntries(Object.entries(params).filter(([key]) => !inputs.has(key)));
  // `own` holds no input, so the placement's LFOs stand.
  if (body !== 'moon') return { ...placement, ...own };
  if (!isNumberParam(manifest.groups.find((group) => group.id === OUTPUT_GROUP_ID)?.params.find((param) => param.key === 'mix'))) return { ...own, ...placement };
  // Sparse: without a stored value it reads the manifest's default, which the placement raises to the top where it is lower.
  const { mix: _preset, ...rest } = own;
  return { ...rest, ...placement };
}

/**
 * A preset loaded onto a slot already in the rack: its values, with each LFO input the slot's (what it
 * reads now, else its dimension's own, as when it was added). The LFO wiring is the Orbiter's, never
 * the patch's; everything else is the preset's, Dry/wet included.
 */
export function slotLfoInputs(manifest: ModuleManifest, params: ParamValues, slotParams: ParamValues, dimension = 1): ParamValues {
  const placement = lfoPlacement(manifest, dimension);
  const out: Record<string, ParamValue> = { ...params };
  for (const param of lfoInputs(manifest)) {
    const kept = slotParams[param.key] ?? placement[param.key];
    if (kept === undefined || kept === param.default) delete out[param.key];
    else out[param.key] = kept;
  }
  return out;
}

/** The Moon's side of the placement rule. */
export function moonParams(manifest: ModuleManifest): ParamValues {
  return placementParams(manifest, 'moon');
}
