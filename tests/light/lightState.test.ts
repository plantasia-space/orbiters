/**
 * Light out, the arithmetic: inputs feed two layers of one shape, a mix puts the window over the
 * cabin, a light takes one of the three, and a fade carries the light there.
 */
import { describe, it, expect } from 'vitest';
import {
  LIGHT_OUT,
  LIGHT_RELEASED,
  brightnessFor,
  fixtureAim,
  hueToRgb,
  layerAim,
  lightStateFor,
  mixAims,
  rgbToHue,
  screenInput,
  stepToward,
  type LightAim,
  type LightInputs,
} from '../../src/light/lightState';
import { coerceLightSettings, DEFAULT_LIGHT_SETTINGS, LIGHT_RANGES, type LightLayer } from '../../src/light/lightSettings';

const blackbody = () => ({ r: 0.6, g: 0.7, b: 1 });
const inputs = (over: Partial<LightInputs> = {}): LightInputs => ({ starK: 4000, focus: 'world', closeness: 1, audio: null, screen: {}, ...over });
const layer = (over: { colour?: Partial<LightLayer['colour']>; level?: Partial<LightLayer['level']> } = {}): LightLayer => ({
  on: true,
  colour: { ...DEFAULT_LIGHT_SETTINGS.layers.cabin.colour, ...over.colour },
  level: { ...DEFAULT_LIGHT_SETTINGS.layers.cabin.level, ...over.level },
  area: { x: 0.5, y: 0.5, size: 0.3 },
});

describe('a layer', () => {
  it('says the colour picked on it, as a temperature or as a hue', () => {
    expect(layerAim(layer({ colour: { mode: 'cct', kelvin: 3200, gm: 2 } }), 'cabin', inputs()).colour).toEqual({ kelvin: 3200, gm: 2 });
    expect(layerAim(layer({ colour: { mode: 'hsi', hue: 0, saturation: 100 } }), 'cabin', inputs()).colour).toEqual({ r: 1, g: 0, b: 0 });
  });

  it('follows the star, and the picture, when asked to', () => {
    expect(layerAim(layer({ colour: { from: 'star' } }), 'cabin', inputs()).colour).toEqual({ kelvin: 4000, gm: 0 });
    const seen = { colour: { r: 0.2, g: 1, b: 0.4 }, level: 0.5 };
    expect(layerAim(layer({ colour: { from: 'screen' } }), 'window', inputs({ screen: { window: seen } })).colour).toEqual(seen.colour);
  });

  it('falls back to its picked colour when the input has nothing to say', () => {
    const picked = { kelvin: 3200, gm: 0 };
    expect(layerAim(layer({ colour: { from: 'star' } }), 'cabin', inputs({ starK: null })).colour).toEqual(picked);
    expect(layerAim(layer({ colour: { from: 'screen' } }), 'cabin', inputs()).colour).toEqual(picked);
    expect(layerAim(layer({ colour: { from: 'screen' } }), 'cabin', null).colour).toEqual(picked);
  });

  it('takes its level as set, or multiplies what the input says', () => {
    expect(layerAim(layer({ level: { from: 'set', amount: 0.4 } }), 'cabin', inputs()).intensity).toBe(0.4);
    expect(layerAim(layer({ level: { from: 'closeness', amount: 0.5 } }), 'cabin', inputs()).intensity).toBeCloseTo(brightnessFor('world', 1) * 0.5);
    const seen = { colour: null, level: 0.3 };
    expect(layerAim(layer({ level: { from: 'screen', amount: 2 } }), 'window', inputs({ screen: { window: seen } })).intensity).toBeCloseTo(0.6);
    expect(layerAim(layer({ level: { from: 'audio', amount: 1.5 } }), 'cabin', inputs({ audio: 0.4 })).intensity).toBeCloseTo(0.6);
    // An input with nothing to read is dark, never the multiplier alone: no flash at full.
    expect(layerAim(layer({ level: { from: 'audio', amount: 1.5 } }), 'cabin', inputs()).intensity).toBe(0);
    expect(layerAim(layer({ level: { from: 'audio', amount: 1.5 } }), 'cabin', null).intensity).toBe(0);
    expect(layerAim(layer({ level: { from: 'screen', amount: 2 } }), 'cabin', inputs()).intensity).toBe(0);
    // With nobody playing, closeness reads as a world seen from halfway.
    expect(layerAim(layer({ level: { from: 'closeness', amount: 1 } }), 'cabin', null).intensity).toBeCloseTo(brightnessFor('world', null));
    // Never past full, however far it is multiplied.
    expect(layerAim(layer({ level: { from: 'closeness', amount: 2 } }), 'cabin', inputs({ focus: 'star' })).intensity).toBe(1);
  });
});

describe('the picture as an input', () => {
  it('says a colour with its brightest channel at 1, and how bright it is', () => {
    const said = screenInput({ r: 0.1, g: 0.2, b: 0.4 });
    expect(said?.colour).toEqual({ r: 0.25, g: 0.5, b: 1 });
    expect(said?.level).toBeCloseTo(0.2126 * 0.1 + 0.7152 * 0.2 + 0.0722 * 0.4);
  });

  it('has no colour to say when it is dark', () => {
    expect(screenInput({ r: 0.01, g: 0.01, b: 0.02 })?.colour).toBeNull();
    expect(screenInput(null)).toBeNull();
  });
});

describe('the mix', () => {
  const warm: LightAim = { colour: { kelvin: 2500, gm: 0 }, intensity: 0.2 };
  const cold: LightAim = { colour: { kelvin: 10000, gm: 0 }, intensity: 1 };

  it('is one end at 0 and the other at 1', () => {
    expect(mixAims(warm, cold, 0, blackbody)).toBe(warm);
    expect(mixAims(warm, cold, 1, blackbody)).toBe(cold);
  });

  it('meets two temperatures in mired, and stays a temperature', () => {
    const half = mixAims(warm, cold, 0.5, blackbody);
    expect(half.intensity).toBeCloseTo(0.6);
    expect(half.colour).toEqual({ kelvin: 4000, gm: 0 });
  });

  it('meets a temperature and a hue as channels', () => {
    const half = mixAims(warm, { colour: { r: 1, g: 0, b: 0 }, intensity: 1 }, 0.5, blackbody);
    expect(half.colour).toEqual({ r: 0.8, g: 0.35, b: 0.5 });
  });

  it('gives a light the layer it takes, and the cabin alone when nobody is playing', () => {
    const settings = coerceLightSettings({ mix: 1, layers: { window: { colour: { from: 'star' } } } });
    const fixture = settings.lights[0];
    expect(fixtureAim(settings, fixture, inputs(), blackbody).colour).toEqual({ kelvin: 4000, gm: 0 });
    expect(fixtureAim(settings, { ...fixture, takes: 'cabin' }, inputs(), blackbody).colour).toEqual({ kelvin: 3200, gm: 0 });
    expect(fixtureAim(settings, fixture, null, blackbody)).toEqual({ colour: { kelvin: 3200, gm: 0 }, intensity: 0.4 });
  });

  it('a layer switched off gives way in the mix, is dark on its own, and both off is dark', () => {
    const withLayers = (cabin: boolean, window: boolean) =>
      coerceLightSettings({ mix: 0.5, layers: { cabin: { on: cabin }, window: { on: window, colour: { from: 'star' } } } });
    const fixture = coerceLightSettings({}).lights[0];
    const both = fixtureAim(withLayers(true, true), fixture, inputs(), blackbody);
    const cabinOnly = fixtureAim(withLayers(true, false), fixture, inputs(), blackbody);
    const windowOnly = fixtureAim(withLayers(false, true), fixture, inputs(), blackbody);
    expect(cabinOnly).toEqual(fixtureAim(withLayers(true, true), { ...fixture, takes: 'cabin' }, inputs(), blackbody));
    expect(windowOnly).toEqual(fixtureAim(withLayers(true, true), { ...fixture, takes: 'window' }, inputs(), blackbody));
    expect(both).not.toEqual(cabinOnly);
    expect(fixtureAim(withLayers(false, false), fixture, inputs(), blackbody).intensity).toBe(0);
    expect(fixtureAim(withLayers(true, false), { ...fixture, takes: 'window' }, inputs(), blackbody).intensity).toBe(0);
    // Nobody playing, cabin off: dark.
    expect(fixtureAim(withLayers(false, true), fixture, null, blackbody).intensity).toBe(0);
  });
});

describe('the fade', () => {
  it('starts on the target when there is nowhere to fade from', () => {
    const target: LightAim = { colour: { kelvin: 3000, gm: 0 }, intensity: 0.5 };
    expect(stepToward(null, target, blackbody)).toEqual({ ...target, settled: true });
  });

  it('covers a share of the way each step and arrives exactly', () => {
    const target: LightAim = { colour: { kelvin: 6000, gm: 0 }, intensity: 1 };
    let at: LightAim = { colour: { kelvin: 3000, gm: 0 }, intensity: 0 };
    const first = stepToward(at, target, blackbody);
    expect(first.settled).toBe(false);
    expect(first.intensity).toBeCloseTo(LIGHT_OUT.easing);
    let steps = 0;
    for (; steps < 100; steps += 1) {
      const next = stepToward(at, target, blackbody);
      at = { colour: next.colour, intensity: next.intensity };
      if (next.settled) break;
    }
    expect(steps).toBeLessThan(40);
    expect(at).toEqual(target);
  });

  it('crosses from a hue to a temperature as channels, then says the temperature', () => {
    const target: LightAim = { colour: { kelvin: 5000, gm: 0 }, intensity: 0.5 };
    let at: LightAim = { colour: { r: 1, g: 0, b: 0 }, intensity: 0.5 };
    const first = stepToward(at, target, blackbody);
    expect('r' in first.colour).toBe(true);
    for (let i = 0; i < 100; i += 1) {
      const next = stepToward(at, target, blackbody);
      at = { colour: next.colour, intensity: next.intensity };
      if (next.settled) break;
    }
    expect(at.colour).toEqual({ kelvin: 5000, gm: 0 });
  });
});

describe('what a light is sent', () => {
  const on = { intensity: 1, on: true };

  it('a temperature inside the span a light takes, with its green or magenta', () => {
    expect(lightStateFor({ colour: { kelvin: 3200.4, gm: 0 }, intensity: 0.5 }, on, blackbody)).toEqual({ on: true, intensity: 0.5, color: { kelvin: 3200 } });
    expect(lightStateFor({ colour: { kelvin: 3200, gm: 3 }, intensity: 0.5 }, on, blackbody).color).toEqual({ kelvin: 3200, gm: 3 });
  });

  it('a hue and saturation for anything else', () => {
    expect(lightStateFor({ colour: { kelvin: 30000, gm: 0 }, intensity: 1 }, on, blackbody).color).toEqual({ hue: 225, saturation: 40 });
    expect(lightStateFor({ colour: { r: 1, g: 0, b: 0 }, intensity: 1 }, on, blackbody).color).toEqual({ hue: 0, saturation: 100 });
  });

  it('the light’s own intensity over what it takes, and off when it is off', () => {
    expect(lightStateFor({ colour: { kelvin: 3200, gm: 0 }, intensity: 0.5 }, { intensity: 0.5, on: true }, blackbody).intensity).toBe(0.25);
    expect(lightStateFor({ colour: { kelvin: 3200, gm: 0 }, intensity: 0.5 }, { intensity: 1, on: false }, blackbody)).toBe(LIGHT_RELEASED);
  });

  it('a hue survives the trip to channels and back', () => {
    expect(rgbToHue(hueToRgb(200, 0.8))).toEqual({ hue: 200, saturation: 80 });
  });
});

describe('the stored settings', () => {
  const light = { takes: 'cabin', intensity: 1, on: true };

  it('keep each light\'s output: the Bluetooth lamp, or a DMX light on the network', () => {
    const read = coerceLightSettings({
      lights: [
        { id: 'lamp', ...light },
        { id: 'par', ...light, output: { kind: 'dmx', protocol: 'sacn', universe: 2, address: 10, layout: 'rgbw', target: ' 192.168.1.20 ', extra: 1 } },
        { id: 'panel', ...light, output: { kind: 'dmx', protocol: 'artnet', layout: 'dimmer-cct' } },
      ],
    });
    expect(read.lights.map((entry) => entry.output)).toEqual([
      { kind: 'bluetooth' },
      { kind: 'dmx', protocol: 'sacn', universe: 2, address: 10, layout: 'rgbw', target: '192.168.1.20' },
      { kind: 'dmx', protocol: 'artnet', universe: 0, address: 1, layout: 'dimmer-cct', warmK: 2700, coolK: 6500 },
    ]);
    // Several lights may take the same layer.
    expect(read.lights.every((entry) => entry.takes === 'cabin')).toBe(true);
  });

  it('read a list whose every light is unreadable as no light, never as the Bluetooth lamp', () => {
    expect(coerceLightSettings({ lights: [{ id: 'par', ...light, output: { kind: 'laser' } }] }).lights).toEqual([]);
  });

  it('drop a light whose output can\'t be read, rather than send it to the wrong place', () => {
    const dmx = { kind: 'dmx', protocol: 'sacn', layout: 'rgb' };
    for (const output of ['dmx', { kind: 'laser' }, { ...dmx, protocol: 'osc' }, { ...dmx, universe: 0 }, { ...dmx, address: 513 }, { ...dmx, address: 1.5 }, { ...dmx, target: 'lamp.local' }, { ...dmx, target: '01.2.3.4' }, { ...dmx, layout: 'dimmer-cct', warmK: 6000, coolK: 3000 }]) {
      const read = coerceLightSettings({ lights: [{ id: 'keep', ...light }, { id: 'bad', ...light, output }] });
      expect(read.lights.map((entry) => entry.id), JSON.stringify(output)).toEqual(['keep']);
    }
  });

  it('read as whole settings, a bad part as its default', () => {
    expect(coerceLightSettings(null)).toEqual(DEFAULT_LIGHT_SETTINGS);
    const read = coerceLightSettings({ mix: 9, layers: { cabin: { colour: { from: 'loud', kelvin: 2 } } }, lights: [{ id: 'main', takes: 'window', intensity: 0.5, on: false }] });
    expect(read.mix).toBe(1);
    expect(read.layers.cabin.colour.from).toBe('picked');
    expect(read.layers.cabin.colour.kelvin).toBe(LIGHT_RANGES.kelvin[0]);
    expect(read.lights).toEqual([{ id: 'main', takes: 'window', intensity: 0.5, on: false, output: { kind: 'bluetooth' } }]);
  });
});

describe('a look per Orbiter', () => {
  const ORBITER = 'a'.repeat(24);

  it('is the Orbiter’s own when it carries one, the default otherwise', async () => {
    const { lookFor } = await import('../../src/light/lightSettings');
    const settings = coerceLightSettings({ mix: 0.3, looks: { [ORBITER]: { mix: 0.9 }, 'not-an-id': { mix: 1 } } });
    expect(Object.keys(settings.looks)).toEqual([ORBITER]);
    expect(lookFor(settings, ORBITER).mix).toBe(0.9);
    // What its own look leaves out reads as the default's.
    expect(lookFor(settings, ORBITER).layers).toEqual(settings.layers);
    expect(lookFor(settings, 'b'.repeat(24))).toBe(settings);
    expect(lookFor(settings, null)).toBe(settings);
  });
});
