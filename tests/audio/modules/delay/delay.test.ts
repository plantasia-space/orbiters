// @vitest-environment node
/**
 * The Delay and the One Echo, rendered through their committed wasm: neutral is bit-exact, the echoes
 * land on their time to the sample (synced, free, halved into the window at any sample rate), each
 * repeat is the feedback times the last, Ping-pong bounces a mono sound from the left, Freeze holds for
 * ten minutes and lets nothing in, nothing goes non-finite however the controls move, and the One
 * Echo keeps its level on both sides of its knob and crosses 0 cleanly. The per-sample loop of both
 * makes no call out of wasm (every curve runs once per block).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import DELAY from '../../../../src/audio/modules/engines/faust/generated/delay.js';
import ONE_ECHO from '../../../../src/audio/modules/engines/faust/generated/oneEcho.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
/** The transport's rate control: beats per sample. */
const beatsPerSample = (bpm: number, sr = SR) => bpm / 60 / sr;

type Unit = Awaited<ReturnType<typeof unit>>;
const modules = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

const addresses = (artifact: FaustArtifact) => {
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(artifact.dspMeta.ui);
  return address;
};

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const artifact of [DELAY, ONE_ECHO] as FaustArtifact[]) {
    modules.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address: addresses(artifact) });
  }
});

async function unit(artifact: FaustArtifact, values: Record<string, number> = {}, sr = SR) {
  const { module, address } = modules.get(artifact)!;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(sr, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  const set = (label: string, value: number) => {
    if (!address[label]) throw new Error(`no control ${label}`);
    processor.setParamValue(address[label], value);
  };
  for (const [label, value] of Object.entries(values)) set(label, value);
  // The processor computes whole blocks: a render of a part block would drop the rest of the block
  // it computed, and the next render would start that many samples late. Every render is padded
  // with silence to a whole number of blocks, and its output cut back to the input's length.
  const render = (left: Float32Array, right: Float32Array): Float32Array[] => {
    const n = Math.ceil(left.length / BLOCK) * BLOCK;
    const pad = (x: Float32Array) => { const y = new Float32Array(n); y.set(x); return y; };
    return (processor.render([pad(left), pad(right)], n) as Float32Array[]).map((y) => y.subarray(0, left.length));
  };
  return {
    set,
    reading: (label: string) => processor.getParamValue(address[label]),
    render: (left: Float32Array, right: Float32Array = left) => render(left, right),
    /** `n` samples of silence (rounded up to whole blocks). */
    idle: (n: number) => render(new Float32Array(n), new Float32Array(n)),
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
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
const largestStep = (x: Float32Array) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : m), 0);
/** Where an impulse response's echoes land: the samples standing out of their neighbourhood, in order. */
function landings(x: Float32Array, floor = 1e-4): number[] {
  const at: number[] = [];
  for (let i = 1; i < x.length - 1; i++) {
    const v = Math.abs(x[i]);
    if (v > floor && v >= Math.abs(x[i - 1]) && v > Math.abs(x[i + 1]) && (at.length === 0 || i - at[at.length - 1] > 48)) at.push(i);
  }
  return at;
}
/** The first sample that isn't 0, from `from`: where a filtered echo starts (its peak comes later). */
const onset = (x: Float32Array, from = 0) => {
  for (let i = from; i < x.length; i++) if (x[i] !== 0) return i;
  return -1;
};
/** A short 500 Hz burst, `n` samples long, inside every loop's cuts (a meter needs more than one sample). */
const burst = (length: number, n = 480) =>
  Float32Array.from({ length }, (_, i) => (i < n ? 0.9 * Math.sin((2 * Math.PI * 500 * i) / SR) : 0));
const impulse = (n: number, at = 0, size = 0.5) => {
  const x = new Float32Array(n);
  x[at] = size;
  return x;
};
/** A unit settled on its values (the smoothers on their targets) before anything is measured. */
async function settled(artifact: FaustArtifact, values: Record<string, number>, sr = SR): Promise<Unit> {
  const u = await unit(artifact, values, sr);
  u.idle(sr / 2);
  return u;
}

const sources = DSP_SOURCES as Record<string, string>;
async function libFaust() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return lib;
}
/** A variant of a module compiled here (a part taken out), with the module's own flags. */
async function variant(name: string, source: string) {
  const lib = await libFaust();
  const generator = new FaustWasm.FaustMonoDspGenerator();
  await generator.compile(new FaustWasm.FaustCompiler(lib), name, source, '-ftz 2');
  return generator;
}

/** The Delay with only its wet: Dry/wet 100 %. */
const WET = { mix: 100 };

describe('Delay', () => {
  it('is exactly the input at Dry/wet 0 % and Level 0 dB (the defaults), overs included', async () => {
    const left = noise(SR / 2, 3, 3);
    const right = noise(SR / 2, 0.25, 7);
    const [outL, outR] = (await unit(DELAY as FaustArtifact, { feedback: 80, pingPong: 1 })).render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it('takes the cuts out of the loop at 20 Hz and 20 kHz: the wet is bit-identical to no cuts at all', async () => {
    const source = sources['delay.dsp'];
    const cutless = source.replace(/^loop = .*$/m, 'loop = psdl.guard;');
    expect(cutless).not.toBe(source);
    const generator = await variant('delayCutless', cutless);
    const reference = await generator.createOfflineProcessor(SR, BLOCK);
    const address = addresses({ dspMeta: JSON.parse(generator.factory!.json) } as FaustArtifact);
    for (const [label, value] of Object.entries({ mix: 100, feedback: 70 })) reference.setParamValue(address[label], value);
    const input = noise(SR, 0.5, 11);
    const [refL, refR] = reference.render([input, input.map((v) => -v)], input.length) as Float32Array[];
    const [outL, outR] = (await unit(DELAY as FaustArtifact, { mix: 100, feedback: 70 })).render(input, input.map((v) => -v));
    expect(outL).toEqual(refL);
    expect(outR).toEqual(refR);
  });

  it('lands synced echoes to the sample: 1/8D at 120 BPM repeats at 375, 750 and 1 125 ms', async () => {
    const u = await settled(DELAY as FaustArtifact, { ...WET, feedback: 50 });
    const [left, right] = u.render(impulse(SR * 1.3), impulse(SR * 1.3));
    expect(landings(left).slice(0, 3)).toEqual([18000, 36000, 54000]);
    expect(landings(right).slice(0, 3)).toEqual([18000, 36000, 54000]);
  });

  it('lands free echoes to the sample: 250 ms repeats at 250 and 500 ms', async () => {
    const u = await settled(DELAY as FaustArtifact, { ...WET, sync: 0, timeMs: 250, feedback: 50 });
    const [left] = u.render(impulse(SR * 0.6));
    expect(landings(left).slice(0, 2)).toEqual([12000, 24000]);
  });

  it('follows a tempo change with the glide and settles exactly on the new time', async () => {
    const u = await settled(DELAY as FaustArtifact, { ...WET, feedback: 0 });
    u.set('psTimeRate', beatsPerSample(100));
    u.idle(SR * 2);
    // 1/8D at 100 BPM: 0.45 s.
    const [left] = u.render(impulse(SR));
    expect(landings(left)[0]).toBe(21600);
  });

  it.each([44100, 48000, 88200, 96000])('halves a synced time longer than the 2.5 s window at %i Hz: 1/2 at 40 BPM is 3 s, played at 1.5 s', async (sr) => {
    const u = await settled(DELAY as FaustArtifact, { ...WET, rate: 0, psTimeRate: beatsPerSample(40, sr), feedback: 0 }, sr);
    const [left] = u.render(impulse(sr * 1.7));
    expect(landings(left)[0]).toBe(sr * 1.5);
  }, 30_000);

  it('makes each repeat the feedback times the last, within 0.1 dB', async () => {
    const u = await settled(DELAY as FaustArtifact, { ...WET, sync: 0, timeMs: 100, feedback: 60 });
    const [left] = u.render(impulse(SR * 0.65));
    const peaks = landings(left).slice(0, 6).map((i) => Math.abs(left[i]));
    expect(peaks).toHaveLength(6);
    for (let k = 1; k < peaks.length; k++) expect(Math.abs(db(peaks[k] / peaks[k - 1]) - db(0.6)), `repeat ${k + 1}`).toBeLessThan(0.1);
  });

  describe('Ping-pong', () => {
    const sides = (left: Float32Array, right: Float32Array) => {
      const l = landings(left).map((i) => [i, 'L'] as const);
      const r = landings(right).map((i) => [i, 'R'] as const);
      return [...l, ...r].sort((a, b) => a[0] - b[0]).map(([, side]) => side);
    };

    it('bounces a mono sound: left, then right, then left', async () => {
      const u = await settled(DELAY as FaustArtifact, { ...WET, pingPong: 1, sync: 0, timeMs: 100, feedback: 60 });
      const [left, right] = u.render(impulse(SR * 0.45), impulse(SR * 0.45));
      expect(sides(left, right).slice(0, 4)).toEqual(['L', 'R', 'L', 'R']);
      expect(landings(left).slice(0, 2)).toEqual([4800, 14400]);
      expect(landings(right).slice(0, 2)).toEqual([9600, 19200]);
    });

    it.each([['left', 0], ['right', 1]])('bounces from the left a stereo sound on the %s only', async (_, side) => {
      const u = await settled(DELAY as FaustArtifact, { ...WET, pingPong: 1, sync: 0, timeMs: 100, feedback: 60 });
      const hit = impulse(SR * 0.35);
      const quiet = new Float32Array(hit.length);
      const [left, right] = side === 0 ? u.render(hit, quiet) : u.render(quiet, hit);
      expect(sides(left, right).slice(0, 3)).toEqual(['L', 'R', 'L']);
    });

    it('switches mode mid-trail without a click', async () => {
      const input = Float32Array.from({ length: SR }, (_, i) => (i < SR / 4 ? 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR) : 0));
      const u = await settled(DELAY as FaustArtifact, { ...WET, sync: 0, timeMs: 120, feedback: 70 });
      // Split on a whole block: the two renders join without a gap.
      const half = 188 * BLOCK;
      const before = u.render(input.subarray(0, half), input.subarray(0, half).map((v) => v * 0.3));
      u.set('pingPong', 1);
      const after = u.render(input.subarray(half), input.subarray(half));
      for (const side of [0, 1]) {
        const out = Float32Array.from([...before[side], ...after[side]]);
        // A 220 Hz sine at 0.5 moves 0.0144 per sample; the trail is under 1 / (1 − 0.7) of it.
        expect(largestStep(out)).toBeLessThan(0.0144 * 3.4);
      }
    });
  });

  describe('Freeze', () => {
    it.each([
      ['the shortest free time (1 ms)', { sync: 0, timeMs: 1 }],
      ['the shortest synced time (1/32T at 999 BPM)', { rate: 11, psTimeRate: beatsPerSample(999) }],
    ])('holds for ten minutes at %s: finite, within ±1 dB, and no input gets in', async (_, time) => {
      const values = { ...WET, ...time, feedback: 60 };
      const frozen = await settled(DELAY as FaustArtifact, values);
      const twin = await settled(DELAY as FaustArtifact, values);
      const burst = noise(SR / 10, 0.3, 5);
      frozen.render(burst);
      twin.render(burst);
      frozen.set('freeze', 1);
      twin.set('freeze', 1);
      const settle = SR / 10;
      frozen.idle(settle);
      twin.idle(settle);
      const loud = noise(SR, 0.9, 9);
      const start = rms(frozen.idle(SR / 2)[0]);
      twin.idle(SR / 2);
      expect(start).toBeGreaterThan(1e-3);
      // Ten minutes, the twin hearing loud noise the whole time: the frozen loop lets none of it in.
      let last = 0;
      for (let s = 0; s < 600; s++) {
        const [a, b] = [frozen.idle(SR), twin.render(loud)];
        expect(allFinite(...a, ...b)).toBe(true);
        if (s % 60 === 0) expect(b[0]).toEqual(a[0]);
        last = rms(a[0]);
      }
      expect(Math.abs(db(last / start))).toBeLessThan(1);
    }, 300_000);

    it('decays at the feedback once unfrozen', async () => {
      const u = await settled(DELAY as FaustArtifact, { ...WET, sync: 0, timeMs: 100, feedback: 50 });
      u.render(noise(SR / 20, 0.3, 2));
      u.set('freeze', 1);
      u.idle(SR);
      u.set('freeze', 0);
      u.idle(SR / 10);
      const a = rms(u.idle(SR / 10)[0]);
      const b = rms(u.idle(SR / 10)[0]);
      expect(Math.abs(db(b / a) - db(0.5))).toBeLessThan(0.5);
    });
  });

  describe('wetL / wetR', () => {
    it('read 0 at Dry/wet 0 %', async () => {
      const u = await settled(DELAY as FaustArtifact, { feedback: 60 });
      u.render(noise(SR, 0.5, 4));
      expect([u.reading('wetL'), u.reading('wetR')]).toEqual([0, 0]);
    });

    it('light left, then right, then left for a mono hit in Ping-pong', async () => {
      const u = await settled(DELAY as FaustArtifact, { ...WET, pingPong: 1, sync: 0, timeMs: 200, feedback: 80 });
      const lit: string[] = [];
      u.render(burst(960));
      // Read 10 ms into each landing.
      let done = 960;
      for (const at of [9600, 19200, 28800]) {
        u.idle(at + 480 - done);
        done = at + 480;
        lit.push(u.reading('wetL') > u.reading('wetR') ? 'L' : 'R');
      }
      expect(lit).toEqual(['L', 'R', 'L']);
    });
  });

  it('builds a coherent sine up near 20× at 95 % without reaching the fault guard', async () => {
    // 400 Hz: a whole number of cycles in 250 ms, so every repeat adds in phase.
    const n = SR * 30;
    const sine = Float32Array.from({ length: n }, (_, i) => 0.25 * Math.sin((2 * Math.PI * 400 * i) / SR));
    const [left] = (await settled(DELAY as FaustArtifact, { ...WET, sync: 0, timeMs: 250, feedback: 95 })).render(sine);
    const top = peak(left.subarray(n - SR));
    expect(top / 0.25).toBeGreaterThan(17);
    expect(top / 0.25).toBeLessThan(20.5);
    expect(top).toBeLessThan(64);
  }, 60_000);

  it('glides the time from 1 ms to 2 s and back at automation rate: finite, and no jump past the bend', async () => {
    const u = await settled(DELAY as FaustArtifact, { ...WET, sync: 0, timeMs: 1, feedback: 35 });
    const sine = Float32Array.from({ length: SR * 8 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 110 * i) / SR));
    const out: number[] = [];
    for (let start = 0; start < sine.length; start += BLOCK) {
      const t = start / sine.length;
      // Up for half the run, down for the other half: a block-rate ramp, as an axis writes it.
      u.set('timeMs', 1 + 1999 * (t < 0.5 ? 2 * t : 2 - 2 * t));
      out.push(...u.render(sine.subarray(start, start + BLOCK))[0]);
    }
    const wet = Float32Array.from(out);
    expect(allFinite(wet)).toBe(true);
    // The read point travels at most range / τ samples per sample (tape: the pitch bends by 1 + that),
    // and the trail sums to 1 / (1 − 0.35) of one line.
    const bend = 1 + (2 * SR) / (0.15 * SR);
    expect(largestStep(wet)).toBeLessThan(largestStep(sine) * bend * (1 / 0.65));
  }, 60_000);

  it('starts fresh at its defaults with nothing non-finite or denormal', async () => {
    const [left, right] = (await unit(DELAY as FaustArtifact, WET)).render(noise(SR, 0.5, 8));
    expect(allFinite(left, right)).toBe(true);
    expect([...left, ...right].some((v) => v !== 0 && Math.abs(v) < 1.17549435e-38)).toBe(false);
  });
});

describe('One Echo', () => {
  it('is exactly the input at Amount 0, overs included', async () => {
    const left = noise(SR / 2, 3, 3);
    const right = noise(SR / 2, 0.25, 7);
    const [outL, outR] = (await unit(ONE_ECHO as FaustArtifact)).render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it('right of 0: dotted-eighth echoes, left first, to the sample', async () => {
    const u = await settled(ONE_ECHO as FaustArtifact, { amount: 100, wetOnly: 1 });
    const [left, right] = u.render(impulse(SR * 1.2), impulse(SR * 1.2));
    // The cuts in the loop smear each repeat after its first sample: the onset is the landing.
    expect(onset(left)).toBe(18000);
    expect(onset(right)).toBe(36000);
  });

  it.each([[-6, 83.6], [-50, 110], [-100, 140]])('left of 0 at %i: one centred slap at %f ms', async (amount, ms) => {
    const u = await settled(ONE_ECHO as FaustArtifact, { amount, wetOnly: 1 });
    const [left, right] = u.render(impulse(SR / 4), impulse(SR / 4));
    expect(onset(left)).toBe(Math.round((ms * SR) / 1000));
    expect(right).toEqual(left);
  });

  it('sweeps −100 → +100 and back while a tail rings without a click, and the dub echo keeps its time', async () => {
    const tone = Float32Array.from({ length: SR * 6 }, (_, i) => (i < SR / 2 ? 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR) : 0));
    const u = await settled(ONE_ECHO as FaustArtifact, { amount: -100 });
    const out: number[] = [];
    for (let start = 0; start < tone.length; start += BLOCK) {
      const t = start / tone.length;
      u.set('amount', t < 0.5 ? -100 + 400 * t : 300 - 400 * t);
      out.push(...u.render(tone.subarray(start, start + BLOCK))[0]);
    }
    // The dry plus each side's trail (feedback ≤ 60 %: under 2.5× the input), with a hair of bend
    // from the slap's tape glide: a click would be the tone's whole height in one sample.
    expect(largestStep(Float32Array.from(out))).toBeLessThan(largestStep(tone) * 3.6);
    // The dub line's time doesn't move with Amount: an echo heard at +100 still lands at 1/8D at +5.
    const dub = await settled(ONE_ECHO as FaustArtifact, { amount: 5, wetOnly: 1 });
    expect(onset(dub.render(impulse(SR / 2))[0])).toBe(18000);
  }, 60_000);

  describe('loudness', () => {
    const amounts = [0, 10, 25, 50, 75, 100];
    it.each([...amounts, ...amounts.slice(1).map((a) => -a)])('within ±1.5 dB at %i %% for a stereo and a mono sound', async (amount) => {
      const left = pink(SR * 7, -18, 1);
      const right = pink(SR * 7, -18, 2);
      const tail = (x: Float32Array) => x.subarray(SR * 6);
      const [stereo] = (await unit(ONE_ECHO as FaustArtifact, { amount })).render(left, right);
      const [mono] = (await unit(ONE_ECHO as FaustArtifact, { amount })).render(left, left);
      expect(Math.abs(db(rms(tail(stereo)) / rms(tail(left)))), 'stereo').toBeLessThan(1.5);
      expect(Math.abs(db(rms(tail(mono)) / rms(tail(left)))), 'mono').toBeLessThan(1.5);
    }, 60_000);
  });

  it('starts fresh at any Amount with nothing non-finite', async () => {
    for (const amount of [-100, -30, 0, 30, 100]) {
      const [left, right] = (await unit(ONE_ECHO as FaustArtifact, { amount })).render(noise(SR / 2, 0.5, 8));
      expect(allFinite(left, right), `at ${amount}`).toBe(true);
    }
  });

  describe('wetL / wetR', () => {
    it('read 0 at Amount 0', async () => {
      const u = await settled(ONE_ECHO as FaustArtifact, {});
      u.render(noise(SR, 0.5, 4));
      expect([u.reading('wetL'), u.reading('wetR')]).toEqual([0, 0]);
    });

    it('alternate, left first, right of 0; move together left of 0', async () => {
      const u = await settled(ONE_ECHO as FaustArtifact, { amount: 100, wetOnly: 1 });
      u.render(burst(960));
      u.idle(18000 + 480 - 960);
      expect(u.reading('wetL')).toBeGreaterThan(u.reading('wetR'));
      u.idle(18000);
      expect(u.reading('wetR')).toBeGreaterThan(u.reading('wetL'));
      const s = await settled(ONE_ECHO as FaustArtifact, { amount: -60, wetOnly: 1 });
      s.render(burst(960));
      s.idle(5800 - 960);
      expect(s.reading('wetL')).toBeGreaterThan(0);
      expect(s.reading('wetR')).toBe(s.reading('wetL'));
    });
  });

  describe('wet only (on a Moon)', () => {
    it('is a bypass at Amount 0: the dry passes bit for bit, so what follows it still hears the signal', async () => {
      const u = await settled(ONE_ECHO as FaustArtifact, { wetOnly: 1 });
      const input = noise(SR / 2, 0.5, 6);
      const [left, right] = u.render(input, input);
      expect(left).toEqual(input);
      expect(right).toEqual(input);
    });

    it('has no dry once the echo is in (from 6 %), and a part of it before', async () => {
      for (const amount of [-100, -20, -6, 6, 20, 100]) {
        const e = await settled(ONE_ECHO as FaustArtifact, { amount, wetOnly: 1 });
        // Before the first echo (the slap's 80 ms) only the dry could sound.
        const [l] = e.render(noise(SR / 20, 0.5, 6));
        expect(peak(l.subarray(0, Math.floor(SR * 0.075))), `at ${amount}`).toBe(0);
      }
      const early = await settled(ONE_ECHO as FaustArtifact, { amount: 1, wetOnly: 1 });
      const [l] = early.render(noise(SR / 20, 0.5, 6));
      expect(peak(l.subarray(0, Math.floor(SR * 0.075)))).toBeGreaterThan(0);
    });

    it('moving the slot at Amount 0 leaves the dry as it is, without a step (the ramp inside 0–5 % is in moonBypass.test.ts)', async () => {
      const u = await settled(ONE_ECHO as FaustArtifact, { wetOnly: 1 });
      u.set('wetOnly', 0);
      const sine = Float32Array.from({ length: SR / 10 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR));
      const [left] = u.render(sine);
      expect(largestStep(left)).toBeLessThan(largestStep(sine) * 1.2);
      expect(left.subarray(SR / 20)).toEqual(sine.subarray(SR / 20));
    });
  });
});

describe('a fault upstream', () => {
  // One NaN and one Inf from a module before it: the dry passes them (they are the input), but the
  // loop must not keep them, or the unit would sound NaN for ever, even at Dry/wet 0 %.
  const faulty = () => {
    const x = noise(SR, 0.3, 12);
    x[1000] = Number.NaN;
    x[2000] = Number.POSITIVE_INFINITY;
    return x;
  };
  it.each([
    ['the Delay at Dry/wet 0 %', DELAY, { feedback: 90 }],
    ['the Delay at Dry/wet 100 %, Ping-pong', DELAY, { mix: 100, feedback: 90, pingPong: 1, highCut: 4000 }],
    ['the Delay frozen', DELAY, { mix: 100, feedback: 50, freeze: 1 }],
    ['the One Echo, dub side', ONE_ECHO, { amount: 100 }],
    ['the One Echo, slap side', ONE_ECHO, { amount: -100 }],
  ])('leaves no NaN in %s once the bad samples have passed', async (_, artifact, values) => {
    const u = await settled(artifact as FaustArtifact, values);
    u.render(faulty());
    const [left, right] = u.render(noise(SR * 2, 0.3, 13));
    expect(allFinite(left, right)).toBe(true);
  });
});

describe('the per-sample loop', () => {
  it.each([['delay.dsp'], ['oneEcho.dsp']])('%s makes no call out of wasm per sample', async (file) => {
    const lib = await libFaust();
    const compiler = new FaustWasm.FaustCompiler(lib);
    expect(compiler.generateAuxFiles('x', sources[file], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);
});
