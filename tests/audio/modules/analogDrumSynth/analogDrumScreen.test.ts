import { describe, expect, it, vi } from 'vitest';
import type { ModuleScreenSceneFrame, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { analogDrumSynthModule } from '../../../../src/audio/modules/instruments/analogDrumSynth/v1/index';
import { PAD_GROUP, analogDrumScreen, kitScene, padLevels, padWave, tuneText } from '../../../../src/audio/modules/instruments/analogDrumSynth/v1/screen';
import { PADS, kitPads, muteKey } from '../../../../src/audio/modules/instruments/analogDrumSynth/v1/pads';
import { moduleScreenProps } from '../../../../src/audio/modules/panel';
import { hasScreen, listParams, validateDefinition, type ModuleDefinition, type ParamValues } from '../../../../src/audio/modules/schema';

const definition = analogDrumSynthModule as unknown as ModuleDefinition;
const values: ParamValues = Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default]));
const frame: ModuleScreenSceneFrame = { half: 0.75, unit: 270 };
const tapsOf = (screen: ReturnType<typeof analogDrumScreen>): ModuleScreenTap[] => (typeof screen.taps === 'function' ? screen.taps(frame) : screen.taps ?? []) as ModuleScreenTap[];
const roughness = (wave: number[]) => wave.reduce((sum, w, i) => sum + Math.abs(w - wave[(i + 1) % wave.length]), 0);

describe('the Analog Drum Synth\'s screen', () => {
  it('gives the module a screen a monitor can show, and its definition stays sound', () => {
    expect(hasScreen(definition)).toBe(true);
    expect(validateDefinition(definition).errors).toEqual([]);
  });

  it('lights the pad whose key sounds, fading with its envelope', () => {
    const struck = { voices: [{ t: 0.005, off: null, key: PADS[1].key }] };
    const { level, t } = padLevels(values, struck);
    expect(level[1]).toBeGreaterThan(0.04);
    expect(level.filter((a) => a > 0)).toHaveLength(1);
    expect(t[1]).toBe(0.005);
    expect(padLevels(values, { voices: [{ t: 30, off: null, key: PADS[1].key }] }).level[1]).toBeLessThan(level[1]);
  });

  it('draws sixteen rings, the sounding one filled, a muted one dashed', () => {
    const lights = padLevels(values, { voices: [{ t: 0.005, off: null, key: PADS[0].key }] });
    const scene = kitScene({ ...values, [muteKey(3)]: 1 }, 1, lights, frame);
    const rings = scene.filter((item) => item.close && (item.pts?.length ?? 0) > 50);
    expect(rings).toHaveLength(16);
    expect(rings[0].fill).toBe('accent');
    expect(rings[2].dash).toBeTruthy();
    expect(rings[1].fill).toBeUndefined();
  });

  it('draws each pad\'s wave from its values: Tone down smooths it, Tune up adds waves', () => {
    const hat = 5;
    const dark = padWave({ ...values, tone: -2 }, hat, Infinity, 0);
    const bright = padWave({ ...values, tone: 2 }, hat, Infinity, 0);
    expect(roughness(dark)).toBeLessThan(roughness(bright));
    const crossings = (wave: number[]) => wave.filter((w, i) => (w < 0) !== (wave[(i + 1) % wave.length] < 0)).length;
    expect(crossings(padWave({ ...values, tune: 12 }, 1, Infinity, 0))).toBeGreaterThan(crossings(padWave(values, 1, Infinity, 0)));
  });

  it('a tap picks the pad and plays it; Shift-tap mutes it, and a muted pad only picks', () => {
    const onPageChange = vi.fn();
    const onAudition = vi.fn();
    const onParamCommit = vi.fn();
    const taps = tapsOf(analogDrumScreen(values, { onPageChange, onAudition, onParamCommit }));
    expect(taps).toHaveLength(16);
    taps[1].onTap();
    expect(onPageChange).toHaveBeenCalledWith(PAD_GROUP, 1);
    expect(onAudition).toHaveBeenCalledWith(PADS[1].key, expect.any(Number));
    taps[1].onAlt?.();
    expect(onParamCommit).toHaveBeenCalledWith(muteKey(2), 1);

    onAudition.mockClear();
    const mutedTaps = tapsOf(analogDrumScreen({ ...values, [muteKey(2)]: 1 }, { onPageChange, onAudition, onParamCommit }));
    mutedTaps[1].onTap();
    expect(onAudition).not.toHaveBeenCalled();
    mutedTaps[1].onAlt?.();
    expect(onParamCommit).toHaveBeenLastCalledWith(muteKey(2), 0);
  });

  it('a muted pad leaves the kit: its key reaches no lane', () => {
    expect(kitPads(values).map((pad) => pad.key)).toContain(PADS[4].key);
    expect(kitPads({ ...values, [muteKey(5)]: 1 }).map((pad) => pad.key)).not.toContain(PADS[4].key);
  });

  it('holds the kit\'s four in its corners, Tone and Drive momentary', () => {
    const screen = moduleScreenProps(definition, values, { onParamChange: () => {}, onParamCommit: () => {} });
    const corners = screen?.corners;
    expect(corners?.topLeft?.label).toBe('Tune');
    expect(corners?.bottomLeft?.label).toBe('Decay');
    expect(corners?.topRight?.control).toMatchObject({ kind: 'drag', part: 'ladder', momentary: true });
    expect(corners?.bottomRight?.control).toMatchObject({ kind: 'drag', part: 'ladder', momentary: true });
    expect(corners?.topLeft?.control).not.toHaveProperty('momentary');
  });

  it('names the picked pad; a monitor, which picks none, names the pad sounding', () => {
    expect(analogDrumScreen(values, { pages: { [PAD_GROUP]: 1 } }).stateLabel).toBe('02 Snare');
    expect(analogDrumScreen(values).stateLabel).toBe('16 pads');
    expect(analogDrumScreen(values, { context: { voices: [{ t: 0.005, off: null, key: PADS[3].key }] } }).stateLabel).toBe('04 Clap');
    const circled = (screen: ReturnType<typeof analogDrumScreen>) => (typeof screen.scene === 'function' ? screen.scene(frame) : []).some((item) => item.c && item.ink === 'accent');
    expect(circled(analogDrumScreen(values))).toBe(false);
    expect(circled(analogDrumScreen(values, { pages: { [PAD_GROUP]: 0 } }))).toBe(true);
  });

  it('shows a fractional Tune to one place on its numeral', () => {
    expect(tuneText(0.5)).toBe('0.5');
    expect(tuneText(-3)).toBe('-3');
    expect(tuneText(-2.46)).toBe('-2.5');
  });

  it('closes every ring: Osc 2 turns a whole number of times', () => {
    for (let pad = 1; pad <= 16; pad += 1) {
      const wave = padWave(values, pad, Infinity, 0);
      const step = Math.max(...wave.map((w, i) => Math.abs(w - wave[(i + 1) % wave.length])));
      expect(Math.abs(wave[wave.length - 1] - wave[0])).toBeLessThanOrEqual(step + 1e-9);
    }
  });

  it('dims when bypassed', () => {
    expect(analogDrumScreen(values).state).toBe('engaged');
    expect(analogDrumScreen(values, { bypassed: true }).state).toBe('bypassed');
  });
});
