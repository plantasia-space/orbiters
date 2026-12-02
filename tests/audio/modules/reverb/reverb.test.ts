// @vitest-environment node
/**
 * The Reverb and the One Reverb, rendered through their committed wasm: neutral is bit-exact, the
 * decay is what the knob says, Freeze holds and lets nothing in, nothing goes non-finite however the
 * controls move, and the One Reverb keeps its level across Amount and turns wet only on a Moon. The
 * per-sample loop of both makes no call out of wasm (every curve runs once per block).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import REVERB from '../../../../src/audio/modules/engines/faust/generated/reverb.js';
import ONE_REVERB from '../../../../src/audio/modules/engines/faust/generated/oneReverb.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import reverbModule from '../../../../src/audio/modules/audio-effects/reverb/latest';
import oneReverbModule from '../../../../src/audio/modules/audio-effects/one/reverb/latest';
import { inside } from '../../../../src/audio/modules/audio-effects/one/reverb/v1/screen';
import { validateDefinition } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

/** A screen's scene as items: a frame function drawn at a One panel's width. */
const sceneOf = (s: { scene?: unknown }) => (typeof s.scene === 'function' ? s.scene({ half: 1.05, unit: 115 }) : s.scene) as Record<string, unknown>[];

const SR = 48000;
const BLOCK = 128;

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const artifact of [REVERB, ONE_REVERB] as FaustArtifact[]) {
    const address: Record<string, string> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) address[item.label] = item.address;
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address });
  }
});

async function unit(artifact: FaustArtifact, values: Record<string, number> = {}) {
  const { module, address } = compiled.get(artifact)!;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  const set = (label: string, value: number) => processor.setParamValue(address[label], value);
  for (const [label, value] of Object.entries(values)) set(label, value);
  return {
    set,
    reading: (label: string) => processor.getParamValue(address[label]),
    render: (left: Float32Array, right: Float32Array = left) => processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[],
  };
}

const seeded = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const noise = (n: number, peak: number, seed = 1) => {
  const r = seeded(seed);
  return Float32Array.from({ length: n }, () => (r() * 2 - 1) * peak);
};
/** Pink noise (Paul Kellet's filter on a seeded white noise) at an RMS level, dBFS: a stand-in mix. */
function pink(n: number, rmsDb: number, seed = 1): Float32Array {
  const white = seeded(seed);
  const b = [0, 0, 0, 0, 0, 0, 0];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w = white() * 2 - 1;
    b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
    out[i] = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
  }
  const k = 10 ** (rmsDb / 20) / rms(out);
  return out.map((v) => v * k);
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const db = (x: number) => 20 * Math.log10(x);
const energy = (x: Float32Array) => x.reduce((sum, v) => sum + v * v, 0);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));

/** A 2-pole band-pass (RBJ, constant peak gain) at `hz`, Q 1.4: one band of a tail. */
function bandpass(x: Float32Array, hz: number): Float32Array {
  const w = (2 * Math.PI * hz) / SR;
  const alpha = Math.sin(w) / (2 * 1.4);
  const a0 = 1 + alpha;
  const [b0, b2, a1, a2] = [alpha / a0, -alpha / a0, (-2 * Math.cos(w)) / a0, (1 - alpha) / a0];
  const y = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/**
 * RT60 of an impulse response by Schroeder's backward integration: the slope of the energy decay
 * curve from −5 to −25 dB (T20), times three.
 */
function rt60(ir: Float32Array): number {
  const edc = new Float64Array(ir.length);
  let acc = 0;
  for (let i = ir.length - 1; i >= 0; i--) {
    acc += ir[i] * ir[i];
    edc[i] = acc;
  }
  const start = edc.findIndex((e) => e > 0);
  const at = (dB: number) => edc.findIndex((e, i) => i >= start && 10 * Math.log10(e / edc[start]) <= dB);
  return ((at(-25) - at(-5)) / SR) * 3;
}

const sources = DSP_SOURCES as Record<string, string>;
/** Our libraries, beside the standard ones, as the build mounts them. */
function mountLibraries(lib: { fs(): { writeFile(path: string, data: string): void } }): void {
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
}

/** The left impulse response of a unit at these values, `seconds` long. */
async function impulse(artifact: FaustArtifact, values: Record<string, number>, seconds: number) {
  const u = await unit(artifact, values);
  // Let the smoothers settle on the values before the impulse.
  u.render(new Float32Array(SR / 4));
  const x = new Float32Array(Math.round(seconds * SR));
  x[0] = 0.5;
  return u.render(x, new Float32Array(x.length))[0];
}

describe('the Reverb and the One Reverb', () => {
  it.each([
    ['Reverb', reverbModule],
    ['One Reverb', oneReverbModule],
  ])('%s is a valid effect in the catalog', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
  });

  it('One Reverb is a one-knob effect whose wetOnly is a context control, never a parameter', () => {
    const { manifest } = oneReverbModule;
    expect(manifest.category).toBe('one');
    expect(manifest.groups.flatMap((group) => group.params).map((param) => param.key)).toEqual(['amount']);
    expect(manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
  });

  it.each([
    ['Reverb', REVERB, {}],
    ['One Reverb', ONE_REVERB, {}],
  ])('%s at its defaults is exactly the input, overs included', async (_, artifact, values) => {
    const left = pink(SR / 4, -6, 3).map((v) => v * 4);
    const right = pink(SR / 4, -12, 7);
    const [outL, outR] = (await unit(artifact as FaustArtifact, values)).render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it('the cuts at their Off ends are the filters removed, bit for bit', async () => {
    // The same core with both cuts' on-states held at 0, against the module at its Off ends.
    const lib = await loadLibFaust(FaustWasm);
    const compiler = new FaustWasm.FaustCompiler(lib);
    mountLibraries(lib);
    const source = sources['reverb.dsp'];
    const bare = source.replace('lowCutOn  = psmb.glide(lowCutHz > 20);', 'lowCutOn = 0;').replace('highCutOn = psmb.glide(highCutHz < 20000);', 'highCutOn = 0;');
    expect(bare).not.toBe(source);
    const generator = new FaustWasm.FaustMonoDspGenerator();
    await generator.compile(compiler, 'reverb', bare, '-ftz 2');
    const processor = await generator.createOfflineProcessor(SR, BLOCK);
    processor.setParamValue('/reverb/mix', 100);
    const input = noise(SR / 2, 0.3, 5);
    const expected = processor.render([input, input], input.length) as Float32Array[];
    const [left, right] = (await unit(REVERB as FaustArtifact, { mix: 100 })).render(input);
    expect(left).toEqual(expected[0]);
    expect(right).toEqual(expected[1]);
  }, 60_000);

  it.each([0.5, 2.5, 10])('a %s s Decay rings for that long (±10 %%)', async (decay) => {
    const ir = await impulse(REVERB as FaustArtifact, { mix: 100, decay, preDelay: 0, damping: 20000 }, Math.max(2, decay * 1.2));
    expect(rt60(bandpass(ir, 1000)) / decay).toBeGreaterThan(0.9);
    expect(rt60(bandpass(ir, 1000)) / decay).toBeLessThan(1.1);
  }, 60_000);

  it('Bass ×0.5 halves the low band\'s decay', async () => {
    const values = { mix: 100, decay: 4, preDelay: 0, damping: 20000 };
    const flat = rt60(bandpass(await impulse(REVERB as FaustArtifact, values, 5), 60));
    const short = rt60(bandpass(await impulse(REVERB as FaustArtifact, { ...values, bass: 0.5 }, 5), 60));
    expect(short / flat).toBeGreaterThan(0.4);
    expect(short / flat).toBeLessThan(0.65);
  }, 60_000);

  it('Decay sweeps continuously: no step bigger than the tail itself makes', async () => {
    const u = await unit(REVERB as FaustArtifact, { mix: 100, decay: 0.5 });
    const input = noise(SR * 2, 0.2, 9);
    let maxJump = 0;
    let steady = 0;
    for (let start = 0; start < input.length; start += BLOCK) {
      const t = start / input.length;
      u.set('decay', 0.5 * (20 / 0.5) ** t);
      const [out] = u.render(input.subarray(start, start + BLOCK));
      for (let i = 1; i < out.length; i++) {
        const jump = Math.abs(out[i] - out[i - 1]);
        if (t < 0.1) steady = Math.max(steady, jump);
        else maxJump = Math.max(maxJump, jump);
      }
      expect(allFinite(out)).toBe(true);
    }
    // A click would be a sample-to-sample step far above what the noisy tail already has.
    expect(maxJump).toBeLessThan(steady * 3);
  }, 60_000);

  it('Freeze holds the tail for 10 minutes, finite, within ±1 dB, and lets nothing in', async () => {
    const values = { mix: 100, decay: 3 };
    const quiet = await unit(REVERB as FaustArtifact, values);
    const loud = await unit(REVERB as FaustArtifact, values);
    const fill = noise(SR, 0.3, 11);
    quiet.render(fill);
    loud.render(fill);
    quiet.set('freeze', 1);
    loud.set('freeze', 1);
    // The input fades out over 5 ms (snapped within ~35 ms): both see the same until then.
    const closing = noise(SR / 10, 0.3, 12);
    quiet.render(closing);
    loud.render(closing);
    const second = SR;
    const held = (x: Float32Array) => db(Math.sqrt(energy(x) / x.length));
    let reference = 0;
    for (let s = 0; s < 600; s++) {
      const [a] = quiet.render(new Float32Array(second));
      const [b] = loud.render(noise(second, 0.5, 100 + s));
      // Nothing gets in: the two units, one fed silence and one loud noise, stay sample-identical.
      expect(b).toEqual(a);
      expect(allFinite(a)).toBe(true);
      if (s === 0) reference = held(a);
      else if (s % 60 === 0 || s === 599) expect(Math.abs(held(a) - reference)).toBeLessThan(1);
    }
    // Unfrozen, it decays again.
    quiet.set('freeze', 0);
    quiet.render(new Float32Array(SR * 4));
    const [after] = quiet.render(new Float32Array(SR / 2));
    expect(held(after)).toBeLessThan(reference - 40);
  }, 240_000);

  it.each([
    ['Reverb', REVERB, ['decay', 'preDelay', 'bass', 'freeze', 'damping', 'lowCut', 'highCut', 'width', 'mix', 'trim']],
    ['One Reverb', ONE_REVERB, ['amount', 'wetOnly']],
  ])('%s stays finite from a fresh unit and while every control is swept', async (_, artifact, labels) => {
    const ranges = Object.fromEntries((artifact as FaustArtifact).dspMeta.ui.flatMap(function flat(item: FaustUiItem): FaustUiItem[] {
      return item.items ? item.items.flatMap(flat) : [item];
    }).map((item) => [item.label, [Number(item.min ?? 0), Number(item.max ?? 1)]]));
    const u = await unit(artifact as FaustArtifact);
    const first = u.render(noise(SR / 10, 0.5, 2));
    expect(allFinite(...first)).toBe(true);
    const r = seeded(17);
    const input = noise(SR * 4, 0.8, 3);
    for (let start = 0; start < input.length; start += BLOCK) {
      for (const label of labels as string[]) {
        const [min, max] = ranges[label];
        if (r() < 0.2) u.set(label, label === 'freeze' || label === 'wetOnly' ? Math.round(r()) : min + (max - min) * r());
      }
      const out = u.render(input.subarray(start, start + BLOCK));
      expect(allFinite(...out)).toBe(true);
    }
  }, 60_000);

  it.each([
    ['reverb.dsp'],
    ['oneReverb.dsp'],
  ])('%s makes no call out of wasm per sample', async (file) => {
    const lib = await loadLibFaust(FaustWasm);
    const compiler = new FaustWasm.FaustCompiler(lib);
    mountLibraries(lib);
    const source = sources[file];
    expect(compiler.generateAuxFiles('x', source, '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('One Reverb', () => {
    it.each([0, 10, 25, 50, 75, 100, -10, -25, -50, -75, -100])('keeps the loudness within ±1.5 dB at %s %%', async (amount) => {
      const input = pink(SR * 7, -18);
      const [left] = (await unit(ONE_REVERB as FaustArtifact, { amount })).render(input);
      const settled = (x: Float32Array) => x.subarray(SR * 6);
      expect(Math.abs(db(rms(settled(left)) / rms(settled(input))))).toBeLessThan(1.5);
    }, 60_000);

    it('its room grows with Amount on both sides, as SPEC §3 says from the middle up (±10 %)', async () => {
      // Measured in a band between each side's cuts and its damping: 400 Hz for the room, 1 kHz for
      // the plate (its low cut rises to 600 Hz). A short room reads shorter than its nominal Decay
      // (20 %: 0.54 s for 0.65 s): Zita's damping pole reaches below its frequency when the loop gain
      // is small. Recorded in the SPEC for the listening pass; the middle and the top hold the curve.
      for (const [sign, band] of [[1, 400], [-1, 1000]] as const) {
        const measured: number[] = [];
        for (const depth of [20, 60, 100]) {
          const { decay } = inside(sign * depth);
          const ir = await impulse(ONE_REVERB as FaustArtifact, { amount: sign * depth, wetOnly: 1 }, Math.max(2, decay * 1.3));
          measured.push(rt60(bandpass(ir, band)));
          if (depth >= 60) {
            expect(measured.at(-1)! / decay).toBeGreaterThan(0.9);
            expect(measured.at(-1)! / decay).toBeLessThan(1.1);
          }
        }
        expect(measured[0]).toBeLessThan(measured[1]);
        expect(measured[1]).toBeLessThan(measured[2]);
      }
    }, 120_000);

    it('its two sides sound apart: the plate is brighter and starts later', async () => {
      const room = await impulse(ONE_REVERB as FaustArtifact, { amount: 60, wetOnly: 1 }, 1);
      const plate = await impulse(ONE_REVERB as FaustArtifact, { amount: -60, wetOnly: 1 }, 1);
      const first = (ir: Float32Array) => ir.findIndex((v) => Math.abs(v) > 1e-6);
      expect(first(plate) - first(room)).toBeGreaterThan(0.02 * SR);
      const highShare = (ir: Float32Array) => energy(bandpass(ir, 8000)) / energy(bandpass(ir, 500));
      expect(highShare(plate)).toBeGreaterThan(1.5 * highShare(room));
    }, 60_000);

    it('reports no level at Amount 0, and the wet ringing above it', async () => {
      const off = await unit(ONE_REVERB as FaustArtifact, { amount: 0 });
      off.render(pink(SR, -12));
      expect(off.reading('level')).toBe(0);
      const on = await unit(ONE_REVERB as FaustArtifact, { amount: 60 });
      on.render(pink(SR, -12));
      expect(on.reading('level')).toBeGreaterThan(0);
    });

    it('on a Moon (wetOnly) Amount 0 is a bypass (the dry passes bit for bit), and there is no dry once the effect is in (from 6 %)', async () => {
      const bypass = await unit(ONE_REVERB as FaustArtifact, { amount: 0, wetOnly: 1 });
      bypass.render(pink(SR / 10, -6));
      // A bypass, not a cut: whatever stands behind it on a Moon still hears the signal.
      const through = pink(SR / 2, -6, 4);
      const [l, r] = bypass.render(through, through);
      expect(l).toEqual(through);
      expect(r).toEqual(through);
      for (const amount of [30, 100, -30, -100]) {
        const u = await unit(ONE_REVERB as FaustArtifact, { amount, wetOnly: 1 });
        u.render(new Float32Array(SR / 10));
        const x = new Float32Array(SR / 4);
        x[0] = 1;
        const [out] = u.render(x, x);
        // The dry would be at sample 0 (about 0.96 here): the wet starts after the pre-delay. Before
        // it there is only the FDN's stay-normal floor (~1e-21).
        const pre = Math.floor((inside(amount).pre / 1000) * SR) - 2;
        expect(Math.max(...out.subarray(0, pre).map(Math.abs))).toBeLessThan(1e-12);
        expect(Math.max(...out.map(Math.abs))).toBeGreaterThan(1e-3);
      }
    });

    it('moving between a Moon and the World glides, without a click', async () => {
      const sine = Float32Array.from({ length: SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR));
      const u = await unit(ONE_REVERB as FaustArtifact, { amount: 50 });
      u.render(sine);
      u.set('wetOnly', 1);
      const [out] = u.render(sine);
      let jump = 0;
      for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
      // A 220 Hz sine at 0.5 steps by at most 2π·220/SR·0.5 ≈ 0.0144 per sample: a switch would jump past it.
      expect(jump).toBeLessThan(0.05);
    });
  });
});

describe('the reverb screens', async () => {
  const { reverbScreen, cubeScene } = await import('../../../../src/audio/modules/audio-effects/reverb/v1/screen');
  const { oneReverbScreen } = await import('../../../../src/audio/modules/audio-effects/one/reverb/v1/screen');
  /** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
  const budget = (scene: readonly Record<string, unknown>[]) => ({
    items: scene.length,
    paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
  });
  const MOON = { mix: 100 };

  it('the Cube stays within 14 paths at its busiest and 120 items, at any width and clock', () => {
    const cases = [{}, MOON, { ...MOON, decay: 0.6, preDelay: 0, bass: 0.7 }, { ...MOON, decay: 12, preDelay: 60, damping: 2500, lowCut: 180, highCut: 8000, bass: 0.6 },
      { ...MOON, freeze: 'on', decay: 6 }, { ...MOON, width: 0 }, { ...MOON, decay: 20, bass: 2, lowCut: 400, highCut: 4000 }];
    for (const values of cases) {
      for (const [half, t] of [[1.05, null], [1.9, 3.3], [0.7, 12.1]] as const) {
        const { items, paths } = budget(cubeScene(values, half, t) as never);
        expect(items).toBeLessThanOrEqual(120);
        expect(paths).toBeLessThanOrEqual(14);
      }
    }
  });

  it('the Octopus stays within 12 paths and 120 items', () => {
    for (const amount of [0, 10, 25, 50, 75, 100, -10, -50, -100]) {
      for (const body of ['world', 'moon'] as const) {
        const screen = oneReverbScreen({ amount }, { playing: true, readings: { level: 0.7, clock: 4.2 }, context: { body } });
        const { items, paths } = budget(sceneOf(screen));
        expect(items).toBeLessThanOrEqual(120);
        expect(paths).toBeLessThanOrEqual(12);
      }
    }
  });

  it('name the space as the design says', () => {
    expect(reverbScreen({}).stateLabel).toBe('Dry · 0 %');
    expect(reverbScreen({ mix: 100, decay: 0.8 }).stateLabel).toBe('Room');
    expect(reverbScreen({ mix: 100 }).stateLabel).toBe('Hall');
    expect(reverbScreen({ mix: 100, decay: 12 }).stateLabel).toBe('Wash');
    expect(reverbScreen({ mix: 100, freeze: 'on' }).stateLabel).toBe('Frozen');
    expect(oneReverbScreen({ amount: 0 }).stateLabel).toBe('Off');
    expect(oneReverbScreen({ amount: 30 }).stateLabel).toBe('Room');
    expect(oneReverbScreen({ amount: 60 }).stateLabel).toBe('Hall');
    expect(oneReverbScreen({ amount: 60 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Hall');
    expect(oneReverbScreen({ amount: -30 }).stateLabel).toBe('Plate');
    expect(oneReverbScreen({ amount: -60 }).stateLabel).toBe('Bloom');
    expect(oneReverbScreen({ amount: 0 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Off');
  });

  it('Decay reads as the number and the first readout, Dry/wet on the meter; the rings stay flat', () => {
    const screen = reverbScreen({ mix: 73, decay: 2.5 });
    expect(screen.readouts?.[0]).toMatchObject({ label: 'Decay', value: '2.5 s' });
    const scene = cubeScene({ mix: 73, decay: 2.5 }, 1.05, null);
    // The number: lit cells in the accent, for "2.5".
    expect(scene.filter((item) => item.rect && item.fill === 'accent').length).toBeGreaterThan(10);
    // Every ring is a flat ellipse: no tall ones (the cube's fill is no ring).
    for (const item of scene.filter((i) => i.close && i.pts && i.ink !== 'none')) {
      const ys = item.pts!.map((p) => p[1]);
      const xs = item.pts!.map((p) => p[0]);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan((Math.max(...xs) - Math.min(...xs)) / 2);
    }
  });

  it('rest without a clock: the same values draw the same picture', () => {
    const still = JSON.stringify(cubeScene(MOON, 1.05, null));
    expect(JSON.stringify(cubeScene(MOON, 1.05, null))).toBe(still);
    expect(JSON.stringify(cubeScene(MOON, 1.05, 2.4))).not.toBe(still);
    expect(JSON.stringify(cubeScene({ ...MOON, freeze: 'on' }, 1.05, 2.4))).toBe(JSON.stringify(cubeScene({ ...MOON, freeze: 'on' }, 1.05, 7.9)));
  });
});
