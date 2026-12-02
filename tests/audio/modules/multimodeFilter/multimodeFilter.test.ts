// @vitest-environment node
/**
 * Multimode Filter, rendered through its committed wasm (the artifact `npm run faust:build` writes):
 * the pin that keeps the screen's curves (`screen.ts`) drawing what the `.dsp` does, the modulation
 * sum it reports as `cutoffNow`, and the panel the manifest turns into.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { FaustMonoDspGenerator as FaustMonoDspGeneratorClass } from '@grame/faustwasm/dist/esm/index.js';
import type { ModulePanelModes } from 'plantasia.space-design/react/module-components';

import GENERATED from '../../../../src/audio/modules/engines/faust/generated/multimodeFilter.js';
import multimodeFilterModule, { MULTIMODE_FILTER_MANIFEST } from '../../../../src/audio/modules/audio-effects/multimodeFilter/latest';
import {
  CUTOFF_NOW, cutoffNumeral, decodeCutoffNow, demoTrail, effectiveType, multimodeFilterScreen, recordTrail, responseDb,
} from '../../../../src/audio/modules/audio-effects/multimodeFilter/v1/screen';
import { DEFAULT_LFO_VALUES } from '../../../../src/input/lfoBankModel';
import { enumOptions, isMappable, listParams, validateDefinition, validateManifest, type ModuleDefinition, type ParamValue, type ParamValues } from '../../../../src/audio/modules/schema';
import { modulePanelProps, moduleScreenProps } from '../../../../src/audio/modules/panel';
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

const M = MULTIMODE_FILTER_MANIFEST;
const DEFAULTS: ParamValues = Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default]));
/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: ParamValue): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};

type Processor = Awaited<ReturnType<FaustMonoDspGeneratorClass['createOfflineProcessor']>>;
async function processor(params: ParamValues = {}): Promise<Processor> {
  const p = await new FaustMonoDspGenerator()
    .createOfflineProcessor(SAMPLE_RATE, 128, { module: wasmModule, json: JSON.stringify(GENERATED.dspMeta) });
  for (const [key, value] of Object.entries({ ...DEFAULTS, ...params })) {
    expect(address[key], `no compiled control for ${key}`).toBeDefined();
    p!.setParamValue(address[key], encode(key, value));
  }
  return p!;
}

const sine = (hz: number, n: number, peak: number): Float32Array => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);

/** The settled gain, dB, of the compiled filter at `hz`. Small signals: the ladder's tanh stays linear. */
async function measuredDb(hz: number, params: ParamValues): Promise<number> {
  const input = sine(hz, SETTLE + MEASURE, 0.02);
  const [left] = await (await processor(params)).render([input, input.slice()], input.length);
  return 20 * Math.log10(rms(left.subarray(SETTLE)) / rms(input.subarray(SETTLE)));
}

/** `cutoffNow` after `seconds` of `input` (silence by default), as Hz per channel. */
async function cutoffNowAfter(seconds: number, params: ParamValues, input?: (n: number) => Float32Array): Promise<{ L: number; R: number }> {
  const p = await processor(params);
  const n = Math.round(seconds * SAMPLE_RATE);
  const x = input ? input(n) : new Float32Array(n);
  p.render([x, x.slice()], n);
  return decodeCutoffNow(p.getParamValue(address[CUTOFF_NOW]));
}

describe('the definition', () => {
  it('validates, with its .dsp bound control for control and its reading reported', () => {
    expect(validateDefinition(multimodeFilterModule)).toEqual({ ok: true, errors: [] });
  });

  it('has 19 parameters, 13 of them mappable: the spec table, the LFO the Orbiter\'s (its input and on/off here)', () => {
    const params = listParams(M).map(({ param }) => param);
    expect(params).toHaveLength(19);
    expect(M.version).toBe('1.3.0');
    expect(params.filter(isMappable).map((p) => p.key)).toEqual([
      'cutoff', 'resonance', 'morph', 'drive', 'lfoAmount', 'lfoPhase', 'lfoSpin',
      'envAmount', 'envSensitivity', 'envAttack', 'envRelease', 'mix', 'trim',
    ]);
    expect(params.filter((p) => p.reactivity === 'structural').map((p) => p.key)).toEqual(['type']);
  });

  it('switches the LFO and the Envelope live: two-option Off / On enums, so a toggle can drive them', () => {
    const params = listParams(M).map(({ param }) => param);
    const enums = M.groups.flatMap((g) => g.enums ?? []);
    for (const key of ['lfoOn', 'envEnabled']) {
      expect(params.find((p) => p.key === key)).toMatchObject({ type: 'enum', default: 'off', reactivity: 'live' });
      expect(enums.find((e) => e.param === key)?.options.map((o) => o.value)).toEqual(['off', 'on']);
    }
  });

  it('refuses a slot that is split and an option rule on its own enum; a when without a slot only hides', () => {
    const groups = structuredClone(M.groups) as unknown as Array<{ params: Array<Record<string, unknown>>; enums?: Array<{ options: Array<Record<string, unknown>> }> }>;
    groups[0].params.find((p) => p.key === 'cutoff')!.slot = 'character';
    delete groups[0].params.find((p) => p.key === 'drive')!.slot;
    groups[0].enums![0].options[2].na = { param: 'type', values: ['lp'], note: 'x' };
    const codes = validateManifest({ ...M, groups }).errors.map((e) => `${e.path}: ${e.message}`);
    expect(codes.some((c) => c.includes('sit side by side'))).toBe(true);
    // Drive's `when` without its slot hides it and frees its place: allowed.
    expect(codes.some((c) => c.includes('.when'))).toBe(false);
    expect(codes.some((c) => c.includes('another parameter'))).toBe(true);
  });
});

describe('the compiled unit', () => {
  it('runs a fresh instance transparent: Clean low-pass 12 dB open at 20 kHz, no resonance, modulators still', async () => {
    expect(await measuredDb(100, {})).toBeCloseTo(0, 0);
    expect(await measuredDb(1400, {})).toBeCloseTo(0, 0);
    expect(await cutoffNowAfter(0.3, {})).toEqual({ L: expect.closeTo(20000, -3), R: expect.closeTo(20000, -3) });
  });

  // The screen is what the unit does: each curve within half a dB at the points that matter. Below
  // −40 dB both are "gone" (a notch's centre is −∞ on the screen, float32 noise in the unit).
  const floor = (db: number): number => Math.max(-40, db);
  const CASES: Array<[string, ParamValues]> = [
    ['Clean low-pass 12 at resonance 60 %', { cutoff: 1000, resonance: 60 }],
    ['Clean low-pass 24', { cutoff: 1000, slope: '24', resonance: 30 }],
    ['Clean high-pass 12', { cutoff: 1000, type: 'hp' }],
    ['Clean band-pass 24', { cutoff: 1000, type: 'bp', slope: '24', resonance: 50 }],
    ['Clean notch', { cutoff: 1000, type: 'notch', resonance: 10 }],
    ['Clean Morph 0.4', { cutoff: 1000, type: 'morph', morph: 0.4, resonance: 40 }],
    ['Ladder low-pass 24 at resonance 50 %', { cutoff: 1000, model: 'ladder', slope: '24', resonance: 50 }],
    ['Ladder high-pass 12', { cutoff: 1000, model: 'ladder', type: 'hp', resonance: 30 }],
    ['half wet, trimmed', { cutoff: 1000, mix: 50, trim: -6 }],
  ];
  it.each(CASES)('matches the screen: %s', async (_, params) => {
    const values = { ...DEFAULTS, ...params };
    for (const hz of [250, 700, 1000, 1400, 3000]) {
      expect(floor(await measuredDb(hz, values)), `${hz} Hz`).toBeCloseTo(floor(responseDb(values, hz, 1000)), 0);
    }
  });

  it('plays a band-pass stored on the ladder as low-pass', async () => {
    const values = { ...DEFAULTS, cutoff: 1000, model: 'ladder', type: 'bp' };
    expect(effectiveType(values)).toBe('lp');
    expect(await measuredDb(200, values)).toBeCloseTo(await measuredDb(200, { ...values, type: 'lp' }), 1);
  });

  it('self-oscillates on the ladder near 100 %, bounded, and never on Clean', async () => {
    const silentAfterClick = (n: number): Float32Array => Float32Array.from({ length: n }, (_, i) => (i === 0 ? 0.5 : 0));
    const tail = async (params: ParamValues): Promise<number> => {
      const p = await processor({ cutoff: 800, resonance: 100, ...params });
      const x = silentAfterClick(SAMPLE_RATE);
      const [left] = p.render([x, x.slice()], x.length);
      return rms(left.subarray(SAMPLE_RATE / 2));
    };
    const ladder = await tail({ model: 'ladder', slope: '24' });
    expect(ladder).toBeGreaterThan(0.01);
    expect(ladder).toBeLessThan(1);
    expect(await tail({})).toBeLessThan(1e-4);
  });

  it('sweeps the cutoff with the LFO, centred on it, L and R apart by Phase', async () => {
    // Sine at 1 Hz, 2 octaves: a quarter cycle in, L is one octave up; R at 180° one octave down.
    const now = await cutoffNowAfter(0.25, { cutoff: 1000, lfoOn: 'on', lfoAmount: 2, psLfoSync0: 0, psLfoHz0: 1, lfoPhase: 180 });
    expect(Math.log2(now.L / 1000)).toBeCloseTo(1, 1);
    expect(Math.log2(now.R / 1000)).toBeCloseTo(-1, 1);
  });

  it('keeps the LFO still while it is off, whatever its amount', async () => {
    const now = await cutoffNowAfter(0.25, { cutoff: 1000, lfoAmount: 8, psLfoSync0: 0, psLfoHz0: 1 });
    expect(Math.log2(now.L / 1000)).toBeCloseTo(0, 1);
  });

  it('Spin runs the right side on its own, faster: a quarter second in at 1 Hz and 50 %, R is a third of a cycle further', async () => {
    const now = await cutoffNowAfter(0.25, { cutoff: 1000, lfoOn: 'on', lfoAmount: 2, psLfoSync0: 0, psLfoHz0: 1, lfoSpin: 50 });
    expect(Math.log2(now.L / 1000)).toBeCloseTo(1, 1);
    expect(Math.log2(now.R / 1000)).toBeCloseTo(Math.sin(2 * Math.PI * 0.375), 1);
  });

  it('reads the LFO\'s own Depth: at 50 % the sweep is half as far', async () => {
    const now = await cutoffNowAfter(0.25, { cutoff: 1000, lfoOn: 'on', lfoAmount: 2, psLfoSync0: 0, psLfoHz0: 1, psLfoDepth0: 0.5 });
    expect(Math.log2(now.L / 1000)).toBeCloseTo(0.5, 1);
  });

  it('opens the cutoff by Amount octaves once the input reaches Sensitivity', async () => {
    // A tone at −6 dBFS (peak 0.5) against a −20 dB sensitivity: the follower is at full swing.
    const loud = (n: number): Float32Array => sine(440, n, 0.5);
    const up = await cutoffNowAfter(0.5, { cutoff: 200, envEnabled: 'on', envAmount: 3 }, loud);
    expect(Math.log2(up.L / 200)).toBeCloseTo(3, 1);
    const down = await cutoffNowAfter(0.5, { cutoff: 4000, envEnabled: 'on', envAmount: -2 }, loud);
    expect(Math.log2(down.L / 4000)).toBeCloseTo(-2, 1);
  });
});

describe('the screen', () => {
  /** The bank LFO the module reads: a sine at its full Depth, `hz` cycles a second. */
  const sine = (hz: number) => ({ id: '1x' as const, values: { ...DEFAULT_LFO_VALUES, rateIn: 'hz' as const, hz, shape: 0, depth: 1 }, hz });
  const at = (trail: readonly number[]): number => 20 * 2 ** trail[trail.length - 1];
  const octaves = (trail: readonly number[]): number => Math.max(...trail) - Math.min(...trail);

  it('is the Trail: Cutoff, Resonance, Dry/wet and Type in the corners, the LFO\'s amount and spin on the crosshair', () => {
    // The panel builds the corners and the crosshair from the manifest's places.
    const s = moduleScreenProps(multimodeFilterModule as unknown as ModuleDefinition, DEFAULTS, { onParamChange: () => {}, onParamCommit: () => {}, onParamsCommit: () => {} })!;
    expect(s.label).toBe('Trail');
    expect(s.stateLabel).toBe('Low-pass');
    const { topLeft, topRight, bottomLeft, bottomRight } = s.corners!;
    expect([topLeft, topRight, bottomLeft, bottomRight].map((c) => [c!.label, c!.value, c!.control!.kind])).toEqual([
      ['Cutoff', '20.0 kHz', 'drag'], ['Resonance', '0 %', 'drag'], ['Dry/wet', '100 %', 'drag'], ['Type', 'Low-pass (LP)', 'list'],
    ]);
    expect(s.crosshairs!.map((c) => [c.x.label, c.y.label])).toEqual([['LFO amount', 'LFO spin']]);
    expect(typeof s.scene).toBe('function');
  });

  it('flips the LFO from its amount on the crosshair, dimmed while off, bypassed too (as its knob), not on an axis', () => {
    const writes: [string, ParamValue][] = [];
    const sinks = { onParamChange: () => {}, onParamCommit: (key: string, value: ParamValue) => { writes.push([key, value]); }, onParamsCommit: () => {} };
    const screen = (values: ParamValues, extra = {}) => moduleScreenProps(multimodeFilterModule as unknown as ModuleDefinition, values, { ...sinks, ...extra })!.crosshairs![0];
    const off = screen({ ...DEFAULTS, lfoOn: 'off' });
    expect(off.x.off).toBe(true);
    expect(off.y.off).toBeUndefined();
    off.x.onToggle!();
    const on = screen({ ...DEFAULTS, lfoOn: 'on' });
    expect(on.x.off).toBeUndefined();
    on.x.onToggle!();
    expect(writes).toEqual([['lfoOn', 'on'], ['lfoOn', 'off']]);
    expect(screen({ ...DEFAULTS, lfoOn: 'off' }, { bypassed: true }).x.onToggle).toBeDefined();
    expect(screen({ ...DEFAULTS, lfoOn: 'off' }, { mappings: { lfoOn: {} } }).x.onToggle).toBeUndefined();
  });

  it('draws the number as the cutoff reads short', () => {
    expect([350, 1234, 9949, 20000].map(cutoffNumeral)).toEqual(['350', '1.2k', '9.9k', '20k']);
  });

  it('demos the LFO as the .dsp sums it: centred on the cutoff, Amount octaves wide, L and R apart by Phase', () => {
    const values = { ...DEFAULTS, cutoff: 1000, lfoAmount: 2, lfoPhase: 180 };
    const { L, R } = demoTrail(values, sine(1), false);
    expect(octaves(L)).toBeCloseTo(2, 1);
    expect(Math.log2(Math.max(...L.map((o) => 20 * 2 ** o)) / 1000)).toBeCloseTo(1, 1);
    // 180°: R is L mirrored about the cutoff.
    L.forEach((o, i) => expect(o + R[i]).toBeCloseTo(2 * Math.log2(1000 / 20), 3));
    // Rate: more cycles in the same window.
    const turns = (rate: number) => demoTrail(values, sine(rate), false).L.filter((o, i, a) => i > 0 && a[i - 1] < Math.log2(50) && o >= Math.log2(50)).length;
    expect(turns(4)).toBeGreaterThan(turns(1));
  });

  it('demos the envelope one way, as far as Amount once a hit reaches Sensitivity', () => {
    const values = { ...DEFAULTS, cutoff: 200, envAmount: 3, envSensitivity: -20 };
    const { L } = demoTrail(values, null, true);
    expect(Math.max(...L) - Math.log2(200 / 20)).toBeCloseTo(3, 1);
    expect(Math.min(...L)).toBeGreaterThanOrEqual(Math.log2(200 / 20) - 1e-9);
    const closes = demoTrail({ ...values, cutoff: 4000, envAmount: -2 }, null, true).L;
    expect(Math.min(...closes) - Math.log2(4000 / 20)).toBeCloseTo(-2, 1);
    // Nothing on: the trail stands still on the cutoff.
    expect(octaves(demoTrail(values, null, false).L)).toBe(0);
  });

  it('keeps the trail from the unit\'s readings while a voice plays, per panel', () => {
    const owner = {};
    const packed = 500 * 1024 + 700; // 20 Hz · 2^5 = 640 Hz, 20 Hz · 2^7 = 2.56 kHz
    const values = { ...DEFAULTS, cutoff: 1000, lfoOn: 'on' };
    const s = multimodeFilterScreen(values, { playing: true, readings: { [CUTOFF_NOW]: packed }, owner });
    expect(s.readouts![1]).toEqual({ label: 'L / R', value: '640 Hz / 2.56 kHz' });
    const trail = recordTrail(owner, 6, 7, 1e6);
    expect(at(trail.L)).toBeCloseTo(1280, 0);
    expect(trail.L.length).toBeGreaterThanOrEqual(1);
    // Not playing: the demo, no live reading.
    expect(multimodeFilterScreen(values, { readings: { [CUTOFF_NOW]: packed } }).readouts![1]).toEqual({ value: '' });
  });

  it('draws the number and the meter in the left rail, and nothing lit when bypassed', () => {
    const s = multimodeFilterScreen(DEFAULTS, { bypassed: true });
    expect(s.state).toBe('bypassed');
    const items = (s.scene as (f: { half: number; unit: number }) => Array<{ fill?: string; ink?: string }>)({ half: 1.4, unit: 150 });
    expect(items.some((i) => i.fill === 'accent' || i.ink === 'accent')).toBe(false);
  });
});

describe('the panel', () => {
  const panel = (values: ParamValues = {}, pages: Record<string, number> = {}) =>
    modulePanelProps(multimodeFilterModule as unknown as ModuleDefinition, values, { onParamChange: () => {}, pages });
  const filter = (values?: ParamValues) => panel(values).groups[0];

  it('is Filter, Modulation and Output, with Type, Model and Slope as menus in the Filter row', () => {
    const { groups } = panel();
    expect(groups.map((g) => g.title)).toEqual(['Filter', 'Modulation', 'Output']);
    const modes = filter().modes as ModulePanelModes[];
    expect(filter().modesInline).toBe(true);
    expect(modes.map((m) => [m.label, m.menu, m.structural])).toEqual([['Type', true, true], ['Model', true, false], ['Slope', true, false]]);
    expect(filter().hero?.id).toBe('cutoff');
  });

  it('dims band-pass, notch and Morph on the ladder, with the reason', () => {
    const type = (values: ParamValues) => (filter(values).modes as ModulePanelModes[])[0].options;
    expect(type({}).some((o) => o.disabled)).toBe(false);
    expect(type({ model: 'ladder' }).filter((o) => o.disabled).map((o) => [o.value, o.disabledNote])).toEqual([
      ['bp', 'Clean only'], ['notch', 'Clean only'], ['morph', 'Clean only'],
    ]);
    expect(type({}).map((o) => o.name)).toEqual(['Low-pass (LP)', 'High-pass (HP)', 'Band-pass (BP)', 'Notch', 'Morph']);
  });

  it('puts Morph, Drive or nothing in the third place, so the group never changes width', () => {
    const third = (values: ParamValues) => { const c = filter(values).controls[1]; return c.empty ? 'empty' : c.id; };
    expect(third({})).toBe('empty');
    expect(third({ type: 'morph' })).toBe('morph');
    expect(third({ model: 'ladder' })).toBe('drive');
    expect(third({ model: 'ladder', type: 'morph' })).toBe('drive');
    expect(filter().controls).toHaveLength(2);
  });

  it('shows the modulators as tabs, each with its toggle; the LFO\'s input and rate in above its knobs, its Rate, Shape and Depth the bank\'s', () => {
    const modulation = panel().groups[1];
    expect(modulation.tabs).toBe(true);
    expect(modulation.strip).toBeUndefined();
    // The LFO's tab: the slot, then the bank LFO plugged into it.
    expect(modulation.pages!.map((p) => p.title)).toEqual(['LFO · 1cX', 'Envelope']);
    const lfo = modulation.pages![0].modes as ModulePanelModes[];
    expect(lfo.map((m) => [m.label, !!m.above, !!m.enable])).toEqual([['LFO', true, false], ['Rate in', true, false], ['LFO', false, true]]);
    expect(lfo[0].structural).toBe(false);
    expect(modulation.pages![0].controls.map((c) => [c.id, c.kind])).toEqual([
      ['bank:lfo.hz', undefined], ['bank:lfo.shape', undefined], ['bank:lfo.depth', undefined],
      ['lfoAmount', undefined], ['lfoPhase', 'knob-s'], ['lfoSpin', 'knob-s'],
    ]);
    expect(modulation.pages![1].controls.map((c) => c.id)).toEqual(['envAmount', 'envSensitivity', 'envAttack', 'envRelease']);
  });

  it('reads each value the way the design does', () => {
    const [lfo, env] = panel().groups[1].pages!;
    const read = (c: { format?: (v: number) => string; value: number }) => c.format!(c.value);
    expect(lfo.controls.map(read)).toEqual(['0.010 Hz', 'Sine', '100 %', '2.0 oct', '0°', '0 %']);
    expect(env.controls.map(read)).toEqual(['+3.0 oct', '−20 dB', '10 ms', '200 ms']);
    expect(read(filter().hero!)).toBe('20.0 kHz');
  });
});
