// @vitest-environment node
/**
 * Every FAUST audio effect in the catalog, on a Moon, through its committed wasm. A Moon is a
 * parallel return, and a bypass there is never a cut: a unit behind another in the Moon's chain must
 * still hear the sound. Four laws, held for the whole catalog so a new module can't miss them:
 *
 * 1. as the Studio puts it on a Moon (its defaults, Dry/wet at 100 % if it has one, its context
 *    controls set), sound comes out;
 * 2. a module that reads its placement is, at its defaults, the unit it is on the World;
 * 3. with Dry/wet at 0 % it is the World's unit too, wherever its other knobs sit;
 * 4. turned back to Dry/wet 0 % mid-sound from fully wet, it becomes the World's unit again.
 *
 * The per-effect files and moonBypass.test.ts test how each one's dry leaves once it is engaged.
 */
import { describe, it, expect } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { moonParams } from '../../../src/audio/modules/sections';
import { offeredOn, type FaustModuleManifest, type ModuleManifest } from '../../../src/audio/modules/schema';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';

const SR = 48000;
const BLOCK = 128;

const artifacts = import.meta.glob<{ default: FaustArtifact }>('../../../src/audio/modules/engines/faust/generated/*.js');
const artifactOf = async (manifest: FaustModuleManifest): Promise<FaustArtifact> => {
  const name = manifest.dsp.file.replace(/\.dsp$/, '');
  return (await artifacts[`../../../src/audio/modules/engines/faust/generated/${name}.js`]()).default;
};

const EFFECTS = MODULE_CATALOG.list()
  .map((definition) => definition.manifest as ModuleManifest)
  .filter((manifest): manifest is FaustModuleManifest => manifest.kind === 'effect' && manifest.domain === 'sound' && manifest.render === 'faust')
  // A module not offered on a Moon (its manifest's `bodies`) never sounds there: a stored one runs bypassed.
  .filter((manifest) => offeredOn(manifest, 'moon'));
const PLACED = EFFECTS.filter((manifest) => manifest.context?.some((control) => control.from === 'body'));
const WITH_MIX = PLACED.filter((manifest) => typeof manifest.dsp.controls.mix === 'string');

const compiled = new Map<string, Promise<{ artifact: FaustArtifact; module: WebAssembly.Module; address: Record<string, string> }>>();
function compile(manifest: FaustModuleManifest) {
  if (!compiled.has(manifest.id)) {
    compiled.set(manifest.id, (async () => {
      (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
      const artifact = await artifactOf(manifest);
      const address: Record<string, string> = {};
      const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
        if (item.items) walk(item.items);
        else if (item.address) address[item.label] = item.address;
      });
      walk(artifact.dspMeta.ui);
      return { artifact, module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address };
    })());
  }
  return compiled.get(manifest.id)!;
}

type Body = 'world' | 'moon';
type Stereo = readonly [Float32Array, Float32Array];

/** One unit of the module where `body` puts it: `set` takes values by parameter key, over its defaults. */
async function unit(manifest: FaustModuleManifest, body: Body, values: Record<string, number> = {}) {
  const { artifact, module, address } = await compile(manifest);
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  // faustwasm writes an unknown path to memory offset 0, so a control the unit lacks is an error here.
  const write = (label: string, value: number) => {
    if (!address[label]) throw new Error(`${manifest.id}: no control ${label}`);
    processor.setParamValue(address[label], value);
  };
  const set = (next: Record<string, number>) => {
    for (const [key, value] of Object.entries(next)) write(manifest.dsp.controls[key], value);
  };
  set(values);
  for (const control of manifest.context ?? []) if (control.from === 'body') write(control.key, control.values[body] ?? 0);
  return {
    set,
    render: ([left, right]: Stereo): Stereo => {
      const [l, r] = processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[];
      return [l, r];
    },
  };
}

/** Every number parameter at one end of its range, Dry/wet at 0 %. */
function ends(manifest: FaustModuleManifest, end: 'min' | 'max'): Record<string, number> {
  const values: Record<string, number> = {};
  for (const group of manifest.groups) {
    for (const param of group.params) {
      const edge = (param as unknown as Record<string, unknown>)[end];
      if ((param.type === 'float' || param.type === 'int') && typeof edge === 'number') values[param.key] = edge;
    }
  }
  return { ...values, mix: 0 };
}

const noise = (n: number, amp: number, seed = 1): Float32Array => {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296 - 0.5) * 2 * amp;
  });
};
const rms = (x: Float32Array, from = 0): number => {
  let sum = 0;
  for (let i = from; i < x.length; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (x.length - from));
};
/** Two different sides, so a side that is cut or swapped shows. */
const stereo = (n: number, amp: number, seed: number): Stereo => [noise(n, amp, seed), noise(n, amp, seed + 100)];
/** How far the Moon's unit is from the World's once settled, relative to the World's level: the worse side. */
const apart = (world: Stereo, moon: Stereo): number => Math.max(...[0, 1].map((side) => {
  const from = world[side].length - SR / 4;
  return rms(Float32Array.from(world[side], (v, i) => v - moon[side][i]), from) / Math.max(rms(world[side], from), 1e-9);
}));

const named = (manifests: readonly FaustModuleManifest[]) => manifests.map((manifest) => [manifest.id, manifest] as const);

describe('every audio effect on a Moon', () => {
  it('the catalog has effects to hold to this, some of them reading their placement', () => {
    expect(EFFECTS.length).toBeGreaterThan(20);
    expect(PLACED.length).toBeGreaterThan(5);
    expect(WITH_MIX.length).toBeGreaterThan(2);
  });

  it.each(named(EFFECTS))('%s returns sound as the Studio puts it there', async (_, manifest) => {
    const out = (await unit(manifest, 'moon', moonParams(manifest) as Record<string, number>)).render(stereo(SR, 0.3, 3));
    for (const side of out) {
      expect(side.every(Number.isFinite)).toBe(true);
      expect(rms(side, SR / 2)).toBeGreaterThan(0.001);
    }
  }, 60_000);

  it.each(named(PLACED))('%s at its defaults is the unit it is on the World: a bypass is never a cut', async (_, manifest) => {
    const x = stereo(SR, 0.3, 5);
    expect(apart((await unit(manifest, 'world')).render(x), (await unit(manifest, 'moon')).render(x))).toBeLessThan(1e-5);
  }, 60_000);

  it.each(named(WITH_MIX))('%s with Dry/wet at zero is the unit it is on the World, wherever its other knobs sit', async (_, manifest) => {
    const x = stereo(SR, 0.1, 7);
    for (const end of ['min', 'max'] as const) {
      const values = ends(manifest, end);
      expect(apart((await unit(manifest, 'world', values)).render(x), (await unit(manifest, 'moon', values)).render(x)), end).toBeLessThan(1e-5);
    }
  }, 60_000);

  it.each(named(WITH_MIX))('%s turned back to Dry/wet zero mid-sound is the World\'s unit again', async (_, manifest) => {
    const before = stereo(SR, 0.1, 9);
    const after = stereo(SR * 2, 0.1, 11);
    const played = async (body: Body) => {
      const u = await unit(manifest, body, { ...ends(manifest, 'max'), mix: 100 });
      u.render(before);
      u.set({ mix: 0 });
      return u.render(after);
    };
    expect(apart(await played('world'), await played('moon'))).toBeLessThan(1e-5);
  }, 60_000);
});
