// @vitest-environment node
/**
 * The Limiter (ps-fe/planning/audio-modules/audio-effects/limiter/SPEC.md): its definition and screen
 * readings, then its committed wasm rendered offline at four sample rates. The two promises: no sample
 * over the ceiling (the gain does it, the clamp only rounds), and neutral is the input
 * bit for bit, D samples late. A probe built from the same library core shows what the clamp moved.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { notOfferedWords, validateDefinition, validateManifest } from '../../../../src/audio/modules/schema';
import limiterModule, { latencyMs } from '../../../../src/audio/modules/audio-effects/limiter/latest';
import { LEVELS, REDUCTION, limiterScreen, reductionDb, unpackLevels } from '../../../../src/audio/modules/audio-effects/limiter/v1/screen';
import LIMITER from '../../../../src/audio/modules/engines/faust/generated/limiter.js';
import ONE_LIMITER from '../../../../src/audio/modules/engines/faust/generated/oneLimiter.js';
import oneLimiterModule from '../../../../src/audio/modules/audio-effects/one/limiter/latest';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { artifactCompiler } from '../../libFaust';

const BLOCK = 128;
const RATES = [22050, 44100, 48000, 96000] as const;
/** The look-ahead H (1.5 ms, even) and the audio's delay D = (H − 1) + 6, samples. */
const lookahead = (sr: number) => 2 * Math.round((sr * 0.0015) / 2);
const delayOf = (sr: number) => lookahead(sr) - 1 + 6;

type Values = Record<string, number>;
type Stereo = [Float32Array, Float32Array];

const addressesOf = (artifact: FaustArtifact) => {
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(artifact.dspMeta.ui);
  return address;
};

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();
async function prepare(artifact: FaustArtifact) {
  if (!compiled.has(artifact)) {
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address: addressesOf(artifact) });
  }
  return compiled.get(artifact)!;
}

/**
 * A running unit at `sr`: `set` by control label, `render` padded to whole blocks. The module has no
 * Gain control: its gain is Ceiling − Threshold. A `gain` here sets the Threshold that gives it, kept
 * when the Ceiling moves (the probe has its own `gain` control and takes it as it is).
 */
async function unit(artifact: FaustArtifact, values: Values = {}, sr = 48000) {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const { module, address } = await prepare(artifact);
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(sr, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  let ceilingDb = -1;
  let gainDb: number | null = null;
  const set = (next: Values) => {
    const viaThreshold = !address.gain && !!address.threshold;
    if (viaThreshold) {
      if (typeof next.ceiling === 'number') ceilingDb = next.ceiling;
      if (typeof next.gain === 'number') gainDb = next.gain;
      const { gain: _gain, ...rest } = next;
      next = gainDb === null ? rest : { ...rest, threshold: Math.max(-24, ceilingDb - gainDb) };
    }
    for (const [label, value] of Object.entries(next)) {
      // faustwasm writes an unknown address to memory offset 0: never send one.
      if (!address[label]) throw new Error(`no control ${label}`);
      processor.setParamValue(address[label], value);
    }
  };
  set(values);
  const render = (left: Float32Array, right: Float32Array = left): Float32Array[] => {
    const n = Math.ceil(left.length / BLOCK) * BLOCK;
    const pad = (x: Float32Array) => { const y = new Float32Array(n); y.set(x); return y; };
    return (processor.render([pad(left), pad(right)], n) as Float32Array[]).map((y) => y.subarray(0, left.length));
  };
  return { set, render, read: (label: string) => processor.getParamValue(address[label]) };
}

/** Renders `input` in parts of `part` samples, calling `between(i)` before part i: a control moving while it plays. */
function inParts(u: Awaited<ReturnType<typeof unit>>, [l, r]: Stereo, part: number, between: (i: number) => void): Float32Array[] {
  const outs: Float32Array[][] = [];
  for (let i = 0, at = 0; at < l.length; i++, at += part) {
    between(i);
    outs.push(u.render(l.subarray(at, at + part), r.subarray(at, at + part)));
  }
  const join = (k: number) => { const y = new Float32Array(l.length); let at = 0; for (const o of outs) { y.set(o[k], at); at += o[k].length; } return y; };
  return [0, 1, 2, 3].slice(0, outs[0].length).map(join);
}

// ── Signals ────────────────────────────────────────────────────────────────

function noise(n: number, peak: number, seed: number): Float32Array {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return peak * ((s / 4294967296) * 2 - 1);
  });
}
const sine = (hz: number, n: number, peak: number, sr: number, phase = 0) =>
  Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / sr + phase));
const square = (hz: number, n: number, peak: number, sr: number) =>
  Float32Array.from({ length: n }, (_, i) => (Math.sin((2 * Math.PI * hz * (i + 0.5)) / sr) >= 0 ? peak : -peak));
/** A kick (a falling sine with a fast decay) every half second over a 45 Hz sub. */
const kickAndSub = (n: number, sr: number) => Float32Array.from({ length: n }, (_, i) => {
  const t = (i % (sr / 2)) / sr;
  const kick = Math.sin(2 * Math.PI * (50 * t + 60 * (1 - Math.exp(-t * 30)) / 30)) * Math.exp(-t * 12);
  return 0.6 * kick + 0.4 * Math.sin((2 * Math.PI * 45 * i) / sr);
});
const impulse = (n: number, at: number, peak: number) => { const x = new Float32Array(n); x[at] = peak; return x; };
/** One loud sample, then silence: the case a window one sample short would let over. */
const isolatedPeak = (n: number, sr: number) => { const x = new Float32Array(n); x[Math.round(sr / 10)] = 0.9; x[Math.round(sr / 10) + 1] = -0.4; return x; };

const SIGNALS: readonly [string, (n: number, sr: number) => Float32Array][] = [
  ['white noise', (n) => noise(n, 1, 7)],
  ['a full-scale square', (n, sr) => square(110, n, 1, sr)],
  ['a kick and a sub', kickAndSub],
  ['a single-sample impulse', (n, sr) => impulse(n, Math.round(sr / 7), 1)],
  ['an isolated peak then silence', isolatedPeak],
];

const peakOf = (x: Float32Array, from = 0) => { let m = 0; for (let i = from; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); return m; };
const db = (x: number) => 20 * Math.log10(x);
const lin = (dB: number) => 10 ** (dB / 20);
/** One ulp of a float32 at x. */
const ulp = (x: number) => 2 ** (Math.floor(Math.log2(Math.abs(x))) - 23);
/** The ceiling as the unit holds it (psmb.db2lin is within 2e-7 of 10^(dB/20)). */
const within = (c: number) => lin(c) * (1 + 1e-6);
const maxStep = (x: Float32Array, from = 0, to = x.length) => { let m = 0; for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };

/**
 * The 4× true peak of a signal: a windowed-sinc interpolation (64 taps a side, Blackman) between
 * every pair of samples, the samples themselves included.
 */
function truePeakOf(x: Float32Array, from = 0): number {
  const TAPS = 64;
  const kernel = (d: number) => {
    if (d === 0) return 1;
    if (Math.abs(d) >= TAPS) return 0;
    const w = 0.42 + 0.5 * Math.cos((Math.PI * d) / TAPS) + 0.08 * Math.cos((2 * Math.PI * d) / TAPS);
    return (Math.sin(Math.PI * d) / (Math.PI * d)) * w;
  };
  let m = peakOf(x, from);
  for (let i = Math.max(from, TAPS); i < x.length - TAPS; i++) {
    for (const f of [0.25, 0.5, 0.75]) {
      let s = 0;
      for (let k = -TAPS + 1; k <= TAPS; k++) s += x[i + k] * kernel(f - k);
      m = Math.max(m, Math.abs(s));
    }
  }
  return m;
}

// ── The probe ──────────────────────────────────────────────────────────────

/**
 * The module's core from ps_mixbus.lib with its controls, putting out the clamped wet (L), what the
 * clamp moved on each side, and the ceiling each sample was clamped at.
 */
const PROBE = `
import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
gain = psmb.smooth(0.001, hslider("gain", 0, 0, 24, 0.1)) : psmb.db2lin;
ceiling = psmb.smooth(0.001, hslider("ceiling", -1, -12, 0, 0.1)) : psmb.db2lin;
release = hslider("release", 100, 1, 1000, 1) / 1000;
auto = psmb.glide(hslider("releaseMode", 1, 0, 1, 1));
process(xl, xr) = psmb.limitApply(1, ceiling, g, ul), moved(ul), moved(ur), ceiling@D
with {
  ul = xl * gain;
  ur = xr * gain;
  g = psmb.limitGain(1, ba.tau2pole(release), ba.tau2pole(4 * release), auto, ceiling, ul, ur);
  D = psmb.limitDelay(1);
  moved(u) = u@D * g - psmb.limitApply(1, ceiling, g, u);
};
`;
let probe: FaustArtifact;
beforeAll(async () => {
  probe = await (await artifactCompiler())(PROBE, 'limiterProbe');
}, 120_000);

// ── Definition and screen ──────────────────────────────────────────────────

describe('the Limiter', () => {
  it('is a valid definition the catalog offers', () => {
    expect(validateDefinition(limiterModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.limiter')).toBe(limiterModule);
  });

  it('declares its look-ahead latency in ms: (H − 1) + 6 samples, H 1.5 ms rounded to even', () => {
    expect(latencyMs(48000)).toBeCloseTo((77 / 48000) * 1000, 9);
    expect(latencyMs(44100)).toBeCloseTo((71 / 44100) * 1000, 9);
    expect(latencyMs(22050)).toBeCloseTo((39 / 22050) * 1000, 9);
    expect(latencyMs(96000)).toBeCloseTo((149 / 96000) * 1000, 9);
    // No rate in the context: 48 kHz, never NaN.
    expect(limiterModule.latency({}, 'star', {})).toBeCloseTo((77 / 48000) * 1000, 9);
  });

  it('is not offered on a Moon, and a manifest names its bodies once each, known ones only', () => {
    expect(limiterModule.manifest.bodies).toEqual(['world', 'star']);
    expect(notOfferedWords(limiterModule.manifest, 'moon')).toBe("The Limiter isn't used on a Moon: a Moon plays beside the World, and the two would comb.");
    expect(notOfferedWords(limiterModule.manifest, 'star')).toBeNull();
    for (const bodies of [[], ['moon', 'moon'], ['sun']]) {
      expect(validateManifest({ ...limiterModule.manifest, bodies }).errors.map((e) => e.path)).toContain('bodies');
    }
  });

  it('reads its readings: the reduction as positive dB, the levels unpacked', () => {
    expect(reductionDb(1)).toBe(0);
    expect(reductionDb(0.5)).toBeCloseTo(6.02, 2);
    expect(unpackLevels(891)).toEqual({ output: 0.891 });
  });

  it('says it limits while the unit reduces, and stays within the looks budget', () => {
    const owner = {};
    const screen = limiterScreen({ threshold: -13 }, { playing: true, owner, readings: { [REDUCTION]: 0.4, [LEVELS]: 891 } });
    expect(screen.stateLabel).toBe('limiting');
    const items = typeof screen.scene === 'function' ? screen.scene({ half: 1.9, unit: 105 }) : [];
    const looks = new Set(items.map((item) => JSON.stringify({ ...item, pts: undefined, c: undefined, rect: undefined })));
    expect(looks.size).toBeLessThanOrEqual(20);
    // At full reduction too: four puffs, the ladder all lit, the held number.
    const deep = limiterScreen({ threshold: -13 }, { playing: true, owner: {}, readings: { [REDUCTION]: 0.05, [LEVELS]: 891 } });
    const deepItems = typeof deep.scene === 'function' ? deep.scene({ half: 1.9, unit: 105 }) : [];
    expect(new Set(deepItems.map((item) => JSON.stringify({ ...item, pts: undefined, c: undefined, rect: undefined }))).size).toBeLessThanOrEqual(20);
    // Readouts never repeat what a rail shows (Threshold, Ceiling): the gain it gives, and Release.
    expect(screen.readouts?.map((r) => r.label)).toEqual(['Gain', 'Release']);
    expect(screen.readouts?.[0].value).toBe('+12.0 dB');
  });

  it('rests idle on a demo with no unit running', () => {
    expect(limiterScreen({}, {}).stateLabel).toBe('idle');
  });
});

// ── The sound ──────────────────────────────────────────────────────────────

describe('the Limiter, brickwall', () => {
  it.each(RATES)('never passes the ceiling at %i Hz: every signal, Ceiling and mode at +24 dB', async (sr) => {
    const n = Math.round(sr * 0.6);
    for (const [name, make] of SIGNALS) {
      const x = make(n, sr);
      for (const ceiling of [0, -1, -6, -12]) {
        for (const releaseMode of [0, 1]) {
          for (const release of [1, 100]) {
            const u = await unit(LIMITER as FaustArtifact, { gain: 24, ceiling, releaseMode, release }, sr);
            const [l, r] = u.render(x, Float32Array.from(x, (v) => -0.5 * v));
            expect(Math.max(peakOf(l), peakOf(r)), `${name}, ${ceiling} dB, mode ${releaseMode}, ${release} ms`).toBeLessThanOrEqual(within(ceiling));
          }
        }
      }
    }
  }, 120_000);

  it.each(RATES)('the gain does the work at %i Hz: the clamp moves no sample by more than one ulp', async (sr) => {
    const n = Math.round(sr * 0.6);
    for (const [name, make] of SIGNALS) {
      const x = make(n, sr);
      for (const ceiling of [0, -1, -6, -12]) {
        const u = await unit(probe, { gain: 24, ceiling, release: 1 }, sr);
        const [w, ml, mr, c] = u.render(x, Float32Array.from(x, (v) => 0.7 * v));
        for (let i = 0; i < n; i++) {
          expect(Math.abs(w[i]), name).toBeLessThanOrEqual(c[i]);
          expect(Math.max(Math.abs(ml[i]), Math.abs(mr[i])), `${name}, ${ceiling} dB, sample ${i}`).toBeLessThanOrEqual(ulp(c[i]));
        }
      }
    }
  }, 120_000);

  it.each(RATES)('holds while Ceiling, Gain and the mode sweep during playback at %i Hz', async (sr) => {
    const n = Math.round(sr * 2);
    const x = noise(n, 0.8, 3);
    const k = kickAndSub(n, sr);
    const steps = [0, -0.5, -3, -12, -6, -0.1, -9, 0, -12, -1];
    for (const input of [x, k]) {
      const u = await unit(probe, { gain: 12, ceiling: 0, release: 1 }, sr);
      const [w, ml, mr, c] = inParts(u, [input, Float32Array.from(input).reverse()], 1024, (i) => u.set({
        ceiling: steps[i % steps.length], gain: (i * 7) % 25, releaseMode: i % 2,
      }));
      for (let i = 0; i < n; i++) {
        expect(Math.abs(w[i])).toBeLessThanOrEqual(c[i]);
        expect(Math.max(Math.abs(ml[i]), Math.abs(mr[i]))).toBeLessThanOrEqual(ulp(c[i]));
      }
    }
  }, 120_000);

  it('never passes the ceiling while the Ceiling sweeps down under it', async () => {
    const sr = 48000;
    const x = noise(sr * 2, 1, 5);
    const u = await unit(LIMITER as FaustArtifact, { gain: 24, ceiling: -1 }, sr);
    const [l, r] = inParts(u, [x, x], 2048, (i) => u.set({ ceiling: -1 - (i % 4) * 0.5, releaseMode: i % 2 }));
    // Every ceiling it went to is at or under −1 dB.
    expect(Math.max(peakOf(l), peakOf(r))).toBeLessThanOrEqual(within(-1));
  });
});

describe('the Limiter, true peak', () => {
  const sr = 48000;
  const n = sr;

  /**
   * Program as a mix carries it: every test signal through a 20 kHz low-pass (a 255-tap windowed
   * sinc). The BS.1770 interpolator doesn't see the band above it, and full-band white noise puts a
   * sixth of its power there: its inter-sample peaks read up to 2 dB over (measured), as on any
   * 4× true-peak meter.
   */
  const band = (x: Float32Array) => {
    const taps = 127;
    const fc = 20000 / sr;
    const h = Array.from({ length: 2 * taps + 1 }, (_, k) => {
      const d = k - taps;
      const sinc = d === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * d) / (Math.PI * d);
      return sinc * (0.42 + 0.5 * Math.cos((Math.PI * d) / (taps + 1)) + 0.08 * Math.cos((2 * Math.PI * d) / (taps + 1)));
    });
    return Float32Array.from(x, (_, i) => { let y = 0; for (let k = 0; k < h.length; k++) { const j = i + taps - k; if (j >= 0 && j < x.length) y += h[k] * x[j]; } return y; });
  };

  it('keeps the 4× true peak of the output within 0.25 dB of the ceiling (the interpolator\'s ripple)', async () => {
    for (const [name, make] of SIGNALS) {
      for (const ceiling of [0, -1, -6]) {
        const [l] = (await unit(LIMITER as FaustArtifact, { gain: 24, ceiling }, sr)).render(band(make(n, sr)));
        expect(db(truePeakOf(l)) - ceiling, `${name}, ${ceiling} dB`).toBeLessThanOrEqual(0.25);
      }
    }
  }, 120_000);

  it('catches the inter-sample over of a sine at fs/4, 45° out of phase', async () => {
    // Its samples sit at 0.707 of a full-scale wave: −3 dB on a sample meter, 0 dBTP.
    const x = sine(sr / 4, n, 1, sr, Math.PI / 4);
    expect(peakOf(x)).toBeLessThan(lin(-2.9));
    const u = await unit(LIMITER as FaustArtifact, { ceiling: -1 }, sr);
    const [l] = u.render(x);
    expect(db(truePeakOf(l, sr / 2))).toBeLessThanOrEqual(-1 + 0.2);
    expect(reductionDb(u.read(REDUCTION))).toBeGreaterThan(0.5);
  });

  // The BS.1770 interpolator's phases ripple ±0.24 dB across the band: an estimate reads up to
  // 0.22 dB over a sine's true peak (at 12.15 kHz, 48 kHz), not the 0.1 dB the spec first assumed.
  it('turns a 0 dBFS sine down by at most 0.22 dB at Ceiling 0 dB (the interpolator\'s ripple)', async () => {
    let worst = 0;
    for (const hz of [100, 997, 3000, 5000, 7000, 12150, 15000, 18000]) {
      const x = sine(hz, n, 1, sr, 0.3);
      const [l] = (await unit(LIMITER as FaustArtifact, { ceiling: 0 }, sr)).render(x);
      const lost = db(truePeakOf(l, sr / 2) / truePeakOf(x, sr / 2));
      expect(lost, `${hz} Hz`).toBeGreaterThanOrEqual(-0.225);
      worst = Math.min(worst, lost);
    }
    // It does turn some down: the detector reads between the samples.
    expect(worst).toBeLessThan(-0.05);
  }, 60_000);
});

describe('the Limiter, neutral', () => {
  it.each(RATES)('passes a signal under the ceiling bit for bit, D samples late, at %i Hz: also once a reduction has let go', async (sr) => {
    const D = delayOf(sr);
    const quiet = Float32Array.from(noise(sr * 5, 0.4, 9), (v, i) => v * (0.5 + 0.5 * Math.sin(i / 997)));
    // A burst over the ceiling first, then 4.5 s of the quiet signal.
    const x = Float32Array.from(quiet, (v, i) => (i < sr / 2 ? 4 * v : v));
    for (const releaseMode of [0, 1]) {
      const [l, r] = (await unit(LIMITER as FaustArtifact, { releaseMode }, sr)).render(x, quiet);
      // Release 100 ms, Auto's slow follower 400 ms: within 1e-4 of unity (where it lands on it) about
      // 3.5 s after the burst at the most.
      // The right side, under the ceiling throughout, is turned down with the left (linked) during the burst.
      for (let i = Math.round(4.2 * sr); i < x.length; i++) {
        expect(l[i]).toBe(x[i - D]);
        expect(r[i]).toBe(quiet[i - D]);
      }
      for (let i = 0; i < D; i++) expect(r[i]).toBe(0);
    }
    // Never limited at all: bit for bit from the first sample, D late.
    const [never] = (await unit(LIMITER as FaustArtifact, {}, sr)).render(quiet);
    for (let i = D; i < quiet.length; i++) expect(never[i]).toBe(quiet[i - D]);
  }, 60_000);

  it('reads no reduction once it has let go: exactly unity', async () => {
    const sr = 48000;
    const x = Float32Array.from(noise(sr * 5, 0.3, 4), (v, i) => (i < sr / 4 ? 4 * v : v));
    const u = await unit(LIMITER as FaustArtifact, {}, sr);
    u.render(x);
    expect(u.read(REDUCTION)).toBe(1);
  });

  it.each(RATES)('declares the delay it plays at %i Hz', async (sr) => {
    const [l] = (await unit(LIMITER as FaustArtifact, {}, sr)).render(impulse(sr / 10, 100, 0.5));
    const at = l.findIndex((v) => v !== 0);
    expect(at - 100).toBe(delayOf(sr));
    expect(((at - 100) / sr) * 1000).toBeCloseTo(latencyMs(sr), 9);
  });
});

describe('the Limiter, release and link', () => {
  const sr = 48000;
  /** The gain applied over time: a DC pilot at −40 dBFS under a loud passage, the output over the pilot. */
  async function gainAfter(loud: number, values: Values) {
    const n = sr * 3;
    const pilot = 0.01;
    const x = Float32Array.from({ length: n }, (_, i) => pilot + (i >= sr / 10 && i < sr / 10 + loud ? 2 * Math.sin(i / 3) : 0));
    const [l] = (await unit(LIMITER as FaustArtifact, { ceiling: 0, ...values }, sr)).render(x);
    const end = sr / 10 + loud + delayOf(sr);
    return (ms: number) => db(l[end + Math.round((sr * ms) / 1000)] / pilot);
  }

  it('lets go in about Release (Manual): within 1 dB by twice Release, not at a third of it', async () => {
    for (const release of [20, 100, 400]) {
      const g = await gainAfter(sr / 20, { release, releaseMode: 0 });
      expect(g(release / 3), `${release} ms`).toBeLessThan(-1);
      expect(g(2 * release), `${release} ms`).toBeGreaterThan(-1);
    }
  });

  it('Auto lets a lone peak go as fast as Manual and holds after a sustained passage', async () => {
    const lone = { manual: await gainAfter(48, { releaseMode: 0 }), auto: await gainAfter(48, { releaseMode: 1 }) };
    expect(Math.abs(lone.auto(200) - lone.manual(200))).toBeLessThan(0.5);
    const long = { manual: await gainAfter(sr, { releaseMode: 0 }), auto: await gainAfter(sr, { releaseMode: 1 }) };
    expect(long.auto(200)).toBeLessThan(long.manual(200) - 1);
  });

  it('gives both channels the same gain: the image doesn\'t move', async () => {
    const n = sr;
    const left = square(220, n, 0.9, sr);
    const right = Float32Array.from(noise(n, 0.05, 3));
    const u = await unit(LIMITER as FaustArtifact, { gain: 12, ceiling: -3 }, sr);
    const [l, r] = u.render(left, right);
    const D = delayOf(sr);
    for (let i = sr / 2; i < n; i++) {
      if (Math.abs(right[i - D]) < 0.01) continue;
      expect(r[i] / right[i - D]).toBeCloseTo(l[i] / left[i - D], 4);
    }
  });

  it('reads the gain it applies, and the output level', async () => {
    const x = new Float32Array(2 * sr).fill(2);
    const u = await unit(LIMITER as FaustArtifact, { ceiling: -1, releaseMode: 0 }, sr);
    const [l] = u.render(x);
    expect(u.read(REDUCTION)).toBe(Math.fround(l[2 * sr - 1] / 2));
    // 2 is +6 dB over 0 dBFS; the true-peak estimate of a constant reads a hair over it.
    expect(reductionDb(u.read(REDUCTION))).toBeCloseTo(1 + db(2), 1);
    // −1 dB is 0.8913: the needle sits on the ceiling's mark.
    expect(unpackLevels(u.read(LEVELS)).output).toBeCloseTo(0.891, 2);
  });

  it('lets go of a NaN from upstream: the gain dips for its window, then plays on', async () => {
    const x = noise(3 * sr, 0.5, 9);
    x[sr / 4] = Number.NaN;
    const u = await unit(LIMITER as FaustArtifact, { ceiling: -1 }, sr);
    const [l] = u.render(x);
    const D = delayOf(sr);
    // Auto's slow follower lets the dip go over a couple of seconds; then it is the input again.
    for (let i = 5 * sr / 2; i < 3 * sr; i++) expect(l[i]).toBe(x[i - D]);
    expect(u.read(REDUCTION)).toBe(1);
    // The NaN left as silence, so the output's meter never latched it.
    expect(l.every((v) => Number.isFinite(v))).toBe(true);
    expect(Number.isFinite(u.read(LEVELS))).toBe(true);
  });
});

describe('the Limiter, no clicks', () => {
  const sr = 48000;
  it.each([
    ['threshold', -7, -19], ['ceiling', 0, -6], ['release', 400, 5], ['releaseMode', 1, 0],
  ] as const)('%s jumps while it plays and limits: no step the sound doesn\'t make anyway', async (key, from, to) => {
    const x = sine(220, sr, 0.6, sr);
    const HALF = 128 * 187;
    const u = await unit(LIMITER as FaustArtifact, { gain: 6, ceiling: -3, [key]: from }, sr);
    const [a] = u.render(x.subarray(0, HALF));
    u.set({ [key]: to });
    const [b] = u.render(x.subarray(HALF));
    // The steepest a 220 Hz sine at full scale ever moves between samples.
    const steepest = 2 * Math.PI * 220 / sr;
    const around = maxStep(Float32Array.from([...a.subarray(HALF - 256), ...b.subarray(0, 4096)]));
    expect(around).toBeLessThanOrEqual(steepest * 1.05);
  });
});

describe('the One Limiter', () => {
  const ONE = ONE_LIMITER as FaustArtifact;
  /** Sample peak: no detector delay, D = H − 1. */
  const oneDelay = (sr: number) => lookahead(sr) - 1;
  const rms = (x: Float32Array, from = 0) => { let e = 0; for (let i = from; i < x.length; i++) e += x[i] * x[i]; return Math.sqrt(e / (x.length - from)); };

  it('is a valid One definition the catalog offers, not on a Moon, always its look-ahead late', () => {
    expect(validateDefinition(oneLimiterModule as never)).toMatchObject({ ok: true });
    expect(MODULE_CATALOG.get('ps.oneLimiter')).toBe(oneLimiterModule);
    expect(oneLimiterModule.manifest.bodies).toEqual(['world', 'star']);
    expect(oneLimiterModule.latency({ amount: 0 }, 'world', {})).toBeCloseTo((71 / 48000) * 1000, 6);
  });

  it.each(RATES)('Amount 0 is the input bit for bit, D late, overs included (%i Hz)', async (sr) => {
    const D = oneDelay(sr);
    const x = noise(sr / 2, 10, 3);
    const u = await unit(ONE, { amount: 0 }, sr);
    const [l] = u.render(x);
    for (let i = D; i < x.length; i++) expect(l[i]).toBe(x[i - D]);
    expect(u.read(REDUCTION)).toBe(1);
  });

  it.each(RATES)('never passes −1 dB on either side once engaged (%i Hz)', async (sr) => {
    for (const amount of [-100, -10, 10, 100]) {
      for (const [, make] of SIGNALS) {
        const [l, r] = (await unit(ONE, { amount }, sr)).render(make(sr, sr));
        expect(Math.max(peakOf(l), peakOf(r))).toBeLessThanOrEqual(within(-1));
      }
    }
  }, 120_000);

  it('holds −1 dB while Amount sweeps, lands on 0 and jumps across it, without a click', async () => {
    const sr = 48000;
    const x = noise(sr * 2, 1, 7);
    const u = await unit(ONE, { amount: 60 }, sr);
    const path = [60, 30, 10, 50, -50, -100, -20, 50];
    const [l] = inParts(u, [x, x], 4096, (i) => u.set({ amount: path[i % path.length] }));
    expect(peakOf(l)).toBeLessThanOrEqual(within(-1));
    const steady = (await unit(ONE, { amount: 60 }, sr)).render(x)[0];
    expect(maxStep(l)).toBeLessThan(maxStep(steady) * 1.5 + 0.05);
  }, 60_000);

  it('Loud gets louder; Dense keeps the level, at −18 and at −12 dBFS RMS', async () => {
    const sr = 48000;
    const D = oneDelay(sr);
    // Uniform noise: its RMS is its peak / √3.
    for (const level of [lin(-18), lin(-12)]) {
      const x = noise(sr * 3, level * Math.sqrt(3), 11);
      const from = sr;
      const dry = rms(x, from);
      const loud = rms((await unit(ONE, { amount: 100 }, sr)).render(x)[0], from + D);
      const dense = rms((await unit(ONE, { amount: -100 }, sr)).render(x)[0], from + D);
      expect(db(loud / dry)).toBeGreaterThan(2);
      // Measured 0.9 dB at −18 and 1.14 dB at −12 (the gain's average, not the loudness): the listening pass tunes it.
      expect(Math.abs(db(dense / dry))).toBeLessThan(1.5);
    }
  }, 60_000);
});
