/**
 * @file src/light/lightSettings.ts
 * @description How light out drives the studio lights, as the person set it. One value per person,
 * on their account (`light` in the user settings), because it describes their studio and not an
 * orbiter.
 *
 * The model is a chain: INPUTS (what the ship knows) feed two LAYERS of one shape, the cabin and
 * the window; a MIX says how much of the window sits over the cabin; and each LIGHT says what it
 * takes. A layer is a colour and a level, each with the input it comes from.
 *
 * Read on the path that follows the view, so the getter returns a module-level value. A change
 * takes effect at once and is saved a moment later, once the slider has come to rest.
 */

import { saveUserSettings } from '../api/settingsApi';
import type { VoiceContext } from '../voice/VoiceRegistry';

export const LAYER_NAMES = ['cabin', 'window'] as const;
export const COLOUR_FROM = ['picked', 'screen', 'star'] as const;
export const COLOUR_MODES = ['cct', 'hsi'] as const;
export const LEVEL_FROM = ['set', 'closeness', 'screen', 'audio'] as const;
export const LIGHT_TAKES = ['mix', 'cabin', 'window'] as const;
export const DMX_PROTOCOLS = ['sacn', 'artnet'] as const;
export const DMX_LAYOUTS = ['dimmer', 'rgb', 'dimmer-rgb', 'rgbw', 'dimmer-cct'] as const;

export type LayerName = (typeof LAYER_NAMES)[number];
export type ColourFrom = (typeof COLOUR_FROM)[number];
export type ColourMode = (typeof COLOUR_MODES)[number];
export type LevelFrom = (typeof LEVEL_FROM)[number];
export type LightTakes = (typeof LIGHT_TAKES)[number];
export type DmxProtocol = (typeof DMX_PROTOCOLS)[number];
export type DmxLayout = (typeof DMX_LAYOUTS)[number];

/**
 * Where a light's state goes: the Bluetooth lamp, or a DMX light on the network. `target` is an IPv4
 * address, or absent for the protocol's own default (sACN multicast, Art-Net broadcast). A Dimmer+CCT
 * fixture gives the warm and cool ends of its white.
 */
export type LightOutput =
  | { kind: 'bluetooth' }
  | { kind: 'dmx'; protocol: DmxProtocol; universe: number; address: number; layout: DmxLayout; target?: string; warmK?: number; coolK?: number };

/** Where on the picture a layer looks: centre (0..1 from the top left) and size (share of the shorter side). */
export interface ScreenArea {
  x: number;
  y: number;
  size: number;
}

export interface LightLayer {
  /** A layer switched off gives no light: the light takes the other layer alone, or is dark. */
  on: boolean;
  /** `picked` is the colour set here, as a temperature (`cct`) or a hue (`hsi`). */
  colour: { from: ColourFrom; mode: ColourMode; kelvin: number; gm: number; hue: number; saturation: number };
  /** `amount` is the level itself when it is `set` (0..1), and multiplies the input otherwise (0..2). */
  level: { from: LevelFrom; amount: number };
  area: ScreenArea;
}

export interface LightFixture {
  id: string;
  /** The name the person gave it ("Left PAR"); without one the dialog names it from its output. */
  name?: string;
  takes: LightTakes;
  /** 0..1, over what it takes. */
  intensity: number;
  on: boolean;
  output: LightOutput;
}

/** A look: what the layers say and how they are mixed. */
export interface LightLook {
  /** How much of the window sits over the cabin, 0..1. */
  mix: number;
  layers: Record<LayerName, LightLayer>;
}

/**
 * The settings ARE the person's default look (`mix`, `layers`), used for every Orbiter, plus their
 * lights. `looks` holds the Orbiters that carry a look of their own, by Orbiter id.
 */
export interface LightSettings extends LightLook {
  lights: LightFixture[];
  looks: Record<string, LightLook>;
}

/** The ranges every number is held in; the same ones the account keeps. */
export const LIGHT_RANGES = Object.freeze({
  /** The span a lamp takes as a colour temperature: a picked temperature stays inside it. */
  kelvin: [2300, 10000],
  gm: [-10, 10],
  hue: [0, 360],
  saturation: [0, 100],
  amount: [0, 2],
  x: [0, 1],
  y: [0, 1],
  size: [0.02, 1],
} as Record<string, readonly [number, number]>);

export const DEFAULT_LIGHT_SETTINGS: LightSettings = {
  mix: 0.7,
  layers: {
    cabin: {
      on: true,
      colour: { from: 'picked', mode: 'cct', kelvin: 3200, gm: 0, hue: 30, saturation: 60 },
      level: { from: 'set', amount: 0.4 },
      area: { x: 0.5, y: 0.5, size: 0.3 },
    },
    window: {
      on: true,
      colour: { from: 'screen', mode: 'cct', kelvin: 5600, gm: 0, hue: 200, saturation: 80 },
      level: { from: 'closeness', amount: 1 },
      area: { x: 0.5, y: 0.5, size: 0.3 },
    },
  },
  lights: [{ id: 'main', takes: 'mix', intensity: 1, on: true, output: { kind: 'bluetooth' } }],
  looks: {},
};

type Loose = Record<string, unknown> | null | undefined;

const within = (value: unknown, key: string, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const [min, max] = LIGHT_RANGES[key] ?? [0, 1];
  return Math.min(max, Math.max(min, value));
};

const oneOf = <T extends string>(value: unknown, list: readonly T[], fallback: T): T =>
  (list as readonly unknown[]).includes(value) ? (value as T) : fallback;

function coerceLayer(value: Loose, fallback: LightLayer): LightLayer {
  const colour = value?.colour as Loose;
  const level = value?.level as Loose;
  const area = value?.area as Loose;
  return {
    on: typeof value?.on === 'boolean' ? value.on : fallback.on,
    colour: {
      from: oneOf(colour?.from, COLOUR_FROM, fallback.colour.from),
      mode: oneOf(colour?.mode, COLOUR_MODES, fallback.colour.mode),
      kelvin: within(colour?.kelvin, 'kelvin', fallback.colour.kelvin),
      gm: within(colour?.gm, 'gm', fallback.colour.gm),
      hue: within(colour?.hue, 'hue', fallback.colour.hue),
      saturation: within(colour?.saturation, 'saturation', fallback.colour.saturation),
    },
    level: ((from: LevelFrom) => ({
      from,
      // A level that is set is the level itself: it stops at full. Only a multiplier may pass it.
      amount: Math.min(from === 'set' ? 1 : Infinity, within(level?.amount, 'amount', fallback.level.amount)),
    }))(oneOf(level?.from, LEVEL_FROM, fallback.level.from)),
    area: {
      x: within(area?.x, 'x', fallback.area.x),
      y: within(area?.y, 'y', fallback.area.y),
      size: within(area?.size, 'size', fallback.area.size),
    },
  };
}

const ORBITER_ID = /^[a-f0-9]{24}$/i;
/** The universes each protocol numbers: sACN from 1, Art-Net from 0. */
const DMX_UNIVERSES: Record<DmxProtocol, readonly [number, number]> = { sacn: [1, 63999], artnet: [0, 32767] };
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const isWhole = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

/** A light's output, whole or null. None is the Bluetooth lamp; the same rules as the account's. */
export function coerceLightOutput(value: unknown): LightOutput | null {
  if (value === undefined || value === null) return { kind: 'bluetooth' };
  if (typeof value !== 'object') return null;
  const from = value as Record<string, unknown>;
  if (from.kind === 'bluetooth') return { kind: 'bluetooth' };
  if (from.kind !== 'dmx') return null;
  const protocol = from.protocol as DmxProtocol;
  const layout = from.layout as DmxLayout;
  if (!DMX_PROTOCOLS.includes(protocol) || !DMX_LAYOUTS.includes(layout)) return null;
  const [low, high] = DMX_UNIVERSES[protocol];
  const { universe = low, address = 1 } = from;
  if (!isWhole(universe, low, high) || !isWhole(address, 1, 512)) return null;
  const output: LightOutput = { kind: 'dmx', protocol, universe, address, layout };
  if (typeof from.target === 'string' && from.target.trim()) {
    if (!IPV4.test(from.target.trim())) return null;
    output.target = from.target.trim();
  }
  if (layout === 'dimmer-cct') {
    const warmK = Number.isFinite(from.warmK) ? Math.min(20000, Math.max(1000, from.warmK as number)) : 2700;
    const coolK = Number.isFinite(from.coolK) ? Math.min(20000, Math.max(1000, from.coolK as number)) : 6500;
    if (!(warmK < coolK)) return null;
    Object.assign(output, { warmK, coolK });
  }
  return output;
}

function coerceLook(from: Record<string, unknown>, fallback: LightLook): LightLook {
  const layers = from.layers as Loose;
  return {
    mix: within(from.mix, 'mix', fallback.mix),
    layers: {
      cabin: coerceLayer(layers?.cabin as Loose, fallback.layers.cabin),
      window: coerceLayer(layers?.window as Loose, fallback.layers.window),
    },
  };
}

/** The longest name a light keeps; the same limit the account keeps. */
export const LIGHT_NAME_MAX = 40;

/** A light's name as kept: one line of plain text, cut to length. Empty or not text: none. */
export function lightName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Cut to length, never leaving half a pair of units (most emoji are one pair) or a space at the end.
  return line ? line.slice(0, LIGHT_NAME_MAX).replace(/[\uD800-\uDBFF]$/, '').trimEnd() : null;
}

/** Whatever was stored, as whole settings: a missing or bad part reads as its default. */
export function coerceLightSettings(value: unknown): LightSettings {
  const from = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const lights = (Array.isArray(from.lights) ? from.lights : [])
    .filter((light): light is Record<string, unknown> => Boolean(light) && typeof light === 'object' && typeof light.id === 'string' && light.id.length > 0)
    .flatMap((light): LightFixture[] => {
      // A light whose output can't be read is not driven at all, rather than sent to the wrong place.
      const output = coerceLightOutput(light.output);
      if (!output) return [];
      return [{
        id: light.id as string,
        takes: oneOf(light.takes, LIGHT_TAKES, 'mix'),
        intensity: within(light.intensity, 'intensity', 1),
        on: light.on !== false,
        output,
        ...(lightName(light.name) ? { name: lightName(light.name) as string } : {}),
      }];
    });
  const usual = coerceLook(from, DEFAULT_LIGHT_SETTINGS);
  const looks: Record<string, LightLook> = {};
  for (const [id, look] of Object.entries((from.looks && typeof from.looks === 'object' ? from.looks : {}) as Record<string, unknown>)) {
    // A look with a hole reads as the person's default there.
    if (ORBITER_ID.test(id) && look && typeof look === 'object') looks[id] = coerceLook(look as Record<string, unknown>, usual);
  }
  return {
    ...usual,
    // No list at all is the default lamp; a list whose every light is unreadable is no light, never
    // the Bluetooth lamp in their place.
    lights: Array.isArray(from.lights) && from.lights.length ? lights : DEFAULT_LIGHT_SETTINGS.lights.map((light) => ({ ...light, output: { ...light.output } })),
    looks,
  };
}

/** The Orbiter a voice is playing, or null (a track with none, a voice still loading). */
export const orbiterIdOf = (voice: VoiceContext | null): string | null =>
  (voice?.dataManager as { activeConfigRequest?: { orbiterId?: unknown } | null } | undefined)?.activeConfigRequest?.orbiterId as string | undefined || null;

/** Whether an id can carry a look of its own: an Orbiter the platform holds. */
export const canOwnLook = (orbiterId: string | null | undefined): orbiterId is string =>
  typeof orbiterId === 'string' && ORBITER_ID.test(orbiterId);

/** The look an Orbiter is lit with: its own if it carries one, the person's default otherwise. */
export function lookFor(from: LightSettings, orbiterId: string | null | undefined): LightLook {
  return (orbiterId && from.looks[orbiterId]) || from;
}

/** How long a value rests before it is saved: a slider being dragged is one save, not sixty. */
const SAVE_AFTER_MS = 600;

let settings: LightSettings = coerceLightSettings(null);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * The Orbiters whose own look changed since the account last took a save, and those whose look was
 * removed (the account is told so with `null`). Only these are sent: a look this page did not touch
 * is never written back, so another window's change to it stands.
 */
const dirtyLooks = new Set<string>();
const removedLooks = new Set<string>();
/** As many own looks as the account keeps. Past it, the oldest gives way to a new one. */
export const MAX_LOOKS = 64;
const listeners = new Set<() => void>();

const notify = (): void => listeners.forEach((listener) => listener());

/** The settings in force. O(1). */
export const getLightSettings = (): LightSettings => settings;

/** Shaped for `useSyncExternalStore`. Returns the unsubscribe. */
export function subscribeLightSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Take the account's answer. Never saved back: it is what the account already holds. */
export function applyLightSettings(value: unknown): void {
  dirtyLooks.clear();
  removedLooks.clear();
  settings = coerceLightSettings(value);
  notify();
}

/** Save now what is waiting to be saved (the page is going away, or light out is stopping). */
export function flushLightSettings(): void {
  if (saveTimer === null) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const looks: Record<string, LightLook | null> = {};
  const changed = [...dirtyLooks];
  const removed = [...removedLooks];
  changed.forEach((id) => { if (settings.looks[id]) looks[id] = settings.looks[id]; });
  removed.forEach((id) => { looks[id] = null; });
  dirtyLooks.clear();
  removedLooks.clear();
  void saveUserSettings({ light: { ...settings, looks } }, { keepalive: true }).then((saved) => {
    if (saved) return;
    // The account did not take it: what was to be said is still to be said, with the next save.
    changed.forEach((id) => { if (settings.looks[id]) dirtyLooks.add(id); });
    removed.forEach((id) => { if (!settings.looks[id]) removedLooks.add(id); });
  });
}

/** Forget what is waiting to be saved: somebody else signed in, and it was not theirs. */
export function dropPendingLightSave(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
  dirtyLooks.clear();
  removedLooks.clear();
}

/** Change the settings: the change is given a copy to edit. In force at once, saved when it rests. */
export function changeLightSettings(change: (draft: LightSettings) => void): void {
  const draft = structuredClone(settings);
  change(draft);
  const before = settings;
  settings = coerceLightSettings(draft);
  // The oldest own looks give way past the cap (the newest are last).
  for (const id of Object.keys(settings.looks).slice(0, -MAX_LOOKS)) delete settings.looks[id];
  for (const id of Object.keys(before.looks)) {
    if (settings.looks[id]) continue;
    removedLooks.add(id);
    dirtyLooks.delete(id);
  }
  for (const [id, look] of Object.entries(settings.looks)) {
    removedLooks.delete(id);
    if (!before.looks[id] || JSON.stringify(before.looks[id]) !== JSON.stringify(look)) dirtyLooks.add(id);
  }
  notify();
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushLightSettings, SAVE_AFTER_MS);
}
