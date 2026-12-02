// @vitest-environment node
/**
 * The Waveshaper, rendered through its committed wasm: Amount 0 is the input bit for bit, silence
 * stays silence, each Chebyshev order draws its harmonic alone, Height and Even/odd weigh them as
 * the spec's table says, the analytic envelope keeps them at any level, on decays and basses, at
 * 44.1 and 96 kHz, the curve's input never passes ±1, the aliasing and the DC stay under their
 * floors, the level moves as measured, the Moon carries the harmonics alone once there are any (a
 * neutral setting is a bypass there too), nothing clicks or goes
 * non-finite however the controls move, and it makes no call out of wasm per sample. The Frequency
 * shifter, whose Hilbert pair moved into ps_analytic.lib, builds the same wasm as before.
 */
import { describe, it, expect, beforeAll } from 'vitest';

import WAVESHAPER from '../../../../src/audio/modules/engines/faust/generated/waveshaper.js';
import SHIFTER from '../../../../src/audio/modules/engines/faust/generated/frequencyShifter.js';
import { DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { artifactWasm, decodeWasm, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { shrinkWasm } from '../../../../scripts/shrinkWasm';
import {
  SR, allFinite, bin, compileVariant, compilerWithLibraries, db, drums, maxStep, noDenormal, onBin, peakNear, peakOf, pink,
  pluck, rms, spectrum, square, sweep, thump, tone, unitOf, variantUnit, vossPink, worstAlias,
} from './waveshaperHarness';

const sources = DSP_SOURCES as Record<string, string>;
let unit: Awaited<ReturnType<typeof unitOf>>;
beforeAll(async () => {
  unit = await unitOf(await WebAssembly.compile(decodeWasm(await artifactWasm(WAVESHAPER as FaustArtifact))), WAVESHAPER as FaustArtifact);
});

/** Settings that leave one harmonic: Height 0 and one family. */
const SECOND = { amount: 100, height: 0, evenOdd: 100 };
const THIRD = { amount: 100, height: 0, evenOdd: -100 };
const ratio = (sp: Float64Array, f0: number, n: number, sampleRate = SR) => db(peakNear(sp, n * f0, sampleRate) / peakNear(sp, f0, sampleRate));

describe('the Waveshaper', () => {
  it('at Amount 0 is exactly the input at any Height and Even/odd, and again once Amount and Level come back', async () => {
    const left = pink(SR / 2, -6, 3).map((v) => v * 3);
    const right = pink(SR / 2, -18, 7);
    for (const values of [{}, { height: 100, evenOdd: -100 }, { height: 0, evenOdd: 100 }] as Record<string, number>[]) {
      const [l, r] = (await unit(values)).render(left, right);
      expect(l).toEqual(left);
      expect(r).toEqual(right);
    }
    const u = await unit();
    const x = pink(SR * 2, -18, 5);
    const [out] = sweep(u, x, (t) => { u.set('amount', t < 0.4 ? 80 : 0); u.set('trim', t < 0.4 ? -6 : 0); });
    // Bit-exact again within 0.3 s of the move (the spec measured 204 ms).
    const from = Math.round(SR * 0.8) + Math.round(SR * 0.3);
    expect(out.subarray(from)).toEqual(x.subarray(from));
  });

  it('at Dry/wet 0 is exactly the input; at 50 % the harmonics come in 6 dB lower', async () => {
    const x = pink(SR / 2, -12, 4);
    expect((await unit({ amount: 100, height: 0, evenOdd: 100, mix: 0 })).render(x)[0]).toEqual(x);
    const f0 = 375;
    const sine = tone(128 * 375, f0, 0.5);
    const from = 128 * 190;
    const h2 = async (mix: number) => bin((await unit({ ...SECOND, mix })).render(sine)[0], 2 * f0, SR, from);
    expect(db((await h2(50)) / (await h2(100)))).toBeCloseTo(-6.02, 1);
  });

  it('turns silence into exactly 0, on the World and on a Moon', async () => {
    const zero = new Float32Array(SR / 2);
    for (const values of [{ amount: 100, height: 100, evenOdd: 100 }, { ...SECOND, wetOnly: 1 }, { wetOnly: 1 }] as Record<string, number>[]) {
      const [l, r] = (await unit(values)).render(zero);
      expect(peakOf(l)).toBe(0);
      expect(peakOf(r)).toBe(0);
    }
  });

  it('each Chebyshev order alone draws its harmonic at 0 dB on a full-scale cosine, every other under −100 dB', async () => {
    // 256 samples a period, a whole number of periods: every harmonic on a bin.
    const f0 = 187.5;
    for (let n = 2; n <= 8; n++) {
      const weights = Array.from({ length: 7 }, (_, k) => (k + 2 === n ? 1 : 0)).join(', ');
      const generator = await compileVariant('waveshaper.dsp', [['process(inL, inR) = ', `process(l, r) = psan.chebyshev(${weights}, l), psan.chebyshev(${weights}, r); unused(inL, inR) = `]]);
      const x = Float32Array.from({ length: 256 * 190 }, (_, i) => Math.cos((2 * Math.PI * f0 * i) / SR));
      const [out] = (await variantUnit(generator)).render(x);
      const h = Array.from({ length: 12 }, (_, k) => bin(out, (k + 1) * f0, SR, 0));
      expect(db(h[n - 1]), `T${n}`).toBeCloseTo(0, 1);
      expect(Math.max(...h.filter((_, k) => k + 1 !== n).map(db)), `T${n}`).toBeLessThan(-100);
    }
  }, 60_000);

  it('weighs the harmonics as the spec\'s table says (a −6 dBFS sine, Amount 100 %), within 0.5 dB', async () => {
    // 128 samples a period: measured over the last 185 periods, every harmonic on a bin.
    const f0 = 375;
    const x = tone(128 * 375, f0, 0.5);
    const from = 128 * 190;
    const FLOOR = -80;
    const TABLE: [number, number, number[]][] = [
      [0, 0, [-6.0, -6.1, FLOOR, FLOOR, FLOOR, FLOOR, FLOOR]],
      [50, 0, [-11.3, -11.3, -17.3, -17.3, -23.3, -23.3, -29.3]],
      [100, 0, [-17.2, -17.1, -17.1, -17.0, -17.1, -17.0, -17.0]],
      [100, 100, [-12.3, FLOOR, -12.3, FLOOR, -12.2, FLOOR, -12.1]],
      [100, -100, [FLOOR, -9.8, FLOOR, -9.7, FLOOR, -9.6, FLOOR]],
    ];
    for (const [height, evenOdd, row] of TABLE) {
      const [out] = (await unit({ amount: 100, height, evenOdd })).render(x);
      const h1 = bin(out, f0, SR, from);
      row.forEach((want, k) => {
        const got = db(bin(out, (k + 2) * f0, SR, from) / h1);
        if (want === FLOOR) expect(got, `H${k + 2} at ${height}, ${evenOdd}`).toBeLessThan(FLOOR);
        else expect(Math.abs(got - want), `H${k + 2} at ${height}, ${evenOdd}: ${got.toFixed(2)}`).toBeLessThan(0.5);
      });
    }
  });

  it('keeps the drawn harmonic level with the fundamental at any level, at 44.1, 48 and 96 kHz', async () => {
    for (const sampleRate of [44100, 48000, 96000]) {
      const f0 = sampleRate / 256;
      for (const [label, values, n] of [['2nd', SECOND, 2], ['3rd', THIRD, 3]] as const) {
        for (const peak of [1, 0.251, 0.0631]) {
          const [out] = (await unit(values, sampleRate)).render(tone(sampleRate, f0, peak, sampleRate));
          const got = db(bin(out, n * f0, sampleRate, sampleRate / 2) / bin(out, f0, sampleRate, sampleRate / 2));
          expect(Math.abs(got), `${label} at ${db(peak).toFixed(0)} dBFS, ${sampleRate} Hz: ${got.toFixed(2)}`).toBeLessThan(0.5);
        }
      }
    }
  });

  it('follows a note falling 40 dB/s within 1 dB, and leaves a bass\'s strays under −60 dB', async () => {
    const f0 = onBin(1000);
    for (const rate of [20, 40]) {
      const [out] = (await unit(THIRD)).render(pluck(SR * 2, f0, 0.891, rate));
      for (const at of [0.1, 1.2]) {
        const sp = spectrum(out, Math.round(at * SR), 4096);
        expect(Math.abs(ratio(sp, f0, 3)), `${rate} dB/s at ${at} s`).toBeLessThan(1);
      }
    }
    for (const sampleRate of [44100, 48000, 96000]) {
      for (const hz of [30, 40, 60]) {
        const [out] = (await unit(SECOND, sampleRate)).render(tone(sampleRate * 2, hz, 0.5, sampleRate));
        const from = sampleRate;
        const h = Array.from({ length: 10 }, (_, k) => bin(out, (k + 1) * hz, sampleRate, from));
        const stray = Math.max(...h.slice(2).map((v) => db(v / h[0])));
        expect(stray, `${hz} Hz at ${sampleRate} Hz`).toBeLessThan(-60);
        expect(Math.abs(db(h[1] / h[0])), `${hz} Hz at ${sampleRate} Hz`).toBeLessThan(1);
      }
    }
  });

  it('never lets the curve\'s input pass ±1, on pink noise, a square and a drum loop', async () => {
    // The curve's input as the output: the division alone, guarded as in the module.
    const generator = await compileVariant('waveshaper.dsp', [
      ['harm(x) = select2(env > 0.000001, 0, il / max(env, 0.000001)\n          : psmb.os2(psan.chebyshevCentred(w2, w3, w4, w5, w6, w7, w8, a2)) : *(env))\n        : fi.dcblockerat(5)',
        'harm(x) = select2(env > 0.000001, 0, il / max(env, 0.000001))'],
      ['side(x) = (x * (1 - ret) + mix * amount * harm(x)) * trim;', 'side(x) = harm(x);'],
    ]);
    for (const x of [pink(SR * 2, -6, 2).map((v) => v * 2), square(SR, 110, 1), drums(SR * 2)]) {
      const [u] = (await variantUnit(generator)).render(x);
      expect(peakOf(u)).toBeLessThanOrEqual(1);
      expect(peakOf(u)).toBeGreaterThan(0.9);
    }
  }, 60_000);

  it('aliases under −70 dBFS on a sweep of −1 dBFS tones and under −47 dBFS on a full-scale square (Height 100 %)', async () => {
    const all = { amount: 100, height: 100 };
    for (const hz of [1000, 2700, 4300, 6100, 8200, 11000, 15000, 19000]) {
      const f = onBin(hz);
      const [out] = (await unit(all)).render(tone(SR * 2, f, 0.891));
      expect(db(worstAlias(spectrum(out, SR), f)), `${hz} Hz`).toBeLessThan(-70);
    }
    // A tone at SR/8 sampled off its peaks.
    const [eighth] = (await unit(all)).render(tone(SR * 2, 6000, 0.891, SR, Math.PI / 8));
    expect(db(worstAlias(spectrum(eighth, SR), 6000))).toBeLessThan(-70);
    const f = onBin(1000);
    const [sq] = (await unit(all)).render(square(SR * 2, f, 0.5));
    // −48.3 dBFS measured: the centred curve follows a dense sound's top partials (SPEC §3.4 had −54
    // for the uncentred one, which thumped on every high note instead).
    expect(db(worstAlias(spectrum(sq, SR), f))).toBeLessThan(-47);
  });

  it('makes no DC on a tone and no thump on its onset, high notes too; the dry is never filtered', async () => {
    const x = tone(SR * 2, 100, 0.891);
    const [out] = (await unit(SECOND)).render(x);
    let mean = 0;
    for (let i = SR; i < 2 * SR; i++) mean += out[i] - x[i];
    expect(db(Math.abs(mean / SR))).toBeLessThan(-100);
    const onset = Float32Array.from({ length: SR * 2 }, (_, i) => (i < SR / 2 ? 0 : 0.891 * Math.sin((2 * Math.PI * 100 * (i - SR / 2)) / SR)));
    const [hit] = (await unit(SECOND)).render(onset);
    expect(db(thump(hit, onset))).toBeLessThan(-20);
    // A high note's onset, the even side: the curve reads the 8 kHz low-passed pair, and must still
    // see the cosine of the phase (else T_2's −1 follows the envelope and thumps).
    for (const hz of [6000, 10000, 15000]) {
      const high = Float32Array.from({ length: SR }, (_, i) => (i < SR / 4 ? 0 : 0.891 * Math.sin((2 * Math.PI * hz * (i - SR / 4)) / SR)));
      for (const height of [0, 100]) {
        const [h] = (await unit({ amount: 100, height, evenOdd: 100 })).render(high);
        expect(db(thump(h, high)), `${hz} Hz, Height ${height}`).toBeLessThan(-20);
      }
    }
    const slow = tone(SR, 10, 0.5);
    expect((await unit({ height: 0, evenOdd: 100 })).render(slow)[0]).toEqual(slow);
  });

  it('moves the level as measured on the centred curve, within 1 dB', async () => {
    const P = vossPink(SR * 4, -18);
    const S = tone(SR * 4, onBin(1000), 0.251);
    const B = square(SR * 4, onBin(110), 0.25);
    // [input, Height, Even/odd, Amount, RMS dB, peak dB]: SPEC §3.5's table as the centred curve
    // measures it (2026-10-07; the pink rows moved: default peak +0.5 → +2.0, worst RMS +6.1 → +4.7).
    const CASES: [Float32Array, number, number, number, number, number][] = [
      [P, 50, 0, 25, 0.0, 0.1], [P, 50, 0, 100, 0.4, 2.0], [P, 0, -100, 100, 4.7, 5.2],
      [S, 50, 0, 25, 0.0, 1.7], [S, 50, 0, 50, 0.2, 3.3], [S, 50, 0, 100, 0.8, 5.8], [S, 0, -100, 100, 3.0, 5.8],
      [B, 50, 0, 25, -0.4, 0.4], [B, 50, 0, 100, -1.5, 2.9], [B, 0, -100, 100, 1.5, 9.0],
    ];
    for (const [x, height, evenOdd, amount, wantRms, wantPeak] of CASES) {
      const [out] = (await unit({ amount, height, evenOdd })).render(x);
      const tail = (v: Float32Array) => v.subarray(SR / 2);
      const label = `${x === P ? 'pink' : x === S ? 'sine' : 'square'} H ${height} E/O ${evenOdd} A ${amount}`;
      const gotRms = db(rms(tail(out)) / rms(tail(x)));
      const gotPeak = db(peakOf(tail(out)) / peakOf(tail(x)));
      expect(Math.abs(gotRms - wantRms), `${label} RMS ${gotRms.toFixed(2)}`).toBeLessThan(1);
      expect(Math.abs(gotPeak - wantPeak), `${label} peak ${gotPeak.toFixed(2)}`).toBeLessThan(1);
    }
  });

  it('on a Moon a neutral setting is the input, bit for bit: Amount 0 %, or Dry/wet 0 % at any Amount', async () => {
    const x = pink(SR / 2, -12, 5);
    for (const values of [{ wetOnly: 1 }, { amount: 100, mix: 0, wetOnly: 1 }, { ...SECOND, mix: 0, wetOnly: 1 }] as Record<string, number>[]) {
      const [l, r] = (await unit(values)).render(x);
      expect(l, JSON.stringify(values)).toEqual(x);
      expect(r, JSON.stringify(values)).toEqual(x);
    }
  });

  it('on a Moon the input leaves along Dry/wet as along Amount: at Amount 100 %, Dry/wet 2 % takes 40 % of it', async () => {
    const x = pink(SR, -12, 5);
    const [world] = (await unit({ amount: 100, mix: 2 })).render(x);
    const [moon] = (await unit({ amount: 100, mix: 2, wetOnly: 1 })).render(x);
    // World − Moon is the dry the Moon took out: x·ret, ret = 20 · 0.02 · 1.
    const taken = Float32Array.from(world, (v, i) => v - moon[i]);
    expect(rms(taken.subarray(SR / 2)) / rms(x.subarray(SR / 2))).toBeCloseTo(0.4, 2);
  });

  it('on a Moon carries the harmonics alone once they are in, and switching there glides', async () => {
    const x = tone(SR, 100, 0.891);
    const [moon] = (await unit({ ...SECOND, wetOnly: 1 })).render(x);
    expect(db(bin(moon, 100, SR, SR / 2))).toBeLessThan(-80);
    expect(db(bin(moon, 200, SR, SR / 2))).toBeGreaterThan(-3);
    const u = await unit({ amount: 50 });
    const [l] = sweep(u, x, (t) => u.set('wetOnly', t < 0.5 ? 0 : 1));
    // The input's own largest step is 2π·100/SR·0.891 ≈ 0.012; a jump would be ~0.9.
    expect(maxStep(l)).toBeLessThan(0.05);
  });

  it('starts finite and denormal-free, and an every-control sweep never clicks or goes non-finite', async () => {
    const x = pink(SR * 3, -12, 9);
    const [l0, r0] = (await unit({ amount: 60 })).render(x);
    expect(allFinite(l0, r0) && noDenormal(l0, r0)).toBe(true);
    const u = await unit();
    const [l, r] = sweep(u, x, (t) => {
      u.set('amount', 100 * Math.abs(Math.sin(7 * t)));
      u.set('height', 100 * Math.abs(Math.sin(5 * t)));
      u.set('evenOdd', 100 * Math.sin(11 * t));
      u.set('trim', -24 + 36 * Math.abs(Math.sin(3 * t)));
    });
    expect(allFinite(l, r) && noDenormal(l, r)).toBe(true);
    // Under the input's own largest step times the loudest Level (+12 dB) and the harmonics' peak.
    expect(maxStep(l)).toBeLessThan(maxStep(x) * 4 * 2.5);
  });

  it('reports the input\'s level and its clock, for the screen', async () => {
    const u = await unit({ amount: 60 });
    u.render(tone(SR, 220, 0.5));
    expect(u.reading('level')).toBeCloseTo(0.5, 1);
    // Seconds in tenths, floored at the last block's start.
    expect(u.reading('clock')).toBeGreaterThanOrEqual(0.9);
    expect(u.reading('clock')).toBeLessThanOrEqual(1);
  });

  it('makes no call out of wasm per sample (no exp, log, pow, tan, sin in the loop)', async () => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources['waveshaper.dsp'], '-lang wast -ftz 2 -o /tmp/ws.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/ws.wast', { encoding: 'utf8' }) as string;
    expect(wast.indexOf('(func $compute (')).toBeGreaterThan(0);
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    expect(compute.indexOf('(loop')).toBeGreaterThan(0);
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  it('leaves the Frequency shifter\'s wasm byte-identical now that its Hilbert pair lives in ps_analytic.lib', async () => {
    const INLINE = `ap2(c) = \\(x).((\\(yd).(c * (x + yd') - x'')) ~ _);
hI = ap2(0.098407156039) : ap2(0.563618756394) : ap2(0.856220530402)
   : ap2(0.958353369828) : ap2(0.988241829476) : ap2(0.997162291617);
hQ = ap2(0.326450083532) : ap2(0.742484704512) : ap2(0.922094718222)
   : ap2(0.977809941915) : ap2(0.993946715600) : ap2(0.999172712931) : mem;`;
    const generator = await compileVariant('frequencyShifter.dsp', [['hI = psan.hilbertI;\nhQ = psan.hilbertQ;', INLINE]], 'frequencyShifter');
    // Through the build's own last step: a committed artifact is its compile made smaller (shrinkWasm.ts).
    const inline = shrinkWasm(new Uint8Array((generator as unknown as { factory: { code: Uint8Array } }).factory.code));
    const committed = decodeWasm(await artifactWasm(SHIFTER as FaustArtifact));
    // The compiled functions (the wasm's code section), not FAUST's embedded JSON, which lists the
    // libraries used: that list gains ps_analytic.lib.
    const code = codeSection(committed);
    expect(code.length).toBeGreaterThan(1000);
    expect(Buffer.from(codeSection(inline)).equals(Buffer.from(code))).toBe(true);
  }, 60_000);
});

/** A wasm module's code section (id 10): its functions' bodies. */
function codeSection(bytes: Uint8Array): Uint8Array {
  const leb = (at: number): [number, number] => {
    let value = 0;
    let shift = 0;
    let i = at;
    for (;;) {
      const b = bytes[i++];
      value |= (b & 0x7f) << shift;
      if (!(b & 0x80)) return [value, i];
      shift += 7;
    }
  };
  for (let at = 8; at < bytes.length;) {
    const id = bytes[at];
    const [size, start] = leb(at + 1);
    if (id === 10) return bytes.subarray(start, start + size);
    at = start + size;
  }
  throw new Error('no code section');
}

