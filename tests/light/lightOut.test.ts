// @vitest-environment node
/**
 * Light out follows the orbiter being played: it listens to the focused voice, the body its camera
 * is on, that body's z axis and its star, and says a light state when one of them changes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/orbiter/play/setupStar', () => {
  const listeners = new Set<(scene: unknown) => void>();
  return {
    HOST_STAR_TEMPERATURE_KEY: 'hostStarTemperature',
    loadStarLib: async () => ({ blackbodyColor: () => ({ r: 0.6, g: 0.7, b: 1 }) }),
    subscribeHostStar: (listener: (scene: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    __starChanged: (scene: unknown) => listeners.forEach((listener) => listener(scene)),
  };
});

vi.mock('../../src/api/settingsApi', () => ({ saveUserSettings: vi.fn(async () => ({})) }));

import * as star from '../../src/orbiter/play/setupStar';
import { startLightOut } from '../../src/light/lightOut';
import { LIGHT_OUT, LIGHT_RELEASED, brightnessFor, type LightState } from '../../src/light/lightState';
import { voiceRegistry, type VoiceContext } from '../../src/voice/VoiceRegistry';
import { setCameraFocus } from '../../src/world/cameraFocus';
import { changeLightSettings } from '../../src/light/lightSettings';
import { IDENTIFY_FLASH_MS, IDENTIFY_MS, getLightControl, holdLight, identifyLight, subscribeLightControl } from '../../src/light/lightControl';

/** The light takes the window, and the window follows the star and how close the view is. */
const STORED = {
  layers: { window: { colour: { from: 'star' }, level: { from: 'closeness', amount: 1 } } },
  lights: [{ id: 'main', takes: 'window', intensity: 1, on: true }],
};

const starChanged = (star as unknown as { __starChanged(scene: unknown): void }).__starChanged;

function makeVoice(id: string, temperatureK: number, z: number) {
  const controllers = new Set<{ onParameterChanged(): void }>();
  const scene = { userData: { hostStarTemperature: () => voice.temperatureK } as Record<string, unknown> };
  const voice = {
    id,
    temperatureK,
    z,
    scene,
    subscribed: controllers,
    moveZ(next: number) {
      voice.z = next;
      controllers.forEach((controller) => controller.onParameterChanged());
    },
    context: {
      id,
      worldController: { scene },
      parameterManager: {
        getNormalizedValue: (name: string) => (name === 'z' ? voice.z : null),
        subscribe: (controller: { onParameterChanged(): void }) => controllers.add(controller),
        unsubscribe: (controller: { onParameterChanged(): void }) => controllers.delete(controller),
      },
    } as unknown as VoiceContext,
  };
  return voice;
}

function makeBridge(status = 'ready') {
  const states: LightState[] = [];
  return {
    states,
    setState: vi.fn(async (state: LightState) => {
      states.push(state);
      return status;
    }),
    release: vi.fn(async () => {}),
    last: () => states[states.length - 1],
  };
}

/** Long enough for any fade to arrive. */
/** A voice's audio engine as light out hears it: a level at the output, and a playback state. */
function makeEngine(level: () => number, state = 'playing') {
  const listeners = new Set<(change: { state: string; stable: boolean }) => void>();
  const engine = {
    getChannelLevel: vi.fn(level),
    getPlaybackState: () => state,
    addPlaybackStateListener(listener: (change: { state: string; stable: boolean }) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setPlayback(next: string) {
      state = next;
      listeners.forEach((listener) => listener({ state: next, stable: true }));
    },
    listeners,
  };
  return engine;
}

const settle = () => vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs * 60);

beforeEach(() => {
  vi.useFakeTimers();
  voiceRegistry.clear();
});

afterEach(() => {
  vi.useRealTimers();
  voiceRegistry.clear();
});

describe('light out', () => {
  it('says the focused orbiter’s star and view, then stays quiet', async () => {
    const a = makeVoice('a', 3000, 1);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    expect(bridge.last()).toEqual({ on: true, intensity: brightnessFor('world', 1), color: { kelvin: 3000 } });
    const said = bridge.states.length;
    await settle();
    expect(bridge.states.length).toBe(said);
    stop();
  });

  it('fades when the view moves, never faster than its one rhythm', async () => {
    const a = makeVoice('a', 5000, 0);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    const before = bridge.states.length;

    a.moveZ(1);
    a.moveZ(1);
    await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs * 5);
    const during = bridge.states.length - before;
    expect(during).toBeGreaterThan(1);
    expect(during).toBeLessThanOrEqual(6);
    expect(bridge.last().intensity).toBeLessThan(brightnessFor('world', 1));
    await settle();
    expect(bridge.last().intensity).toBe(brightnessFor('world', 1));

    setCameraFocus('a', 'star');
    await settle();
    expect(bridge.last().intensity).toBe(brightnessFor('star', 1));
    setCameraFocus('a', 'world');
    stop();
  });

  it('follows the star when its world changes, and the orbiter when the focus moves', async () => {
    const a = makeVoice('a', 3000, 0.5);
    const b = makeVoice('b', 30000, 0.5);
    voiceRegistry.register('a', a.context);
    voiceRegistry.register('b', b.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();

    a.temperatureK = 4000;
    starChanged(a.scene);
    await settle();
    expect(bridge.last().color).toEqual({ kelvin: 4000 });

    // A sibling's star is not ours to follow.
    const said = bridge.states.length;
    b.temperatureK = 20000;
    starChanged(b.scene);
    await settle();
    expect(bridge.states.length).toBe(said);

    // Hotter than a light takes as a temperature: said as a colour.
    voiceRegistry.setActive('b');
    await settle();
    expect(bridge.last().color).toEqual({ hue: 225, saturation: 40 });
    expect(a.subscribed.size).toBe(0);
    expect(b.subscribed.size).toBe(1);
    stop();
  });

  it('lights a world with no star with the colour picked on the layer', async () => {
    const a = makeVoice('a', 0, 0.5);
    delete a.scene.userData.hostStarTemperature;
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    expect(bridge.last().color).toEqual({ kelvin: 5600 });
    stop();
  });

  it('keeps the cabin light while nobody is playing', async () => {
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    expect(bridge.last()).toEqual({ on: true, intensity: 0.4, color: { kelvin: 3200 } });
    stop();
  });

  it('obeys a setting the moment it changes', async () => {
    const a = makeVoice('a', 3000, 1);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    changeLightSettings((draft) => { draft.lights[0].intensity = 0.5; });
    await settle();
    expect(bridge.last().intensity).toBe(Math.round(brightnessFor('world', 1) * 500) / 1000);
    changeLightSettings((draft) => { draft.lights[0].on = false; });
    await settle();
    expect(bridge.last().on).toBe(false);
    stop();
  });

  it('lights an Orbiter with its own look, edits that one alone, and tells the account when it goes', async () => {
    const { saveUserSettings } = await import('../../src/api/settingsApi');
    const { getLightSettings, flushLightSettings } = await import('../../src/light/lightSettings');
    const { createCapabilityRegistry } = await import('plantasia.space-orchidea/capabilities');
    const { lightCapabilities } = await import('../../src/light/lightCapabilities');
    const ORBITER = 'a'.repeat(24);
    const light = createCapabilityRegistry().registerAll(lightCapabilities({ isOn: () => true, orbiterId: () => ORBITER, outputs: () => ['bluetooth'] }));
    const a = makeVoice('a', 3000, 1);
    (a.context as unknown as { dataManager: unknown }).dataManager = { activeConfigRequest: { orbiterId: ORBITER } };
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    expect(bridge.last().color).toEqual({ kelvin: 3000 });

    // Its own look starts as a copy of the default; changing it leaves the default alone.
    light.invokeSync('light.setLook', { ownLook: true });
    light.invokeSync('light.setLayer', { layer: 'window', kelvin: 6500 });
    await settle();
    expect(bridge.last().color).toEqual({ kelvin: 6500 });
    expect(getLightSettings().layers.window.colour.from).toBe('star');

    light.invokeSync('light.setLook', { useEverywhere: true });
    expect(getLightSettings().layers.window.colour.kelvin).toBe(6500);

    light.invokeSync('light.setLook', { ownLook: false });
    flushLightSettings();
    const sent = vi.mocked(saveUserSettings).mock.calls.at(-1)?.[0] as { light: { looks: Record<string, unknown> } };
    expect(sent.light.looks).toEqual({ [ORBITER]: null });
    stop();
  });

  it('follows the sound: up with a beat at once, down over a few looks, and only while asked', async () => {
    const a = makeVoice('a', 3000, 1);
    let level = 0;
    const engine = makeEngine(() => level);
    const { getChannelLevel } = engine;
    (a.context as unknown as { audioEngine: unknown }).audioEngine = engine;
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, { ...STORED, layers: { window: { colour: { from: 'star' }, level: { from: 'audio', amount: 1 } } } });
    await settle();
    expect(bridge.last().intensity).toBe(0);

    level = 0.8;
    // Up at once: the first look that hears it says it whole, with no fade on the way up.
    await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs);
    expect(bridge.last().intensity).toBe(0.8);
    await settle();
    expect(bridge.last().intensity).toBe(0.8);

    // The beat is over: the light falls, but not in one step.
    level = 0;
    await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs * 3);
    expect(bridge.last().intensity).toBeGreaterThan(0.2);
    expect(bridge.last().intensity).toBeLessThan(0.8);
    await settle();
    expect(bridge.last().intensity).toBe(0);

    // No layer asks any more: nobody listens.
    changeLightSettings((draft) => { draft.layers.window.level.from = 'set'; });
    await settle();
    const asked = getChannelLevel.mock.calls.length;
    await settle();
    expect(getChannelLevel.mock.calls.length).toBe(asked);
    stop();
  });

  it('hears the sound for a looker\'s meter even when no lit light takes that layer, and stops when the look ends', async () => {
    const { getLightLive, subscribeLightLive } = await import('../../src/light/lightControl');
    const a = makeVoice('a', 3000, 1);
    let level = 0;
    const engine = makeEngine(() => level);
    const { getChannelLevel } = engine;
    (a.context as unknown as { audioEngine: unknown }).audioEngine = engine;
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    // The only light takes the cabin: nothing lit asks for the window's sound.
    const stop = await startLightOut(bridge, {
      layers: { window: { colour: { from: 'star' }, level: { from: 'audio', amount: 1 } } },
      lights: [{ id: 'main', takes: 'cabin', intensity: 1, on: true }],
    });
    await settle();
    expect(getChannelLevel).not.toHaveBeenCalled();

    const look = subscribeLightLive(() => {});
    level = 0.6;
    await settle();
    expect(getLightLive().layers.window?.input).toBeCloseTo(0.6, 1);

    look();
    await settle();
    const asked = getChannelLevel.mock.calls.length;
    await settle();
    expect(getChannelLevel.mock.calls.length).toBe(asked);
    stop();
  });

  it('listens to the sound only from play until it has faded after a pause', async () => {
    const a = makeVoice('a', 3000, 1);
    let level = 0;
    const engine = makeEngine(() => level, 'stopped');
    (a.context as unknown as { audioEngine: unknown }).audioEngine = engine;
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, { ...STORED, layers: { window: { colour: { from: 'star' }, level: { from: 'audio', amount: 1 } } } });
    await settle();
    // Stopped: nobody listens.
    expect(engine.getChannelLevel).not.toHaveBeenCalled();

    engine.setPlayback('playing');
    level = 0.6;
    await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs);
    expect(bridge.last().intensity).toBe(0.6);

    // Paused with a tail still sounding: heard until it fades, then nobody listens.
    engine.setPlayback('paused');
    level = 0;
    await settle();
    expect(bridge.last().intensity).toBe(0);
    const asked = engine.getChannelLevel.mock.calls.length;
    await settle();
    expect(engine.getChannelLevel.mock.calls.length).toBe(asked);

    stop();
    expect(engine.listeners.size).toBe(0);
  });

  it('comes up from dark, never with a jump, and leaves alone a light it is told is off', async () => {
    const a = makeVoice('a', 3000, 1);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs);
    expect(bridge.states[0].intensity).toBeLessThan(brightnessFor('world', 1) / 2);
    await settle();
    expect(bridge.last().intensity).toBe(brightnessFor('world', 1));
    stop();

    const off = makeBridge();
    const stopOff = await startLightOut(off, { ...STORED, lights: [{ id: 'main', takes: 'window', intensity: 1, on: false }] });
    await settle();
    stopOff();
    expect(off.setState).not.toHaveBeenCalled();
    expect(off.release).not.toHaveBeenCalled();
  });

  it('hears a voice whose audio engine arrives after it', async () => {
    const a = makeVoice('a', 3000, 1);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, { ...STORED, layers: { window: { colour: { from: 'star' }, level: { from: 'audio', amount: 1 } } } });
    await settle();
    // Nothing to hear yet: dark, not full.
    expect(bridge.states.every((state) => state.intensity === 0)).toBe(true);
    voiceRegistry.assignAudioEngine('a', makeEngine(() => 0.5));
    await settle();
    expect(bridge.last().intensity).toBe(0.5);
    stop();
  });

  it('saves only the looks it changed, and says a removal again when the account did not take it', async () => {
    const { saveUserSettings } = await import('../../src/api/settingsApi');
    const { changeLightSettings: change, flushLightSettings } = await import('../../src/light/lightSettings');
    const save = vi.mocked(saveUserSettings);
    const [X, Y] = ['a'.repeat(24), 'b'.repeat(24)];
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, { ...STORED, looks: { [X]: { mix: 0.1 }, [Y]: { mix: 0.2 } } });
    const looksSent = () => (save.mock.calls.at(-1)?.[0] as { light: { looks: Record<string, unknown> } }).light.looks;

    // A change elsewhere sends no look at all: another window's looks are not written back.
    change((draft) => { draft.mix = 0.5; });
    flushLightSettings();
    expect(looksSent()).toEqual({});

    // The removal is lost on the way: it is said again with the next save.
    save.mockResolvedValueOnce(null);
    change((draft) => { delete draft.looks[X]; });
    flushLightSettings();
    expect(looksSent()).toEqual({ [X]: null });
    await vi.advanceTimersByTimeAsync(0);
    change((draft) => { draft.mix = 0.6; });
    flushLightSettings();
    expect(looksSent()).toEqual({ [X]: null });
    stop();
  });

  it('shows a looker what an area reads, even with the light off, and tells the light nothing', async () => {
    const { getScreenSeen, watchScreenSeen } = await import('../../src/light/lightOut');
    const a = makeVoice('a', 3000, 1);
    let reader: ((renderer: unknown, rect: null) => void) | null = null;
    const renderer = {
      getContext: () => ({
        RGBA: 1, UNSIGNED_BYTE: 2, drawingBufferWidth: 400, drawingBufferHeight: 300,
        readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) => {
          for (let i = 0; i < out.length; i += 4) out.set([0, 51, 102], i);
        },
      }),
    };
    (a.context.worldController as { setDrawReader?: unknown }).setDrawReader = (next: typeof reader) => { reader = next; };
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, {
      layers: { cabin: { colour: { from: 'screen' } } },
      lights: [{ id: 'main', takes: 'window', intensity: 1, on: false }],
    });
    await settle();
    // The light is off and takes another layer: nobody reads the picture.
    expect(reader).toBeNull();

    const told = vi.fn();
    const release = watchScreenSeen(told);
    await settle();
    expect(reader).not.toBeNull();
    await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs * 2);
    reader!(renderer, null);
    expect(told).toHaveBeenCalled();
    expect(getScreenSeen('cabin')).toEqual({ r: 0, g: 0.2, b: 0.4 });
    await settle();
    expect(bridge.setState).not.toHaveBeenCalled();

    release();
    await settle();
    expect(reader).toBeNull();
    stop();
    expect(getScreenSeen('cabin')).toBeNull();
  });

  it('follows the picture: the colour of its area, read from the drawn frames', async () => {
    const a = makeVoice('a', 3000, 1);
    let reader: ((renderer: unknown, rect: null) => void) | null = null;
    const pixel = [0, 0, 255];
    const renderer = {
      getContext: () => ({
        RGBA: 1, UNSIGNED_BYTE: 2, drawingBufferWidth: 400, drawingBufferHeight: 300,
        readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) => {
          for (let i = 0; i < out.length; i += 4) out.set(pixel, i);
        },
      }),
    };
    (a.context.worldController as { setDrawReader?: unknown }).setDrawReader = (next: typeof reader) => { reader = next; };
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, { ...STORED, layers: { window: { colour: { from: 'screen' }, level: { from: 'set', amount: 1 } } } });
    await settle();
    expect(reader).not.toBeNull();
    reader!(renderer, null);
    await settle();
    expect(bridge.last().color).toEqual({ hue: 240, saturation: 100 });

    // The picture went dark: the last colour it had stays.
    pixel.splice(0, 3, 0, 0, 0);
    await vi.advanceTimersByTimeAsync(300);
    reader!(renderer, null);
    await settle();
    expect(bridge.last().color).toEqual({ hue: 240, saturation: 100 });

    stop();
    expect(reader).toBeNull();
  });

  it('turns the light off and lets go of everything when it stops', async () => {
    const a = makeVoice('a', 3000, 0.5);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge();
    const stop = await startLightOut(bridge, STORED);
    await settle();
    stop();
    expect(bridge.last().on).toBe(false);
    expect(bridge.release).toHaveBeenCalledTimes(1);
    expect(a.subscribed.size).toBe(0);
    const said = bridge.states.length;
    a.moveZ(1);
    setCameraFocus('a', 'moon');
    await settle();
    expect(bridge.states.length).toBe(said);
    setCameraFocus('a', 'world');
  });

  it('stops asking a machine that has no light to drive', async () => {
    const a = makeVoice('a', 3000, 0);
    voiceRegistry.register('a', a.context);
    voiceRegistry.setActive('a');
    const bridge = makeBridge('no-keys');
    const stop = await startLightOut(bridge, STORED);
    await settle();
    expect(bridge.setState).toHaveBeenCalledTimes(1);
    a.moveZ(1);
    await settle();
    expect(bridge.setState).toHaveBeenCalledTimes(1);
    // And stops listening: nothing is left running for a light that is not there.
    expect(a.subscribed.size).toBe(0);
    stop();
  });

  describe('several lights', () => {
    const PAR = { kind: 'dmx', protocol: 'sacn', universe: 1, address: 1, layout: 'rgb' } as const;
    const LIGHTS = {
      ...STORED,
      layers: { ...STORED.layers, cabin: { colour: { from: 'picked', mode: 'cct', kelvin: 2700 }, level: { from: 'set', amount: 0.5 } } },
      lights: [
        { id: 'lamp', takes: 'window', intensity: 1, on: true },
        { id: 'par', takes: 'cabin', intensity: 1, on: true, output: PAR },
      ],
    };
    const playing = () => {
      const a = makeVoice('a', 3000, 1);
      voiceRegistry.register('a', a.context);
      voiceRegistry.setActive('a');
    };
    function makeLightsBridge(outputs: string[]) {
      const said = new Map<string, LightState[]>();
      return {
        said,
        setState: vi.fn(async () => 'ready'),
        setLight: vi.fn(async (id: string, _output: unknown, state: LightState) => {
          said.set(id, [...(said.get(id) ?? []), state]);
          return 'ready';
        }),
        outputs: vi.fn(async () => outputs),
        release: vi.fn(async () => {}),
        last: (id: string) => said.get(id)?.at(-1),
      };
    }

    it('drives each light on its own output, each with the layer it takes', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      expect(bridge.last('lamp')?.color).toEqual({ kelvin: 3000 });
      expect(bridge.last('par')).toEqual({ on: true, intensity: 0.5, color: { kelvin: 2700 } });
      expect(bridge.setLight.mock.calls.find(([id]) => id === 'par')?.[1]).toEqual(PAR);
      expect(bridge.setState).not.toHaveBeenCalled();
      stop();
      // Each light it drove is let go.
      await settle();
      expect(bridge.last('lamp')).toEqual(LIGHT_RELEASED);
      expect(bridge.last('par')).toEqual(LIGHT_RELEASED);
      expect(bridge.release).toHaveBeenCalled();
    });

    it('never sends a DMX light to an app without DMX', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      expect(bridge.last('lamp')?.color).toEqual({ kelvin: 3000 });
      expect(bridge.said.has('par')).toBe(false);
      stop();
    });

    it('an older app, with one door, gets the first light alone', async () => {
      playing();
      const bridge = makeBridge();
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      expect(bridge.last().color).toEqual({ kelvin: 3000 });
      expect(bridge.states.some((state) => state.on && 'kelvin' in state.color && state.color.kelvin === 2700)).toBe(false);
      stop();
    });

    it('lets go of a light taken out of the list', async () => {
      playing();
      const { applyLightSettings } = await import('../../src/light/lightSettings');
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      applyLightSettings({ ...LIGHTS, lights: [LIGHTS.lights[0]] });
      await settle();
      expect(bridge.last('par')).toEqual(LIGHT_RELEASED);
      stop();
    });

    it('moves a light to its new output when that changes, letting go where it was', async () => {
      playing();
      const { applyLightSettings } = await import('../../src/light/lightSettings');
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      const moved = { ...PAR, address: 20 };
      applyLightSettings({ ...LIGHTS, lights: [LIGHTS.lights[0], { ...LIGHTS.lights[1], output: moved }] });
      await settle();
      const calls = bridge.setLight.mock.calls.filter(([id]) => id === 'par');
      const last = calls.at(-1);
      expect(last?.[1]).toEqual(moved);
      expect(last?.[2]).toEqual({ on: true, intensity: 0.5, color: { kelvin: 2700 } });
      expect(calls.some(([, output, state]) => output === PAR || (JSON.stringify(output) === JSON.stringify(PAR) && JSON.stringify(state) === JSON.stringify(LIGHT_RELEASED)))).toBe(true);
      stop();
    });

    it('drives one Bluetooth lamp, however many lights say Bluetooth', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, { ...LIGHTS, lights: [LIGHTS.lights[0], { ...LIGHTS.lights[0], id: 'second' }] });
      await settle();
      expect(bridge.said.has('lamp')).toBe(true);
      expect(bridge.said.has('second')).toBe(false);
      stop();
    });

    it('tells the app to forget a light taken out of the list', async () => {
      playing();
      const { applyLightSettings } = await import('../../src/light/lightSettings');
      const bridge = { ...makeLightsBridge(['bluetooth', 'dmx']), forgetLight: vi.fn(async () => {}) };
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      applyLightSettings({ ...LIGHTS, lights: [LIGHTS.lights[0]] });
      await settle();
      expect(bridge.forgetLight).toHaveBeenCalledWith('par');
      stop();
    });

    it('keeps each light\'s status, says why a light is not driven, and forgets it all on stop', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth']);
      bridge.setLight.mockImplementation(async () => 'connecting');
      const stop = await startLightOut(bridge, { ...LIGHTS, lights: [...LIGHTS.lights, { ...LIGHTS.lights[0], id: 'second' }] });
      await settle();
      expect(getLightControl().outputs).toEqual(['bluetooth']);
      expect(getLightControl().status).toEqual({ lamp: 'connecting', par: 'unsupported', second: 'second-lamp' });
      stop();
      expect(getLightControl()).toEqual({ outputs: [], status: {}, held: [] });
    });

    it('flashes a light it is asked to identify, then lets it follow again', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      const before = bridge.last('par');
      identifyLight('par');
      await vi.advanceTimersByTimeAsync(IDENTIFY_FLASH_MS * 3);
      const flashes = bridge.said.get('par')!.filter((state) => 'kelvin' in state.color && state.color.kelvin === 5600);
      expect(new Set(flashes.map((state) => state.intensity))).toEqual(new Set([1, 0.05]));
      // The lamp beside it is not flashed.
      expect(bridge.said.get('lamp')!.some((state) => state.intensity === 0.05)).toBe(false);
      await vi.advanceTimersByTimeAsync(IDENTIFY_MS);
      await settle();
      expect(bridge.last('par')).toEqual(before);
      stop();
    });

    it('a hold during a flash ends the flash at once, where the light was', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      const before = bridge.last('par');
      identifyLight('par');
      await vi.advanceTimersByTimeAsync(IDENTIFY_FLASH_MS);
      holdLight('par', true);
      await vi.advanceTimersByTimeAsync(LIGHT_OUT.sendIntervalMs * 3);
      expect(bridge.last('par')).toEqual(before);
      const sent = bridge.said.get('par')!.length;
      await vi.advanceTimersByTimeAsync(IDENTIFY_MS);
      expect(bridge.said.get('par')!.length).toBe(sent);
      holdLight('par', false);
      stop();
    });

    it('holds a light where it is until it is let go', async () => {
      playing();
      const { changeLightSettings: change } = await import('../../src/light/lightSettings');
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      const held = bridge.last('par');
      holdLight('par', true);
      change((draft) => { draft.lights[1].intensity = 0.4; });
      await settle();
      expect(bridge.last('par')).toEqual(held);
      holdLight('par', false);
      await settle();
      expect(bridge.last('par')?.intensity).toBeCloseTo(0.2);
      // A held light taken out of the list does not leave its hold to the next light given its id.
      holdLight('par', true);
      change((draft) => { draft.lights = draft.lights.filter((light) => light.id !== 'par'); });
      await settle();
      expect(getLightControl().held).toEqual([]);
      stop();
    });

    it('asks a still DMX light for its status each second, only while somebody looks', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      const calls = () => bridge.setLight.mock.calls.filter(([id]) => id === 'par').length;
      const quiet = calls();
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls()).toBe(quiet);
      bridge.setLight.mockImplementation(async () => 'blocked');
      const lampCalls = () => bridge.setLight.mock.calls.filter(([id]) => id === 'lamp').length;
      const lampBefore = lampCalls();
      const unwatch = subscribeLightControl(() => {});
      await vi.advanceTimersByTimeAsync(1100);
      expect(calls()).toBeGreaterThan(quiet);
      expect(getLightControl().status.par).toBe('blocked');
      // The lamp is never asked again: it reports through its own sends.
      expect(lampCalls()).toBe(lampBefore);
      unwatch();
      await settle();
      const after = calls();
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls()).toBe(after);
      stop();
    });

    it('says a light the app refuses is in error', async () => {
      playing();
      const bridge = makeLightsBridge(['bluetooth', 'dmx']);
      bridge.setLight.mockImplementation(async (id: string) => {
        if (id === 'par') throw new Error('A DMX light must be on the local network.');
        return 'ready';
      });
      const stop = await startLightOut(bridge, LIGHTS);
      await settle();
      expect(getLightControl().status).toMatchObject({ lamp: 'ready', par: 'error' });
      stop();
    });
  });
});
