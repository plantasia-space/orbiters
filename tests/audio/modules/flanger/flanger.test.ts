// @vitest-environment node
/**
 * The Flanger and the One Flanger, rendered through their committed wasm: neutral is bit-exact, the
 * sweep reads where the knobs say, the level holds as feedback rises, the low cut keeps the bass dry,
 * Through-zero cancels at the crossing, a sweep on the tempo (the LFO it reads, here LFO 1 X on
 * 2 bars) locks onto the transport without a jump,
 * nothing clicks or goes non-finite however the controls move, and the One Flanger keeps its level
 * on both sides of its knob and turns wet only on a Moon. Neither makes a call out of wasm per sample.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import FLANGER from '../../../../src/audio/modules/engines/faust/generated/flanger.js';
import ONE_FLANGER from '../../../../src/audio/modules/engines/faust/generated/oneFlanger.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import flangerModule from '../../../../src/audio/modules/audio-effects/flanger/latest';
import oneFlangerModule from '../../../../src/audio/modules/audio-effects/one/flanger/latest';
import { LFO_RATES } from '../../../../src/sync/lfoClock';
import { inside } from '../../../../src/audio/modules/audio-effects/one/flanger/v1/screen';
import { validateDefinition } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const MS = SR / 1000;
/** Through-zero's dry delay, samples (5 ms + the read's 2-sample guard). */
const D0 = Math.floor(5 * MS) + 2;

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string>; range: Record<string, [number, number]> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const artifact of [FLANGER, ONE_FLANGER] as FaustArtifact[]) {
    const address: Record<string, string> = {};
    const range: Record<string, [number, number]> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) {
        address[item.label] = item.address;
        range[item.label] = [Number(item.min ?? 0), Number(item.max ?? 1)];
      }
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address, range });
  }
});

/** LFO 1 X on the tempo at 2 bars (the Flanger's old default; free it runs at 0.25 Hz), as the unit's bank controls take it. */
const BARS2 = { psLfoSync0: 1, psLfoBeats0: LFO_RATES.findIndex((rate) => rate.id === '2 bars'), psLfoHz0: 0.25, psLfoShape0: 0, psLfoDepth0: 1 };

async function unit(artifact: FaustArtifact, given: Record<string, number> = {}, sampleRate = SR) {
  const values = artifact === FLANGER ? { ...BARS2, ...given } : given;
  const { module, address } = compiled.get(artifact)!;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(sampleRate, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  // faustwasm writes an unknown path to memory offset 0 (a table, here): only set what the unit has. The
  // transport's controls a unit doesn't read (the Flanger never reads the epoch) are compiled out, and the
  // engine's anchor layer writes only the ones it finds, as this does.
  const set = (label: string, value: number) => {
    if (address[label]) processor.setParamValue(address[label], value);
    else if (!label.startsWith('psTime')) throw new Error(`no control ${label}`);
  };
  for (const [label, value] of Object.entries(values)) set(label, value);
  return {
    set,
    reading: (label: string) => processor.getParamValue(address[label]),
    render: (left: Float32Array, right: Float32Array = left) => processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[],
  };
}
type Unit = Awaited<ReturnType<typeof unit>>;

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
const sine = (n: number, hz: number, peak = 0.5, sampleRate = SR) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / sampleRate));
const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const db = (x: number) => 20 * Math.log10(x);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
/** No subnormal sample: every value is 0 or at least float32's smallest normal. */
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
/** The level of a stereo output's settled tail against the input's, dB. */
const stereoDb = ([l, r]: Float32Array[], [il, ir]: Float32Array[], from: number) =>
  db(Math.hypot(rms(l.subarray(from)), rms(r.subarray(from))) / Math.hypot(rms(il.subarray(from)), rms(ir.subarray(from))));
/** The largest sample-to-sample step. */
const maxStep = (x: Float32Array) => {
  let m = 0;
  for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};
/** The shortest way round from a to b, in cycles. */
const cycleGap = (a: number, b: number) => Math.abs(((b - a + 0.5) % 1 + 1) % 1 - 0.5);

/** Render `seconds` of `input` block by block, calling `each(t)` (0 … 1) before every block. */
function sweep(u: Unit, input: Float32Array, each: (t: number) => void): Float32Array[] {
  const outL = new Float32Array(input.length);
  const outR = new Float32Array(input.length);
  for (let start = 0; start < input.length; start += BLOCK) {
    each(start / input.length);
    const [l, r] = u.render(input.subarray(start, start + BLOCK));
    outL.set(l, start);
    outR.set(r, start);
  }
  return [outL, outR];
}

/** The transport, as the worklet's anchor layer writes it: beats per sample, running, an anchor. */
function transport(u: Unit, { bpm = 120, running = 1, whole = 0, frac = 0, epoch = 0, tick = 1 } = {}) {
  u.set('psTimeRate', bpm / 60 / SR);
  u.set('psTimeRunning', running);
  u.set('psTimeWhole', whole);
  u.set('psTimeFrac', frac);
  u.set('psTimeEpoch', epoch);
  u.set('psTimeTick', tick);
}

const sources = DSP_SOURCES as Record<string, string>;
/** A libfaust with our libraries beside the standard ones, as the build mounts them. */
async function compilerWithLibraries() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
}

describe('the Flanger and the One Flanger', () => {
  it.each([
    ['Flanger', flangerModule],
    ['One Flanger', oneFlangerModule],
  ])('%s is a valid effect in the catalog', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
  });

  it('the Flanger loads as a bypass and starts fully wet on a Moon; the One Flanger turns wet only by context', () => {
    expect(moonParams(flangerModule.manifest)).toEqual({ mix: 100 });
    expect(flangerModule.manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
    expect(moonParams(oneFlangerModule.manifest)).toEqual({});
    const { manifest } = oneFlangerModule;
    expect(manifest.category).toBe('one');
    expect(manifest.groups.flatMap((group) => group.params).map((param) => param.key)).toEqual(['amount']);
    expect(manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
  });

  it.each([
    ['Flanger', FLANGER, {}],
    ['Flanger, free, on the tempo and running', FLANGER, { psLfoSync0: 0 }],
    ['Flanger, its LFO off', FLANGER, { lfoOn: 0 }],
    ['One Flanger', ONE_FLANGER, {}],
  ])('%s at its defaults is exactly the input, overs included', async (_, artifact, values) => {
    const left = pink(SR / 2, -6, 3).map((v) => v * 4);
    const right = pink(SR / 2, -12, 7);
    const u = await unit(artifact as FaustArtifact, values);
    transport(u);
    const [outL, outR] = u.render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it.each(['flanger.dsp', 'oneFlanger.dsp'])('%s makes no call out of wasm per sample', async (file) => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources[file], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('Flanger', () => {
    it('Low cut at 20 Hz is the cut removed, bit for bit', async () => {
      const { compiler } = await compilerWithLibraries();
      const source = sources['flanger.dsp'];
      const bare = source.replace('lowCutOn = psmb.glide(lowCutHz > 20);', 'lowCutOn = 0;');
      expect(bare).not.toBe(source);
      const generator = new FaustWasm.FaustMonoDspGenerator();
      await generator.compile(compiler, 'flanger', bare, '-ftz 2');
      const processor = await generator.createOfflineProcessor(SR, BLOCK);
      for (const [label, value] of Object.entries({ ...BARS2, mix: 100 })) processor.setParamValue(`/flanger/${label}`, value);
      const input = noise(SR / 2, 0.3, 5);
      const expected = processor.render([input, input], input.length) as Float32Array[];
      const [left, right] = (await unit(FLANGER as FaustArtifact, { mix: 100 })).render(input);
      expect(left).toEqual(expected[0]);
      expect(right).toEqual(expected[1]);
    }, 60_000);

    it.each([[-95, 0], [95, 0], [-95, 1], [95, 1]])('Low cut 200 Hz keeps a 50 Hz sine within ±0.5 dB at Dry/wet 100 %%, Feedback %s %%, Mode %s', async (feedback, mode) => {
      const input = sine(SR * 4, 50, 0.25);
      const [left] = (await unit(FLANGER as FaustArtifact, { lowCut: 200, mix: 100, feedback, mode })).render(input);
      expect(Math.abs(db(rms(left.subarray(SR * 2)) / rms(input.subarray(SR * 2))))).toBeLessThan(0.5);
    });

    it('at Depth 0 and Feedback 0, the wet is the input exactly Time late (to float32 rounding)', async () => {
      const input = noise(SR / 4, 0.5, 4);
      const [left] = (await unit(FLANGER as FaustArtifact, { mix: 100, depth: 0, feedback: 0, time: 1 })).render(input);
      // The Lagrange read on a whole sample rounds by a few ulps: −110 dB under the signal.
      for (let i = MS; i < input.length; i++) expect(Math.abs(left[i] - input[i - MS])).toBeLessThan(4e-6);
    });

    /** Where each line reads now: the delay of single clicks through the wet, ms, one every 10 ms (past the longest read). */
    async function reads(values: Record<string, number>, seconds: number) {
      const u = await unit(FLANGER as FaustArtifact, { mix: 100, feedback: 0, psLfoSync0: 0, ...values });
      const every = 10 * MS;
      const x = new Float32Array(Math.round(seconds * SR));
      for (let i = every; i < x.length; i += every) x[i] = 1;
      const [l, r] = u.render(x);
      // The interpolator spreads a click over four samples: its centre of mass is the read.
      const at = (y: Float32Array, i: number) => {
        let w = 0; let m = 0;
        for (let j = i; j < Math.min(i + every, y.length); j++) { w += Math.abs(y[j]); m += Math.abs(y[j]) * (j - i); }
        return m / w / MS;
      };
      const out: { l: number; r: number }[] = [];
      for (let i = every; i + every < x.length; i += every) out.push({ l: at(l, i), r: at(r, i) });
      return out;
    }

    it('at Depth 100 % and Time 2 ms the line reads from 0.5 to 8 ms; at Phase 180° the sides move against each other', async () => {
      const got = await reads({ depth: 100, time: 2, psLfoHz0: 1, phase: 180 }, 2);
      const all = got.flatMap(({ l, r }) => [l, r]);
      expect(Math.min(...all)).toBeGreaterThan(0.5 - 0.05);
      expect(Math.min(...all)).toBeLessThan(0.5 + 0.1);
      expect(Math.max(...all)).toBeLessThan(8 + 0.05);
      expect(Math.max(...all)).toBeGreaterThan(8 - 0.3);
      // Opposite in octaves around Time: log2(dL / 2) = −log2(dR / 2).
      for (const { l, r } of got) expect(Math.abs(Math.log2(l / 2) + Math.log2(r / 2))).toBeLessThan(0.05);
    });

    it('the read moves less than a sample per sample up to 10 Hz at every Time and Depth (10 Hz, 5 ms, 100 % is the worst)', () => {
      // d(t) = Time·2^(2·depth·sin 2πft): its slope, at its steepest phase, in samples per sample.
      const slope = (hz: number, ms: number, depth: number) => {
        let m = 0;
        for (let i = 0; i < 1000; i++) {
          const p = (2 * Math.PI * i) / 1000;
          m = Math.max(m, Math.abs(ms * MS * 2 ** (2 * depth * Math.sin(p)) * Math.LN2 * 2 * depth * Math.cos(p) * 2 * Math.PI * hz) / SR);
        }
        return m;
      };
      expect(slope(10, 5, 1)).toBeLessThan(1);
    });

    it.each([
      ['the defaults (1.2 ms, 50 %)', {}, 2],
      ['Time 0.2 ms, Depth 0', { time: 0.2, depth: 0 }, 3],
      ['Time 0.2 ms, Depth 100 %', { time: 0.2, depth: 100 }, 3],
      ['Time 5 ms, Depth 0', { time: 5, depth: 0 }, 3],
      ['Time 5 ms, Depth 100 %', { time: 5, depth: 100 }, 3],
    ] as const)(
      'Classic at Dry/wet 100 %%, %s, keeps the loudness within ±%s dB at every Feedback',
      async (_, values, limit) => {
        const input = [pink(SR * 6, -18, 1), pink(SR * 6, -18, 2)];
        for (const feedback of [-95, -70, -50, 0, 50, 70, 95]) {
          const u = await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, mix: 100, feedback, ...values });
          const out = u.render(input[0], input[1]);
          expect(Math.abs(stereoDb(out, input, SR * 2)), `Feedback ${feedback}`).toBeLessThan(limit);
        }
      }, 120_000);

    it.each([[5, 100], [1.2, 50]])('Through-zero at Dry/wet 100 %%, Time %s ms, Depth %s %%, keeps the loudness within ±3 dB', async (time, depth) => {
      const input = [pink(SR * 6, -18, 1), pink(SR * 6, -18, 2)];
      for (const feedback of [-95, -50, 0, 50, 95]) {
        const u = await unit(FLANGER as FaustArtifact, { mode: 1, psLfoSync0: 0, psLfoHz0: 1, mix: 100, feedback, time, depth });
        expect(Math.abs(stereoDb(u.render(input[0], input[1]), input, SR * 2)), `Feedback ${feedback}`).toBeLessThan(3);
      }
    }, 120_000);

    it('Through-zero at Dry/wet 0 % is the input exactly D0 samples late', async () => {
      const input = pink(SR / 2, -6, 8).map((v) => v * 3);
      const [left] = (await unit(FLANGER as FaustArtifact, { mode: 1 })).render(input);
      expect(left.subarray(0, D0).every((v) => v === 0)).toBe(true);
      expect(left.subarray(D0)).toEqual(input.subarray(0, input.length - D0));
    });

    it.each([-95, -50, 0, 50, 95])('Through-zero cancels at the crossing (Depth 0, Dry/wet 50 %%), Feedback %s %%', async (feedback) => {
      const input = pink(SR * 3, -18, 9);
      const [left] = (await unit(FLANGER as FaustArtifact, { mode: 1, depth: 0, mix: 50, feedback })).render(input);
      const settled = left.subarray(SR * 2);
      expect(rms(settled) === 0 || db(rms(settled) / rms(input)) < -90).toBe(true);
    });

    /** A 220 Hz sine through the wet steps by at most ~2π·220/SR·0.5 times the comb's peak and the bend: a click is far above. */
    const CLICK = 0.08;
    const tone = sine(SR * 4, 220);

    it('a rate sweep 0.02 → 10 Hz and back, a Time sweep and a Phase sweep don\'t click', async () => {
      for (const [label, move] of [
        ['psLfoHz0', (t: number) => 0.02 * 500 ** (1 - Math.abs(2 * t - 1))],
        ['time', (t: number) => 0.2 * 25 ** (1 - Math.abs(2 * t - 1))],
        ['phase', (t: number) => 180 * (1 - Math.abs(2 * t - 1))],
      ] as const) {
        const u = await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, mix: 100, depth: 100, feedback: 50 });
        const out = sweep(u, tone, (t) => u.set(label, move(t)));
        expect(allFinite(...out)).toBe(true);
        expect(maxStep(out[0]), label).toBeLessThan(CLICK);
        expect(maxStep(out[1]), label).toBeLessThan(CLICK);
      }
    }, 60_000);

    it('a Low cut sweep 20 Hz → 1 kHz and back doesn\'t click (block-rate coefficients)', async () => {
      const bass = Float32Array.from({ length: SR * 4 }, (_, i) => 0.35 * Math.sin((2 * Math.PI * 80 * i) / SR) + 0.25 * Math.sin((2 * Math.PI * 220 * i) / SR));
      let steady = 0;
      for (const lowCut of [20, 1000]) {
        const still = await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, mix: 100, feedback: 95, lowCut });
        for (const x of still.render(bass)) steady = Math.max(steady, maxStep(x.subarray(SR)));
      }
      const u = await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, mix: 100, feedback: 95 });
      const out = sweep(u, bass, (t) => u.set('lowCut', 20 * 50 ** (1 - Math.abs(2 * t - 1))));
      expect(allFinite(...out)).toBe(true);
      // The cut's coefficients step once a block (per-sample ones would call tan per sample): measured
      // 1.8× the steady step at +95 % Feedback, a soft zipper, never a click (a jump reads ~20×).
      expect(maxStep(out[0])).toBeLessThan(steady * 2.5);
    }, 60_000);

    it('on a Moon (wetOnly) the band under Low cut stays out of the return; on an insert it passes dry', async () => {
      const low = sine(SR * 3, 50, 0.25);
      for (const [wetOnly, expected] of [[0, 0], [1, -20]] as const) {
        const [left] = (await unit(FLANGER as FaustArtifact, { mix: 100, lowCut: 400, wetOnly })).render(low);
        const level = db(rms(left.subarray(SR * 2)) / rms(low.subarray(SR * 2)));
        if (expected === 0) expect(Math.abs(level)).toBeLessThan(0.5);
        else expect(level).toBeLessThan(expected);
      }
    });

    it('on a Moon that band passes at Dry/wet 0 % (a bypass is never a cut) and is out as soon as Dry/wet is up', async () => {
      const low = sine(SR * 3, 50, 0.25);
      const level = async (mix: number) => {
        const [left] = (await unit(FLANGER as FaustArtifact, { mix, lowCut: 400, wetOnly: 1 })).render(low);
        return db(rms(left.subarray(SR * 2)) / rms(low.subarray(SR * 2)));
      };
      expect(Math.abs(await level(0))).toBeLessThan(0.01);
      // A switch, not a ramp: a held blend of the input and its high band would notch at the cut.
      expect(await level(1)).toBeLessThan(-20);
      expect(await level(100)).toBeLessThan(-20);
    });

    it.each([['Classic', 0], ['Through-zero', 1]])('on a Moon, %s: Dry/wet going to 0 %% and back mid-sound brings that band back and takes it out without a click', async (_, mode) => {
      const low = sine(SR * 3, 50, 0.25);
      const u = await unit(FLANGER as FaustArtifact, { mode, mix: 100, lowCut: 400, wetOnly: 1 });
      const [engaged] = u.render(low.subarray(0, SR));
      u.set('mix', 0);
      const [back] = u.render(low.subarray(SR, SR * 2));
      u.set('mix', 100);
      const [again] = u.render(low.subarray(SR * 2));
      expect(db(rms(engaged.subarray(SR / 2)) / 0.1768)).toBeLessThan(-20);
      // Back at 0 %: the input itself once the knob has landed.
      expect(Math.abs(db(rms(back.subarray(SR / 2)) / 0.1768))).toBeLessThan(0.05);
      expect(db(rms(again.subarray(SR / 2)) / 0.1768)).toBeLessThan(-20);
      // No step beyond the tone's own slope (2π·50/SR·0.25 ≈ 0.0016 a sample) on either move, the first
      // sample after it included.
      const step = (x: Float32Array, before: Float32Array) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - (i ? x[i - 1] : before[before.length - 1]))), 0);
      expect(step(back, engaged)).toBeLessThan(0.004);
      expect(step(again, back)).toBeLessThan(0.004);
    });

    it('free: a play, a seek and a stop bend the sweep onto the LFO\'s seconds, never jump the read', async () => {
      const input = sine(SR * 4, 330, 0.4);
      const still = (await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, psLfoHz0: 1, mix: 50, depth: 100 })).render(input);
      const u = await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, psLfoHz0: 1, mix: 50, depth: 100 });
      const moved = sweep(u, input, (t) => {
        if (t > 0.2 && t < 0.201) transport(u, { running: 1, tick: 1 });
        if (t > 0.5 && t < 0.501) { transport(u, { running: 1, whole: 17, frac: 0.4, epoch: 1, tick: 0 }); u.set('psTimeSecW', 33); u.set('psTimeSecF', 0.7); }
        if (t > 0.8 && t < 0.801) transport(u, { running: 0, epoch: 2, tick: 1 });
      });
      // The sweep bends up to 1.5× its speed while it is pulled: the steps grow with it, a click would be far above.
      expect(maxStep(moved[0].subarray(SR / 2))).toBeLessThan(maxStep(still[0].subarray(SR / 2)) * 1.5);
    });

    it('on the tempo: locked, the sweep sits on the transport\'s phase; after a seek it bends back, within a cycle and a half (never past ½ of its speed)', async () => {
      // 2 bars of 4/4 = 8 beats a sweep; 120 BPM.
      const rate = 2 / SR;
      const u = await unit(FLANGER as FaustArtifact, { mix: 50 });
      transport(u);
      const beatsAfter = (n: number) => rate * (n - 1);
      let since = 0;
      const run = (seconds: number) => { u.render(new Float32Array(Math.round(seconds * SR))); since += Math.round(seconds * SR); };
      run(4);
      expect(cycleGap(u.reading('lfo'), (beatsAfter(since) / 8) % 1)).toBeLessThan(0.001);
      // A seek to beat 5.25.
      transport(u, { whole: 5, frac: 0.25, epoch: 1, tick: 0 });
      since = 0;
      run(6);
      expect(cycleGap(u.reading('lfo'), ((5.25 + beatsAfter(since)) / 8) % 1)).toBeLessThan(0.001);
    });

    it('on the tempo and stopped, it keeps sweeping at the tempo\'s speed', async () => {
      const u = await unit(FLANGER as FaustArtifact, { mix: 50 });
      transport(u, { running: 0 });
      u.render(new Float32Array(SR));
      const before = u.reading('lfo');
      u.render(new Float32Array(SR));
      // 2 bars at 120 BPM: a quarter of a sweep a second.
      expect(cycleGap(u.reading('lfo'), (before + 0.25) % 1)).toBeLessThan(0.001);
    });

    it('Hz ↔ Beats, another LFO, seeks on the tempo, and Classic ↔ Through-zero at automation rate don\'t click', async () => {
      // What each mode's wet steps by at rest: Through-zero's copy rings louder than Classic's at the same Feedback.
      let steady = 0;
      for (const mode of [0, 1]) {
        const still = await unit(FLANGER as FaustArtifact, { mix: 100, depth: 100, feedback: 50, mode });
        transport(still);
        for (const x of still.render(tone)) steady = Math.max(steady, maxStep(x));
      }
      const u = await unit(FLANGER as FaustArtifact, { mix: 100, depth: 100, feedback: 50, psLfoSync1: 0, psLfoHz1: 0.6 });
      transport(u);
      let epoch = 0;
      const out = sweep(u, tone, (t) => {
        const block = Math.round((t * tone.length) / BLOCK);
        if (block % 37 === 0) u.set('psLfoSync0', block % 74 === 0 ? 0 : 1);
        if (block % 41 === 0) u.set('lfoInput', block % 82 === 0 ? 1 : 0);
        if (block % 53 === 0) transport(u, { whole: (block * 7) % 64, frac: 0.3, epoch: ++epoch, tick: epoch % 2 });
        if (block % 19 === 0) u.set('mode', block % 38 === 0 ? 1 : 0);
      });
      expect(allFinite(...out)).toBe(true);
      // The lock bends the sweep (faster or slower for a moment) and the mode fades in 30 ms: a click would be far above.
      expect(maxStep(out[0])).toBeLessThan(steady * 1.5);
      expect(maxStep(out[1])).toBeLessThan(steady * 1.5);
    }, 60_000);

    it.each([
      ['Classic, Time 0.2 ms, at 44.1 kHz (the shortest read)', { time: 0.2 }, 44100],
      ['Through-zero, Time 5 ms (the 2-sample floor)', { time: 5, mode: 1 }, SR],
    ] as const)('%s at Feedback ±95 %%, Depth 100 %%: 10 minutes of noise stay finite and don\'t grow', async (_, values, sampleRate) => {
      for (const feedback of [-95, 95]) {
        const u = await unit(FLANGER as FaustArtifact, { psLfoSync0: 0, psLfoHz0: 0.7, mix: 100, depth: 100, feedback, ...values }, sampleRate);
        const chunks = [noise(sampleRate, 0.5, 21), noise(sampleRate, 0.5, 22), noise(sampleRate, 0.5, 23)];
        const levels: number[] = [];
        for (let s = 0; s < 600; s++) {
          const [l, r] = u.render(chunks[s % 3], chunks[(s + 1) % 3]);
          expect(allFinite(l, r)).toBe(true);
          if (s % 60 === 59) levels.push(rms(l));
        }
        expect(Math.max(...levels) / Math.min(...levels), `Feedback ${feedback}`).toBeLessThan(1.25);
      }
    }, 300_000);

    it('stays finite, with no denormal, from a fresh unit at any defaults and while every control is swept', async () => {
      const { range } = compiled.get(FLANGER as FaustArtifact)!;
      const labels = ['lfoInput', 'lfoOn', 'psLfoSync0', 'psLfoBeats0', 'psLfoHz0', 'psLfoShape0', 'depth', 'phase', 'mode', 'time', 'feedback', 'lowCut', 'mix', 'trim', 'wetOnly'];
      const starts: Record<string, number>[] = [{}, { mix: 100 }, { mix: 100, mode: 1 }, { mix: 100, psLfoSync0: 0, feedback: -95, time: 0.2, depth: 100 }];
      for (const values of starts) {
        const fresh = (await unit(FLANGER as FaustArtifact, values)).render(noise(SR / 10, 0.5, 2));
        expect(allFinite(...fresh) && noDenormal(...fresh)).toBe(true);
      }
      const u = await unit(FLANGER as FaustArtifact);
      transport(u);
      const r = seeded(17);
      const out = sweep(u, noise(SR * 4, 0.8, 3), () => {
        for (const label of labels) {
          const [min, max] = range[label];
          if (r() < 0.2) u.set(label, ['lfoOn', 'psLfoSync0', 'mode', 'wetOnly'].includes(label) ? Math.round(r()) : label === 'psLfoBeats0' ? Math.floor(r() * 15) : label === 'lfoInput' ? Math.floor(r() * 9) : min + (max - min) * r());
        }
      });
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
    }, 60_000);
    it.each([
      ['Classic, a square at 2 Hz', 0, { psLfoSync0: 0, psLfoHz0: 2, psLfoShape0: 0.6 }],
      ['Classic, a sine at 21 Hz', 0, { psLfoSync0: 0, psLfoHz0: 21, psLfoShape0: 0 }],
      ['Through-zero, a square at 2 Hz', 1, { psLfoSync0: 0, psLfoHz0: 2, psLfoShape0: 0.6 }],
      ['Through-zero, a sine at 21 Hz', 1, { psLfoSync0: 0, psLfoHz0: 21, psLfoShape0: 0 }],
    ] as const)('Time 5 ms, Depth 100 %%, %s: the read never runs backwards, and a tone through it never clicks', async (_, mode, lfo) => {
      const values = { ...lfo, time: 5, depth: 100, feedback: 0, mix: 100, mode, lowCut: 20 };
      // A ramp in: fully wet, no feedback, the line's output is where it reads (Through-zero: its
      // inverted copy), so its slope is the read's speed. Never below a tenth of the input's speed.
      const ramp = Float32Array.from({ length: 2 * SR }, (_, i) => i * 1e-4);
      const [read] = (await unit(FLANGER as FaustArtifact, values)).render(ramp);
      const sign = mode === 1 ? -1 : 1;
      // Each sample forward; over 16 samples (past float32's rounding of the ramp) at least 0.09 of it.
      let back = Infinity;
      let slowest = Infinity;
      for (let i = SR / 10 + 16; i < read.length; i++) {
        back = Math.min(back, sign * (read[i] - read[i - 1]));
        slowest = Math.min(slowest, (sign * (read[i] - read[i - 16])) / 16e-4);
      }
      expect(back).toBeGreaterThan(0);
      expect(slowest).toBeGreaterThan(0.09);
      // A tone through it: no step past what the tone moves at 1.9× its speed (the fastest read).
      const tone = sine(2 * SR, 220);
      const [out] = (await unit(FLANGER as FaustArtifact, values)).render(tone);
      expect(maxStep(out.subarray(SR / 10))).toBeLessThan((2 * Math.PI * 220 * 0.5 * 1.9 * 1.05) / SR);
    }, 60_000);
  });

  describe('One Flanger', () => {
    const AMOUNTS = [0, 10, 25, 50, 75, 100, -10, -25, -50, -75, -100];

    it.each(['stereo', 'mono'])('keeps the loudness within ±1.5 dB at every Amount, %s source', async (kind) => {
      const left = pink(SR * 6, -18, 1);
      const input = [left, kind === 'mono' ? left : pink(SR * 6, -18, 2)];
      for (const amount of AMOUNTS) {
        const out = (await unit(ONE_FLANGER as FaustArtifact, { amount })).render(input[0], input[1]);
        expect(Math.abs(stereoDb(out, input, SR * 2)), `Amount ${amount}`).toBeLessThan(1.5);
      }
    }, 120_000);

    it('a 50 Hz sine passes within ±0.5 dB and in phase at every Amount, both sides', async () => {
      const input = sine(SR * 4, 50, 0.25);
      const tail = input.subarray(SR * 2);
      for (const amount of AMOUNTS) {
        const [left] = (await unit(ONE_FLANGER as FaustArtifact, { amount })).render(input);
        const out = left.subarray(SR * 2);
        expect(Math.abs(db(rms(out) / rms(tail))), `Amount ${amount}`).toBeLessThan(0.5);
        const correlation = out.reduce((s, v, i) => s + v * tail[i], 0) / (rms(out) * rms(tail) * out.length);
        expect(correlation, `Amount ${amount}`).toBeGreaterThan(0.99);
      }
    }, 60_000);

    it('its two characters: −100 % sweeps at 0.8 Hz with −70 % feedback on 0.6 ms, +100 % at 0.2 Hz with +70 % on 1.5 ms', async () => {
      expect(inside(-100)).toMatchObject({ rate: 0.8, fb: -0.7, time: 0.6 });
      expect(inside(100)).toMatchObject({ rate: 0.2, fb: 0.7, time: 1.5 });
      for (const [amount, hz] of [[-100, 0.8], [100, 0.2]]) {
        const u = await unit(ONE_FLANGER as FaustArtifact, { amount });
        u.render(new Float32Array(SR / 2));
        const before = u.reading('lfo');
        u.render(new Float32Array(SR));
        expect(cycleGap(u.reading('lfo'), (before + hz) % 1)).toBeLessThan(0.001);
      }
    });

    it('a sweep −100 → +100 → −100 at automation rate doesn\'t click, stays finite, and is the input itself at 0', async () => {
      const tone = sine(SR * 4, 220);
      const u = await unit(ONE_FLANGER as FaustArtifact, { amount: -100 });
      const out = sweep(u, tone, (t) => u.set('amount', 100 * (2 * Math.abs(2 * t - 1) - 1) * -1));
      expect(allFinite(...out)).toBe(true);
      expect(maxStep(out[0])).toBeLessThan(0.08);
      // Held at 0 for a moment, the wet is silent: the output is the input, bit for bit.
      u.set('amount', 0);
      u.render(tone.subarray(0, SR / 2));
      const [held] = u.render(tone.subarray(0, SR / 4));
      expect(held).toEqual(tone.subarray(0, SR / 4));
    }, 60_000);

    it.each(AMOUNTS)('a fresh unit at %s %% is finite, without denormals or a click', async (amount) => {
      const tone = sine(SR / 2, 220);
      const out = (await unit(ONE_FLANGER as FaustArtifact, { amount })).render(tone);
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
      expect(maxStep(out[0])).toBeLessThan(0.08);
    });

    it('reports no level at Amount 0, and the wet above it', async () => {
      const off = await unit(ONE_FLANGER as FaustArtifact, { amount: 0 });
      off.render(pink(SR, -12));
      expect(off.reading('level')).toBe(0);
      for (const amount of [60, -60]) {
        const on = await unit(ONE_FLANGER as FaustArtifact, { amount });
        on.render(pink(SR, -12));
        expect(on.reading('level')).toBeGreaterThan(0);
      }
    });

    it('on a Moon (wetOnly) Amount 0 is a bypass (the dry passes bit for bit), and there is no dry once the effect is in (from 6 %)', async () => {
      const bypass = await unit(ONE_FLANGER as FaustArtifact, { amount: 0, wetOnly: 1 });
      bypass.render(pink(SR / 10, -6));
      // A bypass, not a cut: whatever stands behind it on a Moon still hears the signal.
      const through = pink(SR / 2, -6, 4);
      const [l, r] = bypass.render(through, through);
      expect(l).toEqual(through);
      expect(r).toEqual(through);
      for (const amount of [30, 100, -30, -100]) {
        const u = await unit(ONE_FLANGER as FaustArtifact, { amount, wetOnly: 1 });
        u.render(new Float32Array(SR / 10));
        const x = new Float32Array(SR / 10);
        x[0] = 1;
        const [out] = u.render(x, x);
        // The dry would be at sample 0: the wet comes at least Time·2^(−2·depth) later (0.3 ms on the Hollow side).
        expect(Math.max(...out.subarray(0, 10).map(Math.abs))).toBeLessThan(1e-9);
        expect(Math.max(...out.map(Math.abs))).toBeGreaterThan(1e-2);
      }
    });

    it('moving between a Moon and the World glides, without a click', async () => {
      const tone = sine(SR, 220);
      const u = await unit(ONE_FLANGER as FaustArtifact, { amount: 50 });
      u.render(tone);
      u.set('wetOnly', 1);
      const [out] = u.render(tone);
      expect(maxStep(out)).toBeLessThan(0.05);
    });

    it('stays finite while Amount and wetOnly are swept', async () => {
      const u = await unit(ONE_FLANGER as FaustArtifact);
      const r = seeded(31);
      const out = sweep(u, noise(SR * 4, 0.8, 3), () => {
        if (r() < 0.2) u.set('amount', -100 + 200 * r());
        if (r() < 0.05) u.set('wetOnly', Math.round(r()));
      });
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
    }, 60_000);
  });
});
