/**
 * @file src/light/lightCapabilities.ts
 * @description Light out as capabilities: the light settings dialog and the assistant change the
 * studio light through the same named, validated actions. They speak in light terms only (a level
 * from 0 to 1, a colour temperature or a hue), never in what a lamp or a protocol takes, so the
 * light underneath can change without changing them.
 *
 * ONE registry for the page, as light out is one per page. The dialog calls it as it is; an
 * assistant gets it through `undoableLight`, which records each of its changes so one undo puts the
 * request's changes back. The light is the person's, kept in their account: these are their own
 * settings (risk `own`), saved a moment after they rest (`lightSettings.ts`).
 */

import { createCapabilityRegistry, type CapabilityDescriptor, type InvokeMeta, type JsonSchema } from 'plantasia.space-orchidea/capabilities';
import type { AssistantRegistry, ReverseResult, UndoGroups } from 'plantasia.space-orchidea/assistant';
import { voiceRegistry } from '../voice/VoiceRegistry';
import { isLightOutOn } from './lightOutGate';
import { getLightControl, holdLight, identifyLight } from './lightControl';
import {
  COLOUR_FROM,
  COLOUR_MODES,
  DMX_LAYOUTS,
  DMX_PROTOCOLS,
  LAYER_NAMES,
  LEVEL_FROM,
  LIGHT_NAME_MAX,
  LIGHT_RANGES,
  LIGHT_TAKES,
  canOwnLook,
  changeLightSettings,
  coerceLightOutput,
  lightName,
  getLightSettings,
  lookFor,
  orbiterIdOf,
  type ColourFrom,
  type ColourMode,
  type LayerName,
  type LevelFrom,
  type LightLayer,
  type LightOutput,
  type LightSettings,
  type LightTakes,
} from './lightSettings';

/** What the light actions read from the page. Swapped in tests. */
export interface LightHost {
  /** Whether light out runs on this page (the desktop app, switched on, allowed). */
  isOn: () => boolean;
  /** The Orbiter being played, when it can carry a look of its own; null otherwise. */
  orbiterId: () => string | null;
  /** The outputs the desktop app drives (`bluetooth`, `dmx`). */
  outputs: () => readonly string[];
}

const pageHost: LightHost = {
  isOn: isLightOutOn,
  outputs: () => getLightControl().outputs,
  orbiterId: () => {
    const id = orbiterIdOf(voiceRegistry.getActive());
    return canOwnLook(id) ? id : null;
  },
};

const OFF_REASON =
  'Light out is not running here. It runs only in the Plantasia Space desktop app, for someone who switched on the studio light in their account settings.';

const range = (key: string): { minimum: number; maximum: number } => {
  const [minimum, maximum] = LIGHT_RANGES[key];
  return { minimum, maximum };
};

export interface LayerArgs {
  layer: LayerName;
  on?: boolean;
  colourFrom?: ColourFrom;
  colourMode?: ColourMode;
  kelvin?: number;
  gm?: number;
  hue?: number;
  saturation?: number;
  levelFrom?: LevelFrom;
  amount?: number;
  areaX?: number;
  areaY?: number;
  areaSize?: number;
}

export interface LookArgs {
  ownLook?: boolean;
  useEverywhere?: boolean;
  mix?: number;
}

export interface LightArgs {
  id?: string;
  on?: boolean;
  intensity?: number;
  takes?: LightTakes;
  output?: Record<string, unknown>;
  /** The light's name; an empty one takes the name away. */
  name?: string;
}

/** As many lights as the account keeps. */
export const MAX_LIGHTS = 8;

const LAYER_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['layer'],
  properties: {
    layer: { type: 'string', enum: [...LAYER_NAMES] },
    on: { type: 'boolean' },
    colourFrom: { type: 'string', enum: [...COLOUR_FROM] },
    colourMode: { type: 'string', enum: [...COLOUR_MODES] },
    kelvin: { type: 'number', ...range('kelvin') },
    gm: { type: 'number', ...range('gm') },
    hue: { type: 'number', ...range('hue') },
    saturation: { type: 'number', ...range('saturation') },
    levelFrom: { type: 'string', enum: [...LEVEL_FROM] },
    amount: { type: 'number', ...range('amount') },
    areaX: { type: 'number', ...range('x') },
    areaY: { type: 'number', ...range('y') },
    areaSize: { type: 'number', ...range('size') },
  },
};

const LOOK_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    ownLook: { type: 'boolean' },
    useEverywhere: { type: 'boolean', const: true },
    mix: { type: 'number', minimum: 0, maximum: 1 },
  },
};

const OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['kind'],
  properties: {
    kind: { type: 'string', enum: ['bluetooth', 'dmx'] },
    protocol: { type: 'string', enum: [...DMX_PROTOCOLS] },
    universe: { type: 'integer', minimum: 0, maximum: 63999 },
    address: { type: 'integer', minimum: 1, maximum: 512 },
    layout: { type: 'string', enum: [...DMX_LAYOUTS] },
    target: { type: 'string', maxLength: 15 },
    warmK: { type: 'number', minimum: 1000, maximum: 20000 },
    coolK: { type: 'number', minimum: 1000, maximum: 20000 },
  },
};

const LIGHT_FIELDS: Record<string, JsonSchema> = {
  on: { type: 'boolean' },
  intensity: { type: 'number', minimum: 0, maximum: 1 },
  takes: { type: 'string', enum: [...LIGHT_TAKES] },
  output: OUTPUT_SCHEMA,
  name: { type: 'string', maxLength: LIGHT_NAME_MAX },
};
const ID: JsonSchema = { type: 'string', minLength: 1, maxLength: 64 };

const LIGHT_SCHEMA: JsonSchema = { type: 'object', properties: { id: ID, ...LIGHT_FIELDS } };
const ADD_SCHEMA: JsonSchema = { type: 'object', properties: LIGHT_FIELDS };
const ONE_LIGHT_SCHEMA: JsonSchema = { type: 'object', properties: { id: ID } };
const HOLD_SCHEMA: JsonSchema = { type: 'object', required: ['hold'], properties: { id: ID, hold: { type: 'boolean' } } };

const has = (value: unknown): boolean => value !== undefined;
const ok = { ok: true } as const;
const refuse = (reason: string) => ({ ok: false, reason });
const nothing = { ok: true, willMutate: false } as const;

/** Whether a call says anything to change: an argument besides those that only say where. */
const saysChange = (args: object, where: readonly string[] = []): boolean =>
  Object.entries(args).some(([key, value]) => !where.includes(key) && value !== undefined);

/** The colour mode a layer change asks for: said outright, or read from the numbers it sets. */
function modeOf(args: LayerArgs): ColourMode | undefined {
  if (args.colourMode) return args.colourMode;
  if (has(args.kelvin) || has(args.gm)) return 'cct';
  if (has(args.hue) || has(args.saturation)) return 'hsi';
  return undefined;
}

/** The level source a layer ends with, after this change. */
const levelFromAfter = (layer: LightLayer, args: LayerArgs): LevelFrom => args.levelFrom ?? layer.level.from;

function applyLayer(layer: LightLayer, args: LayerArgs): void {
  const mode = modeOf(args);
  if (has(args.on)) layer.on = args.on as boolean;
  // A colour picked by number is a picked colour, unless the change said where it comes from.
  if (args.colourFrom) layer.colour.from = args.colourFrom;
  else if (has(args.kelvin) || has(args.gm) || has(args.hue) || has(args.saturation)) layer.colour.from = 'picked';
  if (mode) layer.colour.mode = mode;
  if (has(args.kelvin)) layer.colour.kelvin = args.kelvin as number;
  if (has(args.gm)) layer.colour.gm = args.gm as number;
  if (has(args.hue)) layer.colour.hue = args.hue as number;
  if (has(args.saturation)) layer.colour.saturation = args.saturation as number;
  if (args.levelFrom) {
    layer.level.from = args.levelFrom;
    // A level that is set runs to full; a multiplier may pass it.
    if (args.levelFrom === 'set') layer.level.amount = Math.min(1, layer.level.amount);
  }
  if (has(args.amount)) layer.level.amount = args.amount as number;
  if (has(args.areaX)) layer.area.x = args.areaX as number;
  if (has(args.areaY)) layer.area.y = args.areaY as number;
  if (has(args.areaSize)) layer.area.size = args.areaSize as number;
}

const label = (en: string, es: string) => ({ en, es });

/** Why an output can't be used here, or null: it must read whole, and the desktop app must drive its kind. */
function outputProblem(raw: Record<string, unknown> | undefined, outputs: readonly string[]): string | null {
  if (raw === undefined) return null;
  const output = coerceLightOutput(raw);
  if (!output) return 'That output does not read: a DMX light needs a protocol, a layout, a universe and start address in range, an IPv4 target (or none), and a warm end below its cool end.';
  if (!outputs.includes(output.kind)) return `This desktop app has no ${output.kind === 'dmx' ? 'DMX' : 'Bluetooth'} output: update it to drive this light.`;
  if (output.kind === 'dmx' && output.target && !isLocalAddress(output.target))
    return `${output.target} is not on the local network: a DMX light's target is an address in the room (10.x, 172.16–31.x, 192.168.x, 169.254.x, 127.x, 239.255.x), or none.`;
  return null;
}

/** The addresses the desktop app sends DMX to: this side of the router. The same list as its own. */
function isLocalAddress(address: string): boolean {
  const [a, b] = address.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 239 && b === 255) || address === '255.255.255.255';
}

/** Why a light can't be flashed or held here, or null: this page does not drive it. */
function undriven(id: string): string | null {
  const status = getLightControl().status[id];
  if (status === 'unsupported') return 'This desktop app has no output for that light: it is not driven here.';
  if (status === 'second-lamp') return 'Another light already drives the Bluetooth lamp: this one is not driven.';
  return null;
}

/** The light an id names, or the first light without one. */
const lightOf = (settings: LightSettings, id: string | undefined) =>
  id === undefined ? settings.lights[0] : settings.lights.find((light) => light.id === id);
const noLight = (id: string | undefined) => refuse(id === undefined ? 'There is no light.' : `There is no light "${id}". light.state lists them.`);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Descriptor = CapabilityDescriptor<Record<string, unknown>, any>;

export function lightCapabilities(host: LightHost = pageHost): Descriptor[] {
  const write = { kind: 'mutation', risk: 'own', reversible: true, reactivity: 'live', available: () => host.isOn() } as const;
  /** The look changes go to: the Orbiter's own when it has one, else the person's default. */
  const lookOwner = (draft: LightSettings) => {
    const id = host.orbiterId();
    return (id && draft.looks[id]) || draft;
  };

  return [
    {
      name: 'light.state',
      kind: 'query',
      label: label('Read the studio light', 'Leyó la luz de estudio'),
      description:
        'The studio light: a real lamp in the person\'s room that follows the Orbiter they play (light out, in the desktop app). Read it before answering about the light or the lamp, or before changing it. `running` says whether light out runs on this page (and `reason` when not). `ownLook` says whether the Orbiter being played has a look of its own, or uses the person\'s default. The look has two layers, cabin and window, each with where its colour comes from (picked, screen, star), a picked colour as a temperature (kelvin, with gm for green-magenta) or a hue (hue, saturation), where its level comes from (set, closeness, screen, audio) and its amount; `mix` is how much of the window sits over the cabin. `lights` are the studio lights: which layer each takes (mix, cabin, window), its output (the Bluetooth lamp or a DMX light) and, while light out runs, its `status` (ready, connecting, not-found, blocked when this Mac may not reach the network, unsupported when this desktop app has no such output, second-lamp when another light already drives the lamp) and whether it is `held`. `outputs` are the kinds of light this desktop app drives.',
      inputSchema: { type: 'object', properties: {} },
      execute: () => {
        const settings = getLightSettings();
        const orbiterId = host.orbiterId();
        const running = host.isOn();
        const look = lookFor(settings, orbiterId);
        return {
          running,
          ...(running ? {} : { reason: OFF_REASON }),
          orbiterPlaying: Boolean(orbiterId),
          ownLook: Boolean(orbiterId && settings.looks[orbiterId]),
          look: { mix: look.mix, layers: structuredClone(look.layers) },
          lights: settings.lights.map((light) => ({
            ...structuredClone(light),
            ...(running ? { status: getLightControl().status[light.id] ?? 'idle', held: getLightControl().held.includes(light.id) } : {}),
          })),
          ...(running ? { outputs: [...host.outputs()] } : {}),
        };
      },
    },
    {
      ...write,
      name: 'light.setLook',
      label: label('Changed the light look', 'Cambió el aspecto de la luz'),
      description:
        'Change the studio light\'s look. `ownLook: true` gives the Orbiter being played a look of its own, starting as a copy of the default; `false` takes it away, so it follows the default again. `useEverywhere: true` makes this Orbiter\'s own look the default for every Orbiter without one. `mix` (0 to 1) is how much of the window layer sits over the cabin layer, in the look in use: change it only when the person asks how the two layers blend. Give only what changes.',
      inputSchema: LOOK_SCHEMA,
      precheck: (args: LookArgs) => {
        if (!saysChange(args)) return nothing;
        const id = host.orbiterId();
        if ((has(args.ownLook) || args.useEverywhere) && !id) return refuse('No Orbiter is playing that can have a look of its own.');
        if (args.useEverywhere && args.ownLook === false) return refuse('A look taken away cannot also be used everywhere.');
        if (args.ownLook === false && has(args.mix)) return refuse('Taking the look away and changing its mix are two calls: the mix would land on the default.');
        if (args.useEverywhere && !args.ownLook && !(id && getLightSettings().looks[id]))
          return refuse('This Orbiter has no look of its own to use everywhere.');
        return ok;
      },
      execute: (args: LookArgs) => {
        if (!saysChange(args)) return { ok: true };
        const id = host.orbiterId();
        changeLightSettings((draft) => {
          if (id && args.ownLook === false) delete draft.looks[id];
          if (id && args.ownLook && !draft.looks[id]) draft.looks[id] = { mix: draft.mix, layers: structuredClone(draft.layers) };
          if (has(args.mix)) lookOwner(draft).mix = args.mix as number;
          if (id && args.useEverywhere && draft.looks[id]) {
            draft.mix = draft.looks[id].mix;
            draft.layers = structuredClone(draft.looks[id].layers);
          }
        });
        return { ok: true };
      },
    },
    {
      ...write,
      name: 'light.setLayer',
      label: label('Changed a light layer', 'Cambió una capa de la luz'),
      description:
        'Change one layer (cabin or window) of the look in use: the Orbiter\'s own when it has one, else the default. `on` switches the layer; a layer off gives no light. Colour: `colourFrom` picked (the colour set here), screen (an area of the picture) or star (the star of the scene); a picked colour is a temperature (`kelvin`, warm is low; `gm` green-magenta) or a hue (`hue` 0 to 360, `saturation` 0 to 100). Setting kelvin or hue picks that colour. Level: `levelFrom` set (`amount` is the level, 0 to 1), closeness (the camera), screen (the area\'s brightness) or audio (the Orbiter\'s sound); for those `amount` multiplies, 0 to 2. `areaX`, `areaY` (0 to 1 from top left) and `areaSize` place the screen area. Give only what changes, and change only what the person asked for: making a layer warmer or follow the sound needs no change to the mix.',
      inputSchema: LAYER_SCHEMA,
      precheck: (args: LayerArgs) => {
        const mode = modeOf(args);
        if (args.colourMode && ((args.colourMode === 'hsi' && (has(args.kelvin) || has(args.gm))) || (args.colourMode === 'cct' && (has(args.hue) || has(args.saturation)))))
          return refuse('A colour is a temperature (kelvin, gm) or a hue (hue, saturation), not both.');
        if (!args.colourMode && mode && (has(args.kelvin) || has(args.gm)) && (has(args.hue) || has(args.saturation)))
          return refuse('A colour is a temperature (kelvin, gm) or a hue (hue, saturation), not both.');
        const picksNumber = has(args.kelvin) || has(args.gm) || has(args.hue) || has(args.saturation);
        if (args.colourFrom && args.colourFrom !== 'picked' && picksNumber)
          return refuse(`A colour from the ${args.colourFrom} is not picked: leave out kelvin, gm, hue and saturation.`);
        const layer = lookFor(getLightSettings(), host.orbiterId()).layers[args.layer];
        if (has(args.amount) && levelFromAfter(layer, args) === 'set' && (args.amount as number) > 1)
          return refuse('A level that is set runs from 0 to 1; only a level that follows an input may go to 2.');
        return saysChange(args, ['layer']) ? ok : nothing;
      },
      execute: (args: LayerArgs) => {
        if (!saysChange(args, ['layer'])) return { ok: true };
        changeLightSettings((draft) => applyLayer(lookOwner(draft).layers[args.layer], args));
        return { ok: true };
      },
    },
    {
      ...write,
      name: 'light.setLight',
      label: label('Changed a studio light', 'Cambió una luz de estudio'),
      description:
        'Change a studio light: `on`, its `intensity` (0 to 1, over what it takes), which layer it `takes` (mix, cabin or window) and its `output`: `{ kind: "bluetooth" }` (the lamp), or `{ kind: "dmx", protocol, universe, address, layout }` for a DMX light on the local network (`protocol` sacn or artnet; `universe` from 1 for sACN, from 0 for Art-Net; `address` its first channel, 1 to 512; `layout` dimmer, rgb, dimmer-rgb, rgbw or dimmer-cct, with `warmK` and `coolK` for dimmer-cct; `target` an IPv4 address, or none for sACN multicast or Art-Net broadcast). An output replaces the whole output. `name` is what the person calls the light ("Left PAR"); an empty name takes it away. `id` names the light (from light.state); without it, the first light. Give only what changes.',
      inputSchema: LIGHT_SCHEMA,
      precheck: (args: LightArgs) => {
        if (!lightOf(getLightSettings(), args.id)) return noLight(args.id);
        const problem = outputProblem(args.output, host.outputs());
        if (problem) return refuse(problem);
        return saysChange(args, ['id']) ? ok : nothing;
      },
      execute: (args: LightArgs) => {
        if (!saysChange(args, ['id'])) return { ok: true };
        changeLightSettings((draft) => {
          const light = has(args.id) ? draft.lights.find((entry) => entry.id === args.id) : draft.lights[0];
          if (!light) return;
          if (has(args.on)) light.on = args.on as boolean;
          if (has(args.intensity)) light.intensity = args.intensity as number;
          if (args.takes) light.takes = args.takes;
          if (args.output) light.output = coerceLightOutput(args.output) as LightOutput;
          if (has(args.name)) {
            const name = lightName(args.name);
            if (name) light.name = name;
            else delete light.name;
          }
        });
        return { ok: true };
      },
    },
    {
      ...write,
      name: 'light.addLight',
      label: label('Added a studio light', 'Añadió una luz de estudio'),
      description:
        `Add a studio light, up to ${MAX_LIGHTS}: its \`output\` (as in light.setLight; without one, the Bluetooth lamp), which layer it \`takes\`, \`intensity\`, \`on\` and a \`name\`. Several lights may take the same layer. Answers the new light's \`id\`.`,
      inputSchema: ADD_SCHEMA,
      precheck: (args: Omit<LightArgs, 'id'>) => {
        if (getLightSettings().lights.length >= MAX_LIGHTS) return refuse(`There are already ${MAX_LIGHTS} lights, as many as there can be.`);
        const problem = outputProblem(args.output ?? { kind: 'bluetooth' }, host.outputs());
        return problem ? refuse(problem) : ok;
      },
      execute: (args: Omit<LightArgs, 'id'>) => {
        const taken = new Set(getLightSettings().lights.map((light) => light.id));
        let n = taken.size + 1;
        while (taken.has(`light-${n}`)) n += 1;
        const id = `light-${n}`;
        changeLightSettings((draft) => {
          draft.lights.push({
            id,
            takes: args.takes ?? 'mix',
            intensity: args.intensity ?? 1,
            on: args.on ?? true,
            output: coerceLightOutput(args.output ?? { kind: 'bluetooth' }) as LightOutput,
            ...(lightName(args.name) ? { name: lightName(args.name) as string } : {}),
          });
        });
        return { ok: true, id };
      },
    },
    {
      ...write,
      name: 'light.removeLight',
      label: label('Removed a studio light', 'Quitó una luz de estudio'),
      description: 'Remove a studio light (`id` from light.state). What it lit goes dark. The last light stays: switch it off instead.',
      inputSchema: { ...ONE_LIGHT_SCHEMA, required: ['id'] },
      precheck: (args: { id: string }) => {
        const { lights } = getLightSettings();
        if (!lightOf(getLightSettings(), args.id)) return noLight(args.id);
        return lights.length > 1 ? ok : refuse('This is the last light: switch it off instead.');
      },
      execute: (args: { id: string }) => {
        changeLightSettings((draft) => {
          draft.lights = draft.lights.filter((light) => light.id !== args.id);
        });
        return { ok: true };
      },
    },
    {
      ...write,
      reversible: false,
      name: 'light.identify',
      label: label('Flashed a studio light', 'Hizo parpadear una luz de estudio'),
      description: 'Flash a studio light for a few seconds, bright and dim, so the person can find which one it is in the room; then it follows again. `id` names it; without it, the first light. Changes no setting.',
      inputSchema: ONE_LIGHT_SCHEMA,
      precheck: (args: { id?: string }) => {
        const light = lightOf(getLightSettings(), args.id);
        if (!light) return noLight(args.id);
        const why = undriven(light.id);
        return why ? refuse(why) : ok;
      },
      execute: (args: { id?: string }) => {
        identifyLight((lightOf(getLightSettings(), args.id) as { id: string }).id);
        return { ok: true };
      },
    },
    {
      ...write,
      reversible: false,
      name: 'light.hold',
      label: label('Held a studio light', 'Fijó una luz de estudio'),
      description: '`hold: true` freezes a studio light where it is: it stops following until `hold: false` lets it follow again. Lasts while this page runs light out; changes no setting. `id` names it; without it, the first light.',
      inputSchema: HOLD_SCHEMA,
      precheck: (args: { id?: string; hold: boolean }) => {
        const light = lightOf(getLightSettings(), args.id);
        if (!light) return noLight(args.id);
        const why = args.hold ? undriven(light.id) : null;
        return why ? refuse(why) : ok;
      },
      execute: (args: { id?: string; hold: boolean }) => {
        holdLight((lightOf(getLightSettings(), args.id) as { id: string }).id, args.hold);
        return { ok: true };
      },
    },
  ];
}

/** The page's light actions: the dialog's and, through `undoableLight`, an assistant's. */
export const lightRegistry = createCapabilityRegistry().registerAll(lightCapabilities());

/** What `undoableLight` names the reverse it records. */
export const LIGHT_RESTORE = 'light.restore';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The parts of the settings a change can touch on its own: each is put back, or found changed, alone. */
type Part = { read: (s: LightSettings) => unknown; write: (draft: LightSettings, value: unknown) => void };

function partsOf(a: LightSettings, b: LightSettings): Part[] {
  const look = (id: string): Part => ({
    read: (s) => s.looks[id],
    write: (draft, value) => {
      if (value === undefined) delete draft.looks[id];
      else draft.looks[id] = value as LightSettings['looks'][string];
    },
  });
  return [
    { read: (s) => s.mix, write: (draft, value) => { draft.mix = value as number; } },
    ...LAYER_NAMES.map((name): Part => ({ read: (s) => s.layers[name], write: (draft, value) => { draft.layers[name] = value as LightLayer; } })),
    { read: (s) => s.lights, write: (draft, value) => { draft.lights = value as LightSettings['lights']; } },
    ...[...new Set([...Object.keys(a.looks), ...Object.keys(b.looks)])].map(look),
  ];
}

/**
 * The light actions as an assistant gets them: each change it makes is recorded with what the
 * settings were before, so undoing its request puts them back. A setting changed since (by the
 * dialog, another window) is left as it is.
 */
export function undoableLight(undo: Pick<UndoGroups, 'add' | 'record'>, registry: AssistantRegistry = lightRegistry): AssistantRegistry {
  undo.add({
    [LIGHT_RESTORE]: (args): ReverseResult => {
      const before = args.before as LightSettings;
      const after = args.after as LightSettings;
      const now = getLightSettings();
      // Only what this change touched: a later change elsewhere in the settings does not hold it back.
      const touched = partsOf(before, after).filter((part) => !same(part.read(before), part.read(after)));
      if (touched.some((part) => !same(part.read(now), part.read(after)))) return 'changed';
      changeLightSettings((draft) => touched.forEach((part) => part.write(draft, structuredClone(part.read(before)))));
      return 'undone';
    },
  });
  return {
    list: (opts) => registry.list(opts),
    isAvailable: (name) => registry.isAvailable(name),
    confirmTitle: registry.confirmTitle,
    invoke: async (name: string, args?: Record<string, unknown>, opts?: Partial<InvokeMeta>) => {
      const before = getLightSettings();
      const result = await registry.invoke(name, args, opts);
      const after = getLightSettings();
      if (!same(before, after)) undo.record({ reverse: LIGHT_RESTORE, args: { before, after } });
      return result;
    },
  };
}
