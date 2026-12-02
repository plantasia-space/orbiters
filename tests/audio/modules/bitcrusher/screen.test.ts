// @vitest-environment node
/**
 * The Bitcrusher, rendered through its committed wasm (the artifact `npm run faust:build` writes):
 * the neutral and headroom promises of SPEC §3, and the pin that keeps the screen's JS mirror
 * (`screen.js`) drawing what the `.dsp` actually does.
 */
import { describe, it, expect, beforeAll } from 'vitest';

import GENERATED from '../../../../src/audio/modules/engines/faust/generated/bitcrusher.js';
import { BITCRUSHER_MANIFEST } from '../../../../src/audio/modules/audio-effects/bitcrusher/latest';
import {
  crush, bitcrusherScreen, SCREEN_POINTS, SCREEN_PEAK, type BitcrusherValues, type ClipMode,
} from '../../../../src/audio/modules/audio-effects/bitcrusher/v1/screen';
import type { FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import type { ParamValue } from '../../../../src/audio/modules/schema';
import type { ModuleScreenLineMarker, ModuleScreenMarker } from 'plantasia.space-design/react/module-components';

const SAMPLE_RATE = 48000;
// Long enough for every si.smoo to settle and the mix to snap to its target.
const SETTLE_CYCLES = 60;
const COMPARE_CYCLES = 4;

let FaustMonoDspGenerator: typeof import('@grame/faustwasm/dist/esm/index.js').FaustMonoDspGenerator;
let wasmModule: WebAssembly.Module;
/** Control addresses, looked up from the compiled JSON: a write to a wrong path fails silently. */
const address: Record<string, string> = {};

beforeAll(async () => {
  // faustwasm defines `class … extends AudioWorkletNode` at import time.
  globalThis.AudioWorkletNode ??= class {} as unknown as typeof AudioWorkletNode;
  ({ FaustMonoDspGenerator } = await import('@grame/faustwasm/dist/esm/index.js'));
  wasmModule = await WebAssembly.compile(Buffer.from(GENERATED.wasmBase64, 'base64'));
  const walk = (items: FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(GENERATED.dspMeta.ui);
});

const DEFAULTS = Object.fromEntries(
  BITCRUSHER_MANIFEST.groups.flatMap((group) => group.params).map((param) => [param.key, param.default]),
) as unknown as BitcrusherValues;
const MODE_INDEX: Record<string, number> = Object.fromEntries(
  BITCRUSHER_MANIFEST.groups.find((group) => group.enum)!.enum!.options.map((option, index) => [option.value, index]),
);

/** Render `input` (mono, fed to both channels) through a fresh unit set to `params`. */
async function render(input: Float32Array, params: Partial<BitcrusherValues> = {}): Promise<Float32Array[]> {
  const processor = await new FaustMonoDspGenerator()
    .createOfflineProcessor(SAMPLE_RATE, 128, { module: wasmModule, json: JSON.stringify(GENERATED.dspMeta) });
  for (const [key, value] of Object.entries({ ...DEFAULTS, ...params })) {
    expect(address[key], `no compiled control for ${key}`).toBeDefined();
    processor.setParamValue(address[key], key === 'mode' ? MODE_INDEX[value as ClipMode] : value as number);
  }
  const channel = Float32Array.from(input);
  return processor.render([channel, channel.slice()], input.length);
}

/** The screen's test sine, repeated; float32 like the engine. */
function sineCycles(cycles: number, peak = SCREEN_PEAK): Float32Array {
  const out = new Float32Array(SCREEN_POINTS * cycles);
  for (let i = 0; i < out.length; i += 1) out[i] = peak * Math.sin((2 * Math.PI * i) / SCREEN_POINTS);
  return out;
}

const maxDiff = (a: Float32Array, b: ArrayLike<number>): number => a.reduce((worst, value, i) => Math.max(worst, Math.abs(value - b[i])), 0);
const peak = (samples: Float32Array): number => samples.reduce((worst, value) => Math.max(worst, Math.abs(value)), 0);

describe('neutral (SPEC §3)', () => {
  it('is bit-exact identity at defaults, overs included', async () => {
    const input = sineCycles(20, 1.5); // +3.5 dBFS
    input[7] = 1;
    const [left, right] = await render(input);
    expect(maxDiff(left, input)).toBe(0);
    expect(maxDiff(right, input)).toBe(0);
  });
});

describe('headroom (SPEC §3)', () => {
  it.each<ClipMode>(['fold', 'clip', 'wrap'])('caps %s at 0 dBFS once engaged', async (mode) => {
    const input = sineCycles(SETTLE_CYCLES, 1.5);
    const [left] = await render(input, { mode, drive: 48 });
    expect(peak(left.subarray(-SCREEN_POINTS * COMPARE_CYCLES))).toBeLessThanOrEqual(1);
  });
});

describe('releasing drive (SPEC §3)', () => {
  it('never passes the smoothed drive through unshaped while it decays', async () => {
    const processor = await new FaustMonoDspGenerator()
      .createOfflineProcessor(SAMPLE_RATE, 128, { module: wasmModule, json: JSON.stringify(GENERATED.dspMeta) });
    const input = sineCycles(SETTLE_CYCLES);
    processor.setParamValue(address.drive, 48);
    processor.render([input, input.slice()], input.length);
    processor.setParamValue(address.drive, 0);
    const [left] = processor.render([input, input.slice()], input.length);
    expect(peak(left)).toBeLessThanOrEqual(1);
  });

  it('lets a released clip level open smoothly, with no step up to full level', async () => {
    const processor = await new FaustMonoDspGenerator()
      .createOfflineProcessor(SAMPLE_RATE, 128, { module: wasmModule, json: JSON.stringify(GENERATED.dspMeta) });
    const input = sineCycles(SETTLE_CYCLES);
    processor.setParamValue(address.mode, MODE_INDEX.clip);
    processor.setParamValue(address.clipLevel, -30);
    processor.render([input, input.slice()], input.length);
    processor.setParamValue(address.clipLevel, 0);
    const [left] = processor.render([input, input.slice()], input.length);
    // The ceiling rises with the smoother: early on, nothing reaches the unclipped peak.
    expect(peak(left.subarray(0, 64))).toBeLessThan(0.1);
  });

  it('is bit-exact identity again once drive has settled back at 0', async () => {
    const processor = await new FaustMonoDspGenerator()
      .createOfflineProcessor(SAMPLE_RATE, 128, { module: wasmModule, json: JSON.stringify(GENERATED.dspMeta) });
    const input = sineCycles(SETTLE_CYCLES, 1.5);
    processor.setParamValue(address.drive, 12);
    processor.render([input, input.slice()], input.length);
    processor.setParamValue(address.drive, 0);
    for (let i = 0; i < 4; i += 1) processor.render([input, input.slice()], input.length);
    const [left] = processor.render([input, input.slice()], input.length);
    expect(maxDiff(left, input)).toBe(0);
  });
});

// Each state the screen can draw, rendered through the .dsp and through the mirror.
const STATES: Array<[string, Partial<BitcrusherValues>]> = [
  ['defaults', {}],
  ['fold, driven', { mode: 'fold', drive: 12, clipLevel: -6 }],
  ['clip, driven', { mode: 'clip', drive: 12, clipLevel: -6 }],
  ['wrap, driven', { mode: 'wrap', drive: 12, clipLevel: -6 }],
  ['clip level only', { clipLevel: -12 }],
  ['8 bit', { resolution: 8 }],
  ['4 bit', { resolution: 4 }],
  ['1 bit', { resolution: 1 }],
  ['10× hold', { downsample: 10 }],
  ['100× hold', { downsample: 100 }],
  ['half mix', { resolution: 3, mix: 50 }],
  ['trimmed', { resolution: 6, trim: 6 }],
  ['everything', { mode: 'fold', drive: 30, clipLevel: -18, resolution: 5, downsample: 7, mix: 70, trim: -3 }],
];

describe('the screen mirror is pinned to the .dsp', () => {
  it.each(STATES)('%s: within one quantisation step', async (_, params) => {
    const input = sineCycles(SETTLE_CYCLES);
    const [left, right] = await render(input, params);
    const mirror = crush(Array.from(input), { ...DEFAULTS, ...params });
    const from = input.length - SCREEN_POINTS * COMPARE_CYCLES;
    const resolution = params.resolution ?? DEFAULTS.resolution;
    const trim = 10 ** ((params.trim ?? 0) / 20);
    const tolerance = (resolution < 24 ? 2 ** (1 - resolution) : 0) * trim + 1e-4; // plus float32 rounding of the dB gains
    expect(maxDiff(left.subarray(from), mirror.slice(from))).toBeLessThanOrEqual(tolerance);
    expect(maxDiff(right.subarray(from), left.subarray(from))).toBe(0);
  });

  it('draws the mirror over one cycle of the test sine', () => {
    const screen = bitcrusherScreen({ resolution: 4 });
    const signal = screen.layers!.find((layer) => layer.role === 'signal');
    expect(signal!.samples).toHaveLength(SCREEN_POINTS + 1);
    expect(new Set(signal!.samples.map((v) => Math.round(v / 0.25))).size).toBeLessThanOrEqual(9);
  });
});

describe('screen props', () => {
  it('is neutral at defaults and shows only the signal', () => {
    const screen = bitcrusherScreen({});
    expect(screen.state).toBe('neutral');
    expect(screen.stateLabel).toBe('Neutral');
    expect(screen.layers!.map((layer) => layer.role)).toEqual(['signal']);
  });

  it('names the mode once engaged, and says when it is also crushed', () => {
    expect(bitcrusherScreen({ mode: 'wrap', drive: 6 }).stateLabel).toBe('Wrap');
    expect(bitcrusherScreen({ mode: 'fold', drive: 6, resolution: 8 }).stateLabel).toBe('Fold · crushed');
    expect(bitcrusherScreen({ resolution: 8 }).stateLabel).toBe('Crushed');
  });

  it('draws the dry signal when bypassed', () => {
    const screen = bitcrusherScreen({ resolution: 2 }, { bypassed: true });
    expect(screen.state).toBe('bypassed');
    expect(screen.layers).toHaveLength(1);
    expect(screen.layers![0].samples[SCREEN_POINTS / 4]).toBeCloseTo(SCREEN_PEAK);
  });

  it('moves the clip level through the manifest key, at the manifest step', () => {
    const changes: Array<[string, ParamValue]> = [];
    const [marker] = bitcrusherScreen({}, { onParamChange: (key, value) => changes.push([key, value]) }).markers as readonly ModuleScreenMarker[];
    expect(marker).toMatchObject({ id: 'clipLevel', min: -48, max: 0, step: 0.01, default: 0 });
    // The clip level is a line marker (axis y), which takes a single value.
    (marker as ModuleScreenLineMarker).onValueChange!(-7.25);
    expect(changes).toEqual([['clipLevel', -7.25]]);
  });
});
