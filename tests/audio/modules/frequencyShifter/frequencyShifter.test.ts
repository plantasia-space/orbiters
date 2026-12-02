// @vitest-environment node
/**
 * The Frequency shifter, rendered through its committed wasm: neutral is bit-exact, a sine lands
 * where the shift says with its image ≈ −60 dB, the fold through zero and the 10 Hz cut behave, the
 * low cut keeps the bass dry, Spread splits the sides and comes back together, the Spiral holds its
 * level, nothing clicks or goes non-finite however the controls move, and it makes no call out of
 * wasm per sample. The ten-minute loop runs live in frequencyShifterLoop.test.ts.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import SHIFTER from '../../../../src/audio/modules/engines/faust/generated/frequencyShifter.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { artifactWasm, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';
import { BLOCK, SR, allFinite, bin, binAt, db, maxStep, noDenormal, noise, pink, rms, seeded, sine, sweep, unitOf } from './shifterHarness';

let unit: Awaited<ReturnType<typeof unitOf>>;
beforeAll(async () => {
  unit = await unitOf(await WebAssembly.compile(Buffer.from(await artifactWasm(SHIFTER as FaustArtifact), 'base64')), SHIFTER as FaustArtifact);
});

const sources = DSP_SOURCES as Record<string, string>;
async function compilerWithLibraries() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
}
/** The shifter's source with one line replaced, compiled: a reference to compare against. */
async function variant(from: string, to: string, sampleRate = SR) {
  const { compiler } = await compilerWithLibraries();
  const source = sources['frequencyShifter.dsp'];
  const changed = source.replace(from, to);
  expect(changed).not.toBe(source);
  const generator = new FaustWasm.FaustMonoDspGenerator();
  await generator.compile(compiler, 'frequencyShifter', changed, '-ftz 2');
  const processor = await generator.createOfflineProcessor(sampleRate, BLOCK);
  return {
    set: (label: string, value: number) => processor.setParamValue(`/frequencyShifter/${label}`, value),
    render: (l: Float32Array, r: Float32Array = l) => processor.render([Float32Array.from(l), Float32Array.from(r)], l.length) as Float32Array[],
  };
}

/** A 2-pole Butterworth high-pass at `hz`, for test signals (pink noise above 20 Hz). */
function highpass(x: Float32Array, hz: number, sampleRate = SR): Float32Array {
  const w = Math.tan((Math.PI * hz) / sampleRate);
  const n = 1 / (1 + Math.SQRT2 * w + w * w);
  const b0 = n; const b1 = -2 * n; const a1 = 2 * (w * w - 1) * n; const a2 = (1 - Math.SQRT2 * w + w * w) * n;
  const y = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

describe('the Frequency shifter', () => {
  it('at its defaults is exactly the input, overs included', async () => {
    const left = pink(SR / 2, -6, 3).map((v) => v * 4);
    const right = pink(SR / 2, -12, 7);
    const [outL, outR] = (await unit()).render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it('makes no call out of wasm per sample (no exp, log, pow, tan, sqrt in the loop)', async () => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources['frequencyShifter.dsp'], '-lang wast -ftz 2 -o /tmp/fs.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/fs.wast', { encoding: 'utf8' }) as string;
    // Both markers must be there, or the slices below would test nothing.
    expect(wast.indexOf('(func $compute (')).toBeGreaterThan(0);
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    expect(compute.indexOf('(loop')).toBeGreaterThan(0);
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  it('Low cut at 20 Hz is the cut removed, bit for bit', async () => {
    const bare = await variant('psmd.split(lowCutHz, psmb.glide(lowCutHz > 20), x)', 'x');
    for (const [k, v] of Object.entries({ mix: 100, feedback: 50, spread: 7 })) bare.set(k, v);
    const input = noise(SR / 2, 0.3, 5);
    const expected = bare.render(input);
    const [left, right] = (await unit({ mix: 100, feedback: 50, spread: 7 })).render(input);
    expect(left).toEqual(expected[0]);
    expect(right).toEqual(expected[1]);
  }, 60_000);

  // A sine at f shifted by s: the wanted line at f + s, the image at f − s (SPEC §3.1). Positive moves up.
  const PAIRS = [[30, 10], [60, 20], [100, 50], [1000, 100], [5000, 1000], [15000, -2000], [440, -100]] as const;
  it.each([44100, 48000, 96000])('at %i Hz the wanted line is within ±0.2 dB and the image under −58 dB', async (sampleRate) => {
    for (const [f, s] of PAIRS) {
      const input = sine(sampleRate * 3, f, 0.25, sampleRate);
      const [left, right] = (await unit({ mix: 100, shift: s }, sampleRate)).render(input);
      for (const out of [left, right]) {
        const want = bin(out, f + s, sampleRate, sampleRate);
        const image = bin(out, Math.abs(f - s), sampleRate, sampleRate);
        expect(Math.abs(db(want / 0.25)), `${f} ${s > 0 ? '+' : ''}${s} Hz wanted`).toBeLessThan(0.2);
        expect(db(image / want), `${f} ${s > 0 ? '+' : ''}${s} Hz image`).toBeLessThan(-58);
      }
    }
  }, 120_000);

  it('folds through zero: 200 Hz shifted −500 Hz comes out at 300 Hz, at full level', async () => {
    const [left] = (await unit({ mix: 100, shift: -500 })).render(sine(SR * 3, 200, 0.25));
    expect(Math.abs(db(bin(left, 300, SR, SR) / 0.25))).toBeLessThan(0.2);
    expect(db(bin(left, 700, SR, SR) / 0.25)).toBeLessThan(-58);
  });

  it('a −40 dBFS DC offset at Shift +50 Hz leaves no line at 50 Hz above −100 dBFS', async () => {
    const [left] = (await unit({ mix: 100, shift: 50 })).render(new Float32Array(SR * 4).fill(0.01));
    expect(db(bin(left, 50, SR, SR * 2))).toBeLessThan(-100);
  });

  it.each([15, 20, 30, 60])('at Dry/wet 100 %%, Shift +50 Hz, Low cut Off, a %i Hz sine leaves no unshifted line above −100 dB', async (f) => {
    const [left] = (await unit({ mix: 100, shift: 50 })).render(sine(SR * 4, f, 0.25));
    expect(db(bin(left, f, SR, SR * 2) / 0.25)).toBeLessThan(-100);
  });

  it('Low cut 200 Hz keeps a 50 Hz sine within ±0.5 dB at Dry/wet 100 %, Feedback 95 %', async () => {
    const input = sine(SR * 4, 50, 0.25);
    const [left, right] = (await unit({ lowCut: 200, mix: 100, feedback: 95 })).render(input);
    for (const out of [left, right]) expect(Math.abs(db(rms(out.subarray(SR * 2)) / rms(input.subarray(SR * 2))))).toBeLessThan(0.5);
  });

  it('on a Moon (wetOnly) the band under Low cut stays out of the return; on an insert it passes dry', async () => {
    const low = sine(SR * 3, 50, 0.25);
    const [insert] = (await unit({ mix: 100, lowCut: 400 })).render(low);
    expect(Math.abs(db(rms(insert.subarray(SR * 2)) / rms(low.subarray(SR * 2))))).toBeLessThan(0.5);
    const [moon] = (await unit({ mix: 100, lowCut: 400, wetOnly: 1 })).render(low);
    expect(db(rms(moon.subarray(SR * 2)) / rms(low.subarray(SR * 2)))).toBeLessThan(-20);
  });

  it('on a Moon that band passes at Dry/wet 0 % (a bypass is never a cut) and is out as soon as Dry/wet is up', async () => {
    const low = sine(SR * 3, 50, 0.25);
    const level = async (mix: number) => {
      const [left] = (await unit({ mix, lowCut: 400, wetOnly: 1 })).render(low);
      return db(rms(left.subarray(SR * 2)) / rms(low.subarray(SR * 2)));
    };
    expect(Math.abs(await level(0))).toBeLessThan(0.01);
    // A switch, not a ramp: a held blend of the input and its high band would notch at the cut.
    expect(await level(1)).toBeLessThan(-20);
    expect(await level(100)).toBeLessThan(-20);
  });

  it('on a Moon, Dry/wet going to 0 % and back mid-sound brings that band back and takes it out without a click', async () => {
    const low = sine(SR * 3, 50, 0.25);
    const u = await unit({ mix: 100, lowCut: 400, wetOnly: 1 });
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

  it('Spread 10 Hz at Shift 0 turns the left side up 5 Hz and the right down 5 Hz', async () => {
    const [left, right] = (await unit({ mix: 100, shift: 0, spread: 10 })).render(sine(SR * 4, 1000, 0.25));
    expect(Math.abs(db(bin(left, 1005, SR, SR) / 0.25))).toBeLessThan(0.2);
    expect(Math.abs(db(bin(right, 995, SR, SR) / 0.25))).toBeLessThan(0.2);
    expect(db(bin(left, 995, SR, SR) / 0.25)).toBeLessThan(-58);
    expect(db(bin(right, 1005, SR, SR) / 0.25)).toBeLessThan(-58);
  });

  it('Spread back to 0 pulls the sides together: mono noise, |L − R| under −60 dBFS within 3 s', async () => {
    const u = await unit({ mix: 100, spread: 20 });
    const mono = noise(SR * 6, 0.5, 11);
    u.render(mono.subarray(0, SR * 2));
    u.set('spread', 0);
    u.render(mono.subarray(SR * 2, SR * 5));
    const [l, r] = u.render(mono.subarray(SR * 5));
    let worst = 0;
    for (let i = 0; i < l.length; i++) worst = Math.max(worst, Math.abs(l[i] - r[i]));
    expect(db(worst)).toBeLessThan(-60);
  });

  // Pink noise above 20 Hz at −18 dBFS, Dry/wet 100 %: the Spiral's √(1 − g²) holds the level (SPEC §3.4).
  const L = highpass(pink(SR * 10, -18, 1), 20);
  const R = highpass(pink(SR * 10, -18, 2), 20);
  it.each([[0, 10], [0, 250], [50, 10], [50, 250], [-300, 10], [-300, 250]])('holds its level within ±1 dB at Shift %i Hz, Time %i ms, Feedback 0 … 95 %%', async (shift, timeMs) => {
    const from = SR * 4;
    const level = Math.hypot(rms(L.subarray(from)), rms(R.subarray(from)));
    for (const feedback of [0, 50, 80, 95]) {
      const [l, r] = (await unit({ mix: 100, shift, timeMs, feedback })).render(L, R);
      const change = db(Math.hypot(rms(l.subarray(from)), rms(r.subarray(from))) / level);
      expect(Math.abs(change), `Feedback ${feedback} %`).toBeLessThan(1);
    }
  }, 60_000);

  it('a sine on a downshift\'s fold point (|Shift| / 2) rings at most +12 dB at Feedback 95 %', async () => {
    const input = sine(SR * 10, 150, 0.25);
    const [left] = (await unit({ mix: 100, shift: -300, timeMs: 250, feedback: 95 })).render(input);
    expect(db(rms(left.subarray(SR * 5)) / rms(input))).toBeLessThan(12);
  });

  it('a 0.01 Hz shift turns one full beat in 100 s, ±1 %', async () => {
    // The shifted line's phase against the input's, second by second, unwrapped: 2π · 0.01 · t.
    const u = await unit({ mix: 100, shift: 0.01 });
    const f = 1000;
    let turns = 0;
    let last = 0;
    for (let s = 0; s < 100; s++) {
      const x = Float32Array.from({ length: SR }, (_, i) => 0.25 * Math.sin((2 * Math.PI * f * (s * SR + i)) / SR));
      const [out] = u.render(x);
      const [re, im] = binAt(out, f, SR, 0, s * SR);
      const [xr, xi] = binAt(x, f, SR, 0, s * SR);
      const now = Math.atan2(im * xr - re * xi, re * xr + im * xi) / (2 * Math.PI);
      if (s > 0) turns += ((now - last + 1.5) % 1) - 0.5;
      last = now;
    }
    // 99 one-second steps: 0.99 turns (this bin's phase convention reads an upshift backwards).
    expect(Math.abs(Math.abs(turns) / 0.99 - 1)).toBeLessThan(0.01);
  }, 60_000);

  // The wet's largest step at rest, then while a control moves: a jump would be far above.
  const tone = Float32Array.from({ length: SR * 4 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 330 * i) / SR) + 0.2 * Math.sin((2 * Math.PI * 1210 * i) / SR));
  async function steadyStep(values: Record<string, number>[]) {
    let steady = 0;
    for (const v of values) for (const x of (await unit({ mix: 100, ...v })).render(tone)) steady = Math.max(steady, maxStep(x.subarray(SR)));
    return steady;
  }
  const tri = (t: number) => 1 - Math.abs(2 * t - 1);

  it('a Shift sweep −5 000 → +5 000 Hz and back through 0, and a Spread sweep, don\'t click', async () => {
    // The reference: the same Spiral standing still across the sweep's span.
    const spiral = { feedback: 50, timeMs: 30 };
    const steady = await steadyStep([-5000, -1000, -50, 0, 50, 1000, 5000].flatMap((shift) => [{ ...spiral, shift }, { ...spiral, shift, spread: 1000 }]));
    for (const [label, move] of [
      ['shift', (t: number) => -5000 + 10000 * tri(t)],
      ['spread', (t: number) => 1000 * tri(t)],
    ] as const) {
      const u = await unit({ mix: 100, ...spiral });
      const out = sweep(u, tone, (t) => u.set(label, move(t)));
      expect(allFinite(...out)).toBe(true);
      expect(maxStep(out[0]), label).toBeLessThan(steady * 1.5);
      expect(maxStep(out[1]), label).toBeLessThan(steady * 1.5);
    }
  }, 60_000);

  it('a Time sweep (the tape glide on the fractional read) and Sync on ↔ off don\'t click', async () => {
    // As the Delay's: the read point travels at most range / τ samples per sample (the tape bends the
    // pitch by 1 + that), and the trail sums to at most k / (1 − g) of one pass.
    const g = 0.35;
    const once = await steadyStep([{}]);
    const bound = once * (1 + 1 / 0.15) * (Math.sqrt(1 - g * g) / (1 - g));
    const u = await unit({ mix: 100, feedback: 35 });
    const timeOut = sweep(u, tone, (t) => u.set('timeMs', 1 * 1000 ** tri(t)));
    const v = await unit({ mix: 100, feedback: 35, timeMs: 40 });
    v.set('psTimeRate', 120 / 60 / SR);
    const syncOut = sweep(v, tone, (t) => {
      const block = Math.round((t * tone.length) / BLOCK);
      if (block % 37 === 0) v.set('sync', block % 74 === 0 ? 0 : 1);
    });
    for (const [label, out] of [['time', timeOut], ['sync', syncOut]] as const) {
      expect(allFinite(...out)).toBe(true);
      expect(maxStep(out[0]), label).toBeLessThan(bound);
      expect(maxStep(out[1]), label).toBeLessThan(bound);
    }
  }, 60_000);

  it('a Low cut sweep 20 Hz → 1 kHz and back doesn\'t click (block-rate coefficients)', async () => {
    const bass = Float32Array.from({ length: SR * 4 }, (_, i) => 0.35 * Math.sin((2 * Math.PI * 80 * i) / SR) + 0.25 * Math.sin((2 * Math.PI * 220 * i) / SR));
    let steady = 0;
    for (const lowCut of [20, 1000]) for (const x of (await unit({ mix: 100, lowCut })).render(bass)) steady = Math.max(steady, maxStep(x.subarray(SR)));
    const u = await unit({ mix: 100 });
    const out = sweep(u, bass, (t) => u.set('lowCut', 20 * 50 ** tri(t)));
    expect(allFinite(...out)).toBe(true);
    expect(maxStep(out[0])).toBeLessThan(steady * 2.5);
  }, 60_000);

  it('runs at 192 kHz: finite, and the image of 100 + 50 Hz under −40 dB', async () => {
    const sampleRate = 192000;
    const [left, right] = (await unit({ mix: 100, shift: 50, feedback: 95, timeMs: 1000 }, sampleRate)).render(sine(sampleRate * 3, 100, 0.25, sampleRate));
    expect(allFinite(left, right)).toBe(true);
    const [still] = (await unit({ mix: 100, shift: 50 }, sampleRate)).render(sine(sampleRate * 3, 100, 0.25, sampleRate));
    expect(db(bin(still, 50, sampleRate, sampleRate) / bin(still, 150, sampleRate, sampleRate))).toBeLessThan(-40);
  }, 60_000);

  it('stays finite, with no denormal, from a fresh unit at any defaults and while every control is swept', async () => {
    const starts: Record<string, number>[] = [{}, { mix: 100 }, { mix: 100, feedback: 95, timeMs: 1 }, { mix: 100, shift: -5000, spread: 1000, lowCut: 1000, sync: 1 }];
    for (const values of starts) {
      const fresh = (await unit(values)).render(noise(SR / 10, 0.5, 2));
      expect(allFinite(...fresh) && noDenormal(...fresh)).toBe(true);
    }
    const ranges: Record<string, [number, number]> = {
      shift: [-5000, 5000], spread: [0, 1000], lowCut: [20, 1000], timeMs: [1, 1000], feedback: [0, 95], mix: [0, 100], trim: [-24, 12],
    };
    const u = await unit();
    u.set('psTimeRate', 120 / 60 / SR);
    const r = seeded(17);
    const out = sweep(u, noise(SR * 4, 0.8, 3), () => {
      for (const [label, [min, max]] of Object.entries(ranges)) if (r() < 0.2) u.set(label, min + (max - min) * r());
      if (r() < 0.05) u.set('sync', Math.round(r()));
      if (r() < 0.05) u.set('rate', Math.floor(r() * 12));
      if (r() < 0.05) u.set('wetOnly', Math.round(r()));
    });
    expect(allFinite(...out) && noDenormal(...out)).toBe(true);
  }, 60_000);
});
