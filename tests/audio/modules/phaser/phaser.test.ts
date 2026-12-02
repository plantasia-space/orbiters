// @vitest-environment node
/**
 * The Phaser and the One Phaser, rendered through their committed wasm: neutral is bit-exact at any
 * setting, the notches sit where the stages put them, the sweep runs where the knobs say, the loop is
 * stable at ±95 % with no gain under 20 Hz, the level holds as feedback rises, the low cut keeps the
 * bass and comes and goes without a scoop, no control clicks against the same setting held, a sweep on
 * the tempo (the LFO it reads, here LFO 1 X on 1 bar) locks onto the transport and never runs
 * backwards, and the One keeps its level on both sides
 * of its knob, crosses 0 without a click and turns wet only on a Moon. Neither makes a call out of
 * wasm per sample.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import PHASER from '../../../../src/audio/modules/engines/faust/generated/phaser.js';
import ONE_PHASER from '../../../../src/audio/modules/engines/faust/generated/onePhaser.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import phaserModule from '../../../../src/audio/modules/audio-effects/phaser/latest';
import onePhaserModule from '../../../../src/audio/modules/audio-effects/one/phaser/latest';
import { NOTCHES } from '../../../../src/audio/modules/audio-effects/phaser/v1/manifest';
/** The stages behind each Notches index: two a notch. */
const STAGES = NOTCHES.map((n) => 2 * n);
import { inside } from '../../../../src/audio/modules/audio-effects/one/phaser/v1/screen';
import { LFO_RATES } from '../../../../src/sync/lfoClock';
import { validateDefinition } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string>; range: Record<string, [number, number]> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const artifact of [PHASER, ONE_PHASER] as FaustArtifact[]) {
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

/** LFO 1 X on the tempo at 1 bar (the Phaser's old default), as the unit's bank controls take it. */
const BAR = { psLfoSync0: 1, psLfoBeats0: LFO_RATES.findIndex((rate) => rate.id === '1 bar'), psLfoHz0: 0.5, psLfoShape0: 0, psLfoDepth0: 1 };

async function unit(artifact: FaustArtifact, given: Record<string, number> = {}) {
  const values = artifact === PHASER ? { ...BAR, ...given } : given;
  const { module, address } = compiled.get(artifact)!;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  // faustwasm writes an unknown path to memory offset 0 (a table, here): only set what the unit has. The
  // transport's controls a unit doesn't read are compiled out, and the engine writes only the ones it finds.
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
const sine = (n: number, hz: number, peak = 0.5) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SR));
const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const db = (x: number) => 20 * Math.log10(x);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
/** A 2-pole Butterworth high-pass at 30 Hz: loudness is read above it (a loop ringing at DC fools a full-band reading). */
function hp30(x: Float32Array): Float32Array {
  const w = Math.tan((Math.PI * 30) / SR);
  const k = Math.SQRT2;
  const n = 1 / (1 + k * w + w * w);
  const a1 = 2 * (w * w - 1) * n;
  const a2 = (1 - k * w + w * w) * n;
  const y = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = n * (x[i] - 2 * x1 + x2) - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
/** A stereo output's loudness above 30 Hz against the input's, dB, from `from` on. */
const loudness = ([l, r]: Float32Array[], [il, ir]: Float32Array[], from: number) =>
  db(Math.hypot(rms(hp30(l).subarray(from)), rms(hp30(r).subarray(from))) / Math.hypot(rms(hp30(il).subarray(from)), rms(hp30(ir).subarray(from))));
/** |H(f)| from an impulse response, by a plain DFT. */
const magAt = (ir: Float32Array, f: number) => {
  let re = 0; let im = 0;
  const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < ir.length; i++) { re += ir[i] * Math.cos(w * i); im -= ir[i] * Math.sin(w * i); }
  return Math.hypot(re, im);
};
/** The largest |second difference| over every channel from `from` on: what a click raises. */
const d2 = (out: Float32Array[], from = SR / 2) => {
  let m = 0;
  for (const ch of out) for (let i = from + 2; i < ch.length; i++) m = Math.max(m, Math.abs(ch[i] - 2 * ch[i - 1] + ch[i - 2]));
  return m;
};
/** The deepest 8 ms window of `out` against `x` (dB), stepping 2 ms, from `from` to `to`. */
const deepest = (out: Float32Array, x: Float32Array, from: number, to: number) => {
  const W = (8 * SR) / 1000;
  let lo = Infinity;
  for (let i = from; i + W <= to; i += W / 4) lo = Math.min(lo, db(rms(out.subarray(i, i + W)) / rms(x.subarray(i, i + W))));
  return lo;
};
/** The shortest way round from a to b, in cycles. */
const cycleGap = (a: number, b: number) => Math.abs(((b - a + 0.5) % 1 + 1) % 1 - 0.5);

/** Render `input` block by block, calling `each(t, block)` (t 0 … 1) before every block. */
function sweep(u: Unit, input: Float32Array, each: (t: number, block: number) => void): Float32Array[] {
  const outL = new Float32Array(input.length);
  const outR = new Float32Array(input.length);
  for (let start = 0; start < input.length; start += BLOCK) {
    each(start / input.length, start / BLOCK);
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
/** A variant of a module's source, compiled offline (to compare a part removed or replaced). */
async function variant(name: string, source: string, values: Record<string, number> = {}) {
  const { compiler } = await compilerWithLibraries();
  const generator = new FaustWasm.FaustMonoDspGenerator();
  await generator.compile(compiler, name, source, '-ftz 2');
  const processor = await generator.createOfflineProcessor(SR, BLOCK);
  for (const [label, value] of Object.entries({ ...BAR, ...values })) processor.setParamValue(`/${name}/${label}`, value);
  return processor;
}

describe('the Phaser and the One Phaser', () => {
  it.each([
    ['Phaser', phaserModule],
    ['One Phaser', onePhaserModule],
  ])('%s is a valid effect in the catalog', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
  });

  it('the Phaser loads as a bypass, starts fully wet on a Moon and reads the tempo; the One turns wet only by context', () => {
    const { manifest } = phaserModule;
    expect(moonParams(manifest)).toEqual({ mix: 100 });
    expect(manifest.scene).toBe('wobble');
    expect('wetExport' in manifest).toBe(false);
    expect(manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
    const params = Object.fromEntries(manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param]));
    expect(manifest.version).toBe('1.1.0');
    expect(manifest.groups.map((group) => [group.id, group.params.map((param) => param.key)])[0]).toEqual(['lfo', ['lfoInput', 'lfoOn', 'depth', 'phase']]);
    expect(Object.keys(manifest.dsp.controls)).not.toContain('rate');
    expect(params.notches).toMatchObject({ caption: 'Notches', control: 'stepped', default: NOTCHES.indexOf(2), reactivity: 'live' });
    expect(params.mix.default).toBe(0);
    expect(phaserModule.readsTempo).toBe(true);
    expect(phaserModule.readings).toEqual(['lfo']);
    const one = onePhaserModule.manifest;
    expect(moonParams(one)).toEqual({});
    expect(one.category).toBe('one');
    expect(one.groups.flatMap((group) => group.params).map((param) => [param.key, param.default, param.min, param.max])).toEqual([['amount', 0, -100, 100]]);
    expect(one.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
    expect(onePhaserModule.readings).toEqual(['level', 'lfo']);
  });

  it.each([
    ['Phaser at its defaults', PHASER, {}],
    ['Phaser, Dry/wet 0, 4 notches, Feedback +95 %, Low cut 200 Hz, synced', PHASER, { notches: 3, feedback: 95, lowCut: 200 }],
    ['Phaser, Dry/wet 0, free, Depth 100 %, Centre 4 kHz, Feedback −95 %', PHASER, { psLfoSync0: 0, depth: 100, centre: 4000, feedback: -95, psLfoHz0: 10 }],
    ['One Phaser at 0', ONE_PHASER, {}],
  ])('%s is exactly the input, overs included', async (_, artifact, values) => {
    const left = pink(SR / 2, -6, 3).map((v) => v * 4);
    const right = pink(SR / 2, -12, 7);
    const u = await unit(artifact as FaustArtifact, values);
    transport(u);
    const [outL, outR] = u.render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it.each(['phaser.dsp', 'onePhaser.dsp'])('%s makes no call out of wasm per sample (no exp, log, pow, tan, sin, sqrt)', async (file) => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources[file], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('Phaser', () => {
    it('Low cut at 20 Hz is the crossover removed, bit for bit; Level −6 dB and back is bit-exact once settled', async () => {
      const source = sources['phaser.dsp'];
      const bare = source.replace('on  = psmb.glide(act > 0);', 'on  = 0;');
      expect(bare).not.toBe(source);
      const input = noise(SR / 2, 0.3, 5);
      const expected = (await variant('phaser', bare, { mix: 50, psLfoSync0: 0 })).render([input, input], input.length) as Float32Array[];
      const [left, right] = (await unit(PHASER as FaustArtifact, { mix: 50, psLfoSync0: 0 })).render(input);
      expect(left).toEqual(expected[0]);
      expect(right).toEqual(expected[1]);
      const u = await unit(PHASER as FaustArtifact, { trim: -6 });
      u.render(input);
      u.set('trim', 0);
      u.render(input);
      expect(u.render(input)[0]).toEqual(input);
    }, 60_000);

    it('back to bypass with the Low cut on: a 200 Hz sine under a 200 Hz cut never dips below −1 dB', async () => {
      const x = sine(SR * 2, 200);
      const u = await unit(PHASER as FaustArtifact, { mix: 50, lowCut: 200, depth: 0, centre: 4000, psLfoSync0: 0 });
      const [left] = sweep(u, x, (t) => { if (t >= 0.5) u.set('mix', 0); });
      expect(deepest(left, x, SR, SR * 1.5)).toBeGreaterThan(-1);
      // Settled, the input itself.
      expect(left.subarray(SR * 1.75)).toEqual(x.subarray(SR * 1.75));
    });

    it.each(STAGES.map((n, i) => [n, i]))('at rest, %s stages carve their notches where the theory puts them, below −55 dB', async (n, index) => {
      const imp = new Float32Array(8192);
      imp[0] = 1;
      const [ir] = (await unit(PHASER as FaustArtifact, { depth: 0, feedback: 0, mix: 50, notches: index, centre: 700 })).render(imp);
      for (let j = 0; 2 * j + 1 < n; j++) {
        const f0 = 700 * Math.tan(((2 * j + 1) * Math.PI) / (2 * n));
        let best: [number, number] = [f0, Infinity];
        for (let f = f0 * 0.85; f <= Math.min(f0 * 1.15, 0.49 * SR); f *= 1.0005) {
          const m = magAt(ir, f);
          if (m < best[1]) best = [f, m];
        }
        // The bilinear map compresses the octaves above the break frequency: the top notches sit a little low.
        expect(Math.abs(best[0] / f0 - 1), `notch ${j} at ${f0.toFixed(0)} Hz`).toBeLessThan(f0 < 2000 ? 0.01 : 0.05);
        expect(db(best[1]), `notch ${j} at ${f0.toFixed(0)} Hz`).toBeLessThan(-55);
      }
    }, 60_000);

    it('the sweep: Depth 100 % at 700 Hz runs 87.5 … 5 600 Hz; Depth 0 stands still; Phase 180° moves the sides opposite', async () => {
      // The real source, its output replaced by each side's break frequency.
      const source = sources['phaser.dsp'];
      const probe = source.replace(/process\(l, r\) = .*;\n/, 'process(l, r) = (l, r, sweeps) : \\(l, r, sl, sr, ph).((logC + RANGE * depth * sl : psmb.pow2), (logC + RANGE * depth * sr : psmb.pow2));\n');
      expect(probe).not.toBe(source);
      const z = new Float32Array(SR * 2);
      const at = async (values: Record<string, number>) => (await variant('phaser', probe, { psLfoSync0: 0, psLfoHz0: 2, ...values })).render([z, z], z.length) as Float32Array[];
      const [l, r] = await at({ depth: 100, centre: 700, phase: 180 });
      const tail = l.subarray(SR);
      expect(Math.abs(Math.min(...tail) / 87.5 - 1)).toBeLessThan(0.005);
      expect(Math.abs(Math.max(...tail) / 5600 - 1)).toBeLessThan(0.005);
      for (let i = SR; i < l.length; i += 997) expect(Math.abs(Math.log2(l[i] / 700) + Math.log2(r[i] / 700))).toBeLessThan(0.01);
      const [still] = await at({ depth: 0, centre: 700 });
      expect(Math.max(...still.subarray(SR)) - Math.min(...still.subarray(SR))).toBeLessThan(0.7);
    }, 60_000);

    it('an impulse at ±95 %, every stage count, Centre 100 / 700 / 4 000 Hz, falls 60 dB within 0.6 s', async () => {
      const imp = new Float32Array(SR);
      imp[0] = 1;
      for (const feedback of [95, -95]) {
        for (const notches of [0, 1, 2, 3]) {
          for (const centre of [100, 700, 4000]) {
            const [out] = (await unit(PHASER as FaustArtifact, { depth: 0, feedback, mix: 100, notches, centre })).render(imp);
            let peak = 0;
            for (const v of out) peak = Math.max(peak, Math.abs(v));
            let last = 0;
            for (let j = 0; j < out.length; j++) if (Math.abs(out[j]) > peak * 1e-3) last = j;
            expect(last / SR, `Feedback ${feedback}, ${STAGES[notches]} stages, ${centre} Hz`).toBeLessThan(0.6);
          }
        }
      }
    }, 120_000);

    it('at +95 % the loop no longer rings at DC: no gain under 15 Hz, at most +4 dB at the blocker\'s 20–25 Hz corner', async () => {
      // Without the DC zero an impulse came out +10 dB at 0.5 Hz. The one-pole blocker's phase lead makes
      // a small peak of its own just above it at four notches (+3.5 dB at 25 Hz), far under the audible
      // peaks (about +11 dB).
      const imp = new Float32Array(SR * 4);
      imp[0] = 1;
      for (const notches of [0, 3]) {
        const [ir] = (await unit(PHASER as FaustArtifact, { depth: 0, feedback: 95, mix: 100, notches, centre: 700 })).render(imp);
        for (const f of [0.5, 1, 2, 5, 10, 15]) expect(db(magAt(ir, f)), `${STAGES[notches]} stages, ${f} Hz`).toBeLessThan(0);
        for (const f of [18, 20, 22, 25]) expect(db(magAt(ir, f)), `${STAGES[notches]} stages, ${f} Hz`).toBeLessThan(4);
      }
    }, 60_000);

    it.each([[95, 0, 100], [95, 3, 100], [95, 0, 4000], [95, 3, 4000], [-95, 0, 100], [-95, 3, 100], [-95, 0, 4000], [-95, 3, 4000]])(
      'Feedback %s %%, notches index %s, Centre %s Hz, Depth 100 %%, 10 Hz: 10 minutes of white noise stay finite, don\'t grow, peak ≤ +10 dB over the input',
      async (feedback, notches, centre) => {
        const u = await unit(PHASER as FaustArtifact, { psLfoSync0: 0, psLfoHz0: 10, mix: 100, depth: 100, feedback, notches, centre });
        const chunks = [noise(SR, 0.25, 21), noise(SR, 0.25, 22), noise(SR, 0.25, 23)];
        const levels: number[] = [];
        let peak = 0;
        for (let s = 0; s < 600; s++) {
          const [l, r] = u.render(chunks[s % 3], chunks[(s + 1) % 3]);
          expect(allFinite(l, r)).toBe(true);
          for (const v of l) peak = Math.max(peak, Math.abs(v));
          if (s % 60 === 59) levels.push(rms(l));
        }
        expect(Math.max(...levels) / Math.min(...levels)).toBeLessThan(1.25);
        expect(db(peak / 0.25)).toBeLessThanOrEqual(10);
      }, 600_000);

    it('Dry/wet 100 % holds the loudness within ±1 dB of the input at every Feedback (pink noise, above 30 Hz)', async () => {
      const input = [pink(SR * 6, -18, 1), pink(SR * 6, -18, 2)];
      for (const feedback of [-95, -70, -40, 0, 40, 70, 95]) {
        const out = (await unit(PHASER as FaustArtifact, { psLfoSync0: 0, psLfoHz0: 0.5, mix: 100, feedback })).render(input[0], input[1]);
        expect(Math.abs(loudness(out, input, SR * 2)), `Feedback ${feedback}`).toBeLessThan(1);
      }
    }, 120_000);

    it.each([
      ['2 notches (as it loads), 700 Hz', {}],
      ['3 notches', { notches: 2 }],
      ['4 notches', { notches: 3 }],
      ['1 notch, Depth 100 %', { notches: 0, depth: 100 }],
      ['Centre 200 Hz', { centre: 200 }],
      ['Centre 3 kHz', { centre: 3000 }],
    ] as const)('Dry/wet 50 %%, %s: within −3.5 … 0 dB at every Feedback', async (_, values) => {
      const input = [pink(SR * 6, -18, 1), pink(SR * 6, -18, 2)];
      for (const feedback of [-95, -70, -40, 0, 40, 70, 95]) {
        const out = (await unit(PHASER as FaustArtifact, { psLfoSync0: 0, psLfoHz0: 0.5, mix: 50, feedback, ...values })).render(input[0], input[1]);
        const level = loudness(out, input, SR * 2);
        expect(level, `Feedback ${feedback}`).toBeLessThan(0);
        expect(level, `Feedback ${feedback}`).toBeGreaterThan(-3.5);
      }
    }, 180_000);

    it.each([[50, -95], [50, 95], [100, -95], [100, 95]])('a 50 Hz sine under a 200 Hz cut at Dry/wet %s %%, Feedback %s %% passes within ±0.1 dB', async (mix, feedback) => {
      const x = sine(SR * 4, 50, 0.25);
      const [left] = (await unit(PHASER as FaustArtifact, { lowCut: 200, mix, feedback, notches: 3, centre: 100, depth: 100, psLfoSync0: 0, psLfoHz0: 1 })).render(x);
      const W = (SR / 50) * 4;
      for (let i = SR * 2; i + W <= left.length; i += W) {
        expect(Math.abs(db(rms(left.subarray(i, i + W)) / rms(x.subarray(i, i + W))))).toBeLessThan(0.1);
      }
    });

    it('a notch tuned onto the cut is half a notch, never a boost', async () => {
      const x = sine(SR * 2, 200);
      // Four stages: the first notch sits at centre · tan(π/8).
      const [left] = (await unit(PHASER as FaustArtifact, { lowCut: 200, mix: 50, feedback: 0, notches: 1, centre: 200 / Math.tan(Math.PI / 8), depth: 0 })).render(x);
      const level = db(rms(left.subarray(SR)) / rms(x.subarray(SR)));
      expect(level).toBeLessThan(-3);
      expect(level).toBeGreaterThan(-9);
    });

    describe('clicks: each control changed against the same setting held', () => {
      const N = SR * 4;
      const tone = sine(N, 220);
      const bases = {
        gentle: { mix: 50, psLfoSync0: 0, psLfoHz0: 0.5 },
        busy: { mix: 50, feedback: 95, depth: 100, notches: 3, psLfoSync0: 0, psLfoHz0: 10, centre: 700 },
      };
      const jumps: [string, Record<string, number>, Record<string, number>][] = [
        ['Notches 1 ↔ 4', { notches: 0 }, { notches: 3 }], ['Notches 2 ↔ 3', { notches: 1 }, { notches: 2 }],
        ['Centre 100 ↔ 4000 Hz', { centre: 100 }, { centre: 4000 }], ['Feedback −95 ↔ +95 %', { feedback: -95 }, { feedback: 95 }],
        ['Depth 0 ↔ 100 %', { depth: 0 }, { depth: 100 }], ['Dry/wet 0 ↔ 100 %', { mix: 0 }, { mix: 100 }],
        ['Low cut 20 ↔ 1000 Hz', { lowCut: 20 }, { lowCut: 1000 }], ['Phase 0 ↔ 180°', { phase: 0 }, { phase: 180 }],
        ['Hz ↔ Beats', { psLfoSync0: 0 }, { psLfoSync0: 1 }],
        ['another LFO (1cX ↔ 1cY at 3 Hz)', { lfoInput: 0 }, { lfoInput: 1 }],
        ['LFO off ↔ on', { lfoOn: 0 }, { lfoOn: 1 }],
      ];
      const auto = async (values: Record<string, number>, each?: (block: number) => Record<string, number>) => {
        const u = await unit(PHASER as FaustArtifact, { psLfoSync1: 0, psLfoHz1: 3, ...values });
        transport(u);
        return sweep(u, tone, (_, block) => { if (each) for (const [k, v] of Object.entries(each(block))) u.set(k, v); });
      };
      for (const [baseName, base] of Object.entries(bases)) {
        // A click reads 10 … 20× the held setting. A whole-range jump in one block glides a resonant chain:
        // measured up to 2.76× (Low cut 20 → 1 000 Hz, gentle, 2 notches), 2.59× (Phase, busy), 2.55× (Notches 1 ↔ 4).
        it.each(jumps)(`${baseName}: %s — once ≤ 3×, every block ≤ 3×`, async (_, A, B) => {
          const held = Math.max(d2(await auto({ ...base, ...A })), d2(await auto({ ...base, ...B })));
          const once = d2(await auto({ ...base, ...A }, (block) => (block * BLOCK < N / 2 ? A : B)));
          const every = d2(await auto({ ...base, ...A }, (block) => (block % 2 ? B : A)));
          expect(once / held).toBeLessThanOrEqual(3);
          expect(every / held).toBeLessThanOrEqual(3);
        }, 60_000);
      }
    });

    it('on the tempo: locked within 0.001 cycle of the transport; after a seek it never runs backwards and is back within a cycle and a half', async () => {
      // 1 bar of 4/4 = 4 beats a sweep; 120 BPM: 2 s a cycle.
      const rate = 2 / SR;
      const u = await unit(PHASER as FaustArtifact, { mix: 50 });
      transport(u);
      let since = 0;
      u.render(new Float32Array(SR * 4));
      since += SR * 4;
      expect(cycleGap(u.reading('lfo'), ((rate * (since - 1)) / 4) % 1)).toBeLessThan(0.001);
      // A seek to beat 2.6, 0.35 of a cycle behind: the capped lock runs at half speed, never backwards,
      // until it is back (about 1.1 cycles), then settles.
      transport(u, { whole: 2, frac: 0.6, epoch: 1, tick: 0 });
      since = 0;
      let last = u.reading('lfo');
      for (let b = 0; b < (SR * 3) / BLOCK; b++) {
        u.render(new Float32Array(BLOCK));
        since += BLOCK;
        const now = u.reading('lfo');
        expect((now - last + 1) % 1).toBeGreaterThan(0);
        expect((now - last + 1) % 1).toBeLessThan(0.5);
        last = now;
      }
      expect(cycleGap(u.reading('lfo'), ((2.6 + rate * (since - 1)) / 4) % 1)).toBeLessThan(0.001);
    });

    it('on the tempo and stopped, it keeps sweeping at the tempo\'s speed', async () => {
      const u = await unit(PHASER as FaustArtifact, { mix: 50 });
      transport(u, { running: 0 });
      u.render(new Float32Array(SR));
      const before = u.reading('lfo');
      u.render(new Float32Array(SR));
      // 1 bar at 120 BPM: half a sweep a second.
      expect(cycleGap(u.reading('lfo'), (before + 0.5) % 1)).toBeLessThan(0.001);
    });

    it('on a Moon (wetOnly) the band under Low cut stays out of the return; on an insert it passes dry', async () => {
      const low = sine(SR * 3, 50, 0.25);
      for (const wetOnly of [0, 1]) {
        const [left] = (await unit(PHASER as FaustArtifact, { mix: 100, lowCut: 400, wetOnly })).render(low);
        const level = db(rms(left.subarray(SR * 2)) / rms(low.subarray(SR * 2)));
        if (wetOnly) expect(level).toBeLessThan(-20);
        else expect(Math.abs(level)).toBeLessThan(0.5);
      }
    });

    it('stays finite, with no denormal, from a fresh unit and while every control is swept', async () => {
      const { range } = compiled.get(PHASER as FaustArtifact)!;
      const labels = ['lfoInput', 'lfoOn', 'psLfoSync0', 'psLfoBeats0', 'psLfoHz0', 'psLfoShape0', 'depth', 'phase', 'notches', 'centre', 'feedback', 'lowCut', 'mix', 'trim', 'wetOnly'];
      const starts: Record<string, number>[] = [{}, { mix: 100 }, { mix: 50, psLfoSync0: 0, feedback: -95, depth: 100, notches: 3, centre: 4000 }];
      for (const values of starts) {
        const fresh = (await unit(PHASER as FaustArtifact, values)).render(noise(SR / 10, 0.5, 2));
        expect(allFinite(...fresh) && noDenormal(...fresh)).toBe(true);
      }
      const u = await unit(PHASER as FaustArtifact);
      transport(u);
      const r = seeded(17);
      const out = sweep(u, noise(SR * 4, 0.8, 3), () => {
        for (const label of labels) {
          const [min, max] = range[label];
          if (r() < 0.2) u.set(label, ['lfoOn', 'psLfoSync0', 'wetOnly'].includes(label) ? Math.round(r()) : label === 'psLfoBeats0' ? Math.floor(r() * 15) : label === 'lfoInput' ? Math.floor(r() * 9) : label === 'notches' ? Math.floor(r() * 4) : min + (max - min) * r());
        }
      });
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
    }, 60_000);
  });

  describe('One Phaser', () => {
    const AMOUNTS = [0, 10, 25, 50, 75, 100, -10, -25, -50, -75, -100];

    it.each(['stereo', 'mono'])('keeps the loudness within ±1.5 dB at every Amount, %s source', async (kind) => {
      const left = pink(SR * 6, -18, 1);
      const input = [left, kind === 'mono' ? left : pink(SR * 6, -18, 2)];
      for (const amount of AMOUNTS) {
        const out = (await unit(ONE_PHASER as FaustArtifact, { amount })).render(input[0], input[1]);
        expect(Math.abs(loudness(out, input, SR * 2)), `Amount ${amount}`).toBeLessThan(1.5);
      }
    }, 120_000);

    it('a 50 Hz sine passes within ±0.5 dB at every Amount, both sides', async () => {
      const input = sine(SR * 4, 50, 0.25);
      for (const amount of AMOUNTS) {
        const [left] = (await unit(ONE_PHASER as FaustArtifact, { amount })).render(input);
        expect(Math.abs(db(rms(left.subarray(SR * 2)) / rms(input.subarray(SR * 2)))), `Amount ${amount}`).toBeLessThan(0.5);
      }
    }, 60_000);

    it('its two characters: −100 % throbs at 6 Hz on eight stages, the sides together; +100 % turns once in 5 s on four, a quarter apart', async () => {
      expect(inside(-100)).toMatchObject({ rate: 6, N: 8, oct: 1, centre: 1000, off: 0 });
      expect(inside(-100).fb).toBeCloseTo(-0.6, 12);
      expect(inside(100)).toMatchObject({ rate: 0.2, N: 4, oct: 3, centre: 600, off: 0.25 });
      expect(inside(100).fb).toBeCloseTo(0.6, 12);
      for (const [amount, hz] of [[-100, 6], [100, 0.2]]) {
        const u = await unit(ONE_PHASER as FaustArtifact, { amount });
        u.render(new Float32Array(SR / 2));
        let cycles = 0;
        let last = u.reading('lfo');
        for (let b = 0; b < SR / BLOCK; b++) {
          u.render(new Float32Array(BLOCK));
          const now = u.reading('lfo');
          cycles += (now - last + 1) % 1;
          last = now;
        }
        expect(Math.abs(cycles - hz), `Amount ${amount}`).toBeLessThan(0.01);
      }
    });

    it('crossing 0 never clicks: across ±100 at automation rate, in one block, and alternating every block (≤ 1.6× the busier side held)', async () => {
      const N = SR * 4;
      const tone = sine(N, 220);
      const run = async (start: number, each?: (t: number, block: number) => number) => {
        const u = await unit(ONE_PHASER as FaustArtifact, { amount: start });
        return sweep(u, tone, (t, block) => { if (each) u.set('amount', each(t, block)); });
      };
      const held = Math.max(d2(await run(-100)), d2(await run(100)));
      for (const [label, start, each] of [
        ['−100 → +100 → −100 over 4 s', -100, (t: number) => -100 + 200 * (1 - Math.abs(2 * t - 1))],
        ['+50 → −50 in one block', 50, (t: number) => (t < 0.5 ? 50 : -50)],
        ['−100 → +100 in one block', -100, (t: number) => (t < 0.5 ? -100 : 100)],
        ['±100 every block', 100, (_: number, block: number) => (block % 2 ? 100 : -100)],
      ] as const) {
        const out = await run(start, each);
        expect(allFinite(...out), label).toBe(true);
        expect(d2(out) / held, label).toBeLessThanOrEqual(1.6);
      }
    }, 120_000);

    it('back to 0 from +50 %, a 120 Hz sine never dips below −1 dB, then is the input itself', async () => {
      const x = sine(SR * 2, 120);
      const u = await unit(ONE_PHASER as FaustArtifact, { amount: 50 });
      const [left] = sweep(u, x, (t) => { if (t >= 0.5) u.set('amount', 0); });
      expect(deepest(left, x, SR, SR * 1.5)).toBeGreaterThan(-1);
      expect(left.subarray(SR * 1.75)).toEqual(x.subarray(SR * 1.75));
    });

    it('reports no level at Amount 0, and the wet above it', async () => {
      const off = await unit(ONE_PHASER as FaustArtifact, { amount: 0 });
      off.render(pink(SR, -12));
      expect(off.reading('level')).toBe(0);
      for (const amount of [60, -60]) {
        const on = await unit(ONE_PHASER as FaustArtifact, { amount });
        on.render(pink(SR, -12));
        expect(on.reading('level')).toBeGreaterThan(0);
      }
    });

    it('on a Moon (wetOnly) Amount 0 is a bypass (the dry passes bit for bit), and there is no dry once the effect is in: a touch of it returns a touch of phaser', async () => {
      const bypass = await unit(ONE_PHASER as FaustArtifact, { amount: 0, wetOnly: 1 });
      bypass.render(pink(SR / 10, -6));
      // A bypass, not a cut: whatever stands behind it on a Moon still hears the signal.
      const through = pink(SR / 2, -6, 4);
      const [l, r] = bypass.render(through, through);
      expect(l).toEqual(through);
      expect(r).toEqual(through);
      const input = [pink(SR * 4, -18, 1), pink(SR * 4, -18, 2)];
      // The wet alone: m·k·phaser, m = |Amount|^0.7. With the dry in, a touch would read about 0 dB.
      for (const amount of [10, -10]) {
        const out = (await unit(ONE_PHASER as FaustArtifact, { amount, wetOnly: 1 })).render(input[0], input[1]);
        expect(loudness(out, input, SR * 2), `Amount ${amount}`).toBeLessThan(-12);
      }
      for (const amount of [100, -100]) {
        const out = (await unit(ONE_PHASER as FaustArtifact, { amount, wetOnly: 1 })).render(input[0], input[1]);
        const level = loudness(out, input, SR * 2);
        expect(level, `Amount ${amount}`).toBeLessThan(-2);
        expect(level, `Amount ${amount}`).toBeGreaterThan(-10);
      }
    }, 60_000);

    it('moving between a Moon and the World glides, without a click', async () => {
      const tone = sine(SR, 220);
      const u = await unit(ONE_PHASER as FaustArtifact, { amount: 50 });
      const [before] = u.render(tone);
      u.set('wetOnly', 1);
      const [after] = u.render(tone);
      expect(d2([after], 0)).toBeLessThan(d2([before], SR / 2) * 1.5);
    });

    it.each(AMOUNTS)('a fresh unit at %s %% is finite, without denormals', async (amount) => {
      const out = (await unit(ONE_PHASER as FaustArtifact, { amount })).render(sine(SR / 2, 220));
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
    });

    it('stays finite while Amount and wetOnly are swept', async () => {
      const u = await unit(ONE_PHASER as FaustArtifact);
      const r = seeded(31);
      const out = sweep(u, noise(SR * 4, 0.8, 3), () => {
        if (r() < 0.2) u.set('amount', -100 + 200 * r());
        if (r() < 0.05) u.set('wetOnly', Math.round(r()));
      });
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
    }, 60_000);
  });
});
