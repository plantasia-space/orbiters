// @vitest-environment node
/**
 * Parametric EQ, rendered through its committed wasm (the artifact `npm run faust:build` writes): the
 * bit-transparent defaults, the pin that keeps the screen's curves (`screen.ts`) drawing what the
 * `.dsp` does, and the panel the manifest turns into.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { FaustMonoDspGenerator as FaustMonoDspGeneratorClass } from '@grame/faustwasm/dist/esm/index.js';
import type { ModulePanelModes, ModuleScreenPointMarker } from 'plantasia.space-design/react/module-components';

import GENERATED from '../../../../src/audio/modules/engines/faust/generated/parametricEq.js';
import parametricEqModule, { PARAMETRIC_EQ_MANIFEST } from '../../../../src/audio/modules/audio-effects/parametricEq/latest';
import { bandDb, bwOf, qOf, responseDb, parametricEqScreen } from '../../../../src/audio/modules/audio-effects/parametricEq/v1/screen';
import { enumOptions, isMappable, listParams, validateDefinition, type ParamValue, type ParamValues } from '../../../../src/audio/modules/schema';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import type { FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';

// The test runs in node, which has Buffer; the project carries no node types, so only this is declared.

const SAMPLE_RATE = 48000;
// si.smoo settles in well under half a second; measure after that.
const SETTLE = SAMPLE_RATE / 2;
const MEASURE = SAMPLE_RATE / 4;

let FaustMonoDspGenerator: typeof FaustMonoDspGeneratorClass;
let wasmModule: WebAssembly.Module;
const address: Record<string, string> = {};

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  ({ FaustMonoDspGenerator } = await import('@grame/faustwasm/dist/esm/index.js'));
  wasmModule = await WebAssembly.compile(Buffer.from(GENERATED.wasmBase64, 'base64'));
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(GENERATED.dspMeta.ui);
});

const DEFAULTS: ParamValues = Object.fromEntries(listParams(PARAMETRIC_EQ_MANIFEST).map(({ param }) => [param.key, param.default]));
/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: ParamValue): number => {
  const options = enumOptions(PARAMETRIC_EQ_MANIFEST, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};
/** One band's overrides, by band number: { 3: { On: 'on', Shape: 'bell', Gain: -4 } }. */
const bands = (o: Record<number, Record<string, number | string>>): ParamValues =>
  Object.fromEntries(Object.entries(o).flatMap(([n, fields]) => Object.entries(fields).map(([k, v]) => [`band${n}${k}`, v])));
/** Every band off: a clean slate to test one band alone. */
const ALL_OFF = bands(Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, { On: 'off' }])));

async function render(input: Float32Array, params: ParamValues = {}): Promise<Float32Array[]> {
  const processor = await new FaustMonoDspGenerator()
    .createOfflineProcessor(SAMPLE_RATE, 128, { module: wasmModule, json: JSON.stringify(GENERATED.dspMeta) });
  for (const [key, value] of Object.entries({ ...DEFAULTS, ...params })) {
    expect(address[key], `no compiled control for ${key}`).toBeDefined();
    processor.setParamValue(address[key], encode(key, value));
  }
  const channel = Float32Array.from(input);
  return processor.render([channel, channel.slice()], input.length);
}

const sine = (hz: number, n: number, peak = 0.25): Float32Array => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);

/** The settled gain, dB, of the compiled EQ at `hz`. */
async function measuredDb(hz: number, params: ParamValues): Promise<number> {
  const input = sine(hz, SETTLE + MEASURE);
  const [left] = await render(input, params);
  return 20 * Math.log10(rms(left.subarray(SETTLE)) / rms(input.subarray(SETTLE)));
}

describe('the definition', () => {
  it('validates, with its .dsp bound control for control', () => {
    expect(validateDefinition(parametricEqModule)).toEqual({ ok: true, errors: [] });
  });

  it('has 42 parameters, 26 of them mappable', () => {
    const params = listParams(PARAMETRIC_EQ_MANIFEST).map(({ param }) => param);
    expect(params).toHaveLength(42);
    expect(params.filter(isMappable)).toHaveLength(26);
  });
});

describe('neutral', () => {
  it.each<[string, ParamValues]>([
    ['defaults', {}],
    ['every band on at 0 dB', bands(Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, { On: 'on', Shape: 'bell' }])))],
    ['shelves and bells at 0 dB, Scale 200 %', { ...bands({ 3: { On: 'on', Shape: 'lowShelf' }, 5: { On: 'on', Q: 6 } }), scale: 200 }],
    ['gain on the off bands and the cuts', { ...bands({ 1: { Gain: 12 }, 3: { Gain: -9 }, 8: { Gain: 6 } }) }],
  ])('is bit-exact from the first sample: %s', async (_, params) => {
    const input = sine(997, 4096, 0.9);
    input[11] = 1;
    const [left, right] = await render(input, params);
    expect(left).toEqual(input);
    expect(right).toEqual(input);
  });
});

describe('the screen draws what the .dsp does', () => {
  it.each<[string, Record<string, number | string>, number[]]>([
    ['bell +6 dB, Q 1.4', { Shape: 'bell', Freq: 1000, Gain: 6, Q: 1.4 }, [250, 700, 1000, 1400, 4000]],
    ['bell −9 dB, Q 4', { Shape: 'bell', Freq: 500, Gain: -9, Q: 4 }, [300, 450, 500, 560, 800]],
    ['low shelf +8 dB', { Shape: 'lowShelf', Freq: 300, Gain: 8, Q: 0.71 }, [60, 200, 300, 450, 2000]],
    ['high shelf −6 dB, Q 1.5', { Shape: 'highShelf', Freq: 2000, Gain: -6, Q: 1.5 }, [400, 1400, 2000, 3000, 8000]],
    ['notch, Q 3', { Shape: 'notch', Freq: 1000, Q: 3 }, [500, 850, 1200, 2000]],
    ['low cut 12, resonant', { Shape: 'lowCut12', Freq: 400, Q: 2 }, [150, 300, 400, 600, 2000]],
    ['low cut 24', { Shape: 'lowCut24', Freq: 400, Q: 0.71 }, [150, 300, 400, 600, 2000]],
    ['high cut 12', { Shape: 'highCut12', Freq: 1500, Q: 0.71 }, [300, 1000, 1500, 2500]],
    ['high cut 24, resonant', { Shape: 'highCut24', Freq: 1500, Q: 1.5 }, [300, 1000, 1500, 2200]],
  ])('%s', async (_, band, hzs) => {
    const values = { ...DEFAULTS, ...ALL_OFF, ...bands({ 5: { On: 'on', ...band } }) };
    for (const hz of hzs) {
      const got = await measuredDb(hz, values);
      const want = responseDb(values, hz);
      // Past −40 dB the measurement is the noise floor, not the filter.
      if (want > -40) expect(Math.abs(got - want), `${hz} Hz: dsp ${got.toFixed(2)} dB, screen ${want.toFixed(2)} dB`).toBeLessThan(0.5);
    }
  });

  it('sums the bands, scales the gains and adds the trim', async () => {
    const values = {
      ...DEFAULTS, ...ALL_OFF, scale: 150, trim: -3,
      ...bands({ 2: { On: 'on', Shape: 'lowShelf', Freq: 120, Gain: 4 }, 4: { On: 'on', Freq: 1000, Gain: -5, Q: 2 }, 8: { On: 'on', Freq: 9000 } }),
    };
    for (const hz of [80, 400, 1000, 3000]) {
      const got = await measuredDb(hz, values);
      expect(Math.abs(got - responseDb(values, hz)), `${hz} Hz`).toBeLessThan(0.5);
    }
    // Scale 150 %: the bell's −5 dB reads as −7.5 at its centre (the other bands barely touch 1 kHz).
    expect(bandDb('bell', 1000, 1000, -7.5, 2)).toBeCloseTo(-7.5, 5);
  });

  it('stays finite with every band at its extreme', async () => {
    const values = { ...bands(Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, { On: 'on', Shape: n % 2 ? 'bell' : 'highShelf', Gain: 15, Q: 18, Freq: 20000 }]))), scale: 200, trim: 12 };
    const [left] = await render(sine(18000, SETTLE, 0.5), values);
    expect(left.every(Number.isFinite)).toBe(true);
  });
});

describe('the screen', () => {
  const sel = (index: number) => ({ pages: { band: index } });
  const points = (values: ParamValues, options = {}) => parametricEqScreen(values, options).markers as ModuleScreenPointMarker[];

  it('numbers eight points: circles for gain shapes, diamonds for cuts and the notch, hollow when off', () => {
    const ms = points(DEFAULTS, sel(3));
    expect(ms.map((m) => m.text)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(ms.map((m) => m.shape)).toEqual(['diamond', 'circle', 'circle', 'circle', 'circle', 'circle', 'circle', 'diamond']);
    expect(ms.map((m) => !!m.off)).toEqual([true, false, true, false, true, true, false, true]);
    expect(ms.filter((m) => m.selected).map((m) => m.id)).toEqual(['band4']);
  });

  it('is neutral and flat at defaults, and names the selected band', () => {
    const s = parametricEqScreen(DEFAULTS, sel(3));
    expect(s.state).toBe('neutral');
    expect(s.stateLabel).toBe('Band 4 · Bell');
    expect(s.layers!.some((l) => l.role === 'part')).toBe(false);
  });

  it('draws the spectrum only when the host gives one', () => {
    expect(parametricEqScreen(DEFAULTS).layers!.some((l) => l.role === 'spectrum')).toBe(false);
    expect(parametricEqScreen(DEFAULTS, { spectrum: [-20, -30, -40] }).layers![0].role).toBe('spectrum');
  });

  it('turns the width brackets into Q, and back', () => {
    for (const q of [0.3, 0.71, 1.4, 6]) expect(qOf(bwOf(q))).toBeCloseTo(q, 6);
    const writes: Array<[string, number | string]> = [];
    const ms = points({ ...DEFAULTS, band4Q: 1.4 }, { ...sel(3), onParamChange: (k: string, v: number | string) => writes.push([k, v]) });
    ms[3].width!.onValueChange!(bwOf(2));
    expect(writes).toEqual([['band4Q', 2]]);
  });

  it('drags a gain point as Freq and Gain, a diamond as Freq and Q', () => {
    const writes: Array<[string, number | string]> = [];
    const ms = points(DEFAULTS, { onParamChange: (k: string, v: number | string) => writes.push([k, v]) });
    ms[3].onValueChange!({ x: 812.345, y: 3.04 });
    ms[0].onValueChange!({ x: 45.678, y: 2.345 });
    expect(writes).toEqual([['band4Freq', 812], ['band4Gain', 3], ['band1Freq', 45.7], ['band1Q', 2.35]]);
  });

  it('switches a band on a double press, playing or not', () => {
    const writes: Array<[string, number | string]> = [];
    const sink = { onParamChange: (k: string, v: number | string) => writes.push([k, v]) };
    points(DEFAULTS, sink)[2].onDouble!();
    points(DEFAULTS, { ...sink, playing: true })[2].onDouble!();
    expect(writes).toEqual([['band3On', 'on'], ['band3On', 'on']]);
  });

  it('never switches a band a toggle holds, from the screen either', () => {
    const writes: Array<[string, number | string]> = [];
    const sink = (k: string, v: number | string) => writes.push([k, v]);
    const screen = modulePanelProps(parametricEqModule, {}, { onParamChange: sink, onParamCommit: sink, switches: { band3On: 'tX' } }).screen!;
    const markers = screen.markers as ModuleScreenPointMarker[];
    markers[2].onDouble!();
    markers[4].onDouble!();
    expect(writes.map(([k]) => k)).not.toContain('band3On');
    expect(writes.map(([k]) => k)).toContain('band5On');
  });

  it('selects a band from its point', () => {
    const picked: Array<[string, number]> = [];
    points(DEFAULTS, { onPageChange: (g: string, i: number) => picked.push([g, i]) })[6].onSelect!();
    expect(picked).toEqual([['band', 6]]);
  });

  it('keeps a driven band from being dragged: its point, or its width', () => {
    const ms = points(DEFAULTS, { onParamChange: () => {}, mappings: { band4Gain: { axis: 'y', range: [-8, 8] }, band2Q: { axis: 'x' } } });
    expect(ms[3].onValueChange).toBeUndefined();
    expect(ms[3].width!.onValueChange).toBeDefined();
    expect(ms[1].onValueChange).toBeDefined();
    expect(ms[1].width!.onValueChange).toBeUndefined();
  });

  it('draws a mapped gain as the point’s travel', () => {
    const ms = points(DEFAULTS, { mappings: { band4Gain: { axis: 'y', range: [-8, 8] } } });
    expect(ms[3].travel).toEqual({ x: undefined, y: [-8, 8], tag: 'y' });
    expect(ms[2].travel).toBeUndefined();
  });

  it('shows the untouched input when bypassed', () => {
    const s = parametricEqScreen({ ...DEFAULTS, band4Gain: 6 }, { bypassed: true });
    expect(s.state).toBe('bypassed');
    expect(s.markers).toEqual([]);
  });
});

describe('the panel', () => {
  const props = (values: ParamValues = {}, page = 0) =>
    modulePanelProps(parametricEqModule, { ...DEFAULTS, ...values }, { pages: { band: page }, onPageChange: () => {}, onParamChange: () => {} });

  it('is a Band strip of eight pages and the standard Output, with Scale in Dry/wet’s place', () => {
    const { groups } = props();
    expect(groups.map((g) => g.id)).toEqual(['band', 'output']);
    const [band, output] = groups;
    expect(band.strip).toBe('top');
    expect(band.pages!.map((p) => p.title)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const sets = band.pages![0].modes as readonly ModulePanelModes[];
    expect(sets.map((s) => [s.label, !!s.menu, !!s.enable, !!s.structural])).toEqual([['Shape', true, false, true], ['On', false, true, false]]);
    expect(band.pages![0].controls.map((c) => [c.id, c.kind])).toEqual([['band1Freq', undefined], ['band1Gain', undefined], ['band1Q', undefined]]);
    expect(output.controls.map((c) => c.id)).toEqual(['scale', 'trim']);
    expect(output.controls[0].format!(150)).toBe('150 %');
    expect(band.pages![3].controls[0].format!(750)).toBe('750 Hz');
    expect(band.pages![3].controls[0].format!(12500)).toBe('12.5 kHz');
  });

  it('marks Gain not applicable on the cuts and the notch, and keeps its value', () => {
    const { groups } = props({ band1Gain: 4, band5Shape: 'notch' });
    const gainOf = (i: number) => groups[0].pages![i].controls[1];
    expect(gainOf(0).na).toBe(true);
    expect(gainOf(0).value).toBe(4);
    expect(gainOf(0).naNote).toBe('not used by cuts or the notch');
    expect(gainOf(3).na).toBe(false);
    expect(gainOf(4).na).toBe(true);
  });

  it('locks a driven knob wherever it sits, a strip page included', () => {
    const { groups } = modulePanelProps(parametricEqModule, DEFAULTS, { mappings: { band4Freq: { axis: 'X', range: [200, 2000] } } });
    const freq = groups[0].pages![3].controls[0];
    expect(freq.locked).toBe(true);
    expect(freq.tag).toBe('X');
    expect(groups[0].pages![2].controls[0].locked).toBeUndefined();
  });

  it('follows the host’s selected band', () => {
    expect(props({}, 6).groups[0].page).toBe(6);
    expect(props({}, 6).screen!.stateLabel).toBe('Band 7 · High shelf');
  });
});
