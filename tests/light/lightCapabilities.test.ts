/**
 * The studio light as capabilities: what the dialog and an assistant can change, what they are
 * refused, and how an assistant's change is put back with its request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api/settingsApi', () => ({ saveUserSettings: vi.fn(async () => ({})), fetchUserSettings: vi.fn(async () => null) }));

import { createCapabilityRegistry } from 'plantasia.space-orchidea/capabilities';
import { buildToolList, createUndoGroups } from 'plantasia.space-orchidea/assistant';
import { lightCapabilities, undoableLight, type LightHost } from '../../src/light/lightCapabilities';
import { applyLightSettings, changeLightSettings, getLightSettings } from '../../src/light/lightSettings';
import { attachLightControl, getLightControl, identifiedUntil, setLightStatus } from '../../src/light/lightControl';

const ORBITER = 'a'.repeat(24);
const orchidea = { source: 'orchidea' } as const;

function setup(host: Partial<LightHost> = {}) {
  const state = { on: true, orbiterId: ORBITER as string | null };
  const registry = createCapabilityRegistry().registerAll(
    lightCapabilities({ isOn: () => state.on, orbiterId: () => state.orbiterId, outputs: () => ['bluetooth', 'dmx'], ...host }),
  );
  return { registry, state };
}

beforeEach(() => {
  applyLightSettings(null);
});

describe('light capabilities', () => {
  it('says what the light follows, and why it does not run', async () => {
    const { registry, state } = setup();
    state.on = false;
    expect(registry.isAvailable('light.state')).toBe(true);
    expect(registry.isAvailable('light.setLayer')).toBe(false);
    const read = (await registry.invoke('light.state')) as { running: boolean; reason?: string; ownLook: boolean; lights: unknown[] };
    expect(read.running).toBe(false);
    expect(read.reason).toMatch(/desktop app/);
    expect(read.ownLook).toBe(false);
    expect(read.lights).toEqual(getLightSettings().lights);
  });

  it('picks a colour by its number and keeps the rest of the layer', () => {
    const { registry } = setup();
    registry.invokeSync('light.setLayer', { layer: 'window', kelvin: 3200 });
    const window = getLightSettings().layers.window;
    expect(window.colour).toMatchObject({ from: 'picked', mode: 'cct', kelvin: 3200 });
    expect(window.level).toEqual({ from: 'closeness', amount: 1 });

    registry.invokeSync('light.setLayer', { layer: 'cabin', hue: 200, saturation: 80 });
    expect(getLightSettings().layers.cabin.colour).toMatchObject({ from: 'picked', mode: 'hsi', hue: 200, saturation: 80 });
  });

  it('refuses a colour that is both a temperature and a hue, and a set level past full', () => {
    const { registry } = setup();
    expect(() => registry.invokeSync('light.setLayer', { layer: 'cabin', kelvin: 3000, hue: 20 })).toThrow();
    expect(() => registry.invokeSync('light.setLayer', { layer: 'cabin', colourMode: 'hsi', kelvin: 3000 })).toThrow();
    expect(() => registry.invokeSync('light.setLayer', { layer: 'cabin', colourFrom: 'screen', kelvin: 3000 })).toThrow();
    expect(() => registry.invokeSync('light.setLayer', { layer: 'cabin', colourFrom: 'star', colourMode: 'cct', kelvin: 3000 })).toThrow();
    // The cabin's level is set by default: it runs to 1. Following the sound, it may go to 2.
    expect(() => registry.invokeSync('light.setLayer', { layer: 'cabin', amount: 1.5 })).toThrow();
    registry.invokeSync('light.setLayer', { layer: 'cabin', levelFrom: 'audio', amount: 1.5 });
    expect(getLightSettings().layers.cabin.level).toEqual({ from: 'audio', amount: 1.5 });
    // Back to set, the amount comes down to full.
    registry.invokeSync('light.setLayer', { layer: 'cabin', levelFrom: 'set' });
    expect(getLightSettings().layers.cabin.level).toEqual({ from: 'set', amount: 1 });
  });

  it('refuses arguments out of range before anything changes', () => {
    const { registry } = setup();
    const before = getLightSettings();
    expect(() => registry.invokeSync('light.setLayer', { layer: 'cabin', kelvin: 50000 })).toThrow();
    expect(() => registry.invokeSync('light.setLayer', { layer: 'roof', on: false })).toThrow();
    expect(() => registry.invokeSync('light.setLight', { intensity: 2 })).toThrow();
    expect(getLightSettings()).toBe(before);
  });

  it('gives an Orbiter a look of its own, changes it alone, and uses it everywhere', () => {
    const { registry, state } = setup();
    registry.invokeSync('light.setLook', { ownLook: true, mix: 0.2 });
    expect(getLightSettings().looks[ORBITER].mix).toBe(0.2);
    expect(getLightSettings().mix).toBe(0.7);

    registry.invokeSync('light.setLayer', { layer: 'cabin', on: false });
    expect(getLightSettings().looks[ORBITER].layers.cabin.on).toBe(false);
    expect(getLightSettings().layers.cabin.on).toBe(true);

    registry.invokeSync('light.setLook', { useEverywhere: true });
    expect(getLightSettings().mix).toBe(0.2);
    expect(getLightSettings().layers.cabin.on).toBe(false);

    expect(() => registry.invokeSync('light.setLook', { ownLook: false, mix: 0.5 })).toThrow();
    registry.invokeSync('light.setLook', { ownLook: false });
    expect(getLightSettings().looks[ORBITER]).toBeUndefined();

    state.orbiterId = null;
    expect(() => registry.invokeSync('light.setLook', { ownLook: true })).toThrow();
    expect(() => registry.invokeSync('light.setLook', { useEverywhere: true })).toThrow();
  });

  it('changes a light by its id, or the first one, and refuses one that is not there', () => {
    const { registry } = setup();
    registry.invokeSync('light.setLight', { intensity: 0.4, takes: 'cabin' });
    expect(getLightSettings().lights[0]).toMatchObject({ id: 'main', intensity: 0.4, takes: 'cabin' });
    registry.invokeSync('light.setLight', { id: 'main', on: false });
    expect(getLightSettings().lights[0].on).toBe(false);
    expect(() => registry.invokeSync('light.setLight', { id: 'spare', on: true })).toThrow();
  });

  it('changes nothing for a call that says nothing', () => {
    const { registry } = setup();
    const before = getLightSettings();
    registry.invokeSync('light.setLayer', { layer: 'cabin' });
    registry.invokeSync('light.setLook', {});
    registry.invokeSync('light.setLight', {});
    expect(getLightSettings()).toBe(before);
  });
});

describe('the light for an assistant', () => {
  it('puts back what a request changed, with one undo', async () => {
    const undo = createUndoGroups();
    const light = undoableLight(undo, setup().registry);
    const before = getLightSettings();

    undo.history.begin({ requestId: 'r1' });
    await light.invoke('light.setLayer', { layer: 'cabin', kelvin: 2400 }, orchidea);
    await light.invoke('light.setLight', { intensity: 0.5 }, orchidea);
    // A read is not a change: nothing to put back for it.
    await light.invoke('light.state', {}, orchidea);
    undo.history.end({ requestId: 'r1', status: 'done' });
    expect(getLightSettings().layers.cabin.colour.kelvin).toBe(2400);

    await undo.history.undoGroup?.('r1');
    expect(JSON.stringify(getLightSettings())).toBe(JSON.stringify(before));
  });

  it('puts back its own change when the person changed something else since', async () => {
    const undo = createUndoGroups();
    const light = undoableLight(undo, setup().registry);

    undo.history.begin({ requestId: 'r3' });
    await light.invoke('light.setLayer', { layer: 'cabin', kelvin: 2400 }, orchidea);
    undo.history.end({ requestId: 'r3', status: 'done' });
    changeLightSettings((draft) => { draft.mix = 0.1; });

    await undo.history.undoGroup?.('r3');
    expect(getLightSettings().layers.cabin.colour.kelvin).toBe(3200);
    expect(getLightSettings().mix).toBe(0.1);
  });

  it('leaves a setting the person changed since', async () => {
    const reports: unknown[] = [];
    const undo = createUndoGroups({ onUndone: (report) => reports.push(report) });
    const light = undoableLight(undo, setup().registry);

    undo.history.begin({ requestId: 'r2' });
    await light.invoke('light.setLayer', { layer: 'window', on: false }, orchidea);
    undo.history.end({ requestId: 'r2', status: 'done' });
    changeLightSettings((draft) => { draft.layers.window.level.amount = 0.5; });

    await undo.history.undoGroup?.('r2');
    expect(getLightSettings().layers.window.on).toBe(false);
    expect(reports).toEqual([{ requestId: 'r2', undone: 0, changed: ['light.restore'] }]);
  });

  it('makes tools strict JSON can carry, each with the words a person reads', () => {
    const list = buildToolList(undoableLight(createUndoGroups(), setup().registry));
    expect(list.skipped).toEqual([]);
    expect(list.tools.map((tool) => tool.capability)).toEqual(['light.addLight', 'light.hold', 'light.identify', 'light.removeLight', 'light.setLayer', 'light.setLight', 'light.setLook', 'light.state']);
    expect(list.tools.every((tool) => tool.label && tool.risk !== 'others')).toBe(true);
  });
});

describe('lights and their outputs', () => {
  const PAR = { kind: 'dmx', protocol: 'sacn', universe: 1, address: 10, layout: 'rgbw' };

  it('adds a DMX light, sets its output, and removes it, never the last one', () => {
    const { registry } = setup();
    const { id } = registry.invokeSync('light.addLight', { output: PAR, takes: 'cabin' }) as { id: string };
    expect(id).toBe('light-2');
    expect(getLightSettings().lights[1]).toEqual({ id, takes: 'cabin', intensity: 1, on: true, output: PAR });
    registry.invokeSync('light.setLight', { id, output: { ...PAR, protocol: 'artnet', universe: 0, target: '192.168.1.40' } });
    expect(getLightSettings().lights[1].output).toMatchObject({ protocol: 'artnet', universe: 0, target: '192.168.1.40' });
    registry.invokeSync('light.removeLight', { id });
    expect(getLightSettings().lights.map((light) => light.id)).toEqual(['main']);
    expect(() => registry.invokeSync('light.removeLight', { id: 'main' })).toThrow(/last light/);
  });

  it('refuses an output that does not read, or that this desktop app cannot drive', () => {
    expect(() => setup().registry.invokeSync('light.setLight', { output: { ...PAR, address: 600 } })).toThrow();
    expect(() => setup().registry.invokeSync('light.setLight', { output: { ...PAR, target: '8.8.8' } })).toThrow(/does not read/);
    expect(() => setup().registry.invokeSync('light.setLight', { output: { ...PAR, target: '8.8.8.8' } })).toThrow(/local network/);
    const old = setup({ outputs: () => ['bluetooth'] }).registry;
    expect(() => old.invokeSync('light.addLight', { output: PAR })).toThrow(/no DMX output/);
    expect(getLightSettings().lights).toHaveLength(1);
  });

  it('holds as many lights as the account keeps', () => {
    const { registry } = setup();
    for (let i = 1; i < 8; i++) registry.invokeSync('light.addLight', { output: PAR });
    expect(() => registry.invokeSync('light.addLight', { output: PAR })).toThrow(/already 8/);
  });

  it('identifies and holds a light without changing a setting, and lists each light\'s status', async () => {
    const { registry } = setup();
    const detach = attachLightControl({ outputs: ['bluetooth', 'dmx'], wake: () => {} });
    const before = getLightSettings();
    registry.invokeSync('light.identify', {});
    expect(identifiedUntil('main', Date.now())).not.toBeNull();
    registry.invokeSync('light.hold', { hold: true });
    expect(getLightControl().held).toEqual(['main']);
    expect(getLightSettings()).toBe(before);
    expect(() => registry.invokeSync('light.hold', { id: 'nope', hold: true })).toThrow(/no light/);
    const read = (await registry.invoke('light.state')) as { lights: Array<{ held: boolean; status: string }>; outputs: string[] };
    expect(read.lights[0]).toMatchObject({ held: true, status: 'idle' });
    expect(read.outputs).toEqual(['bluetooth', 'dmx']);
    setLightStatus('main', 'second-lamp');
    expect(() => registry.invokeSync('light.identify', {})).toThrow(/not driven/);
    detach();
    // A detach after a newer follower attached leaves the newer one alone.
    const newer = attachLightControl({ outputs: ['bluetooth'], wake: () => {} });
    detach();
    expect(getLightControl().outputs).toEqual(['bluetooth']);
    newer();
  });
});

describe('a light\'s name', () => {
  it('is given when added, changed, and taken away by an empty one', () => {
    const { registry } = setup();
    const { id } = registry.invokeSync('light.addLight', { name: '  Left   PAR ' }) as { id: string };
    expect(getLightSettings().lights[1].name).toBe('Left PAR');
    registry.invokeSync('light.setLight', { id, name: 'Back light' });
    expect(getLightSettings().lights[1].name).toBe('Back light');
    registry.invokeSync('light.setLight', { id, name: '' });
    expect(getLightSettings().lights[1]).not.toHaveProperty('name');
  });

  it('is kept from the account, one line and cut to length', () => {
    applyLightSettings({ lights: [{ id: 'a', takes: 'mix', intensity: 1, on: true, output: { kind: 'bluetooth' }, name: `Desk\nlamp ${'x'.repeat(60)}` }] });
    const [light] = getLightSettings().lights;
    expect(light.name?.startsWith('Desk lamp x')).toBe(true);
    expect(light.name).toHaveLength(40);
    expect(() => setup().registry.invokeSync('light.setLight', { name: 'x'.repeat(41) })).toThrow();
    // A character that takes two units is kept whole or left out, never cut in half.
    applyLightSettings({ lights: [{ id: 'a', takes: 'mix', intensity: 1, on: true, output: { kind: 'bluetooth' }, name: `${'x'.repeat(39)}💡` }] });
    expect(getLightSettings().lights[0].name).toBe('x'.repeat(39));
    applyLightSettings({ lights: [{ id: 'a', takes: 'mix', intensity: 1, on: true, output: { kind: 'bluetooth' }, name: `${'x'.repeat(39)} y` }] });
    expect(getLightSettings().lights[0].name).toBe('x'.repeat(39));
  });
});

describe('what light out shows, live', () => {
  it('is written only for whoever looks, and says a change once', async () => {
    const { getLightLive, setLightsShown, setLightInputsShown, subscribeLightLive, isLightLiveWatched } = await import('../../src/light/lightControl');
    const heard = vi.fn();
    expect(isLightLiveWatched()).toBe(false);
    const stop = subscribeLightLive(heard);
    expect(isLightLiveWatched()).toBe(true);
    setLightsShown({ main: { color: 'rgb(255, 0, 0)' }, par: { color: 'rgb(0, 0, 255)' } });
    setLightsShown({ main: { color: 'rgb(255, 0, 0)' } });
    expect(heard).toHaveBeenCalledTimes(1);
    setLightInputsShown({ layers: { cabin: { color: 'rgb(1, 2, 3)', input: 0.2 } }, starK: 9400, starColor: 'rgb(200, 220, 255)' });
    expect(getLightLive().starK).toBe(9400);
    expect(getLightLive().starColor).toBe('rgb(200, 220, 255)');
    setLightsShown({ main: null, par: null });
    expect(getLightLive().lights).toEqual({});
    stop();
    expect(isLightLiveWatched()).toBe(false);
  });
});
