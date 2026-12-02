// @vitest-environment node
/**
 * The Auto-panner and the One Auto-panner, rendered through their committed wasm. The Auto-panner
 * reads one of the Orbiter's nine LFOs (the bank's controls, here LFO 1 X), the no-jump way. Neutral
 * is bit-exact, the level holds wherever the sound sits (constant power), the bass under the cut stays
 * centred, the LFO's shapes rest at the sides as long as they say, a square on the tempo lands on the
 * beat, a Play, a seek or a stop bends the motion without racing or running backwards, the cheap lock
 * target stays on the transport, and nothing clicks or goes non-finite however the controls move.
 * Neither makes a call out of wasm per sample. The screens are pinned to the .dsp's position.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import AUTO_PANNER from '../../../../src/audio/modules/engines/faust/generated/autoPanner.js';
import ONE_AUTO_PANNER from '../../../../src/audio/modules/engines/faust/generated/oneAutoPanner.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import autoPannerModule from '../../../../src/audio/modules/audio-effects/autoPanner/latest';
import oneAutoPannerModule from '../../../../src/audio/modules/audio-effects/one/autoPanner/latest';
import { LFO_RATES, lfoRateBeats, shapeStop } from '../../../../src/sync/lfoClock';
import { autoPannerScreen, panState } from '../../../../src/audio/modules/audio-effects/autoPanner/v1/screen';
import { panelBank } from '../lfoBankFixture';
import { inside, oneAutoPannerScreen, positionOf, sideWord } from '../../../../src/audio/modules/audio-effects/one/autoPanner/v1/screen';
import { settledRate } from '../../../../src/audio/modules/screenKit';
import { validateDefinition } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const MS = SR / 1000;
const RATE = (id: string) => LFO_RATES.findIndex((rate) => rate.id === id);

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const artifact of [AUTO_PANNER, ONE_AUTO_PANNER] as FaustArtifact[]) {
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
  // faustwasm writes an unknown path to memory offset 0: only set what the unit has (the transport's
  // controls a unit doesn't read are compiled out, and the anchor layer writes only the ones it finds).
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
const sine = (n: number, hz: number, peak = 0.5) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SR));
const sumSq = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return s;
};
const dbPow = (x: number) => 10 * Math.log10(x);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
/** The shortest way round from a to b, in cycles. */
const cycleGap = (a: number, b: number) => Math.abs(((b - a + 0.5) % 1 + 1) % 1 - 0.5);

/** The transport, as the worklet's anchor layer writes it: beats per sample, running, an anchor. */
function transport(u: Unit, { bpm = 120, running = 1, whole = 0, frac = 0, epoch = 0, tick = 1 } = {}) {
  u.set('psTimeRate', bpm / 60 / SR);
  u.set('psTimeRunning', running);
  u.set('psTimeWhole', whole);
  u.set('psTimeFrac', frac);
  u.set('psTimeEpoch', epoch);
  u.set('psTimeTick', tick);
}

/**
 * Render ±0.5 at the Nyquist rate on both sides block by block, calling `each(start)` before every
 * block: the gains, sample by sample, and the `lfo` reading after each block. The splits' high-pass
 * passes the Nyquist rate at exactly 1 (bilinear), so out / in is the gain, cut or no cut.
 */
function gainsOver(u: Unit, samples: number, each: (start: number) => void = () => {}): { gL: Float32Array; gR: Float32Array; lfo: number[] } {
  const gL = new Float32Array(samples);
  const gR = new Float32Array(samples);
  const lfo: number[] = [];
  const block = Float32Array.from({ length: BLOCK }, (_, i) => (i % 2 ? -0.5 : 0.5));
  for (let start = 0; start < samples; start += BLOCK) {
    each(start);
    const [l, r] = u.render(block);
    for (let i = 0; i < BLOCK && start + i < samples; i++) {
      gL[start + i] = l[i] / block[i];
      gR[start + i] = r[i] / block[i];
    }
    lfo.push(u.reading('lfo'));
  }
  return { gL, gR, lfo };
}
/** The position from the two gains: −1 hard left … +1 hard right (the inverse of the pan law). */
const positionFrom = (gL: number, gR: number) => 1 - (4 / Math.PI) * Math.atan2(gL, gR);
/** The largest gain change per sample, over [from, to). */
const steepest = (g: Float32Array, from = 1, to = g.length) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(g[i] - g[i - 1]));
  return m;
};

/** Every 10 ms window of a stereo output's power against its input's, dB: [lowest, highest, overall]. */
function powerWindows([l, r]: Float32Array[], [il, ir]: Float32Array[], from: number): [number, number, number] {
  const W = SR / 100;
  let lo = Infinity;
  let hi = -Infinity;
  let out = 0;
  let ref = 0;
  for (let i = from; i + W <= l.length; i += W) {
    const a = sumSq(l, i, i + W) + sumSq(r, i, i + W);
    const b = sumSq(il, i, i + W) + sumSq(ir, i, i + W);
    lo = Math.min(lo, dbPow(a / b));
    hi = Math.max(hi, dbPow(a / b));
    out += a;
    ref += b;
  }
  return [lo, hi, dbPow(out / ref)];
}

/** The Shape knob's stops (the bank's 0 … 1). */
const SINE = shapeStop('sine');
const TRI = shapeStop('triangle');
const SQUARE = shapeStop('square');

/** LFO 1 X as the unit's bank controls take it: free at `hz`, or on the tempo at `beats` (a rate id). */
function lfo({ hz = 1, shape = SINE, beats, depth = 1 }: { hz?: number; shape?: number; beats?: string; depth?: number } = {}): Record<string, number> {
  return { psLfoSync0: beats ? 1 : 0, psLfoHz0: hz, psLfoBeats0: beats ? RATE(beats) : 6, psLfoShape0: shape, psLfoDepth0: depth };
}

/** LFO 1 X as a panel's context carries it (on the tempo at 120 BPM). */
function bankAt(hz: number, shape: number, beats?: string) {
  const bank = panelBank({ '1x': beats ? { rateIn: 'beats', beats: RATE(beats), shape } : { rateIn: 'hz', hz, shape } });
  return { lfoBank: beats ? { ...bank, rateHz: { ...bank.rateHz, '1x': 2 / lfoRateBeats(RATE(beats)) } } : bank };
}

const sources = DSP_SOURCES as Record<string, string>;
/** A libfaust with our libraries beside the standard ones, as the build mounts them. */
async function compilerWithLibraries() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
}

describe('the Auto-panner and the One Auto-panner', () => {
  it.each([
    ['Auto-panner', autoPannerModule],
    ['One Auto-panner', oneAutoPannerModule],
  ])('%s is a valid effect in the catalog, a position scene with no wet export and no context', (_, definition) => {
    expect(validateDefinition(definition).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
    expect(definition.manifest.scene).toBe('position');
    expect('wetExport' in definition.manifest).toBe(false);
    expect('context' in definition.manifest).toBe(false);
    expect(moonParams(definition.manifest)).toEqual({});
  });

  it('the Auto-panner: LFO (the bank\'s, its connection, Amount the hero) · Colour · Output (Level only): no LFO of its own', () => {
    const { manifest } = autoPannerModule;
    expect(manifest.version).toBe('1.1.0');
    expect(manifest.groups.map((group) => [group.id, group.params.map((param) => param.key)])).toEqual([
      ['lfo', ['lfoInput', 'lfoOn', 'amount']],
      ['colour', ['lowCut']],
      ['output', ['trim']],
    ]);
    expect(manifest.groups[0].strip?.pages[0]).toMatchObject({ hero: 'amount', enable: 'lfoOn', params: ['bank:lfo.rate', 'bank:lfo.shape', 'bank:lfo.depth', 'amount'] });
    const params = Object.fromEntries(manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param]));
    expect(params.amount).toMatchObject({ default: 0, mapping: { min: 30, equilibrium: 0, max: 100 } });
    expect(Object.keys(manifest.dsp.controls).sort()).toEqual(['amount', 'lfoInput', 'lfoOn', 'lowCut', 'trim']);
    expect(oneAutoPannerModule.manifest.category).toBe('one');
    expect([-40, 0, 40].map(sideWord)).toEqual(['Chop', 'Off', 'Drift']);
  });

  it.each([
    ['Auto-panner, defaults', AUTO_PANNER, {}],
    ['Auto-panner, Amount 0 on a square, Low cut 200 Hz, on the tempo and running', AUTO_PANNER, { lowCut: 200, ...lfo({ shape: SQUARE, beats: '1/2' }) }],
    ['Auto-panner, Amount 0 on a triangle, Low cut 200 Hz, free', AUTO_PANNER, { lowCut: 200, ...lfo({ shape: TRI, hz: 7 }) }],
    ['Auto-panner, Amount 100 % with the LFO\'s connection off, Low cut 200 Hz', AUTO_PANNER, { amount: 100, lowCut: 200, lfoOn: 0, ...lfo({ shape: SQUARE }) }],
    ['One Auto-panner', ONE_AUTO_PANNER, {}],
  ])('%s is exactly the input, overs included', async (_, artifact, values) => {
    const left = noise(SR / 2, 2, 3);
    const right = noise(SR / 2, 0.3, 7);
    const u = await unit(artifact as FaustArtifact, values);
    transport(u);
    const [outL, outR] = u.render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it.each(['autoPanner.dsp', 'oneAutoPanner.dsp'])('%s makes no call out of wasm per sample (no exp, log, pow, tan, sin, sqrt)', async (file) => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources[file], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('Auto-panner', () => {
    it('Low cut at 20 Hz is the split removed, bit for bit', async () => {
      const { compiler } = await compilerWithLibraries();
      const source = sources['autoPanner.dsp'];
      const bare = source.replace('loOn = psmb.glide(lowCutHz > 20);', 'loOn = 0;');
      expect(bare).not.toBe(source);
      const generator = new FaustWasm.FaustMonoDspGenerator();
      await generator.compile(compiler, 'autoPanner', bare, '-ftz 2');
      const processor = await generator.createOfflineProcessor(SR, BLOCK);
      for (const [k, v] of Object.entries({ amount: 100, ...lfo({ shape: 0.7, hz: 2 }) })) processor.setParamValue(`/autoPanner/${k}`, v);
      const input = noise(SR / 2, 0.3, 5);
      const expected = processor.render([input, input], input.length) as Float32Array[];
      const [left, right] = (await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: 0.7, hz: 2 }) })).render(input);
      // Sample by sample (+0 and −0 are the same sample: the residue adds a signed zero).
      expect(left.every((v, k) => v === expected[0][k])).toBe(true);
      expect(right.every((v, k) => v === expected[1][k])).toBe(true);
    }, 60_000);

    it('Level moved to −6 dB and back to 0 dB at Amount 0: the input again, bit for bit, once settled', async () => {
      const u = await unit(AUTO_PANNER as FaustArtifact, { trim: -6 });
      const input = noise(SR, 0.5, 9);
      u.render(input);
      u.set('trim', 0);
      u.render(input);
      expect(u.render(input)[0]).toEqual(input);
    });

    it.each([25, 50, 100].flatMap((amount) => [SINE, TRI, SQUARE].map((shape) => [amount, shape])))('a mono source keeps its power within ±0.1 dB in every 10 ms window, Amount %s %%, Shape %s', async (amount, shape) => {
      const x = noise(SR * 3, 0.5, 2);
      const out = (await unit(AUTO_PANNER as FaustArtifact, { amount, ...lfo({ shape, hz: 2 }) })).render(x);
      const [lo, hi] = powerWindows(out, [x, x], SR / 2);
      expect(lo).toBeGreaterThan(-0.1);
      expect(hi).toBeLessThan(0.1);
    });

    it.each([50, 100])('a stereo source is a balance: within ±0.5 dB per 10 ms window and ±0.1 dB overall, Amount %s %%', async (amount) => {
      const l = noise(SR * 4, 0.5, 2);
      const r = noise(SR * 4, 0.5, 3);
      const out = (await unit(AUTO_PANNER as FaustArtifact, { amount, ...lfo() })).render(l, r);
      const [lo, hi, overall] = powerWindows(out, [l, r], SR / 2);
      expect(lo).toBeGreaterThan(-0.5);
      expect(hi).toBeLessThan(0.5);
      expect(Math.abs(overall)).toBeLessThan(0.1);
    });

    it('Amount 100 %, square: each side reaches silence while the other is +3 dB, the right first after the cycle\'s start', async () => {
      const { gL, gR } = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE }) }), SR * 2);
      expect(gR[20 * MS]).toBeGreaterThan(1.41);
      expect(gL[20 * MS]).toBeLessThan(0.001);
      expect(gR[SR / 2 + 20 * MS]).toBeLessThan(0.001);
      expect(gL[SR / 2 + 20 * MS]).toBeGreaterThan(1.41);
      expect(Math.min(...gL.subarray(SR))).toBeLessThan(10 ** (-60 / 20));
      expect(Math.max(...gL.subarray(SR))).toBeCloseTo(Math.SQRT2, 3);
    });

    it.each([[200, 50, 0.1], [1000, 250, 0.1], [200, 100, 0.5], [1000, 500, 0.5]])('Low cut %s Hz keeps a %s Hz sine centred within ±%s dB at Amount 100 %%, square', async (lowCut, hz, tolerance) => {
      const x = sine(SR * 3, hz, 0.4);
      const [l, r] = (await unit(AUTO_PANNER as FaustArtifact, { amount: 100, lowCut, ...lfo({ shape: SQUARE }) })).render(x);
      const W = Math.round((SR / hz) * 8);
      for (let i = SR; i + W <= x.length; i += W) {
        expect(Math.abs(dbPow(sumSq(l, i, i + W) / sumSq(r, i, i + W)))).toBeLessThan(tolerance);
      }
    });

    it.each([140, 200, 280, 400, 800])('Low cut 200 Hz never turns the pan round: a %s Hz sine panned hard left is louder on the left', async (hz) => {
      const x = sine(SR * 2, hz, 0.4);
      const [l, r] = (await unit(AUTO_PANNER as FaustArtifact, { amount: 100, lowCut: 200, ...lfo({ shape: SQUARE }) })).render(x);
      // The second half of the second cycle: hard left (the square is right for the first half).
      const from = SR + (SR * 11) / 20;
      const to = SR + (SR * 19) / 20;
      const left = dbPow(sumSq(l, from, to) / sumSq(x, from, to));
      const right = dbPow(sumSq(r, from, to) / sumSq(x, from, to));
      expect(left).toBeGreaterThan(right);
      // Two octaves above the cut the silent side is silent.
      if (hz >= 800) expect(right).toBeLessThan(-40);
      // The power holds within the crossover's dip (−0.7 dB at the cut, hard to one side).
      expect(dbPow(10 ** (left / 10) + 10 ** (right / 10)) - dbPow(2)).toBeGreaterThan(-0.8);
    });

    it('a Low cut sweep 20 Hz → 1 kHz and back doesn\'t click (the cut moves per sample)', async () => {
      const x = sine(SR * 4, 330, 0.4);
      const still = (await unit(AUTO_PANNER as FaustArtifact, { amount: 100, lowCut: 300, ...lfo() })).render(x);
      const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo() });
      const outL = new Float32Array(x.length);
      for (let start = 0; start < x.length; start += BLOCK) {
        u.set('lowCut', 20 * 50 ** (1 - Math.abs((2 * start) / x.length - 1)));
        outL.set(u.render(x.subarray(start, start + BLOCK))[0], start);
      }
      let worst = 0;
      let rest = 0;
      for (let i = SR / 10 + 1; i < x.length; i++) {
        worst = Math.max(worst, Math.abs(outL[i] - 2 * outL[i - 1] + outL[i - 2]));
        rest = Math.max(rest, Math.abs(still[0][i] - 2 * still[0][i - 1] + still[0][i - 2]));
      }
      // The curvature of the output (its second difference) stays near the still unit's.
      expect(worst).toBeLessThan(rest * 1.2);
    });

    it.each([0.5, 2, 10])('square: an edge (10 → 90 %% of the swing) lasts 3–5 ms at %s Hz', async (hz) => {
      const { gL, gR } = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE, hz }) }), SR * 3);
      const p = Array.from(gL, (g, i) => positionFrom(g, gR[i]));
      let edges = 0;
      for (let i = SR; i < p.length - 1; i++) {
        if (p[i] < -0.8 && p[i + 1] >= -0.8) {
          let j = i + 1;
          while (j < p.length && p[j] < 0.8) j++;
          if (j === p.length) break;
          expect((j - i) / MS).toBeGreaterThan(3);
          expect((j - i) / MS).toBeLessThan(5);
          edges++;
        }
      }
      expect(edges).toBeGreaterThan(0);
    });

    it('a triangle: the position moving at one speed between the sides (within 1 %)', async () => {
      const { gL, gR } = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: TRI }) }), SR * 3);
      const p = Array.from(gL, (g, i) => positionFrom(g, gR[i]));
      // One cycle runs −1 → +1 → −1: 4 units a second. Measured over 10 ms steps inside ±0.9.
      for (let i = SR; i + 10 * MS < p.length; i += 10 * MS) {
        if (Math.abs(p[i]) > 0.9 || Math.abs(p[i + 10 * MS]) > 0.9) continue;
        const speed = Math.abs(p[i + 10 * MS] - p[i]) / 0.01;
        if (speed < 2) continue; // a turn at a side
        expect(Math.abs(speed / 4 - 1)).toBeLessThan(0.01);
      }
    });

    it('time at the sides by the LFO\'s Shape: Triangle 5 %, Sine 20 %, Square 99 % (SPEC §3.2, ±3 points)', async () => {
      for (const [shape, percent] of [[TRI, 5], [SINE, 20], [SQUARE, 99]]) {
        const { gL, gR } = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape }) }), SR * 5);
        let sides = 0;
        for (let i = SR; i < gL.length; i++) if (Math.abs(positionFrom(gL[i], gR[i])) > 0.95) sides++;
        const measured = (100 * sides) / (gL.length - SR);
        expect(Math.abs(measured - percent)).toBeLessThan(3);
      }
    }, 60_000);

    it('free at 1 Hz: one cycle a second within 0.01 %', async () => {
      const { lfo: phases } = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 50, ...lfo() }), SR * 20);
      // 20 whole cycles: after 20 s the phase is where it started, within 0.01 % of 20 cycles.
      expect(cycleGap(0, phases[(20 * SR) / BLOCK - 1])).toBeLessThan(20 * 1e-4);
    });

    it.each([SINE, SQUARE])('a rate sweep 0.05 → 10 Hz and back doesn\'t click (Shape %s): never steeper than the pull allows at 10 Hz (1.5× steady)', async (shape) => {
      const steady = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape, hz: 10 }) }), SR * 2);
      const limit = steepest(steady.gL, SR / 2) * 1.5 * 1.01;
      const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape, hz: 0.05 }) });
      const seconds = 8;
      const swept = gainsOver(u, SR * seconds, (start) => u.set('psLfoHz0', 0.05 * 200 ** (1 - Math.abs((2 * start) / (SR * seconds) - 1))));
      expect(steepest(swept.gL)).toBeLessThan(limit);
      expect(steepest(swept.gR)).toBeLessThan(limit);
    }, 60_000);

    it('Hz ↔ Beats and rate steps mid-sound bend the motion, no steeper than the pull allows (1.5× a steady edge)', async () => {
      const steady = gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE, beats: '1/8' }) }), SR * 2);
      const limit = steepest(steady.gL, SR / 2) * 1.5 * 1.01;
      const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE, hz: 3 }) });
      transport(u);
      const seconds = 8;
      const stepped = gainsOver(u, SR * seconds, (start) => {
        const t = start / (SR * seconds);
        u.set('psLfoSync0', Math.floor(t * 8) % 2);
        u.set('psLfoBeats0', RATE('1/2') + (Math.floor(t * 24) % 6));
      });
      expect(steepest(stepped.gL)).toBeLessThan(limit);
      expect(steepest(stepped.gR)).toBeLessThan(limit);
    }, 60_000);

    it.each([
      ['Rate 10 → 0.05 Hz', lfo({ shape: SQUARE, hz: 10 }), { psLfoHz0: 0.05 }, 10],
      ['Hz → Beats, 1 Hz → 1/32', { ...lfo({ shape: SQUARE }), psLfoBeats0: RATE('1/32') }, { psLfoSync0: 1 }, 1],
      ['Beats → Hz, 1/32 → 1 Hz', lfo({ shape: SQUARE, beats: '1/32' }), { psLfoSync0: 0 }, 16],
      ['another LFO, 1cX at 1 Hz → 2cX on 1/32', { ...lfo({ shape: SQUARE }), psLfoSync3: 1, psLfoBeats3: RATE('1/32'), psLfoShape3: SQUARE }, { lfoInput: 3 }, 1],
      ['the connection off', lfo({ shape: SQUARE }), { lfoOn: 0 }, 1],
    ])('%s in one block, at 12 moments across a cycle, square: no edge steeper than 1.5× a steady one', async (_, from, jump, hz) => {
      // The edges follow the speed the phase moves (glided): a rate jump down mid-edge never makes an
      // edge steeper than the pull's 1.5×.
      const steady = steepest(gainsOver(await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE }) }), SR * 2).gL, SR / 2);
      for (let j = 0; j < 12; j++) {
        const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...from });
        transport(u);
        const at = Math.round(((1 + j / 12 / hz) * SR) / BLOCK) * BLOCK;
        const { gL, gR } = gainsOver(u, at + 3 * SR, (start) => start === at && Object.entries(jump).forEach(([k, v]) => u.set(k, v)));
        expect(Math.max(steepest(gL, at), steepest(gR, at))).toBeLessThanOrEqual(steady * 1.5 * 1.01);
      }
    }, 60_000);

    it('on the tempo at 1/2, 120 BPM, square: hard right from beats 1 and 3, hard left from 2 and 4 (the edges centred on the beat)', async () => {
      const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE, beats: '1/2' }) });
      transport(u);
      const { gL } = gainsOver(u, SR * 6);
      const beat = SR / 2;
      for (let b = 4; b < 12; b++) {
        const window = gL.subarray(b * beat + 3 * MS, b * beat + 20 * MS);
        if (b % 2 === 0) expect(Math.max(...window)).toBeLessThanOrEqual(0.05);
        else expect(Math.min(...window)).toBeGreaterThanOrEqual(1.4);
      }
    });

    it.each([['1 bar', 4, 1], ['1/2', 2, 1], ['8 bars', 32, 2]])('synced at %s, Shape 100 %%: a seek, a loop wrap, a stop and a play bend the motion (≤ 1.5× steady, never backwards) and land back on the grid within a cycle', async (id, beats, cycles) => {
      const cycle = (beats / 2) * SR;
      const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE, beats: id as string }) });
      transport(u);
      const at = (seconds: number) => Math.round((seconds * SR) / BLOCK) * BLOCK;
      const events = new Map<number, () => void>([
        // A seek 0.4 of a cycle on.
        [at(cycle / SR * cycles + 0.3), () => transport(u, { whole: Math.floor(0.4 * beats), frac: (0.4 * beats) % 1, epoch: 1, tick: 0 })],
      ]);
      const seekAt = at(cycle / SR * cycles + 0.3);
      const total = seekAt + 2 * Math.max(cycle, SR);
      const { gL, lfo: phases } = gainsOver(u, total, (start) => events.get(start)?.());
      const steady = steepest(gL, BLOCK, seekAt);
      // 1.5× the speed, read on sampled gains: 1 % for the sampling.
      expect(steepest(gL, seekAt, total)).toBeLessThanOrEqual(steady * 1.5 * 1.01);
      // Never backwards, never more than 1.5× its speed: block to block.
      const inc = (BLOCK * 2) / (beats * SR);
      for (let k = 1; k < phases.length; k++) {
        const step = ((phases[k] - phases[k - 1]) % 1 + 1) % 1;
        expect(step).toBeGreaterThan(0);
        expect(step).toBeLessThan(inc * 1.5 + 1e-6);
      }
      // Back on the grid: the phase is the transport's, one cycle after the seek (at least a second).
      const blocksAfter = Math.round((seekAt + Math.max(cycle, SR)) / BLOCK) - 1;
      const beatNow = 0.4 * beats + ((blocksAfter + 1) * BLOCK - seekAt) * (2 / SR);
      expect(cycleGap(phases[blocksAfter], (beatNow / beats) % 1)).toBeLessThan(0.01);
    }, 60_000);

    it('on the tempo at 1/2: a loop wrap and a stop, then play, don\'t click', async () => {
      const u = await unit(AUTO_PANNER as FaustArtifact, { amount: 100, ...lfo({ shape: SQUARE, beats: '1/2' }) });
      transport(u);
      const steady = steepest(gainsOver(u, SR * 2).gL, BLOCK);
      const events = new Map<number, () => void>([
        [BLOCK * 200, () => transport(u, { whole: 1, frac: 0.25, tick: 0 })],          // a loop wrap: back 3/4 of a beat
        [BLOCK * 500, () => transport(u, { running: 0, whole: 3, frac: 0.5, epoch: 1, tick: 1 })], // stop
        [BLOCK * 800, () => transport(u, { running: 1, whole: 0, frac: 0, epoch: 2, tick: 0 })],   // play from the start
      ]);
      const { gL } = gainsOver(u, BLOCK * 1400, (start) => events.get(start)?.());
      expect(steepest(gL)).toBeLessThanOrEqual(steady * 1.5 * 1.01);
    });

    it('stays finite, with no denormal, from a fresh unit at any defaults and while every control is swept', async () => {
      for (const values of [{} as Record<string, number>, { amount: 100, lowCut: 1000, ...lfo({ shape: SQUARE, beats: '1/32' }) }, { amount: 100, trim: -24, ...lfo({ shape: TRI, hz: 0.05 }) }]) {
        const out = (await unit(AUTO_PANNER as FaustArtifact, values)).render(noise(SR / 10, 0.5, 2));
        expect(allFinite(...out)).toBe(true);
        expect(noDenormal(...out)).toBe(true);
      }
      const u = await unit(AUTO_PANNER as FaustArtifact);
      transport(u);
      const r = seeded(11);
      const input = noise(SR * 4, 0.5, 4);
      for (let start = 0; start < input.length; start += BLOCK) {
        u.set('amount', r() * 100); u.set('psLfoShape0', r()); u.set('psLfoHz0', 0.001 + r() * 21); u.set('psLfoBeats0', Math.floor(r() * 15));
        u.set('psLfoSync0', r() < 0.5 ? 0 : 1); u.set('lfoInput', Math.floor(r() * 9)); u.set('lowCut', 20 + r() * 980); u.set('trim', -24 + r() * 36);
        const out = u.render(input.subarray(start, start + BLOCK));
        expect(allFinite(...out)).toBe(true);
      }
    });
  });

  describe('One Auto-panner', () => {
    it.each([-10, 10, -25, 25, -50, 50, -75, 75, -100, 100])('Amount %s %%: a mono source within ±0.1 dB per 10 ms window and overall, a stereo one within ±0.1 dB overall', async (amount) => {
      const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount });
      transport(u);
      const x = noise(SR * 3, 0.5, 2);
      const out = u.render(x);
      // Per window, against the crossover alone (Amount 0.01 %: the split on, no travel). The crossover
      // is an allpass: it keeps the level but smears the bass in time, which moves a 10 ms window of
      // noise by about 0.1 dB on its own.
      const still = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: 0.01 });
      transport(still);
      const [lo, hi] = powerWindows(out, still.render(x), SR / 2);
      expect(lo).toBeGreaterThan(-0.1);
      expect(hi).toBeLessThan(0.1);
      expect(Math.abs(powerWindows(out, [x, x], SR / 2)[2])).toBeLessThan(0.1);
      const l = noise(SR * 3, 0.5, 5);
      const r = noise(SR * 3, 0.5, 6);
      const stereo = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount });
      transport(stereo);
      expect(Math.abs(powerWindows(stereo.render(l, r), [l, r], SR / 2)[2])).toBeLessThan(0.1);
    });

    it('a 50 Hz sine stays centred within ±0.2 dB at every Amount', async () => {
      for (const amount of [-100, -50, 50, 100]) {
        const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount });
        transport(u);
        const x = sine(SR * 3, 50, 0.4);
        const [l, r] = u.render(x);
        const W = (SR / 50) * 8;
        for (let i = SR; i + W <= x.length; i += W) expect(Math.abs(dbPow(sumSq(l, i, i + W) / sumSq(r, i, i + W)))).toBeLessThan(0.2);
      }
    });

    it('the Chop at −100 %, 120 BPM: left on beats 1 and 3, right on 2 and 4, 3 ms edges ending on the beat', async () => {
      const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
      transport(u);
      const { gL, gR } = gainsOver(u, SR * 6);
      const beat = SR / 2;
      for (let b = 2; b < 12; b++) {
        const window = gL.subarray(b * beat, b * beat + MS / 2);
        if (b % 2 === 0) expect(Math.min(...window)).toBeGreaterThanOrEqual(1.4);
        else expect(Math.max(...window)).toBeLessThanOrEqual(0.15);
        // The edge before the beat: 10 → 90 % of the swing in 2–4 ms, done by the beat (+0.5 ms).
        const p = (i: number) => positionFrom(gL[i], gR[i]) * (b % 2 === 0 ? -1 : 1);
        let start = b * beat;
        while (p(start) > -0.8) start--;
        let end = start;
        while (p(end) < 0.8) end++;
        expect((end - start) / MS).toBeGreaterThan(2);
        expect((end - start) / MS).toBeLessThan(4);
        expect(end).toBeLessThanOrEqual(b * beat + MS / 2);
      }
    });

    it('the Drift at +100 %: a sine, one trip in 5 s', async () => {
      const { gL, gR, lfo } = gainsOver(await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: 100 }), SR * 10);
      const perSecond = SR / BLOCK;
      expect(cycleGap(lfo[Math.round(5 * perSecond) - 1], 0)).toBeLessThan(0.002);
      // A sine: the position is −sin of the phase.
      for (let k = 10; k < lfo.length; k += 37) {
        const i = (k + 1) * BLOCK - 1;
        expect(positionFrom(gL[i], gR[i])).toBeCloseTo(-Math.sin(2 * Math.PI * lfo[k]), 2);
      }
    });

    it.each([[50, -50], [-100, 100], [50, -100]])('Amount %s → %s in one block glides through the centre, below a Chop edge\'s steepness', async (from, to) => {
      // A Chop edge: the 3 ms one at −100 % (the jump through 0 moves about a fifth as fast).
      const chop = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
      transport(chop);
      const edge = steepest(gainsOver(chop, SR * 2).gL, BLOCK);
      const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: from });
      transport(u);
      const flip = BLOCK * 400;
      // The glide itself: the smoothed Amount settles in about 0.1 s, before the next Chop edge.
      const { gL, gR } = gainsOver(u, flip + SR, (start) => start === flip && u.set('amount', to));
      expect(steepest(gL, flip - BLOCK, flip + 4000)).toBeLessThan(edge);
      expect(steepest(gR, flip - BLOCK, flip + 4000)).toBeLessThan(edge);
    });

    it('a sweep −100 → +100 → −100 at automation rate doesn\'t click, stays finite, and is the input itself while at 0', async () => {
      const chop = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
      transport(chop);
      const edge = steepest(gainsOver(chop, SR * 2).gL, BLOCK);
      const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
      transport(u);
      const seconds = 6;
      const { gL, gR } = gainsOver(u, SR * seconds, (start) => u.set('amount', -100 + 200 * (1 - Math.abs((2 * start) / (SR * seconds) - 1))));
      expect(allFinite(gL, gR)).toBe(true);
      // An edge's length and its lead move with Amount while it runs: 10 % over a steady edge. From
      // 0.1 s: before it the crossover's filters are still filling.
      expect(steepest(gL, SR / 10)).toBeLessThanOrEqual(edge * 1.1);
      u.set('amount', 0);
      u.render(noise(SR / 2, 0.5, 3));
      const input = noise(SR / 4, 0.5, 4);
      expect(u.render(input)[0]).toEqual(input);
    });

    it('a seek, a loop wrap and a stop mid-Chop bend the motion, never faster than 1.5× a steady edge', async () => {
      const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
      transport(u);
      const steady = steepest(gainsOver(u, SR * 2).gL, BLOCK);
      const events = new Map<number, () => void>([
        [BLOCK * 100, () => transport(u, { whole: 7, frac: 0.6, epoch: 1, tick: 0 })],
        [BLOCK * 600, () => transport(u, { whole: 2, frac: 0.1, epoch: 1, tick: 1 })],
        [BLOCK * 1100, () => transport(u, { running: 0, whole: 4, frac: 0.3, epoch: 2, tick: 0 })],
      ]);
      const { gL, gR } = gainsOver(u, BLOCK * 1600, (start) => events.get(start)?.());
      expect(steepest(gL)).toBeLessThanOrEqual(steady * 1.5);
      expect(steepest(gR)).toBeLessThanOrEqual(steady * 1.5);
    });

    it.each([[180, 60], [240, 40], [60, 180]])('a tempo jump %s → %s BPM mid-Chop, at 12 moments across a cycle: no edge steeper than the lock allows (1.5×)', async (from, to) => {
      // The Chop's edge width is smoothed (ps_moddelay.lib edgeWidth): G smoothed while the tempo
      // glided took an edge to 1.87× on 240 → 40 BPM.
      const chop = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
      transport(chop);
      const edge = steepest(gainsOver(chop, SR * 2).gL, BLOCK);
      const cycle = (2 * 60) / from;
      for (let j = 0; j < 12; j++) {
        const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount: -100 });
        transport(u, { bpm: from });
        const at = Math.round(((1 + (j / 12) * cycle) * SR) / BLOCK) * BLOCK;
        const { gL } = gainsOver(u, at + 3 * SR, (start) => start === at && u.set('psTimeRate', to / 60 / SR));
        expect(steepest(gL, at)).toBeLessThanOrEqual(edge * 1.5 * 1.01);
      }
    }, 60_000);

    it('stays finite, with no denormal, from a fresh unit at any Amount', async () => {
      for (const amount of [-100, -37, 0, 1, 63, 100]) {
        const out = (await unit(ONE_AUTO_PANNER as FaustArtifact, { amount })).render(noise(SR / 10, 0.5, 2));
        expect(allFinite(...out)).toBe(true);
        expect(noDenormal(...out)).toBe(true);
      }
    });
  });

  describe('the screens', () => {
    it('the Flight dot sits where the .dsp pans, at the unit\'s phase', async () => {
      for (const [amount, shape, hz] of [[80, 0.3, 0.7], [60, 0.7, 3], [100, TRI, 1.3]]) {
        const u = await unit(AUTO_PANNER as FaustArtifact, { amount, ...lfo({ shape, hz }) });
        const { gL, gR, lfo: phases } = gainsOver(u, SR * 2);
        for (let k = 200; k < phases.length; k += 23) {
          const i = (k + 1) * BLOCK - 1;
          const s = panState({ amount, lowCut: 20 }, bankAt(hz, shape), phases[k]);
          expect(Math.abs(s.pos - positionFrom(gL[i], gR[i]))).toBeLessThan(0.02);
        }
      }
    });

    it('the Flight reads the LFO\'s shape, its rate, and Still with the connection off', () => {
      expect([SINE, TRI, 0.5, SQUARE, 1].map((shape) => autoPannerScreen({ amount: 50 }, { context: bankAt(1, shape) }).stateLabel)).toEqual(['Glide', 'Sweep', 'Swing', 'Chop', 'Scatter']);
      expect(autoPannerScreen({ amount: 50 }, { context: bankAt(1, SINE) }).readouts?.[0].value).toBe('1.0 Hz · 1.0 s');
      expect(autoPannerScreen({ amount: 50 }, { context: { tempo: 120, ...bankAt(0, SINE, '1/2') } }).readouts?.[0].value).toBe('1/2 · 1.0 s');
      expect(autoPannerScreen({ amount: 50, lfoOn: 'off' }, { context: bankAt(1, SINE) }).stateLabel).toBe('Still · 0 %');
    });

    it('the Cuckoo clock\'s pendulum follows the .dsp\'s position on both sides', async () => {
      for (const amount of [-60, 70]) {
        const u = await unit(ONE_AUTO_PANNER as FaustArtifact, { amount });
        transport(u);
        const { gL, gR, lfo } = gainsOver(u, SR * 3);
        const k = inside(amount);
        for (let b = 200; b < lfo.length; b += 23) {
          const i = (b + 1) * BLOCK - 1;
          expect(Math.abs(positionOf(k, lfo[b]) - positionFrom(gL[i], gR[i]))).toBeLessThan(0.02);
        }
      }
    });

    it('both pictures stay within the budget (≤ 120 items) and read Still / Centred at 0', () => {
      const playing = { playing: true, readings: { lfo: 0.3 }, context: { tempo: 120 } };
      const full = autoPannerScreen({ amount: 100, lowCut: 300 }, { ...playing, context: { tempo: 120, ...bankAt(0, SQUARE, '1/16') } });
      const scene = typeof full.scene === 'function' ? full.scene({ half: 1.6 } as never) : full.scene;
      expect(scene!.length).toBeLessThanOrEqual(120);
      expect(autoPannerScreen({ amount: 0 }).stateLabel).toBe('Still · 0 %');
      const one = oneAutoPannerScreen({ amount: -100 }, playing);
      expect((one.scene as unknown[]).length).toBeLessThanOrEqual(120);
      // Its one control is the number: no readouts under the picture.
      expect(one.readouts).toEqual([]);
    });

    it('a picture takes up a new rate only once it has rested 0.3 s, each panel its own, a mode switch at once', () => {
      const a = {};
      const b = {};
      expect(settledRate(a, 'free', 3, false, 10)).toBe(3);                 // at rest: as it is
      expect(settledRate(undefined, 'free', 3, true, 10)).toBe(3);          // no owner: as it is
      expect(settledRate(a, 'free', 1, true, 10)).toBe(1);
      expect(settledRate(b, 'free', 4, true, 10.001)).toBe(4);              // another panel
      for (let f = 1; f <= 30; f++) expect(settledRate(a, 'free', 1 + f / 30, true, 10 + f / 60)).toBe(1); // a's knob drags
      expect(settledRate(b, 'free', 4, true, 10.5)).toBe(4);
      expect(settledRate(a, 'free', 2, true, 10.6)).toBe(1);
      expect(settledRate(a, 'free', 2, true, 10.81)).toBe(2);               // rested 0.3 s
      expect(settledRate(a, 'sync', 6, true, 10.82)).toBe(6);               // Sync switched: at once
    });
  });
});
