// @vitest-environment node
/**
 * Filters, rendered through its committed wasm (the artifact `npm run faust:build` writes): the
 * clean-centre promise, and the pin that keeps the screen's curve (`screen.js`) drawing what the
 * `.dsp` actually does.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { FaustMonoDspGenerator as FaustMonoDspGeneratorClass } from '@grame/faustwasm/dist/esm/index.js';
import type { ModulePanelGroup, ModulePanelModes } from 'plantasia.space-design/react/module-components';

import GENERATED from '../../../../src/audio/modules/engines/faust/generated/filters.js';
import filtersModule, { FILTERS_MANIFEST } from '../../../../src/audio/modules/audio-effects/filters/latest';
import {
  magnitudeDb, sweep, formatPosition, positionSide, filtersScreen, trackAt, positionAt, cutoffNumeral, plantScene, growth, type FiltersValues,
} from '../../../../src/audio/modules/audio-effects/filters/v1/screen';
import { enumOptions, validateDefinition } from '../../../../src/audio/modules/schema';
import { modulePanelProps, moduleScreenProps } from '../../../../src/audio/modules/panel';
import type { FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';

// The test runs in node, which has Buffer; the project carries no node types, so only this is declared.

/** A group with several enums carries its modes as a list. */
function modeSets(modes: ModulePanelGroup['modes']): readonly ModulePanelModes[] {
  if (!modes || !('length' in modes)) throw new Error('expected several sets of modes');
  return modes;
}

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

const DEFAULTS = Object.fromEntries(
  FILTERS_MANIFEST.groups.flatMap((group) => group.params).map((param) => [param.key, param.default]),
) as FiltersValues;
/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: number | string): number => {
  const options = enumOptions(FILTERS_MANIFEST, key);
  // Anything but an enum holds a number.
  return options.length ? options.findIndex((option) => option.value === value) : value as number;
};

async function render(input: Float32Array, params: Partial<FiltersValues> = {}): Promise<Float32Array[]> {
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

/** The settled gain, dB, of the compiled filter at `hz`. */
async function measuredDb(hz: number, params: Partial<FiltersValues>): Promise<number> {
  const input = sine(hz, SETTLE + MEASURE);
  const [left] = await render(input, params);
  return 20 * Math.log10(rms(left.subarray(SETTLE)) / rms(input.subarray(SETTLE)));
}

describe('centre', () => {
  it.each<[string, Partial<FiltersValues>]>([
    ['defaults', {}],
    ['full resonance, analog, 12 dB', { resonance: 1, character: 'analog', slope: '12' }],
    ['inside the dead zone', { position: 0.02, resonance: 1 }],
  ])('is bit-exact dry: %s', async (_, params) => {
    const input = sine(997, 4096, 0.9);
    input[11] = 1;
    const [left, right] = await render(input, params);
    expect(left).toEqual(input);
    expect(right).toEqual(input);
  });
});

describe('the screen draws what the .dsp does', () => {
  it.each<[string, Partial<FiltersValues>]>([
    ['low-pass 24 dB', { position: -0.5 }],
    ['low-pass 12 dB', { position: -0.5, slope: '12' }],
    ['high-pass 24 dB', { position: 0.5 }],
    ['high-pass 12 dB, resonant', { position: 0.4, slope: '12', resonance: 0.6 }],
    ['low-pass resonant, trimmed', { position: -0.6, resonance: 0.8, trim: -6 }],
    ['in the centre crossfade', { position: 0.045, resonance: 1 }],
  ])('%s', async (_, params) => {
    const p = { ...DEFAULTS, ...params };
    // Every case here is off the centre, so there is a cutoff.
    const fc = sweep(p.position).fc!;
    for (const hz of [fc / 2, fc, fc * 2].filter((f) => f > 40 && f < 6000)) {
      const got = await measuredDb(hz, p);
      const want = magnitudeDb(hz, p);
      // Past −40 dB the measurement is the noise floor, not the filter.
      if (want > -40) expect(Math.abs(got - want), `${Math.round(hz)} Hz: dsp ${got.toFixed(2)} dB, screen ${want.toFixed(2)} dB`).toBeLessThan(0.75);
    }
  });

  it('starts as set: a unit loaded engaged filters from its first block', async () => {
    // Smoothers that started at 0 faded the filter in from dry, undamped and on the low-pass tap.
    const input = sine(50, SAMPLE_RATE / 20);
    const [left] = await render(input, { position: 0.5 });
    const early = (x: Float32Array) => x.subarray(SAMPLE_RATE / 100);
    expect(rms(early(left)) / rms(early(input))).toBeLessThan(0.1);
  });

  it('stays bounded when Analog is driven hard at full resonance', async () => {
    const [left] = await render(sine(300, SETTLE, 1), { position: 0.3, resonance: 1, character: 'analog' });
    expect(left.every(Number.isFinite)).toBe(true);
    expect(Math.max(...left.map(Math.abs))).toBeLessThan(8);
  });
});

describe('position', () => {
  it('reads as a cutoff on each side, Off at the centre', () => {
    expect(formatPosition(0)).toBe('Off');
    expect(formatPosition(0.03)).toBe('Off');
    expect(formatPosition(-1)).toBe('20 Hz');
    expect(formatPosition(1)).toBe('20.0 kHz');
    expect(positionSide(-0.5)).toBe('Low-pass');
    expect(positionSide(0.5)).toBe('High-pass');
    expect(positionSide(0)).toBe('');
  });

  it('stands on the cut track with the dead zone widened, and comes back on the knob step', () => {
    expect(trackAt(0)).toBe(0.5);
    expect(trackAt(-1)).toBe(0);
    expect(trackAt(1)).toBe(1);
    // The ±3 % dead zone takes 6 % of each half of the track.
    expect(trackAt(0.03)).toBeCloseTo(0.53, 6);
    expect(positionAt(0.49)).toBe(-0.01);
    for (const position of [-1, -0.5, -0.04, -0.01, 0, 0.02, 0.03, 0.31, 1]) expect(positionAt(trackAt(position))).toBe(position);
    expect(sweep(positionAt(0.52)).side).toBe('off');
  });

  it('shows the cutoff as the number, dashes when off', () => {
    expect(cutoffNumeral(0)).toBe('--');
    expect(cutoffNumeral(-1)).toBe('20');
    expect(cutoffNumeral(1)).toBe('20k');
    expect(cutoffNumeral(0.5)).toBe('568');
    expect(cutoffNumeral(-0.3)).toMatch(/^\d\.\dk$/);
  });
});

describe('definition and panel', () => {
  it('is a valid module bound to its compiled unit', () => {
    expect(validateDefinition(filtersModule)).toEqual({ ok: true, errors: [] });
  });

  it('leads with Position and shows slope and character as live toggles', () => {
    const props = modulePanelProps(filtersModule, { position: -0.5 }, { onParamChange: () => {} });
    const [filter, output] = props.groups;
    expect(filter.hero).toMatchObject({ id: 'position', origin: 'center', sweep: 300, detent: 0.03, side: 'Low-pass' });
    expect(filter.hero!.format!(-0.5)).toBe(formatPosition(-0.5));
    expect(filter.controls.map((c) => c.id)).toEqual(['resonance']);
    expect(modeSets(filter.modes).map((m) => [m.label, m.structural, m.toggle])).toEqual([['Slope', false, true], ['Character', false, true]]);
    expect(filter.controls[0].format!(0.42)).toBe('42 %');
    expect(output.controls[0]).toMatchObject({ id: 'trim', origin: 'center' });
  });

  it('draws Slope as its curve and number, Character by name, and the standard Level', () => {
    const [filter, output] = modulePanelProps(filtersModule, {}).groups;
    const [slope, character] = modeSets(filter.modes);
    expect(slope.options).toEqual([
      { value: '12', label: 'Slope 12 dB/oct', icon: 'slope12', text: '12', name: '12 dB/oct' },
      { value: '24', label: 'Slope 24 dB/oct', icon: 'slope24', text: '24', name: '24 dB/oct' },
    ]);
    expect(character.options).toEqual([
      { value: 'clean', label: 'Character · Clean', icon: undefined, text: 'Clean' },
      { value: 'analog', label: 'Character · Analog', icon: undefined, text: 'Analog' },
    ]);
    expect(output.controls[0]).toMatchObject({ id: 'trim', kind: 'knob-s', label: 'Level', min: -24, max: 12, step: 0.5 });
  });

  it('draws the Plant with Position, Resonance, Slope and Character in its corners', () => {
    const screen = moduleScreenProps(filtersModule, { position: -0.5 }, { onParamChange: () => {}, onParamCommit: () => {} })!;
    expect(screen.label).toBe('Plant');
    expect(screen.stateLabel).toBe('Low-pass');
    expect(screen.corners?.topLeft).toMatchObject({ label: 'Position', value: formatPosition(-0.5) });
    expect(screen.corners?.bottomLeft).toMatchObject({ label: 'Resonance', control: { kind: 'drag' } });
    expect(screen.corners?.topRight).toMatchObject({ label: 'Slope', value: '24 dB/oct', control: { kind: 'list', index: 1, count: 2 } });
    expect(screen.corners?.bottomRight).toMatchObject({ label: 'Character', value: 'Clean', control: { kind: 'list' } });
    expect(screen.readouts).toEqual([{ label: 'Level', value: '0.0 dB' }]);
  });

  it('moves Position from the cut, dragged up and down the plant, and still moves it while bypassed, as its knob does', () => {
    const sent: Record<string, number> = {};
    const frame = { half: 1.2, unit: 160 };
    const sliders = (screen: ReturnType<typeof filtersScreen>) => (typeof screen.sliders === 'function' ? screen.sliders(frame) : screen.sliders!);
    const [cut] = sliders(filtersScreen({}, { onParamChange: (key, value) => { sent[key] = value as number; } }));
    // Upright, the plant between the rails its target.
    expect(cut.from[0]).toBe(cut.to[0]);
    expect(cut.to[1]).toBeGreaterThan(cut.from[1]);
    expect(cut.area![0]).toBeLessThan(0);
    expect(cut.area![2]).toBeGreaterThan(0);
    cut.onChange!(1);
    expect(sent.position).toBe(1);
    cut.onChange!(0.25);
    expect(sweep(sent.position).side).toBe('lp');
    expect(sliders(filtersScreen({}, { bypassed: true, onParamChange: () => {} }))[0].onChange).toBeDefined();
  });

  it('grows the parts at a resonant cut, rounder and lower with Analog', () => {
    expect(growth(-3, 'clean')).toBe(0);
    expect(growth(0, 'analog')).toBe(0);
    expect(growth(6, 'clean')).toBeGreaterThan(0);
    // Analog saturates the peak: a big boost grows less than Clean's.
    expect(growth(18, 'analog')).toBeLessThan(growth(18, 'clean'));
    // Green growth (a fill) appears only with resonance.
    const fills = (values: Partial<FiltersValues>) => plantScene({ ...DEFAULTS, ...values }, null, 1.2, 160, false).filter((i) => i.fill === 'accent' && i.ink === 'none' && !!i.pts);
    expect(fills({ position: -0.5 })).toHaveLength(0);
    expect(fills({ position: -0.5, resonance: 0.8 }).length).toBeGreaterThan(0);
    expect(plantScene({ ...DEFAULTS, position: -0.5, resonance: 0.8 }, null, 1.2, 160, true).filter((i) => i.fill === 'accent' && i.ink === 'none' && !!i.pts)).toHaveLength(0);
  });

  it('draws what each control changes, in few looks', () => {
    const items = (values: Partial<FiltersValues>) => JSON.stringify(plantScene({ ...DEFAULTS, ...values }, null, 1, 140, false));
    const lp = items({ position: -0.5 });
    expect(items({ position: -0.5, resonance: 0.8 })).not.toBe(lp);
    expect(items({ position: -0.5, slope: '12' })).not.toBe(lp);
    expect(items({ position: 0.5 })).not.toBe(lp);
    // Analog rounds the growth, so it differs only with resonance.
    expect(items({ position: -0.5, character: 'analog' })).toBe(lp);
    expect(items({ position: -0.5, resonance: 0.8, character: 'analog' })).not.toBe(items({ position: -0.5, resonance: 0.8 }));
    // Items of one look are one path: count the looks.
    const looks = (values: Partial<FiltersValues>) => new Set(plantScene({ ...DEFAULTS, ...values }, Array(49).fill(-40), 1, 140, false)
      .map((i) => [i.ink, i.fill, i.w, i.op, i.fillOp, i.dash].join('|'))).size;
    for (const values of [{ position: -0.5, resonance: 0.8 }, { position: 0.3, resonance: 1, character: 'analog' as const }, { position: 0 }]) expect(looks(values)).toBeLessThanOrEqual(20);
  });
});
