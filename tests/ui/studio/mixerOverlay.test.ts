// @vitest-environment jsdom
/**
 * The mixer overlay: which faders it draws for the bodies and dimensions the voice runs, and where a
 * fader's value goes (the Studio's rack through `StageSlots.setLevel`, or the running voice in play).
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { MixerToggle } from '../../../src/ui/react/regions/MixerOverlay';
import { StageSlotsContext, type StageSlots } from '../../../src/ui/react/regions/stageSlots';
import { TooltipProvider } from 'plantasia.space-design/react';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { mixerOf, rackOf, startingRack, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { isChannel } from '../../../src/rack/constants';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

// The shared numeric keypad, recorded: what a readout opens it with, and what a confirmed entry does.
const keypadOpen = vi.fn();
vi.mock('../../../src/ui/react/numeric-keyboard/NumericKeyboardProvider', () => ({
  useNumericKeyboard: () => ({ open: keypadOpen }),
  NumericKeyboardProvider: ({ children }: { children?: unknown }) => children,
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  // jsdom has no matchMedia; the overlay asks it for reduced motion when it closes.
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});

const WORLD = ['EW::I', 'EW::II', 'EW::III'];
const channel = (slotId: string, level?: number) => ({ slotId, moduleId: 'ps.channel', params: (level === undefined ? {} : { level }) as Record<string, number> });

function voice() {
  // A MIDI controller that records the learn targets registered on it.
  const targets = new Map<string, { id: string; componentId: string; componentType: string; onValue(value: number): void; valuePosition(): number | null }>();
  const midiController = {
    registerMidiLearnTarget: (binding: never) => { const b = binding as { id: string; componentId: string; componentType: string; onValue(value: number): void; valuePosition(): number | null }; targets.set(b.id, b); },
    unregisterMidiLearnTarget: (id: string) => { targets.delete(id); },
  };
  const engine = {
    setModuleChain: vi.fn(async () => true),
    setModuleParam: vi.fn(() => true),
    setModuleBypass: vi.fn(() => true),
    setMixer: vi.fn(),
    setMoon: vi.fn(),
    setBusRouting: vi.fn(async () => true),
    // Each meter's tap, recorded: what a fader reads and that it lets go.
    createInputTap: vi.fn(() => ({ read: () => [0.5, 0.2], dispose: vi.fn() })),
    createDimensionLevelTap: vi.fn(() => ({ read: () => [0.1, 0.3], dispose: vi.fn() })),
  };
  const dimensionProvider = {
    // Two World dimensions are on: the third is not in the list.
    getAvailableDimensions: () => WORLD.slice(0, 2).map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const context = createEngineContext({
    parameterManager: new ParameterManager(), audioEngineProvider: () => engine, dimensionProvider, midiController,
  } as unknown as Parameters<typeof createEngineContext>[0]);
  return { engine, context, targets };
}

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function mount(context: ReturnType<typeof voice>['context'], slots: StageSlots | null) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(h(TooltipProvider, null, h(EngineProvider, { value: context }, h(StageSlotsContext.Provider, { value: slots }, h(MixerToggle)))));
  });
  return container;
}

/** Opens the overlay from the rail's toggle. */
const open = async () => {
  const button = document.querySelector<HTMLElement>('[data-slot="corner-button"]');
  expect(button).not.toBeNull();
  await act(async () => { button!.click(); });
};
const faders = () => [...document.querySelectorAll<HTMLElement>('.orbiters-mixer .orbiters-gain-rail__slider-wrap [role="slider"]')];
const sendKnobs = () => [...document.querySelectorAll<HTMLElement>('.orbiters-mixer__send [role="slider"]')];
const labels = () => [...document.querySelectorAll('[role="group"][aria-label]')].map((g) => g.getAttribute('aria-label'));

describe('the mixer overlay', () => {
  it('draws nothing while no dimension runs', async () => {
    const { context } = voice();
    const container = await mount(context, null);
    expect(container.querySelector('[data-slot="corner-button"]')).toBeNull();
  });

  it("draws a body fader and a fader per dimension, always — a body's level and its dimensions' stay apart", async () => {
    const { context } = voice();
    await context.modules.setChain('EW::I', [channel('w1', -6)]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    await context.modules.setChain('moon:I', [channel('m1')]);
    await mount(context, null);
    await open();
    // Each World dimension carries its sends to the Moon above its fader.
    expect(labels()).toEqual(['Mixer', 'World', 'Sends to the Moon', 'Sends to the Moon', 'Moon']);
    const names = [...document.querySelectorAll('.orbiters-mixer__name')].map((n) => n.textContent);
    // World: its level (a glyph) + I + II. Moon: its level + its one dimension.
    expect(names).toEqual(['', 'I', 'II', '', 'I']);
    // The Moon's body level is its own (default −3), not its one dimension's.
    expect(document.body.textContent).toContain('−3.0');
  });

  it("gives each World dimension one send knob per Moon dimension that is on, the Channel's own send", async () => {
    const { context, engine } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    await context.modules.setChain('moon:I', [channel('m1')]);
    await context.modules.setChain('moon:II', [channel('m2')]);
    await mount(context, null);
    await open();
    // Two World dimensions, two Moon dimensions on: two knobs each, and none on the Moon's columns.
    expect(sendKnobs().length).toBe(4);
    // Which Moon dimension each row goes to is said once, above the World's own fader.
    expect([...document.querySelectorAll('.orbiters-mixer__send-legend')].map((n) => n.textContent)).toEqual(['I', 'II']);
    // In play the knob writes the running voice's Channel send, the one the Dimensions tab turns.
    await act(async () => {
      sendKnobs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(engine.setModuleParam).toHaveBeenCalledWith('EW::I', 'w1', 'sendII', expect.any(Number));
  });

  it("opens the numeric keypad from a send's readout, over the send's own range", async () => {
    const { context, engine } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('moon:I', [channel('m1')]);
    await mount(context, null);
    await open();
    keypadOpen.mockClear();
    const readout = document.querySelector<HTMLElement>('.orbiters-mixer__send .orbiters-gain-rail__value')!;
    await act(async () => { (readout.querySelector<HTMLElement>('[data-variant]') ?? readout).click(); });
    const request = keypadOpen.mock.calls[0][0];
    expect(request).toMatchObject({ min: -60, max: 6, step: 1, defaultValue: -60 });
    await act(async () => { request.onSubmit({ targetValue: -12, interpolationDuration: 0 }); });
    expect(engine.setModuleParam).toHaveBeenLastCalledWith('EW::I', 'w1', 'sendI', -12);
  });

  it('draws no send knobs while the Moon has no dimension on', async () => {
    const { context } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await mount(context, null);
    await open();
    expect(sendKnobs().length).toBe(0);
  });

  it("lands a send in the saved rack as any module value from the stage", async () => {
    const { context } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('moon:I', [channel('m1')]);
    const setSlotParams = vi.fn();
    await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setSlotParams });
    await open();
    await act(async () => {
      sendKnobs()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(setSlotParams).toHaveBeenCalledWith('EW::I', 'w1', { sendI: expect.any(Number) }, expect.any(Boolean));
  });

  it("writes a dimension's Channel level to the running voice in play, and leaves the body's alone", async () => {
    const { context, engine } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    await mount(context, null);
    await open();
    const sliders = faders();
    expect(sliders.length).toBe(3);
    await act(async () => {
      sliders[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(engine.setModuleParam).toHaveBeenCalledWith('EW::I', 'w1', 'level', -1);
    await act(async () => {
      sliders[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    // The body's level is the Main mix's: no Studio rack, no Main mix, so its fader doesn't move.
    expect(context.modules.getMixer().worldLevel).toBe(0);
  });

  it("keeps a one-dimension body's level apart from its dimension's", async () => {
    const { context, engine } = voice();
    await context.modules.setChain('moon:I', [channel('m1')]);
    await mount(context, null);
    await open();
    const sliders = faders();
    expect(sliders.length).toBe(2);
    await act(async () => {
      sliders[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(context.modules.getMixer().moonLevel).toBe(-3);
    await act(async () => {
      sliders[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(engine.setModuleParam).toHaveBeenCalledWith('moon:I', 'm1', 'level', -1);
  });

  it("lands in the saved rack the way the Studio's setLevel writes it", () => {
    const session = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: withBodies(startingRack()) }, persist: vi.fn() });
    const rack = () => session.docStore.getSnapshot().doc.rack as Rack;
    const channelOf = (body: 'world' | 'moon') => rackOf(rack(), body, 'I').find(isChannel)!;
    session.setMixerParam({ key: 'moonLevel', value: -12 }, 'commit');
    expect(mixerOf(rack()).moonLevel).toBe(-12);
    session.setModuleParam({ body: 'moon', dimension: 'I', slotId: channelOf('moon').slotId, key: 'level', value: -9 }, 'commit');
    expect(channelOf('moon').params?.level).toBe(-9);
    expect(channelOf('world').params?.level).toBeUndefined();
  });

  it('hands a Studio the level to save, and still moves the running one a mapped axis drives', async () => {
    const { context, engine } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    const setLevel = vi.fn();
    await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel });
    await open();
    const sliders = faders();
    await act(async () => { sliders[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    await act(async () => { sliders[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    // A body moves by its own step (0.5), a dimension by its Channel's (1).
    expect(setLevel).toHaveBeenCalledWith({ body: 'world' }, -0.5, false);
    expect(setLevel).toHaveBeenCalledWith({ body: 'world', dimension: 'II' }, -1, false);
    // The body's level also runs now, over what an axis drives.
    expect(context.modules.getMixer().worldLevel).toBe(-0.5);
    // The hand also writes the running value, so a level an axis maps follows the fader too.
    expect(engine.setModuleParam).toHaveBeenCalledWith('EW::II', 'w2', 'level', -1);
  });

  it('opens the shared numeric keypad from every readout, as the output does, and lands a typed value', async () => {
    const { context, engine } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    const setLevel = vi.fn();
    await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel });
    await open();
    const readouts = [...document.querySelectorAll<HTMLElement>('.orbiters-mixer__column > .orbiters-gain-rail__value')];
    expect(readouts.length).toBe(3);
    keypadOpen.mockClear();
    // A press on the number itself (the control inside the readout's wrapper).
    const pressable = readouts[1].querySelector<HTMLElement>('[data-variant]') ?? readouts[1];
    await act(async () => { pressable.click(); });
    expect(keypadOpen).toHaveBeenCalledTimes(1);
    const request = keypadOpen.mock.calls[0][0];
    expect(request).toMatchObject({ min: -60, max: 6, step: 1, defaultValue: 0, interpolate: true });
    // Typed -12 dB with no ramp: one live write and the commit.
    await act(async () => { request.onSubmit({ targetValue: -12, interpolationDuration: 0 }); });
    expect(setLevel).toHaveBeenCalledWith({ body: 'world', dimension: 'I' }, -12, false);
    expect(setLevel).toHaveBeenCalledWith({ body: 'world', dimension: 'I' }, -12, true);
    expect(engine.setModuleParam).toHaveBeenCalledWith('EW::I', 'w1', 'level', -12);
  });

  it("gives every fader a live meter on what it controls, and lets the taps go with the overlay", async () => {
    const { context, engine } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    await context.modules.setChain('moon:I', [channel('m1')]);
    await mount(context, null);
    // Closed: nothing is tapped.
    expect(engine.createInputTap).not.toHaveBeenCalled();
    await open();
    // The sliders' own frame loop reads their sources; each read opens its tap on the engine.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(engine.createInputTap).toHaveBeenCalledWith('world');
    expect(engine.createInputTap).toHaveBeenCalledWith('moon');
    expect(engine.createDimensionLevelTap).toHaveBeenCalledWith('EW::I');
    expect(engine.createDimensionLevelTap).toHaveBeenCalledWith('EW::II');
    expect(engine.createDimensionLevelTap).toHaveBeenCalledWith('moon:I');
    expect(engine.createDimensionLevelTap).not.toHaveBeenCalledWith('EW::III');
  });

  it("labels the output with the Star's glyph while open, and reads MIX closed", async () => {
    const { context } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await mount(context, null);
    const button = document.querySelector<HTMLElement>('[data-slot="corner-button"]')!;
    expect(button.textContent).toContain('MIX');
    await open();
    expect(button.textContent).not.toContain('MIX');
    expect(button.querySelector('svg')).not.toBeNull();
  });

  it("leaves a body's level out of the MIDI targets where nothing can set it (play)", async () => {
    const { context, targets } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('EW::II', [channel('w2')]);
    await mount(context, null);
    expect([...targets.values()].map((t) => t.componentId).filter((id) => !id.endsWith('-on')).sort()).toEqual(['mixer-world-I', 'mixer-world-II']);
  });

  it('makes every channel switch a MIDI target a press flips, open or closed', async () => {
    const { context, targets } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await context.modules.setChain('moon:I', [channel('m1')]);
    const setMixSwitch = vi.fn();
    await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel: vi.fn(), setMixSwitch });
    const switches = () => [...targets.values()].map((t) => t.componentId).filter((id) => id.endsWith('-on')).sort();
    expect(switches()).toEqual(['mixer-moon-I-on', 'mixer-moon-on', 'mixer-world-I-on', 'mixer-world-on']);
    const byComponent = (id: string) => [...targets.values()].find((t) => t.componentId === id)!;
    // A press flips it; holding and letting go do nothing more; the next press flips it again.
    await act(async () => { byComponent('mixer-world-I-on').onValue(90); });
    await act(async () => { byComponent('mixer-world-I-on').onValue(90); });
    await act(async () => { byComponent('mixer-world-I-on').onValue(0); });
    expect(setMixSwitch).toHaveBeenCalledTimes(1);
    expect(setMixSwitch).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'mute', body: 'world', dimension: 'I', on: true }));
    await open();
    expect(switches()).toEqual(['mixer-moon-I-on', 'mixer-moon-on', 'mixer-world-I-on', 'mixer-world-on']);
    await act(async () => { byComponent('mixer-moon-on').onValue(127); });
    expect(setMixSwitch).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'mute', body: 'moon', on: true }));
    // Two quick presses before the mix renders flip it twice: back on.
    setMixSwitch.mockClear();
    byComponent('mixer-world-on').onValue(127);
    byComponent('mixer-world-on').onValue(0);
    byComponent('mixer-world-on').onValue(127);
    expect(setMixSwitch.mock.calls.map(([change]) => change.on)).toEqual([true, false]);
  });

  it("keeps a closed mixer's anchors out of learn mode: hidden, with no box to learn on", async () => {
    const { context } = voice();
    await context.modules.setChain('EW::I', [channel('w1')]);
    await mount(context, null);
    const anchors = document.querySelector<HTMLElement>('.orbiters-mixer__anchors')!;
    expect(anchors.hidden).toBe(true);
  });

  it('makes every fader and send a MIDI target that sweeps its range, open or closed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { context, targets } = voice();
      await context.modules.setChain('EW::I', [channel('w1')]);
      await context.modules.setChain('EW::II', [channel('w2')]);
      await context.modules.setChain('moon:I', [channel('m1')]);
      const setLevel = vi.fn();
      await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel });
      // Closed: the anchors keep them registered, one per fader.
      const componentIds = () => [...targets.values()].map((t) => t.componentId).filter((id) => !id.endsWith('-on')).sort();
      expect(componentIds()).toEqual(['mixer-moon', 'mixer-moon-I', 'mixer-world', 'mixer-world-I', 'mixer-world-I-send-I', 'mixer-world-II', 'mixer-world-II-send-I']);
      await open();
      expect(componentIds()).toEqual(['mixer-moon', 'mixer-moon-I', 'mixer-world', 'mixer-world-I', 'mixer-world-I-send-I', 'mixer-world-II', 'mixer-world-II-send-I']);
      const byComponent = (id: string) => [...targets.values()].find((t) => t.componentId === id)!;
      expect(byComponent('mixer-world-II').componentType).toBe('value');
      // Each says where it is, so an endless encoder moves it from there: a dimension at 0 dB on its
      // -60…+6 fader, a send at its rest.
      expect(byComponent('mixer-world-II').valuePosition()).toBeCloseTo(60 / 66, 6);
      expect(byComponent('mixer-world-I-send-I').valuePosition()).toEqual(expect.any(Number));
      // CC 127 is the top (+6 dB), 0 the floor; the sweep is live, then one commit.
      setLevel.mockClear();
      await act(async () => { byComponent('mixer-world-II').onValue(127); });
      expect(setLevel).toHaveBeenLastCalledWith({ body: 'world', dimension: 'II' }, 6, false);
      await act(async () => { byComponent('mixer-world-II').onValue(0); });
      expect(setLevel).toHaveBeenLastCalledWith({ body: 'world', dimension: 'II' }, -60, false);
      expect(setLevel).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
      await act(async () => { vi.advanceTimersByTime(300); });
      expect(setLevel).toHaveBeenLastCalledWith({ body: 'world', dimension: 'II' }, -60, true);
      // A body's level through its own target.
      await act(async () => { byComponent('mixer-moon').onValue(127); });
      expect(setLevel).toHaveBeenLastCalledWith({ body: 'moon' }, 6, false);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('a keypad ramp', () => {
    const start = async () => {
      const { context, engine } = voice();
      await context.modules.setChain('EW::I', [channel('w1')]);
      await context.modules.setChain('EW::II', [channel('w2')]);
      const setLevel = vi.fn();
      await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel });
      await open();
      const readout = document.querySelectorAll<HTMLElement>('.orbiters-mixer__column > .orbiters-gain-rail__value')[1];
      keypadOpen.mockClear();
      await act(async () => { (readout.querySelector<HTMLElement>('[data-variant]') ?? readout).click(); });
      const request = keypadOpen.mock.calls[0][0];
      // −20 dB over one second.
      await act(async () => { request.onSubmit({ targetValue: -20, interpolationDuration: 1000 }); });
      return { context, engine, setLevel };
    };

    it('lands where it was going when the overlay closes, with its commit', async () => {
      vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
      try {
        const { setLevel } = await start();
        await act(async () => { vi.advanceTimersByTime(300); });
        expect(setLevel).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
        // Close the overlay: the toggle, pressed again.
        await act(async () => { document.querySelector<HTMLElement>('[data-slot="corner-button"]')!.click(); });
        expect(setLevel).toHaveBeenLastCalledWith({ body: 'world', dimension: 'I' }, -20, true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('is taken over by a hand on the fader: it stops writing and never commits', async () => {
      vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
      try {
        const { setLevel } = await start();
        await act(async () => { vi.advanceTimersByTime(300); });
        const sliders = faders();
        await act(async () => { sliders[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); });
        setLevel.mockClear();
        await act(async () => { vi.advanceTimersByTime(1500); });
        expect(setLevel).not.toHaveBeenCalledWith(expect.anything(), -20, true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('ranges', () => {
    const readouts = () => [...document.querySelectorAll<HTMLElement>('.orbiters-mixer__column > .orbiters-gain-rail__value')];
    const press = async (index: number) => {
      keypadOpen.mockClear();
      const readout = readouts()[index];
      await act(async () => { (readout.querySelector<HTMLElement>('[data-variant]') ?? readout).click(); });
      return keypadOpen.mock.calls[0][0];
    };

    it("takes each fader's range, step and rest from the parameter it sets", async () => {
      const { context } = voice();
      await context.modules.setChain('EW::I', [channel('w1')]);
      await context.modules.setChain('moon:I', [channel('m1')]);
      await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel: vi.fn() });
      await open();
      // World body, World I, Moon body, Moon I.
      expect(await press(0)).toMatchObject({ min: -60, max: 6, step: 0.5, defaultValue: 0 });
      expect(await press(1)).toMatchObject({ min: -60, max: 6, step: 1, defaultValue: 0 });
      expect(await press(2)).toMatchObject({ min: -60, max: 6, step: 0.5, defaultValue: -3 });
    });

    it('lands a value typed past the range on its end, for a body and a dimension', async () => {
      const { context, engine } = voice();
      await context.modules.setChain('EW::I', [channel('w1')]);
      const setLevel = vi.fn();
      await mount(context, { studio: true, bodies: { picked: 'world', pick: () => undefined, enabled: () => true }, setLevel });
      await open();
      // 600 dB on the dimension: the top of its range, 6.
      let request = await press(1);
      await act(async () => { request.onSubmit({ targetValue: 600, interpolationDuration: 0 }); });
      expect(setLevel).toHaveBeenLastCalledWith({ body: 'world', dimension: 'I' }, 6, true);
      expect(engine.setModuleParam).toHaveBeenLastCalledWith('EW::I', 'w1', 'level', 6);
      // −600 dB on the body: its floor.
      request = await press(0);
      await act(async () => { request.onSubmit({ targetValue: -600, interpolationDuration: 0 }); });
      expect(setLevel).toHaveBeenLastCalledWith({ body: 'world' }, -60, true);
      expect(context.modules.getMixer().worldLevel).toBe(-60);
    });
  });
});
