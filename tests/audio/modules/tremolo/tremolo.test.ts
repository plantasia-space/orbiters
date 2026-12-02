// @vitest-environment node
/**
 * The Tremolo, rendered through its committed wasm: it reads one of the Orbiter's nine LFOs (the
 * bank's controls, here LFO 1 X), the no-jump way. Neutral is bit-exact (Depth 0, Dry/wet 0, the LFO's
 * connection off), the peaks stay at the input's level and the trough is 1 − Depth (scaled by Dry/wet),
 * the square's 4 ms edges don't splatter, Spread trails the right side (and at 0° the two sides are
 * one), an LFO on the tempo opens on the beat, a Play, a seek or any control jumped in one block bends
 * the pulse without a click, and nothing goes non-finite. No call out of wasm per sample. The screen
 * is pinned to the .dsp's gains.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import TREMOLO from '../../../../src/audio/modules/engines/faust/generated/tremolo.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import tremoloModule from '../../../../src/audio/modules/audio-effects/tremolo/latest';
import { LFO_RATES, lfoRateBeats, shapeStop } from '../../../../src/sync/lfoClock';
import { calmPhase, degText, tremoloScreen, tremState } from '../../../../src/audio/modules/audio-effects/tremolo/v1/screen';
import { panelBank } from '../lfoBankFixture';
import { validateDefinition, type ParamValues } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { figureBox, onBeats } from '../../../../src/audio/modules/screenKit';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const MS = SR / 1000;
const RATE = (id: string) => LFO_RATES.findIndex((rate) => rate.id === id);

let compiled: { module: WebAssembly.Module; address: Record<string, string> };

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const artifact = TREMOLO as FaustArtifact;
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(artifact.dspMeta.ui);
  compiled = { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address };
});

async function unit(values: Record<string, number> = {}) {
  const { module, address } = compiled;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify((TREMOLO as FaustArtifact).dspMeta) });
  // faustwasm writes an unknown path to memory offset 0 (here: ps_moddelay.lib's sine table): only set
  // what the unit has (the transport's controls a unit doesn't read are compiled out, and the anchor
  // layer writes only the ones it finds).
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
const bitExact = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The transport, as the worklet's anchor layer writes it: beats per sample, running, an anchor. */
function transport(u: Unit, { bpm = 120, running = 1, whole = 0, frac = 0, tick = 1 } = {}) {
  u.set('psTimeRate', bpm / 60 / SR);
  u.set('psTimeRunning', running);
  u.set('psTimeWhole', whole);
  u.set('psTimeFrac', frac);
  u.set('psTimeTick', tick);
}

/**
 * Render a constant 0.5 on both sides block by block, calling `each(start)` before every block: the
 * gains, sample by sample (out / in), and the `lfo` reading after each block.
 */
function gainsOver(u: Unit, samples: number, each: (start: number) => void = () => {}): { gL: Float32Array; gR: Float32Array; lfo: number[] } {
  const gL = new Float32Array(samples);
  const gR = new Float32Array(samples);
  const lfo: number[] = [];
  const block = new Float32Array(BLOCK).fill(0.5);
  for (let start = 0; start < samples; start += BLOCK) {
    each(start);
    const [l, r] = u.render(block);
    for (let i = 0; i < BLOCK && start + i < samples; i++) {
      gL[start + i] = l[i] / 0.5;
      gR[start + i] = r[i] / 0.5;
    }
    lfo.push(u.reading('lfo'));
  }
  return { gL, gR, lfo };
}
/** The largest gain change per sample, over [from, to). */
const steepest = (g: Float32Array, from = 1, to = g.length) => {
  let m = 0;
  for (let i = Math.max(1, from); i < Math.min(to, g.length); i++) m = Math.max(m, Math.abs(g[i] - g[i - 1]));
  return m;
};

/** A 4th-order Butterworth high-pass (two RBJ biquads), for what the edges splatter. */
function highPass(x: Float32Array, f0: number): Float32Array {
  let y = x;
  for (const q of [0.5411961, 1.306563]) {
    const w = (2 * Math.PI * f0) / SR;
    const al = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    const [b0, b1, b2, a0, a1, a2] = [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al];
    const o = new Float32Array(y.length);
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let i = 0; i < y.length; i++) {
      const v = (b0 * y[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      [x2, x1, y2, y1] = [x1, y[i], y1, v];
      o[i] = v;
    }
    y = o;
  }
  return y;
}

const sources = DSP_SOURCES as Record<string, string>;
async function compilerWithLibraries() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
}

/** The Shape knob's stops (the bank's 0 … 1). */
const SINE = shapeStop('sine');
const TRI = shapeStop('triangle');
const SQUARE = shapeStop('square');

/** LFO 1 X as the unit's bank controls take it: free at `hz`, or on the tempo at `beats` (a rate id). */
function lfo({ hz = 4, shape = SINE, beats, depth = 1 }: { hz?: number; shape?: number; beats?: string; depth?: number } = {}): Record<string, number> {
  return { psLfoSync0: beats ? 1 : 0, psLfoHz0: hz, psLfoBeats0: beats ? RATE(beats) : 6, psLfoShape0: shape, psLfoDepth0: depth };
}

/** The square's steady edge at 4 Hz, Depth 100 %: what every jump is measured against. */
async function squareEdge() {
  return steepest(gainsOver(await unit({ depth: 100, ...lfo({ shape: SQUARE }) }), SR * 2).gL, SR / 2);
}

describe('the Tremolo', () => {
  it('is a valid effect in the catalog, a wobble scene with no wet export and no context', () => {
    expect(validateDefinition(tremoloModule).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(MODULE_CATALOG.get('ps.tremolo')?.kind).toBe('effect');
    const { manifest } = tremoloModule;
    expect(manifest).toMatchObject({ type: 'Tremolo', label: null, scene: 'wobble', version: '1.1.0' });
    expect('wetExport' in manifest).toBe(false);
    expect('context' in manifest).toBe(false);
    expect(moonParams(manifest)).toEqual({});
  });

  it('LFO (the bank\'s, its connection, Depth the hero, Spread) · Output (Dry/wet, Level): no LFO of its own', () => {
    const { manifest } = tremoloModule;
    expect(manifest.groups.map((group) => [group.id, group.params.map((param) => param.key)])).toEqual([
      ['lfo', ['lfoInput', 'lfoOn', 'depth', 'spread']],
      ['output', ['mix', 'trim']],
    ]);
    expect(manifest.groups[0].strip?.pages[0]).toMatchObject({
      hero: 'depth', enable: 'lfoOn', menus: ['lfoInput', 'bank:lfo.rateIn'],
      params: ['bank:lfo.rate', 'bank:lfo.shape', 'bank:lfo.depth', 'depth', 'spread'],
    });
    const params = Object.fromEntries(manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param]));
    expect(params.lfoInput).toMatchObject({ default: '1x', mappable: false });
    expect(params.lfoOn).toMatchObject({ default: 'on' });
    expect(params.depth).toMatchObject({ default: 0, mapping: { min: 30, equilibrium: 0, max: 100 } });
    expect(params.mix).toMatchObject({ default: 100, min: 0, max: 100 });
    expect(params.spread).toMatchObject({ default: 0, min: 0, max: 90, unit: '°', mapping: { min: 45, equilibrium: 0, max: 90 } });
    expect(degText(30)).toBe('30°');
    for (const param of Object.values(params)) expect(param.description, param.key).toBeTruthy();
    expect(Object.keys(manifest.dsp.controls).sort()).toEqual(['depth', 'lfoInput', 'lfoOn', 'mix', 'spread', 'trim']);
  });

  it('makes no call out of wasm per sample (no exp, log, pow, tan, sin, sqrt)', async () => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources['tremolo.dsp'], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('neutral', () => {
    it.each([
      ['defaults', {}],
      ['Depth 0 on a square, Spread 90°, on the tempo and running', { spread: 90, ...lfo({ shape: SQUARE, beats: '1/8' }) }],
      ['Depth 0 on a triangle, Spread 45°, free 7 Hz', { spread: 45, ...lfo({ shape: TRI, hz: 7 }) }],
      ['Depth 0 at Dry/wet 50 %', { mix: 50, ...lfo({ shape: SQUARE }) }],
      ['Depth 100 % at Dry/wet 0 %', { depth: 100, spread: 90, mix: 0, ...lfo({ shape: SQUARE }) }],
      ['Depth 100 % with the LFO\'s connection off', { depth: 100, spread: 90, lfoOn: 0, ...lfo({ shape: SQUARE }) }],
      ['Depth 100 % on an LFO at Depth 0', { depth: 100, spread: 90, ...lfo({ shape: SQUARE, depth: 0 }) }],
    ])('%s is exactly the input, overs included', async (_, values) => {
      const left = noise(SR / 2, 2, 3);
      const right = noise(SR / 2, 0.3, 7);
      const u = await unit(values);
      transport(u);
      const [outL, outR] = u.render(left, right);
      if (_ === 'Depth 100 % on an LFO at Depth 0') {
        // The LFO's Depth swings nothing: the gains sit at 1 − Depth / 2, steady.
        expect(outL.every((v, i) => Math.abs(v - left[i] * 0.5) < 1e-6)).toBe(true);
        return;
      }
      expect(outL).toEqual(left);
      expect(outR).toEqual(right);
    });

    it.each([
      ['Depth 80 % and back to 0 %', 'depth', 80, 0],
      ['Level −6 dB and back to 0 dB', 'trim', -6, 0],
      ['Dry/wet 30 % and back to 100 % (Depth 0)', 'mix', 30, 100],
      ['the connection off and on again (Depth 0)', 'lfoOn', 0, 1],
    ])('%s: the input again, bit for bit, once settled', async (_, key, there, back) => {
      const u = await unit({ spread: 30, ...lfo({ shape: 0.7 }) });
      const input = noise(SR / 2, 0.5, 9);
      u.render(input);
      u.set(key, there);
      u.render(input);
      u.set(key, back);
      u.render(input);
      const [l, r] = u.render(input, noise(SR / 2, 0.5, 10));
      expect(l).toEqual(input);
      expect(r).toEqual(noise(SR / 2, 0.5, 10));
    });

    it('turning the connection off brings the level back to the input, without a click', async () => {
      const limit = (await squareEdge()) * 1.5 * 1.01;
      const u = await unit({ depth: 100, ...lfo({ shape: SQUARE }) });
      const at = SR;
      const { gL } = gainsOver(u, 2 * SR, (start) => start === at && u.set('lfoOn', 0));
      expect(steepest(gL, at)).toBeLessThanOrEqual(limit);
      expect(gL.subarray(at + SR / 2).every((g) => g === 1)).toBe(true);
    });
  });

  describe('the gain law: the peaks at the input, the trough at 1 − Depth', () => {
    it.each([25, 50, 100])('Depth %s %%, square: the gain runs exactly 1 − Depth … 1', async (depth) => {
      const { gL } = gainsOver(await unit({ depth, ...lfo({ shape: SQUARE, hz: 2 }) }), SR * 3);
      const tail = gL.subarray(SR);
      expect(Math.max(...tail)).toBeCloseTo(1, 6);
      expect(Math.min(...tail)).toBeCloseTo(1 - depth / 100, 6);
    });

    it.each([[100, 50, 0.5], [60, 50, 0.7], [100, 25, 0.75]])('Depth %s %%, Dry/wet %s %%, square: the trough is 1 − Depth·Dry/wet (%s), the peaks still 1', async (depth, mix, trough) => {
      const { gL, gR } = gainsOver(await unit({ depth, mix, spread: 45, ...lfo({ shape: SQUARE, hz: 2 }) }), SR * 3);
      for (const g of [gL.subarray(SR), gR.subarray(SR)]) {
        expect(Math.max(...g)).toBeCloseTo(1, 6);
        expect(Math.min(...g)).toBeCloseTo(trough, 6);
      }
    });

    it('the LFO\'s own Depth scales the swing first: at 50 % the square dips half as far', async () => {
      const { gL } = gainsOver(await unit({ depth: 100, ...lfo({ shape: SQUARE, hz: 2, depth: 0.5 }) }), SR * 3);
      const tail = gL.subarray(SR);
      expect(Math.max(...tail)).toBeCloseTo(0.75, 5);
      expect(Math.min(...tail)).toBeCloseTo(0.25, 5);
    });

    // SPEC §3.1, mean power against the input, stereo noise, free 4 Hz, a sine.
    it.each([[25, -1.13], [50, -2.26], [100, -4.26]])('Depth %s %%, sine: mean power %s dB (±0.1)', async (depth, expected) => {
      const l = noise(SR * 4, 0.25, 1);
      const r = noise(SR * 4, 0.25, 2);
      const [outL, outR] = (await unit({ depth, ...lfo() })).render(l, r);
      const from = SR / 2;
      const measured = dbPow((sumSq(outL, from) + sumSq(outR, from)) / (sumSq(l, from) + sumSq(r, from)));
      expect(Math.abs(measured - expected)).toBeLessThan(0.1);
    });
  });

  describe('Shape', () => {
    it.each([0.5, 2, 10, 20])('square: every falling edge (90 → 10 %%) lasts 3–4 ms at %s Hz', async (hz) => {
      const { gL } = gainsOver(await unit({ depth: 100, ...lfo({ shape: SQUARE, hz }) }), SR * 5);
      let edges = 0;
      let t90 = -1;
      for (let i = SR + 1; i < gL.length; i++) {
        if (gL[i - 1] >= 0.9 && gL[i] < 0.9) t90 = i;
        if (t90 > 0 && gL[i - 1] >= 0.1 && gL[i] < 0.1) {
          expect((i - t90) / MS).toBeGreaterThan(3);
          expect((i - t90) / MS).toBeLessThan(4);
          edges++;
          t90 = -1;
        }
      }
      expect(edges).toBeGreaterThan(0);
    });

    it('a 97 Hz sine chopped at 4 Hz, square, Depth 100 %: the edges splatter no more than −48 dB above 3 kHz', async () => {
      // An arbitrary phase, so the edges fall anywhere on the sine, not on its zero crossings.
      const x = Float32Array.from({ length: SR * 4 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 97 * i) / SR + 0.37));
      const [out] = (await unit({ depth: 100, ...lfo({ shape: SQUARE }) })).render(x);
      const h = highPass(out, 3000);
      let peak = 0;
      for (let i = SR; i < h.length; i++) peak = Math.max(peak, Math.abs(h[i]));
      expect(20 * Math.log10(peak / 0.5)).toBeLessThan(-48);
    });
  });

  describe('Spread', () => {
    it('at 0° a mono input comes out mono, sample for sample, also after 90° and back', async () => {
      const x = noise(SR * 4, 0.5, 4);
      const u = await unit({ depth: 80, ...lfo({ shape: 0.7 }) });
      const [l, r] = u.render(x.subarray(0, SR));
      expect(bitExact(l, r)).toBe(true);
      u.set('spread', 90);
      const [l90, r90] = u.render(x.subarray(SR, 2 * SR));
      expect(bitExact(l90, r90)).toBe(false);
      u.set('spread', 0);
      u.render(x.subarray(2 * SR, 3 * SR));
      const [lBack, rBack] = u.render(x.subarray(3 * SR));
      expect(bitExact(lBack, rBack)).toBe(true);
    });

    it('at 90°, Depth 100 %, sine, 2 Hz: the total level swings 15.2 dB (±1) per 10 ms', async () => {
      const x = noise(SR * 4, 0.25, 1);
      const [l, r] = (await unit({ depth: 100, spread: 90, ...lfo({ hz: 2 }) })).render(x);
      const W = SR / 100;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = SR; i + W <= x.length; i += W) {
        const level = (sumSq(l, i, i + W) + sumSq(r, i, i + W)) / (2 * sumSq(x, i, i + W));
        lo = Math.min(lo, level);
        hi = Math.max(hi, level);
      }
      expect(Math.abs(dbPow(hi / lo) - 15.2)).toBeLessThan(1);
    });

    it('the right side trails the left by Spread: its gain is the left\'s a quarter cycle later at 90°', async () => {
      const { gL, gR } = gainsOver(await unit({ depth: 100, spread: 90, ...lfo({ shape: TRI, hz: 2 }) }), SR * 3);
      const lag = SR / 8;
      for (let i = SR; i + lag < gL.length; i += 997) expect(Math.abs(gR[i + lag] - gL[i])).toBeLessThan(0.01);
    });
  });

  describe('on the beat', () => {
    it.each([['1/8', 0.5], ['1/4', 1], ['1/2', 2]] as const)('on the tempo at %s, 120 BPM, square: closed a quarter into every cycle, open three quarters in', async (id, beats) => {
      const u = await unit({ depth: 100, ...lfo({ shape: SQUARE, beats: id }) });
      transport(u);
      const { gL } = gainsOver(u, SR * 7);
      const cycle = (beats * SR) / 2;
      for (let k = 4; (k + 1) * cycle < gL.length; k++) {
        expect(gL[Math.round((k + 0.25) * cycle)]).toBeLessThanOrEqual(0.01);
        expect(gL[Math.round((k + 0.75) * cycle)]).toBeGreaterThanOrEqual(0.99);
      }
    });

    it.each([['1/8', 0.5], ['1 bar', 4], ['2 bars', 8]] as const)('on the tempo at %s, square: 9 seeks (0.25, 0.4, 0.6 of a cycle away) bend the pulse (≤ 1.5× steady, never backwards) and land back on the grid', async (id, beats) => {
      const cycle = (beats / 2) * SR;
      const inc = (BLOCK * 2) / (beats * SR);
      for (const from of [0.3, 0.52, 0.75]) {
        for (const away of [0.25, 0.4, 0.6]) {
          const u = await unit({ depth: 100, ...lfo({ shape: SQUARE, beats: id }) });
          transport(u);
          const seekAt = Math.round((4 * SR + from * cycle) / BLOCK) * BLOCK;
          const to = (seekAt * 2) / SR + away * beats + 4 * beats;
          // Back on the grid within a cycle, or a second for the fast ones (the pull, τ 0.25 s).
          const settle = Math.max(cycle, SR);
          const total = seekAt + settle + 2 * BLOCK;
          const { gL, lfo: phases } = gainsOver(u, total, (start) => start === seekAt && transport(u, { whole: Math.floor(to), frac: to % 1, tick: 0 }));
          const steady = steepest(gL, SR, seekAt);
          expect(steepest(gL, seekAt)).toBeLessThanOrEqual(steady * 1.5 * 1.01);
          // The gain doesn't move across the seek's sample.
          expect(Math.abs(gL[seekAt] - gL[seekAt - 1])).toBeLessThanOrEqual(steady * 1.01);
          for (let k = 1; k < phases.length; k++) {
            const step = ((phases[k] - phases[k - 1]) % 1 + 1) % 1;
            expect(step).toBeGreaterThan(0);
            expect(step).toBeLessThan(inc * 1.5 + 1e-6);
          }
          const k = Math.round((seekAt + settle) / BLOCK) - 1;
          const beatNow = to + ((k + 1) * BLOCK - seekAt) * (2 / SR);
          expect(cycleGap(phases[k], (beatNow / beats) % 1)).toBeLessThan(0.01);
        }
      }
    }, 120_000);

    it('on the tempo at 1/2: a loop wrap, a stop and a play don\'t click', async () => {
      const u = await unit({ depth: 100, ...lfo({ shape: SQUARE, beats: '1/2' }) });
      transport(u);
      const steady = steepest(gainsOver(u, SR * 2).gL, BLOCK);
      const events = new Map<number, () => void>([
        [BLOCK * 200, () => transport(u, { whole: 1, frac: 0.25, tick: 0 })],
        [BLOCK * 500, () => transport(u, { running: 0, whole: 3, frac: 0.5, tick: 1 })],
        [BLOCK * 800, () => transport(u, { running: 1, whole: 0, frac: 0, tick: 0 })],
      ]);
      const { gL } = gainsOver(u, BLOCK * 1400, (start) => events.get(start)?.());
      expect(steepest(gL)).toBeLessThanOrEqual(steady * 1.5 * 1.01);
    });

    it('free: a Play (its seconds start over) bends the pulse onto the LFO\'s phase, never jumps it', async () => {
      const u = await unit({ depth: 100, ...lfo({ shape: SQUARE, hz: 1 }) });
      u.set('psTimeSecW', 100);
      u.set('psTimeSecF', 0.37);
      u.set('psTimeTick', 1);
      const steady = await squareEdge();
      const { gL } = gainsOver(u, SR * 4, (start) => start === SR && (u.set('psTimeSecW', 0), u.set('psTimeSecF', 0), u.set('psTimeTick', 0)));
      expect(steepest(gL, BLOCK)).toBeLessThanOrEqual(steady * 1.5 * 1.01);
    });
  });

  describe('automation', () => {
    // Each jumped in one block at 12 moments across a cycle: no edge steeper than 1.5× the square's
    // steady one (+1 % for the sampled gains).
    it.each([
      ['Depth 0 → 100 % (sine)', { ...lfo() }, { depth: 100 }, 0],
      ['Depth 100 → 0 % (square)', { depth: 100, ...lfo({ shape: SQUARE }) }, { depth: 0 }, 0],
      ['Shape sine → square', { depth: 100, ...lfo() }, { psLfoShape0: SQUARE }, 0],
      ['Shape square → random', { depth: 100, ...lfo({ shape: SQUARE }) }, { psLfoShape0: 1 }, 0],
      ['Rate 0.05 → 20 Hz (square)', { depth: 100, ...lfo({ shape: SQUARE, hz: 0.05 }) }, { psLfoHz0: 20 }, 0],
      ['Rate 20 → 0.05 Hz (square)', { depth: 100, ...lfo({ shape: SQUARE, hz: 20 }) }, { psLfoHz0: 0.05 }, 0],
      ['Rate 1 → 10 Hz (square)', { depth: 100, ...lfo({ shape: SQUARE, hz: 1 }) }, { psLfoHz0: 10 }, 0],
      ['Hz → Beats, 1 Hz → 1/32 (square)', { depth: 100, ...lfo({ shape: SQUARE, hz: 1 }), psLfoBeats0: RATE('1/32') }, { psLfoSync0: 1 }, 0],
      ['Beats → Hz, 1/32 → 1 Hz (square)', { depth: 100, ...lfo({ shape: SQUARE, hz: 1, beats: '1/32' }) }, { psLfoSync0: 0 }, 0],
      ['another LFO: 1cX at 4 Hz → 1cY at 0.3 Hz (square)', { depth: 100, ...lfo({ shape: SQUARE }), psLfoSync1: 0, psLfoHz1: 0.3, psLfoShape1: SQUARE }, { lfoInput: 1 }, 0],
      ['the connection on → off (square)', { depth: 100, ...lfo({ shape: SQUARE }) }, { lfoOn: 0 }, 0],
      ['Spread 0 → 90° at 4 Hz (square)', { depth: 100, ...lfo({ shape: SQUARE }) }, { spread: 90 }, 1],
      ['Spread 90 → 0° at 0.5 Hz (square)', { depth: 100, spread: 90, ...lfo({ shape: SQUARE, hz: 0.5 }) }, { spread: 0 }, 1],
      ['Spread 90 → 0° during a relock (1 bar, a seek)', { depth: 100, spread: 90, ...lfo({ shape: SQUARE, beats: '1 bar' }) }, { spread: 0, psTimeWhole: 9, psTimeFrac: 0.6, psTimeTick: 0 }, 1],
    ] as const)('%s', async (_, base, jump, side) => {
      const limit = (await squareEdge()) * 1.5 * 1.01;
      const values = base as Record<string, number>;
      const hz = values.psLfoSync0 ? 16 : (values.psLfoHz0 ?? 4);
      for (let j = 0; j < 12; j++) {
        const u = await unit(values);
        transport(u);
        const at = Math.round(((2 + j / 12 / Math.max(hz, 0.5)) * SR) / BLOCK) * BLOCK;
        const traces = gainsOver(u, at + 3 * SR, (start) => start === at && Object.entries(jump).forEach(([k, v]) => u.set(k, v)));
        expect(steepest(side ? traces.gR : traces.gL, at), `jump ${j}`).toBeLessThanOrEqual(limit);
      }
    }, 60_000);
  });

  it('free at 4 Hz: four cycles a second within 0.01 %', async () => {
    const { lfo: phases } = gainsOver(await unit({ depth: 50, ...lfo() }), SR * 20);
    expect(cycleGap(0, phases[(20 * SR) / BLOCK - 1])).toBeLessThan(80 * 1e-4);
  });

  it('stays finite, with no denormal, from a fresh unit at any defaults and while every control is swept', async () => {
    for (const values of [{} as Record<string, number>, { depth: 100, spread: 90, ...lfo({ shape: SQUARE, beats: '1/32' }) }, { depth: 100, trim: -24, ...lfo({ shape: TRI, hz: 0.05 }) }]) {
      const out = (await unit(values)).render(noise(SR / 10, 0.5, 2));
      expect(allFinite(...out)).toBe(true);
      expect(noDenormal(...out)).toBe(true);
    }
    const u = await unit();
    transport(u);
    const r = seeded(11);
    const input = noise(SR * 4, 0.5, 4);
    for (let start = 0; start < input.length; start += BLOCK) {
      u.set('depth', r() * 100); u.set('psLfoShape0', r()); u.set('psLfoHz0', 0.001 + r() * 21); u.set('psLfoBeats0', Math.floor(r() * 15));
      u.set('psLfoSync0', r() < 0.5 ? 0 : 1); u.set('lfoInput', Math.floor(r() * 9)); u.set('spread', r() * 90); u.set('trim', -24 + r() * 36);
      const out = u.render(input.subarray(start, start + BLOCK));
      expect(allFinite(...out)).toBe(true);
    }
  });

  describe('the screen', () => {
    // The bank as a panel reads it: an LFO on the tempo runs at 120 BPM here.
    const bankAt = (hz: number, shape: number, beats?: string) => {
      const bank = panelBank({ '1x': beats ? { rateIn: 'beats', beats: RATE(beats), shape } : { rateIn: 'hz', hz, shape } });
      return { lfoBank: beats ? { ...bank, rateHz: { ...bank.rateHz, '1x': 2 / lfoRateBeats(RATE(beats)) } } : bank };
    };

    it('the heads glow at the .dsp\'s gains, at the unit\'s phase, both sides', async () => {
      for (const [values, hz, shape] of [[{ depth: 80, spread: 60 }, 0.7, 0.3], [{ depth: 60, spread: 20 }, 3, 0.5], [{ depth: 100, spread: 90 }, 1.3, TRI]] as const) {
        const { gL, gR, lfo: phases } = gainsOver(await unit({ ...values, ...lfo({ hz, shape }) }), SR * 2);
        for (let k = 200; k < phases.length; k += 23) {
          const i = (k + 1) * BLOCK - 1;
          const s = tremState(values, bankAt(hz, shape), phases[k]);
          expect(Math.abs(s.gL - gL[i])).toBeLessThan(0.02);
          expect(Math.abs(s.gR - gR[i])).toBeLessThan(0.02);
        }
      }
    });

    it('stays within the budget (≤ 12 paths, ≤ 120 items) at its busiest, at every panel size', () => {
      const cases: [ParamValues, ReturnType<typeof bankAt>][] = [[{ depth: 100, spread: 90 }, bankAt(0, SQUARE, '1/16')], [{ depth: 0 }, bankAt(4, SINE)], [{ depth: 50, spread: 30 }, bankAt(4, 1)]];
      for (const [values, bank] of cases) {
        for (const half of [0.6, 0.7, 1.05, 1.6]) {
          const screen = tremoloScreen(values, { playing: true, readings: { lfo: 0.3 }, context: { tempo: 120, ...bank } });
          const scene = (typeof screen.scene === 'function' ? screen.scene({ half } as never) : screen.scene) as readonly Record<string, unknown>[];
          const paths = new Set(scene.map((x) => JSON.stringify([x.ink, x.fill, x.w, x.op, x.fillOp, x.dash]))).size;
          expect(paths).toBeLessThanOrEqual(12);
          expect(scene.length).toBeLessThanOrEqual(120);
        }
      }
    });

    it('reads Still at 0 % or with the LFO off, the state word by the LFO\'s Shape, its rate, the dip and the Spread', () => {
      const at4 = { context: bankAt(4, SINE) };
      expect(tremoloScreen({ depth: 0 }, at4).stateLabel).toBe('Still · 0 %');
      expect(tremoloScreen({ depth: 0 }, at4).readouts?.map((r) => r.value)).toEqual(['4.0 Hz · 250 ms', 'Steady']);
      expect([0, 0.2, 0.5, 0.6, 1].map((shape) => tremoloScreen({ depth: 50 }, { context: bankAt(4, shape) }).stateLabel)).toEqual(['Swell', 'Ramp', 'Throb', 'Chop', 'Flutter']);
      expect(tremoloScreen({ depth: 50 }, at4).readouts?.[1].value).toBe('dips −6.0 dB');
      expect(tremoloScreen({ depth: 100, spread: 30 }, at4).readouts?.[1].value).toBe('to silence · R +30°');
      expect(tremoloScreen({ depth: 50 }, { context: { tempo: 120, ...bankAt(0, SINE, '1/8') } }).readouts?.[0].value).toBe('1/8 · 250 ms');
      expect(tremoloScreen({ depth: 100, mix: 50 }, at4).readouts?.[1].value).toBe('dips −6.0 dB');
      expect(tremoloScreen({ depth: 70, mix: 0 }, at4).stateLabel).toBe('Still · dry');
      expect(tremoloScreen({ depth: 70, lfoOn: 'off' }, at4).stateLabel).toBe('Still · dry');
    });

    it('marks beats only where every cycle starts on one, and then on the bands\' own span', () => {
      expect([4, 2, 1, 1.5, 0.75, 0.5, 2 / 3].map(onBeats)).toEqual([true, true, true, false, false, false, false]);
      const ticks = (beats: string) => {
        const screen = tremoloScreen({ depth: 50 }, { context: { tempo: 120, ...bankAt(0, SINE, beats) } });
        const scene = (typeof screen.scene === 'function' ? screen.scene({ half: 0.7 } as never) : screen.scene) as readonly { pts?: readonly (readonly number[])[]; op?: number }[];
        // The bands' ticks, not the meter's top one (the left rail's middle, in the same guide look).
        return scene.filter((x) => x.op === 0.45 && x.pts?.length === 2 && x.pts[0][0] === x.pts[1][0] && x.pts[0][1] < 0.45 && Math.abs(x.pts[0][0] - (-0.7 + figureBox(0.7, undefined).rail / 2)) > 1e-9);
      };
      // 1/2 at 120 BPM: 1 Hz, the band holds half a cycle, one beat: a tick per band.
      expect(ticks('1/2').length).toBe(2);
      expect(ticks('1/8')).toEqual([]);
    });

    it('the heads pulse at the unit\'s phase up to 1.2 Hz, at 1.2 Hz above it, each panel its own', () => {
      const a = {};
      const b = {};
      expect(calmPhase(a, 0.37, 1, 10)).toBe(0.37);
      expect(calmPhase(undefined, 0.37, 4, 10)).toBe(0.37);
      expect(calmPhase(a, 0.2, 4, 10)).toBeCloseTo(0.2, 9);
      expect(calmPhase(a, 0.9, 4, 10.1)).toBeCloseTo(0.32, 9);  // a frame at 1.2 Hz, whatever the unit's phase
      expect(calmPhase(a, 0.1, 4, 10.2)).toBeCloseTo(0.44, 9);
      expect(calmPhase(b, 0.5, 4, 10.2)).toBeCloseTo(0.5, 9);   // another panel: its own
      // Slow for a while (the unit's phase drawn), then fast again: picked up from the unit's phase.
      expect(calmPhase(a, 0.7, 1, 10.3)).toBe(0.7);
      expect(calmPhase(a, 0.75, 4, 11)).toBeCloseTo(0.75, 9);
    });
  });
});
