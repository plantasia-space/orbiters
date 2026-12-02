// @vitest-environment jsdom
/**
 * Play's monitor lets a screen take touches only when it has controls of its own: corners and
 * crosshairs, and a channel strip's taps (Solo, Mute, Pre / Post) and sliders (Level, Pan, sends).
 * The Main mix is no slot: its screen writes the Star's mixer, into the Studio's rack under its stage
 * and into the running voice in play.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { screenTakesInput } from '../../../src/audio/modules/screenControls';
import { useMixerWrite } from '../../../src/ui/react/regions/generatorSlot';
import { StageSlotsContext, type StageSlots } from '../../../src/ui/react/regions/stageSlots';
import { moduleScreenProps, panelName } from '../../../src/audio/modules/panel';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { STAR_MIXER_DEFINITION } from '../../../src/audio/modules/starMixer';

const modules = vi.hoisted(() => ({ setMixerParam: vi.fn() }));
const runPlay = vi.hoisted(() => vi.fn());
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({
  useEngineModules: () => modules,
  useEngineDims: () => ({ active: () => null, subscribe: () => () => {} }),
  useEngineVoiceId: () => null,
}));
vi.mock('../../../src/ui/react/engine/playCapabilities', () => ({ runPlay }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.clearAllMocks();
});

const handlers = { onParamChange: () => {}, onParamCommit: () => {}, onParamsCommit: () => {} };
const screenOf = (definition: Parameters<typeof moduleScreenProps>[0]) => moduleScreenProps(definition, {}, handlers)!;

describe("a monitor screen's own controls", () => {
  it('count corners, crosshairs, taps and sliders; an empty list is none', () => {
    const tap = { c: [0, 0] as [number, number], label: 'Mute', onTap: () => {} };
    expect(screenTakesInput({})).toBe(false);
    expect(screenTakesInput({ taps: [], crosshairs: [] })).toBe(false);
    expect(screenTakesInput({ taps: [tap] })).toBe(true);
    expect(screenTakesInput({ taps: () => [tap] })).toBe(true);
    expect(screenTakesInput({ sliders: () => [] })).toBe(true);
    expect(screenTakesInput({ corners: {} as never })).toBe(true);
  });

  it('make the channel strips and the Main mix touchable, with nothing but their taps and sliders', () => {
    for (const definition of [MODULE_CATALOG.get('ps.channel')!, STAR_MIXER_DEFINITION]) {
      const screen = screenOf(definition);
      expect(screen.corners ?? screen.crosshairs, definition.id).toBeUndefined();
      expect(screenTakesInput(screen), definition.id).toBe(true);
    }
  });
});

describe("the Main mix screen's writes", () => {
  function mount(slots: Partial<StageSlots> | null) {
    let write: ReturnType<typeof useMixerWrite> | null = null;
    const Probe = () => {
      write = useMixerWrite();
      return null;
    };
    root = createRoot(document.createElement('div'));
    act(() => root!.render(h(StageSlotsContext.Provider, { value: slots as StageSlots | null }, h(Probe))));
    return write!;
  }

  it("go into the Studio's rack under its stage, a gesture's previews then its commit", () => {
    const setMixerParam = vi.fn();
    const write = mount({ studio: true, setMixerParam });
    write({ worldLevel: -6 }, false);
    write({ worldLevel: -9, pan: 3 }, true);
    expect(setMixerParam.mock.calls).toEqual([['worldLevel', -6, false], ['worldLevel', -9, true]]);
    expect(modules.setMixerParam).not.toHaveBeenCalled();
  });

  it('go into the running voice in play, held until the gesture ends', () => {
    const write = mount(null);
    write({ moonLevel: -12 }, false);
    write({ moonMute: 'on' }, true);
    expect(modules.setMixerParam.mock.calls).toEqual([['moonLevel', -12, { held: true }]]);
    // A switch is the mix's: the play action that can clear the others with ⌘.
    expect(runPlay).toHaveBeenCalledWith('mix.setSwitch', { kind: 'mute', body: 'moon', on: true, only: false });
  });
});

describe("a monitor screen's name", () => {
  it("is its panel's: the Channel by the body it sits on, the Main mix by its own", () => {
    const channel = MODULE_CATALOG.get('ps.channel')!;
    expect(panelName(channel, { body: 'world' })).toBe('World channel');
    expect(panelName(channel, { body: 'moon' })).toBe('Moon channel');
    expect(panelName(STAR_MIXER_DEFINITION, {})).toBe('Main mix');
    expect(panelName(MODULE_CATALOG.get('ps.trackPlayer')!, {})).toBe('Audio player');
  });
});
