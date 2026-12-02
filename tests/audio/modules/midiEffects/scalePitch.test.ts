// @vitest-environment node
/**
 * Scale and Pitch, rendered through their committed wasm with notes as lanes (ps_notes.lib): each
 * does what its SPEC's §9 says, and the main thread's mirror (scale/v1/notes.ts, pitch/v1/notes.ts)
 * lands every note where the unit does.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { FaustMonoDspGenerator as FaustMonoDspGeneratorClass } from '@grame/faustwasm/dist/esm/index.js';

import SCALE from '../../../../src/audio/modules/engines/faust/generated/scale.js';
import PITCH from '../../../../src/audio/modules/engines/faust/generated/pitch.js';
import scaleModule, { SCALE_MANIFEST } from '../../../../src/audio/modules/midi-effects/scale/latest';
import pitchModule, { PITCH_MANIFEST } from '../../../../src/audio/modules/midi-effects/pitch/latest';
import { scaleOut } from '../../../../src/audio/modules/midi-effects/scale/v1/notes';
import { pitchOut } from '../../../../src/audio/modules/midi-effects/pitch/v1/notes';
import { enumOptions, listParams, validateDefinition, type ModuleManifest } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { SCALE_IDS, scaleMask, type Tonality } from '../../../../src/sync/tonality';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
const LANES = 8;
/** The gate rises at this sample, and the lanes are read at the last. */
const RISE = 4;
/** One whole block: the offline renderer pads a shorter input with NaN. */
const LENGTH = 128;

let FaustMonoDspGenerator: typeof FaustMonoDspGeneratorClass;
const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  ({ FaustMonoDspGenerator } = await import('@grame/faustwasm/dist/esm/index.js'));
  for (const artifact of [SCALE, PITCH] as FaustArtifact[]) {
    const address: Record<string, string> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) address[item.label] = item.address;
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address });
  }
});

const sent = (manifest: ModuleManifest, key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(manifest, key).findIndex((option) => option.value === value));

interface LaneOut { gate: number; key: number; vel: number }

/**
 * Up to eight keys, one a lane, struck together at RISE with the unit's values and the tonality;
 * what each lane puts out at the end.
 */
async function play(artifact: FaustArtifact, manifest: ModuleManifest, values: ParamValues, keys: number[], tonality?: Tonality): Promise<LaneOut[]> {
  const { module, address } = compiled.get(artifact)!;
  const unit = await new FaustMonoDspGenerator().createOfflineProcessor(SR, 128, { module, json: JSON.stringify(artifact.dspMeta) });
  const defaults = Object.fromEntries(listParams(manifest).map(({ param }) => [param.key, param.default]));
  for (const [key, value] of Object.entries({ ...defaults, ...values })) {
    expect(address[key], `no compiled control for ${key}`).toBeDefined();
    unit.setParamValue(address[key], sent(manifest, key, value as number | string));
  }
  if (tonality) {
    unit.setParamValue(address.psTonalityRoot, tonality.root);
    unit.setParamValue(address.psTonalityMask, scaleMask(tonality.scale));
  }
  const inputs: Float32Array[] = [];
  for (let lane = 0; lane < LANES; lane += 1) {
    const struck = lane < keys.length;
    inputs.push(Float32Array.from({ length: LENGTH }, (_, i) => (struck && i >= RISE ? 1 : 0)));
    inputs.push(new Float32Array(LENGTH).fill(struck ? keys[lane] : 60));
    inputs.push(new Float32Array(LENGTH).fill(struck ? 100 : 0));
    // The beat the note started on: four signals a lane between note modules.
    inputs.push(new Float32Array(LENGTH));
  }
  const out = unit.render(inputs, LENGTH);
  return keys.map((_, lane) => ({ gate: out[4 * lane][LENGTH - 1], key: out[4 * lane + 1][LENGTH - 1], vel: out[4 * lane + 2][LENGTH - 1] }));
}

const scale = (values: ParamValues, keys: number[], tonality?: Tonality) => play(SCALE as FaustArtifact, SCALE_MANIFEST, values, keys, tonality);
const pitch = (values: ParamValues, keys: number[], tonality?: Tonality) => play(PITCH as FaustArtifact, PITCH_MANIFEST, values, keys, tonality);
const keysOf = (lanes: LaneOut[]) => lanes.map((lane) => (lane.gate ? lane.key : null));
const C_MAJOR: Tonality = { root: 0, scale: 'major' };
const OWN = { followTonality: 'off' } as const;

describe('Scale and Pitch are valid MIDI effects in the catalog', () => {
  it.each([['Scale', scaleModule], ['Pitch', pitchModule]] as const)('%s', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('midi');
  });
});

describe('Scale (SPEC §9)', () => {
  it('passes every note bit-exact with its defaults and the default tonality (no scale)', async () => {
    const keys = [0, 1, 37, 60, 61, 99, 126, 127];
    const out = await scale({}, keys);
    expect(out).toEqual(keys.map((key) => ({ gate: 1, key, vel: 100 })));
  });

  it('snaps in C major by direction: Nearest ties down, Down, Up, Block drops', async () => {
    const keys = [61, 63, 66, 68, 70];
    expect(keysOf(await scale({}, keys, C_MAJOR))).toEqual([60, 62, 65, 67, 69]);
    expect(keysOf(await scale({ direction: 'down' }, keys, C_MAJOR))).toEqual([60, 62, 65, 67, 69]);
    expect(keysOf(await scale({ direction: 'up' }, [61, 66], C_MAJOR))).toEqual([62, 67]);
    expect(keysOf(await scale({ direction: 'block' }, [61, 62], C_MAJOR))).toEqual([null, 62]);
  });

  it('plays its own root and scale while not following', async () => {
    expect(keysOf(await scale({ ...OWN, root: 2, scale: 'dorian' }, [63], C_MAJOR))).toEqual([62]);
    // A minor pentatonic (A C D E G): D (62) is in it; D♯ goes to D or E by direction.
    expect(keysOf(await scale({ ...OWN, root: 9, scale: 'minorPentatonic' }, [62, 63], C_MAJOR))).toEqual([62, 62]);
    expect(keysOf(await scale({ ...OWN, root: 9, scale: 'minorPentatonic', direction: 'up' }, [63], C_MAJOR))).toEqual([64]);
  });

  it('plays the User mask with its root always in it', async () => {
    // C D E G A, root C taken out of the mask: still in.
    const mask = scaleMask('majorPentatonic') & ~1;
    expect(keysOf(await scale({ ...OWN, scale: 'user', userScale: mask }, [60, 65, 71]))).toEqual([60, 64, 72]);
  });

  it('transposes before the snap, and leaves notes outside Acts on untouched', async () => {
    expect(keysOf(await scale({ transpose: 5 }, [60, 62], C_MAJOR))).toEqual([65, 67]);
    expect(keysOf(await scale({ transpose: 1 }, [60], C_MAJOR))).toEqual([60]);
    expect(keysOf(await scale({ lowest: 60, transpose: 12 }, [59, 61], C_MAJOR))).toEqual([59, 72]);
  });

  it('never leaves the MIDI range: 127 with Up in a scale without it takes the note below', async () => {
    // G major: 127 is G, in. C major: 127 is G too; use D major, where G8 (127) is in… F major: 127 = G, in.
    // C♯ major has no G: Up from 127 goes down to F♯8 (126).
    expect(keysOf(await scale({ ...OWN, root: 1, scale: 'major', direction: 'up' }, [127]))).toEqual([126]);
  });

  it('agrees with its mirror on every key, in every direction, over a sweep of scales', async () => {
    const cases: Array<[ParamValues, Tonality | undefined]> = [
      [{}, C_MAJOR], [{ direction: 'down' }, { root: 4, scale: 'hirajoshi' }], [{ direction: 'up' }, { root: 11, scale: 'messiaen5' }],
      [{ direction: 'block', transpose: -7 }, { root: 7, scale: 'minorBlues' }], [{ ...OWN, root: 5, scale: 'user', userScale: 0b100000000001 }, undefined],
      [{ lowest: 30, range: 40, transpose: 36 }, { root: 2, scale: 'wholeTone' }],
    ];
    for (const [values, tonality] of cases) {
      for (let first = 0; first < 128; first += LANES) {
        const keys = Array.from({ length: LANES }, (_, i) => Math.min(127, first + i));
        const out = await scale(values, keys, tonality);
        const expected = keys.map((k) => { const o = scaleOut(values, tonality, k); return o.blocked ? null : o.key; });
        expect(keysOf(out), JSON.stringify({ values, tonality, first })).toEqual(expected);
      }
    }
  });

  it('knows every scale of SCALES by index, and User last', () => {
    expect(enumOptions(SCALE_MANIFEST, 'scale').map((option) => option.value)).toEqual([...SCALE_IDS, 'user']);
  });
});

describe('Pitch (SPEC §9)', () => {
  it('passes every note bit-exact with its defaults', async () => {
    const keys = [0, 1, 37, 60, 61, 99, 126, 127];
    expect(await pitch({}, keys)).toEqual(keys.map((key) => ({ gate: 1, key, vel: 100 })));
  });

  it('moves by degrees of the tonality: out-of-scale notes keep their offset', async () => {
    const deg = (d: number) => ({ unit: 'degrees', degrees: d });
    expect(keysOf(await pitch(deg(2), [60], C_MAJOR))).toEqual([64]);
    expect(keysOf(await pitch(deg(1), [71], C_MAJOR))).toEqual([72]);
    expect(keysOf(await pitch(deg(2), [61], C_MAJOR))).toEqual([65]);
    expect(keysOf(await pitch(deg(-3), [64], C_MAJOR))).toEqual([59]);
    expect(keysOf(await pitch(deg(2), [60]))).toEqual([62]);
    expect(keysOf(await pitch(deg(2), [57], { root: 9, scale: 'minor' }))).toEqual([60]);
  });

  it('keeps notes in the range: Fold keeps the pitch class, Limit pins, Block drops', async () => {
    const range = { semitones: 24, lowest: 48, range: 24 };
    expect(keysOf(await pitch(range, [64]))).toEqual([64]);
    expect(keysOf(await pitch({ ...range, rangeMode: 'limit' }, [64]))).toEqual([72]);
    expect(keysOf(await pitch({ ...range, rangeMode: 'block' }, [64]))).toEqual([null]);
    // Fold with Range under an octave and no octave that fits: the nearer edge.
    expect(keysOf(await pitch({ lowest: 60, range: 5 }, [67]))).toEqual([65]);
  });

  it('handles the MIDI edges: 120 + 12 st folds to 120, Limit gives 127, Block drops', async () => {
    expect(keysOf(await pitch({ semitones: 12 }, [120]))).toEqual([120]);
    expect(keysOf(await pitch({ semitones: 12, rangeMode: 'limit' }, [120]))).toEqual([127]);
    expect(keysOf(await pitch({ semitones: 12, rangeMode: 'block' }, [120]))).toEqual([null]);
  });

  it('agrees with its mirror on every key, over a sweep of shifts, ranges and scales', async () => {
    const cases: Array<[ParamValues, Tonality | undefined]> = [
      [{ semitones: -48 }, undefined], [{ semitones: 31, rangeMode: 'limit', lowest: 20, range: 50 }, undefined],
      [{ unit: 'degrees', degrees: 9 }, { root: 3, scale: 'minorPentatonic' }], [{ unit: 'degrees', degrees: -28, rangeMode: 'block' }, C_MAJOR],
      [{ unit: 'degrees', degrees: 5, lowest: 40, range: 7 }, { root: 6, scale: 'messiaen7' }],
    ];
    for (const [values, tonality] of cases) {
      for (let first = 0; first < 128; first += LANES) {
        const keys = Array.from({ length: LANES }, (_, i) => Math.min(127, first + i));
        const out = await pitch(values, keys, tonality);
        const expected = keys.map((k) => { const o = pitchOut(values, tonality, k); return o.blocked ? null : o.key; });
        expect(keysOf(out), JSON.stringify({ values, tonality, first })).toEqual(expected);
      }
    }
  });
});
