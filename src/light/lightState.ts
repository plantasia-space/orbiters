/**
 * @file src/light/lightState.ts
 * @description Light out, the arithmetic: what a studio light should show. Inputs feed two layers
 * of one shape (cabin, window), a mix puts the window over the cabin, and a light takes one of the
 * three. See `lightSettings.ts` for the model.
 *
 * Pure: no subscriptions, no timers, no desktop app. This app speaks in terms of light (on, a
 * brightness from 0 to 1, a colour); which lamp that reaches, and how, is the desktop app's.
 */

import type { CameraFocus } from '../world/cameraFocus';
import { LIGHT_RANGES, type LayerName, type LightFixture, type LightLayer, type LightLook } from './lightSettings';

export type LightColor = { kelvin: number; gm?: number } | { hue: number; saturation: number };

export interface LightState {
  on: boolean;
  /** 0..1 */
  intensity: number;
  color: LightColor;
}

/** A colour on the way to a light: a temperature, or channels 0..1 with the brightest at 1. */
export type Colour = { kelvin: number; gm: number } | Rgb;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** What a layer, the mix, or a point of the fade says: a colour and a level (0..1). */
export interface LightAim {
  colour: Colour;
  intensity: number;
}

/** What the ship knows right now. Null where there is nothing to read. */
export interface LightInputs {
  starK: number | null;
  focus: CameraFocus;
  /** The view's normalised z: 0 farthest, 1 closest. */
  closeness: number | null;
  /** How loud the Orbiter is right now, 0..1 (its output level, held a moment so a beat is seen). */
  audio: number | null;
  /** Per layer, what its area of the picture shows: the colour (null when too dark to say) and how bright. */
  screen: Partial<Record<LayerName, { colour: Rgb | null; level: number } | null>>;
}

export type Blackbody = (temperatureK: number) => Rgb;

/** Every number to tune in the studio, in one place. */
export const LIGHT_OUT = Object.freeze({
  /** The span a light takes as a colour temperature; a star outside it is sent as hue + saturation. */
  cctMinK: LIGHT_RANGES.kelvin[0],
  cctMaxK: LIGHT_RANGES.kelvin[1],
  /** The colour a light is left on when it is let go. */
  noStarK: 5778,
  /** Brightness at the closest view of each body: the star brightest, then the world, then the moon. */
  levelBase: Object.freeze({ star: 1, world: 0.7, moon: 0.4 } as Record<CameraFocus, number>),
  /** The farthest view, as a share of the closest one's brightness. */
  farShare: 0.35,
  minIntensity: 0.05,
  maxIntensity: 1,
  /**
   * The one rhythm of light out, about fifteen a second: how often the picture is looked at AND how
   * often the light is told. One number, because a look the light is never told about is wasted, and
   * a light told twice between looks hears nothing new. Fifteen is past where steps read as motion.
   */
  sendIntervalMs: 66,
  /** The share of the remaining way covered per send: a fade, so a recording does not flicker. */
  easing: 0.25,
  /** Closer than this to the target counts as there. */
  settledIntensity: 0.004,
  settledMired: 1,
  settledChannel: 0.006,
  settledGm: 0.5,
  /** The share of a sound's level still held one look later: a beat rises at once and falls over a few. */
  audioRelease: 0.75,
  /** A picture darker than this has no colour worth following: the last one stays. */
  darkScreen: 0.03,
});

/** What is sent when light out lets go of the light. */
export const LIGHT_RELEASED: LightState = Object.freeze({
  on: false,
  intensity: 0,
  color: Object.freeze({ kelvin: LIGHT_OUT.noStarK }),
});

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

const isKelvin = (colour: Colour): colour is { kelvin: number; gm: number } => 'kelvin' in colour;

/** Hue 0..360 and saturation 0..1 as channels with the brightest at 1. */
export function hueToRgb(hue: number, saturation: number): Rgb {
  const h = (((hue % 360) + 360) % 360) / 60;
  const s = clamp(saturation, 0, 1);
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  return { r: 1 - s * (1 - r), g: 1 - s * (1 - g), b: 1 - s * (1 - b) };
}

/** Channels as a light's hue (0..360) and saturation (0..100). */
export function rgbToHue({ r, g, b }: Rgb): { hue: number; saturation: number } {
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  let hue = 0;
  if (span > 0) {
    if (max === r) hue = ((g - b) / span) % 6;
    else if (max === g) hue = (b - r) / span + 2;
    else hue = (r - g) / span + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { hue: Math.round(hue) % 360, saturation: Math.round(max > 0 ? (span / max) * 100 : 0) };
}

/**
 * What an area of the picture says: its colour with the brightest channel at 1 (null when the area
 * is too dark to have one) and its brightness as the eye weighs it.
 */
export function screenInput(mean: Rgb | null): { colour: Rgb | null; level: number } | null {
  if (!mean) return null;
  const max = Math.max(mean.r, mean.g, mean.b);
  return {
    colour: max < LIGHT_OUT.darkScreen ? null : { r: mean.r / max, g: mean.g / max, b: mean.b / max },
    level: clamp(0.2126 * mean.r + 0.7152 * mean.g + 0.0722 * mean.b, 0, 1),
  };
}

/**
 * Brightness for a view: the body's own level, scaled by how close the camera is to it.
 *
 * @param closeness - the view's normalised z (0 = farthest, 1 = closest); unknown reads as halfway.
 */
export function brightnessFor(level: CameraFocus, closeness: number | null | undefined): number {
  const base = LIGHT_OUT.levelBase[level] ?? LIGHT_OUT.levelBase.world;
  const z = typeof closeness === 'number' && Number.isFinite(closeness) ? clamp(closeness, 0, 1) : 0.5;
  const share = LIGHT_OUT.farShare + (1 - LIGHT_OUT.farShare) * z;
  return clamp(base * share, LIGHT_OUT.minIntensity, LIGHT_OUT.maxIntensity);
}


/**
 * What one layer says. A colour input that cannot be read (no orbiter playing, no star, no picture
 * yet) falls back to the colour picked on the layer. A level input that cannot be read is dark,
 * except the view's closeness, which reads as a world seen from halfway.
 */
export function layerAim(layer: LightLayer, name: LayerName, inputs: LightInputs | null): LightAim {
  const { colour, level } = layer;
  const picked: Colour = colour.mode === 'cct'
    ? { kelvin: colour.kelvin, gm: colour.gm }
    : hueToRgb(colour.hue, colour.saturation / 100);
  const screen = inputs?.screen[name] ?? null;
  let said: Colour = picked;
  if (colour.from === 'star' && inputs?.starK) said = { kelvin: inputs.starK, gm: 0 };
  else if (colour.from === 'screen' && screen?.colour) said = screen.colour;

  // Only a level that is SET is the amount itself. An input that cannot be read is dark, never the
  // multiplier alone: that would be the light at full for a moment nobody asked for.
  let intensity = 0;
  if (level.from === 'set') intensity = level.amount;
  else if (level.from === 'closeness') intensity = brightnessFor(inputs?.focus ?? 'world', inputs?.closeness) * level.amount;
  else if (level.from === 'screen') intensity = (screen?.level ?? 0) * level.amount;
  else if (level.from === 'audio') intensity = (inputs?.audio ?? 0) * level.amount;
  return { colour: said, intensity: clamp(intensity, 0, 1) };
}

const mired = (temperatureK: number): number => 1e6 / temperatureK;
const toRgb = (colour: Colour, blackbody: Blackbody): Rgb => (isKelvin(colour) ? blackbody(colour.kelvin) : colour);
const between = (from: number, to: number, share: number): number => from + (to - from) * share;

/** A colour as CSS, at full brightness: what a swatch of it shows. */
export function colourCss(colour: Colour, blackbody: Blackbody): string {
  const { r, g, b } = toRgb(colour, blackbody);
  const channel = (value: number): number => Math.round(clamp(value, 0, 1) * 255);
  return `rgb(${channel(r)}, ${channel(g)}, ${channel(b)})`;
}

/**
 * A point between two aims: `share` 0 is `from`, 1 is `to`. Two temperatures meet in mired (the
 * scale on which equal steps look equal) and stay a temperature; anything else meets as channels.
 */
export function mixAims(from: LightAim, to: LightAim, share: number, blackbody: Blackbody): LightAim {
  const k = clamp(share, 0, 1);
  if (k === 0) return from;
  if (k === 1) return to;
  const intensity = between(from.intensity, to.intensity, k);
  if (isKelvin(from.colour) && isKelvin(to.colour)) {
    return {
      intensity,
      colour: {
        kelvin: 1e6 / between(mired(from.colour.kelvin), mired(to.colour.kelvin), k),
        gm: between(from.colour.gm, to.colour.gm, k),
      },
    };
  }
  const a = toRgb(from.colour, blackbody);
  const b = toRgb(to.colour, blackbody);
  return { intensity, colour: { r: between(a.r, b.r, k), g: between(a.g, b.g, k), b: between(a.b, b.b, k) } };
}

/** What a light is asked to reach: the layer it takes, or the window over the cabin (`inputs` null: nobody is playing). */
export function fixtureAim(look: LightLook, fixture: LightFixture, inputs: LightInputs | null, blackbody: Blackbody): LightAim {
  const { cabin: cabinLayer, window: windowLayer } = look.layers;
  // A layer switched off is dark, and in the mix it gives way: the other layer is the whole light.
  const aim = (layer: LightLayer, name: LayerName): LightAim => {
    const at = layerAim(layer, name, inputs);
    return layer.on ? at : { ...at, intensity: 0 };
  };
  const cabin = (): LightAim => aim(cabinLayer, 'cabin');
  const window = (): LightAim => aim(windowLayer, 'window');
  // Nobody playing: there is nothing outside the window, and the room keeps its cabin light.
  if (fixture.takes === 'cabin' || !inputs) return cabin();
  if (fixture.takes === 'window') return window();
  if (!cabinLayer.on && windowLayer.on) return window();
  if (cabinLayer.on && !windowLayer.on) return cabin();
  return mixAims(cabin(), window(), look.mix, blackbody);
}

/**
 * One step of the fade from where the light is to where it should be. `settled` says the target is
 * reached, exactly. With nowhere to fade from, the first step is the target itself.
 */
export function stepToward(current: LightAim | null, target: LightAim, blackbody: Blackbody): LightAim & { settled: boolean } {
  if (!current) return { ...target, settled: true };
  const levelNear = Math.abs(target.intensity - current.intensity) <= LIGHT_OUT.settledIntensity;
  const intensity = between(current.intensity, target.intensity, LIGHT_OUT.easing);
  if (isKelvin(current.colour) && isKelvin(target.colour)) {
    const fromMired = mired(current.colour.kelvin);
    const toMired = mired(target.colour.kelvin);
    const gmNear = Math.abs(target.colour.gm - current.colour.gm) <= LIGHT_OUT.settledGm;
    if (levelNear && gmNear && Math.abs(toMired - fromMired) <= LIGHT_OUT.settledMired) return { ...target, settled: true };
    return {
      intensity,
      colour: {
        kelvin: 1e6 / between(fromMired, toMired, LIGHT_OUT.easing),
        gm: between(current.colour.gm, target.colour.gm, LIGHT_OUT.easing),
      },
      settled: false,
    };
  }
  const a = toRgb(current.colour, blackbody);
  const b = toRgb(target.colour, blackbody);
  const colourNear = Math.max(Math.abs(b.r - a.r), Math.abs(b.g - a.g), Math.abs(b.b - a.b)) <= LIGHT_OUT.settledChannel;
  if (levelNear && colourNear) return { ...target, settled: true };
  return {
    intensity,
    colour: {
      r: between(a.r, b.r, LIGHT_OUT.easing),
      g: between(a.g, b.g, LIGHT_OUT.easing),
      b: between(a.b, b.b, LIGHT_OUT.easing),
    },
    settled: false,
  };
}

/**
 * The state to send to a light for a point of the fade. A temperature inside the span a light takes
 * goes as one; anything else as the hue and saturation of the same colour.
 */
export function lightStateFor(at: LightAim, fixture: Pick<LightFixture, 'intensity' | 'on'>, blackbody: Blackbody): LightState {
  if (!fixture.on) return LIGHT_RELEASED;
  const intensity = Math.round(clamp(at.intensity * fixture.intensity, 0, 1) * 1000) / 1000;
  const { colour } = at;
  if (isKelvin(colour) && colour.kelvin >= LIGHT_OUT.cctMinK && colour.kelvin <= LIGHT_OUT.cctMaxK) {
    const gm = Math.round(colour.gm);
    return { on: true, intensity, color: gm ? { kelvin: Math.round(colour.kelvin), gm } : { kelvin: Math.round(colour.kelvin) } };
  }
  return { on: true, intensity, color: rgbToHue(toRgb(colour, blackbody)) };
}
