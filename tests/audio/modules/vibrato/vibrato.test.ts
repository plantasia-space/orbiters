// @vitest-environment node
/**
 * The Vibrato, rendered through its committed wasm: Depth 0 and Dry/wet 0 % are the input bit for
 * bit; the pitch swings Depth cents each way (held at the slowest rates); the level holds; Depth,
 * Rate and Spread move without a click or a pitch spike, and after a cut the bypass comes back; the
 * read stays inside the line at every rate; synced it is in tune and rising on the beat, and a seek,
 * a loop wrap, a stop and a play bend it without a jump; on a Moon it is the same unit. No call out of
 * wasm per sample. The screen is one bine sliding down: every frame the last one moved.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import VIBRATO from '../../../../src/audio/modules/engines/faust/generated/vibrato.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import vibratoModule from '../../../../src/audio/modules/audio-effects/vibrato/latest';
import { LFO_RATES, lfoRateBeats } from '../../../../src/sync/lfoClock';
import { panelBank } from '../lfoBankFixture';
import { SPEED, heldCents, slideBine, slideScene, vibState, vibratoScreen } from '../../../../src/audio/modules/audio-effects/vibrato/v1/screen';
import { validateDefinition, type PanelContext, type ParamValues } from '../../../../src/audio/modules/schema';
import { panelTime } from '../../../../src/audio/modules/screenKit';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const RATE = (id: string) => LFO_RATES.findIndex((rate) => rate.id === id);

let wasm: { module: WebAssembly.Module; address: Record<string, string> };

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk((VIBRATO as FaustArtifact).dspMeta.ui);
  wasm = { module: await WebAssembly.compile(Buffer.from(await artifactWasm(VIBRATO as FaustArtifact), 'base64')), address };
});

/** LFO 1 X free at 5 Hz, a sine (the Vibrato's old default; on the tempo it reads 1/8), as the unit's bank controls take it. */
const FREE5 = { psLfoSync0: 0, psLfoHz0: 5, psLfoBeats0: LFO_RATES.findIndex((rate) => rate.id === '1/8'), psLfoShape0: 0, psLfoDepth0: 1 };

async function unit(given: Record<string, number> = {}) {
  const values = { ...FREE5, ...given };
  const { module, address } = wasm;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify((VIBRATO as FaustArtifact).dspMeta) });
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

/** The transport, as the worklet's anchor layer writes it: beats per sample, running, an anchor. */
function transport(u: Unit, { bpm = 120, running = 1, whole = 0, frac = 0, epoch = 0, tick = 1 } = {}) {
  u.set('psTimeRate', bpm / 60 / SR);
  u.set('psTimeRunning', running);
  u.set('psTimeWhole', whole);
  u.set('psTimeFrac', frac);
  u.set('psTimeEpoch', epoch);
  u.set('psTimeTick', tick);
}

/** Render `input` (both sides) block by block, calling `each(start)` before every block; the `lfo` reading after each. */
function renderBlocks(u: Unit, input: Float32Array, each: (start: number) => void = () => {}, right: Float32Array = input) {
  const l = new Float32Array(input.length);
  const r = new Float32Array(input.length);
  const lfo: number[] = [];
  for (let start = 0; start < input.length; start += BLOCK) {
    each(start);
    const [a, b] = u.render(input.subarray(start, start + BLOCK), right.subarray(start, start + BLOCK));
    l.set(a, start);
    r.set(b, start);
    lfo.push(u.reading('lfo'));
  }
  return { l, r, lfo };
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
const sine = (n: number, hz: number, peak = 0.5) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SR));
const power = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return s / (to - from);
};
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));

/** The pitch of a sine at `hz`, cents, period by period (upward zero crossings): [time of the period's middle, cents]. */
function pitchTrack(y: Float32Array, hz = 1000, from = 0, to = y.length): [number, number][] {
  const z: number[] = [];
  for (let i = Math.max(1, from); i < to - 1; i++) if (y[i] <= 0 && y[i + 1] > 0) z.push(i + y[i] / (y[i] - y[i + 1]));
  const out: [number, number][] = [];
  for (let j = 1; j < z.length; j++) out.push([(z[j] + z[j - 1]) / 2, 1200 * Math.log2(SR / (z[j] - z[j - 1]) / hz)]);
  return out;
}
const peaks = (track: [number, number][]) => track.reduce(([up, dn], [, c]) => [Math.max(up, c), Math.min(dn, c)], [-Infinity, Infinity]);
const widest = (track: [number, number][]) => Math.max(...track.map(([, c]) => Math.abs(c)));

/** The peak above 5 kHz, dBFS (an 8-pole high-pass): a click shows there under a 1 kHz sine. */
function residue(x: Float32Array, from: number, to = x.length): number {
  let y = Float64Array.from(x);
  for (const Q of [0.5098, 0.6013, 0.9, 2.5629]) {
    const w = (2 * Math.PI * 5000) / SR;
    const al = Math.sin(w) / (2 * Q);
    const c = Math.cos(w);
    const a0 = 1 + al;
    const b0 = (1 + c) / 2 / a0;
    const b1 = -(1 + c) / a0;
    const a1 = (-2 * c) / a0;
    const a2 = (1 - al) / a0;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    const z = new Float64Array(y.length);
    for (let i = 0; i < y.length; i++) {
      const v = b0 * y[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = y[i];
      y2 = y1;
      y1 = v;
      z[i] = v;
    }
    y = z;
  }
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(y[i]));
  return 20 * Math.log10(m + 1e-12);
}

/** The level at `hz` against 1 kHz, dB, over a Hann-windowed second (Goertzel). */
function sideband(x: Float32Array, from: number, hz: number): number {
  const at = (f: number) => {
    const w = (2 * Math.PI * f) / SR;
    let re = 0;
    let im = 0;
    for (let i = 0; i < SR; i++) {
      const v = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SR));
      re += v * Math.cos(w * i);
      im -= v * Math.sin(w * i);
    }
    return Math.hypot(re, im);
  };
  return 20 * Math.log10(at(hz) / at(1000));
}

const sources = DSP_SOURCES as Record<string, string>;
/** A libfaust with our libraries beside the standard ones, as the build mounts them. */
async function compilerWithLibraries() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
}

describe('the Vibrato', () => {
  it('is a valid effect in the catalog: a wobble scene with no wet export, no placement control, Dry/wet already at the Moon\'s 100 %', () => {
    expect(validateDefinition(vibratoModule).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(MODULE_CATALOG.get(vibratoModule.id)?.kind).toBe('effect');
    const { manifest } = vibratoModule;
    expect(manifest.scene).toBe('wobble');
    expect('wetExport' in manifest).toBe(false);
    // A bypass is never a cut: nothing tells the unit where it sits, so Depth 0 passes the input on a Moon too.
    expect('context' in manifest).toBe(false);
    expect(wasm.address.wetOnly).toBeUndefined();
    expect(moonParams(manifest)).toEqual({});
    expect(vibratoModule.readsTempo).toBe(true);
    expect(vibratoModule.readings).toEqual(['lfo']);
  });

  it('LFO (the bank\'s, its connection, Depth the hero at 0, Spread) · Output (Dry/wet over Level): no LFO of its own', () => {
    const { manifest } = vibratoModule;
    expect(manifest.version).toBe('1.1.0');
    expect(manifest.groups.map((group) => [group.id, group.params.map((param) => param.key)])).toEqual([
      ['lfo', ['lfoInput', 'lfoOn', 'depth', 'spread']],
      ['output', ['mix', 'trim']],
    ]);
    expect(manifest.groups[0].strip?.pages[0].hero).toBe('depth');
    const params = Object.fromEntries(manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param]));
    expect(params.depth).toMatchObject({ unit: 'ct', min: 0, max: 300, default: 0, curve: 'symlog', knee: 20, mapping: { min: 45, equilibrium: 0, max: 180 } });
    expect(params.spread).toMatchObject({ default: 0 });
    expect(params.mix).toMatchObject({ default: 100 });
    for (const param of Object.values(params)) expect(param.description, param.key).toBeTruthy();
    expect(vibratoModule.formats.depth(25)).toBe('25 ct');
    expect(vibratoModule.formats.spread(42.4)).toBe('42 %');
  });

  it.each([
    ['defaults', {}],
    ['Depth 0 at Dry/wet 50 %', { mix: 50 }],
    ['Depth 0 at Dry/wet 0 %', { mix: 0 }],
    ['Dry/wet 0 % at Depth 50', { mix: 0, depth: 50 }],
    ['Dry/wet 0 % at Depth 300, Spread 100 %, synced', { mix: 0, depth: 300, spread: 100, psLfoSync0: 1 }],
    ['Depth 0 at Spread 100 %', { spread: 100 }],
    ['Depth 0, synced 1/32, Spread 100 %', { psLfoSync0: 1, psLfoBeats0: RATE('1/32'), spread: 100 }],
    ['Depth 0, free 0.5 Hz', { psLfoHz0: 0.5 }],
    ['Depth 300 with the LFO\'s connection off', { depth: 300, spread: 100, lfoOn: 0 }],
  ])('%s: exactly the input, overs included', async (_, values) => {
    const left = noise(SR / 2, 2, 3);
    const right = noise(SR / 2, 0.3, 7);
    const u = await unit(values);
    transport(u);
    const [outL, outR] = u.render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it('Level moved to −6 dB and back to 0 dB at Depth 0: the input again, bit for bit, once settled', async () => {
    const u = await unit({ trim: -6 });
    u.render(noise(SR / 4, 0.5, 1));
    u.set('trim', 0);
    u.render(noise(SR / 2, 0.5, 2));
    const input = noise(SR / 4, 0.5, 3);
    expect(u.render(input)[0]).toEqual(input);
  });

  it.each([[10, 1], [10, 5], [10, 12], [25, 1], [25, 5], [25, 12], [50, 1], [50, 5], [50, 12], [100, 1], [100, 5], [100, 12], [200, 1], [200, 5], [200, 12], [300, 1], [300, 5], [300, 12], [25, 21], [100, 21], [300, 21]])(
    'Depth %i ct at %i Hz: the two peaks of a 1 kHz sine average Depth within 1 %%', async (depth, psLfoHz0) => {
      const out = (await unit({ depth, psLfoHz0 })).render(sine(SR * 6, 1000))[0];
      const [up, dn] = peaks(pitchTrack(out, 1000, SR * 4));
      expect(Math.abs((up - dn) / 2 / depth - 1)).toBeLessThan(0.01);
    });

  it('at 0.5 Hz, 300 ct: the swing is held at 30 ms (±164 ct), as the screen says; 100 ct is not held', async () => {
    const out = (await unit({ depth: 300, psLfoHz0: 0.5 })).render(sine(SR * 10, 1000))[0];
    const [up, dn] = peaks(pitchTrack(out, 1000, SR * 6));
    expect(Math.abs((up - dn) / 2 / heldCents(300, 0.5) - 1)).toBeLessThan(0.01);
    expect(heldCents(300, 0.5)).toBeCloseTo(163.6, 0);
    expect(heldCents(100, 0.5)).toBe(100);
  }, 30_000);

  it.each([[25, 5], [100, 1], [300, 0.5], [300, 5], [50, 21], [300, 21]])('no dry leak at Depth %i ct, %d Hz: on a click\'s own sample, Dry/wet at full gives exactly 0 and at half exactly 0.5', async (depth, psLfoHz0) => {
    // Clicks 3 001 samples apart, after 3 s to settle: further apart than the deepest read (2·30 ms +
    // the guard, 2 882 samples), so nothing delayed lands on a click. The wet is always at least 2
    // samples late (the read never goes under its guard), so what comes out on the click's own sample
    // is the dry, and only the dry.
    const n = SR * 7;
    const x = new Float32Array(n);
    const clicks: number[] = [];
    for (let i = SR * 3; i < n - 3001; i += 3001) {
      x[i] = 1;
      clicks.push(i);
    }
    for (const mix of [100, 50]) {
      const { l, r } = renderBlocks(await unit({ depth, psLfoHz0, mix, spread: 100 }), x);
      for (const out of [l, r]) {
        for (const i of clicks) {
          if (mix === 100) expect(out[i], `sample ${i}`).toBe(0);
          else expect(out[i], `sample ${i}`).toBeCloseTo(0.5, 6);
          // The wavering copy carries the click whole: its response sums to about 1, give or take the read's
          // speed swing (1 ± 0.17 at 300 ct).
          let sum = 0;
          for (let j = i + 1; j < i + 3001; j++) sum += out[j];
          expect(sum / (mix / 100)).toBeGreaterThan(0.75);
          expect(sum / (mix / 100)).toBeLessThan(1.3);
        }
      }
    }
  }, 60_000);

  it('the level holds: a 1 kHz sine within ±0.05 dB, 10 kHz within −0.5 dB, white noise within −1.5 dB (Depth 50, 5 Hz)', async () => {
    const level = async (input: Float32Array) => {
      const [l] = (await unit({ depth: 50 })).render(input);
      return 10 * Math.log10(power(l, SR) / power(input, SR));
    };
    expect(Math.abs(await level(sine(SR * 3, 1000)))).toBeLessThan(0.05);
    const top = await level(sine(SR * 3, 10000));
    expect(top).toBeLessThan(0.05);
    expect(top).toBeGreaterThan(-0.5);
    expect(await level(noise(SR * 3, 0.5, 5))).toBeGreaterThan(-1.5);
  });

  describe('moving the controls', () => {
    const MOVES: [string, Record<string, number>, Record<string, number>, number][] = [
      ['Depth 0 → 10 ct', { depth: 0, psLfoHz0: 5 }, { depth: 10 }, 10],
      ['Depth 0 → 50 ct', { depth: 0, psLfoHz0: 5 }, { depth: 50 }, 50],
      ['Depth 0 → 100 ct at 1 Hz', { depth: 0, psLfoHz0: 1 }, { depth: 100 }, 100],
      ['Depth 10 → 0 ct', { depth: 10, psLfoHz0: 5 }, { depth: 0 }, 10],
      ['Depth 50 → 0 ct', { depth: 50, psLfoHz0: 5 }, { depth: 0 }, 50],
      ['Depth 100 → 0 ct at 1 Hz', { depth: 100, psLfoHz0: 1 }, { depth: 0 }, 100],
      ['Depth 0 → 300 ct at 1 Hz', { depth: 0, psLfoHz0: 1 }, { depth: 300 }, 300],
      ['Depth 300 → 0 ct at 5 Hz', { depth: 300, psLfoHz0: 5 }, { depth: 0 }, 300],
      ['Rate 1 → 12 Hz at 300 ct', { depth: 300, psLfoHz0: 1 }, { psLfoHz0: 12 }, 300],
      ['Depth 20 → 80 ct at 2 Hz', { depth: 20, psLfoHz0: 2 }, { depth: 80 }, 80],
      ['Depth 80 → 20 ct at 2 Hz', { depth: 80, psLfoHz0: 2 }, { depth: 20 }, 80],
      ['Rate 1 → 12 Hz at 50 ct', { depth: 50, psLfoHz0: 1 }, { psLfoHz0: 12 }, 50],
      ['Rate 12 → 1 Hz at 50 ct', { depth: 50, psLfoHz0: 12 }, { psLfoHz0: 1 }, 50],
    ];
    it.each(MOVES)('%s in one block: no click (under −65 dBFS above 5 kHz), the pitch within 1.2× the larger Depth', async (_, from, to, larger) => {
      const u = await unit(from);
      const input = sine(SR * 10, 1000);
      const moveAt = SR * 3 - ((SR * 3) % BLOCK);
      const { l, r } = renderBlocks(u, input, (start) => { if (start === moveAt) for (const [k, v] of Object.entries(to)) u.set(k, v); });
      for (const out of [l, r]) {
        expect(residue(out, SR / 2)).toBeLessThan(-65);
        expect(widest(pitchTrack(out, 1000, moveAt))).toBeLessThan(1.2 * larger);
      }
    }, 30_000);

    it('after 300 ct brought down to 30 ct (never through 0), a later Rate move glides at the 30 ct\'s pace: within 1.2× 30 ct', async () => {
      const u = await unit({ depth: 300, psLfoHz0: 5 });
      const down = SR * 3 - ((SR * 3) % BLOCK);
      const move = SR * 8 - ((SR * 8) % BLOCK);
      const { l } = renderBlocks(u, sine(SR * 14, 1000), (start) => {
        if (start === down) u.set('depth', 30);
        if (start === move) u.set('psLfoHz0', 1);
      });
      expect(widest(pitchTrack(l, 1000, move))).toBeLessThan(1.2 * 30);
      expect(residue(l, SR / 2)).toBeLessThan(-65);
    }, 30_000);

    it.each([[50, 0.5], [100, 1]])('Spread 0 → 100 %% in one block at %i ct, %d Hz: the right side within 1.35× Depth, no click', async (depth, psLfoHz0) => {
      const u = await unit({ depth, psLfoHz0 });
      const moveAt = SR * 4 - ((SR * 4) % BLOCK);
      const { r } = renderBlocks(u, sine(SR * 12, 1000), (start) => { if (start === moveAt) u.set('spread', 100); });
      expect(residue(r, SR / 2)).toBeLessThan(-65);
      expect(widest(pitchTrack(r, 1000, moveAt))).toBeLessThan(1.35 * depth);
    }, 30_000);

    it('Dry/wet swept 0 ↔ 100 % at Depth 50 doesn\'t click', async () => {
      const u = await unit({ depth: 50, mix: 0 });
      const { l } = renderBlocks(u, sine(SR * 4, 1000), (start) => {
        const f = (start / BLOCK) % 200;
        u.set('mix', f < 100 ? f : 200 - f);
      });
      expect(residue(l, SR / 2)).toBeLessThan(-65);
    });

    it.each([[25, 5, 0.5], [50, 1, 3], [100, 1, 3], [300, 1, 3], [300, 0.5, 6]])('Depth %i ct at %d Hz cut to 0 at the deepest read: the input bit for bit again within %d s', async (depth, psLfoHz0, seconds) => {
      const u = await unit({ depth, psLfoHz0 });
      const input = noise(SR * (seconds + 4), 0.5, 9);
      // The deepest read is where cos θ = 1: the phase at 0, after 3 s to settle.
      let cutAt = -1;
      let last = 0;
      const { l } = renderBlocks(u, input, (start) => {
        if (cutAt < 0 && start >= SR * 3 && u.reading('lfo') < last) {
          u.set('depth', 0);
          cutAt = start;
        }
        last = u.reading('lfo');
      });
      expect(cutAt).toBeGreaterThan(0);
      const back = cutAt + seconds * SR;
      expect(l.subarray(back)).toEqual(input.subarray(back));
    }, 30_000);

    // A free LFO follows its seconds: a rate moved every block moves that target every block, and the
    // pull bends the speed by a hair at the block rate (measured −85 dB): under −80 dB, inaudible.
    it('Rate, Depth and Spread moved once a block: no zipper (1 kHz ± 375 Hz under −95 dB; −80 dB for the rate)', async () => {
      for (const [key, a, b, floor] of [['psLfoHz0', 2, 8, -80], ['depth', 10, 60, -95], ['spread', 0, 100, -95]] as const) {
        const u = await unit({ depth: 30, psLfoHz0: 5 });
        const blocks = (SR * 3) / BLOCK;
        const { l, r } = renderBlocks(u, sine(SR * 3, 1000), (start) => u.set(key, a + ((b - a) * start) / BLOCK / blocks));
        const out = key === 'spread' ? r : l;
        for (const hz of [625, 1375]) expect(sideband(out, SR, hz), `${key} ${hz} Hz`).toBeLessThan(floor);
      }
    }, 30_000);
  });

  describe('synced', () => {
    it('120 BPM, 1/8, the transport started off the grid: in tune on each beat within ±1 ct, and rising, from 3 s', async () => {
      const u = await unit({ psLfoSync0: 1, psLfoBeats0: RATE('1/8'), depth: 50 });
      transport(u, { frac: 0.3 });
      const { l } = renderBlocks(u, sine(SR * 6, 1000));
      const track = pitchTrack(l);
      const near = (t: number) => track.reduce((best, p) => (Math.abs(p[0] - t) < Math.abs(best[0] - t) ? p : best));
      // Beats where 0.3 + 2·t is whole.
      for (let k = 7; k < 12; k++) {
        const t = ((k - 0.3) / 2) * SR;
        expect(Math.abs(near(t)[1]), `beat ${k}`).toBeLessThan(1);
        expect(near(t + SR * 0.005)[1], `beat ${k}, 5 ms on`).toBeGreaterThan(3);
      }
    }, 30_000);

    it.each([['1 bar', 1], ['1/8', 1], ['1/32', 1]])('at %s: a seek, a loop wrap, a stop and a play never jump the read (pitch within 1.6× Depth, no click)', async (id) => {
      const u = await unit({ psLfoSync0: 1, psLfoBeats0: RATE(id), depth: 50 });
      transport(u);
      const at = (seconds: number) => Math.round((seconds * SR) / BLOCK) * BLOCK;
      const events = new Map<number, () => void>([
        [at(3), () => transport(u, { whole: 1, frac: 0.6, epoch: 1, tick: 0 })],                 // a seek
        [at(5), () => transport(u, { whole: 0, frac: 0.25, epoch: 1, tick: 1 })],                 // a loop wrap
        [at(7), () => transport(u, { running: 0, whole: 3, frac: 0.5, epoch: 2, tick: 0 })],      // stop
        [at(9), () => transport(u, { running: 1, whole: 0, frac: 0, epoch: 3, tick: 1 })],        // play from the start
      ]);
      const { l, r } = renderBlocks(u, sine(SR * 14, 1000), (start) => events.get(start)?.());
      for (const out of [l, r]) {
        expect(residue(out, SR / 2)).toBeLessThan(-65);
        expect(widest(pitchTrack(out, 1000, at(2)))).toBeLessThan(1.6 * 50);
      }
    }, 60_000);
  });

  it('makes no call out of wasm per sample (no exp, log, pow, tan, sin, sqrt)', async () => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', sources['vibrato.dsp'], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  it('stays finite, with no denormal, from a fresh unit at any defaults and while every control is swept', async () => {
    for (const values of [{}, { depth: 300, spread: 100, psLfoSync0: 1, psLfoBeats0: RATE('1/32') }, { depth: 300, psLfoHz0: 0.5, mix: 50, trim: -24 }, { depth: 50 }] as Record<string, number>[]) {
      const u = await unit(values);
      transport(u);
      const out = u.render(noise(SR / 10, 0.5, 2));
      expect(allFinite(...out)).toBe(true);
      expect(noDenormal(...out)).toBe(true);
    }
    const u = await unit();
    transport(u);
    const r = seeded(11);
    const input = noise(SR * 4, 0.5, 4);
    for (let start = 0; start < input.length; start += BLOCK) {
      u.set('depth', r() * 300); u.set('psLfoHz0', 0.001 + r() * 21); u.set('psLfoBeats0', Math.floor(r() * 15)); u.set('psLfoShape0', r());
      u.set('psLfoSync0', r() < 0.5 ? 0 : 1); u.set('lfoInput', Math.floor(r() * 9)); u.set('lfoOn', r() < 0.9 ? 1 : 0);
      u.set('spread', r() * 100); u.set('mix', r() * 100); u.set('trim', -24 + r() * 36);
      const out = u.render(input.subarray(start, start + BLOCK));
      expect(allFinite(...out)).toBe(true);
    }
  }, 30_000);
});

describe('a swept read never runs backwards', () => {
  it.each([
    ['a square at 2 Hz', { psLfoHz0: 2, psLfoShape0: 0.6 }],
    ['a sine at 21 Hz', { psLfoHz0: 21, psLfoShape0: 0 }],
  ] as const)('Depth 300 ct, %s: the read moves forward, and a tone through it never clicks', async (_, lfo) => {
    const values = { ...lfo, depth: 300, mix: 100 };
    // A ramp in, fully wet: past the fade-in the output is where the line reads, its slope the read's speed.
    const ramp = Float32Array.from({ length: 4 * SR }, (_, i) => i * 1e-4);
    const [read] = (await unit(values)).render(ramp);
    // Each sample forward; over 16 samples (past float32's rounding of the ramp) at least 0.09 of it.
    let back = Infinity;
    let slowest = Infinity;
    for (let i = 3 * SR; i < read.length; i++) {
      back = Math.min(back, read[i] - read[i - 1]);
      slowest = Math.min(slowest, (read[i] - read[i - 16]) / 16e-4);
    }
    expect(back).toBeGreaterThan(0);
    expect(slowest).toBeGreaterThan(0.09);
    const tone = Float32Array.from({ length: 4 * SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR));
    const [out] = (await unit(values)).render(tone);
    let step = 0;
    for (let i = 3 * SR; i < out.length; i++) step = Math.max(step, Math.abs(out[i] - out[i - 1]));
    expect(step).toBeLessThan((2 * Math.PI * 220 * 0.5 * 1.9 * 1.05) / SR);
  }, 60_000);
});

describe('ps_moddelay.lib', () => {
  /** `sway`'s read at `sr`, Depth 300 ct, on LFO 1 X free or on the tempo; and its sine (the no-jump form) against the true sine. */
  const probe = `import("stdfaust.lib"); md = library("ps_moddelay.lib"); syn = library("ps_synth.lib");
    NV = 8192; AMAX = min(0.030 * ma.SR, (NV - 3 - md.FLOOR) / 2);
    process = syn.glide(0) : \\(ph, cy, inc).((md.sway(AMAX, ma.tanh(300 * 0.000577622650466621), inc, syn.glideAt(0, ph + 0.25, cy, inc)) : !, _), ph, syn.glideAt(0, ph + 0.25, cy, inc));`;

  async function run(sr: number, values: Record<string, number>, seconds: number, each?: (start: number, set: (k: string, v: number) => void) => void) {
    const { compiler } = await compilerWithLibraries();
    const generator = new FaustWasm.FaustMonoDspGenerator();
    await generator.compile(compiler, 'probe', probe, '-ftz 2');
    const processor = await generator.createOfflineProcessor(sr, BLOCK);
    const known = new Set(processor.getParams());
    const set = (k: string, v: number) => { if (known.has(`/probe/${k}`)) processor.setParamValue(`/probe/${k}`, v); };
    for (const [k, v] of Object.entries(values)) set(k, v);
    const n = Math.round(sr * seconds / BLOCK) * BLOCK;
    const out = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let start = 0; start < n; start += BLOCK) {
      each?.(start, set);
      (processor.render([], BLOCK) as Float32Array[]).forEach((ch, c) => out[c].set(ch, start));
    }
    return out;
  }

  it.each([44100, 48000, 96000, 192000])('sway at %i Hz, Depth 300 on the Vibrato\'s 8 192 line: the read stays within [2, N − 3], free at 0.5 and 21 Hz and 1 bar at 30 BPM', async (sr) => {
    const N = 8192;
    for (const [values, from, to] of [
      [{ psLfoHz0: 0.5 }, 4, 10],
      [{ psLfoHz0: 21 }, 2, 4],
      [{ psLfoSync0: 1, psLfoBeats0: 3, psTimeRunning: 1, psTimeRate: 0.5 / sr, psTimeTick: 1 }, 14, 32],
    ] as [Record<string, number>, number, number][]) {
      const [d] = await run(sr, values, to);
      const read = d.subarray(from * sr);
      expect(read.reduce((m, v) => Math.min(m, v), Infinity)).toBeGreaterThanOrEqual(2 - 1e-3);
      expect(read.reduce((m, v) => Math.max(m, v), -Infinity)).toBeLessThanOrEqual(N - 3 + 1e-3);
    }
  }, 120_000);

  it('the LFO\'s sine on its no-jump phase stays the true sine through a seek, a loop wrap and a stop', async () => {
    const [, ph, s] = await run(48000, { psLfoSync0: 1, psLfoBeats0: 9, psTimeRunning: 1, psTimeRate: 2 / 48000, psTimeTick: 1 }, 6, (start, set) => {
      if (start === BLOCK * 750) { set('psTimeWhole', 1); set('psTimeFrac', 0.6); set('psTimeTick', 0); }
      if (start === BLOCK * 1300) { set('psTimeWhole', 0); set('psTimeFrac', 0.25); set('psTimeTick', 1); }
      if (start === BLOCK * 1700) { set('psTimeRunning', 0); set('psTimeTick', 0); }
    });
    let worst = 0;
    for (let i = 0; i < ph.length; i++) worst = Math.max(worst, Math.abs(s[i] - Math.cos(2 * Math.PI * ph[i])));
    expect(worst).toBeLessThan(1e-4);
  }, 60_000);
});

describe('the screen: a sliding runner bean', () => {
  /** LFO 1 X as a panel's context carries it: free at `hz`, or on the tempo at `beats` (`bpm`). */
  const free = (hz: number): PanelContext => ({ lfoBank: panelBank({ '1x': { rateIn: 'hz', hz } }) });
  const onBeats = (beats: string, bpm = 120): PanelContext => {
    const bank = panelBank({ '1x': { rateIn: 'beats', beats: RATE(beats) } });
    return { tempo: bpm, lfoBank: { ...bank, rateHz: { ...bank.rateHz, '1x': bpm / 60 / lfoRateBeats(RATE(beats)) } } };
  };
  const at = (values: ParamValues, context: PanelContext = free(5)) => vibState(values, context);
  const leftRun = (scene: ReturnType<typeof slideScene>) => scene.find((item) => item.ink === 'accent' && item.op === 0.4)!.pts!;

  it('nothing is drawn inside the screen: each frame is the last one moved down by the slide', () => {
    const owner = {};
    const s = at({ depth: 50, spread: 30 }, onBeats('1/8'));
    const one = slideScene(s, slideBine(s, owner, 100, 0), 0.62);
    const dt = 1 / 15;
    const two = slideScene(s, slideBine(s, owner, 100 + dt, 0), 0.62);
    const a = leftRun(one);
    const b = leftRun(two);
    let matched = 0;
    for (const [x, y] of b) {
      if (y < 0.1 || y > 0.9) continue;
      const twin = a.find(([, ya]) => Math.abs(ya - SPEED * dt - y) < 1e-9);
      expect(twin, `y ${y}`).toBeDefined();
      expect(Math.abs(twin![0] - x)).toBeLessThan(1e-9);
      matched++;
    }
    expect(matched).toBeGreaterThan(150);
  });

  it('Rate is the wavelength: half a turn on screen per Hz; the slide\'s speed never changes', () => {
    const crossings = (hz: number) => {
      const pts = leftRun(slideScene(at({ depth: 50 }, free(hz)), slideBine(at({ depth: 50 }, free(hz)), undefined, null, 0.15), 0.62))
        .filter(([, y]) => y >= 0.08 && y <= 0.92);
      let n = 0;
      for (let i = 1; i < pts.length; i++) if (Math.sign(pts[i][0]) !== Math.sign(pts[i - 1][0])) n++;
      return n;
    };
    // The window between the corner words is 0.84 of the plot's height.
    for (const hz of [2, 5, 12]) expect(Math.abs(crossings(hz) - 0.84 * hz)).toBeLessThanOrEqual(1);
    for (const hz of [0.5, 12]) {
      const owner = {};
      const s = at({ depth: 50 }, free(hz));
      let scroll = slideBine(s, owner, 10, 0).scroll;
      for (let k = 1; k <= 15; k++) scroll = slideBine(s, owner, 10 + k / 15, 0).scroll;
      expect(scroll).toBeCloseTo(SPEED, 12);
    }
  });

  it('a new setting joins right at the top edge, once the knob has rested 0.3 s', () => {
    const owner = {};
    slideBine(at({ depth: 20 }), owner, 0, 0);
    const after = at({ depth: 60 });
    expect(slideBine(after, owner, 0.2, 0).segs).toHaveLength(1);
    expect(slideBine(after, owner, 0.4, 0).segs).toHaveLength(1);
    const b = slideBine(after, owner, 0.55, 0);
    expect(b.segs).toHaveLength(2);
    // y = 0.08 + w0 − scroll: the window's top edge (0.92).
    expect(0.08 + b.segs[1].w0 - b.scroll).toBeCloseTo(0.92, 12);
    // Its phase continuous with the bine below.
    const [lo, hi] = b.segs;
    expect(lo.q0 + (hi.w0 - lo.w0) / lo.lam).toBeCloseTo(hi.q0, 12);
  });

  it('the screen keys its bine on the panel\'s owner, so a tempo change (a new context) keeps the bine sliding', () => {
    const owner = {};
    const values = { depth: 40 };
    vibratoScreen(values, { owner, playing: true, context: onBeats('1/8', 120) });
    vibratoScreen(values, { owner, playing: true, context: onBeats('1/8', 90) });
    // Still the 120 BPM bine (a wavelength of ½ at 4 Hz); the 90 BPM one joins at the top once settled.
    const b = slideBine(at(values, onBeats('1/8', 90)), owner, panelTime() + 0.1, 0);
    expect(b.segs[0].lam).toBeCloseTo(0.5, 9);
  });

  it('a still picture drops the stored bine: on play it starts from the setting shown', () => {
    const owner = {};
    slideBine(at({ depth: 0 }), owner, 0, 0);
    slideBine(at({ depth: 60 }), owner, null, 0);
    const b = slideBine(at({ depth: 60 }), owner, 0.1, 0);
    expect(b.segs).toHaveLength(1);
    expect(b.segs[0].cents).toBeCloseTo(60, 6);
  });

  it('a setting that joins while the one below still eases in starts from where the bine is', () => {
    const owner = {};
    slideBine(at({ depth: 0 }), owner, 0, 0);
    slideBine(at({ depth: 60 }), owner, 0.01, 0);
    slideBine(at({ depth: 60 }), owner, 0.35, 0);
    slideBine(at({ depth: 20 }), owner, 0.36, 0);
    const b = slideBine(at({ depth: 20 }), owner, 0.7, 0);
    expect(b.segs).toHaveLength(3);
    const [, mid, top] = b.segs;
    const f = Math.min(1, (top.w0 - mid.w0) / 0.08);
    expect(top.c0).toBeCloseTo(mid.c0 + (mid.cents - mid.c0) * f * f * (3 - 2 * f), 9);
    expect(top.c0).toBeLessThan(60);
  });

  it('each screen keeps its own bine: two Vibratos never share one', () => {
    const a = {};
    const b = {};
    slideBine(at({ depth: 20 }), a, 0, 0);
    slideBine(at({ depth: 20 }), b, 0, 0);
    slideBine(at({ depth: 80 }), a, 0.1, 0);
    expect(slideBine(at({ depth: 80 }), a, 1, 0).segs).toHaveLength(2);
    expect(slideBine(at({ depth: 20 }), b, 1, 0).segs).toHaveLength(1);
  });

  it('labels and readouts: Still at Depth 0 with no bine; cents, latency and "(held)" otherwise', () => {
    const still = vibratoScreen({ depth: 0 }, { context: free(5) });
    expect(still.stateLabel).toBe('Still · 0 ct');
    expect(still.readouts?.[1].value).toBe('In tune · no delay');
    expect((typeof still.scene === 'function' ? still.scene({ half: 0.62, unit: 300 }) : []).some((item) => item.ink === 'accent')).toBe(false);
    const sing = vibratoScreen({ depth: 30 }, { context: free(5) });
    expect(sing.stateLabel).toBe('Sing');
    expect(sing.readouts?.map((r) => r.value)).toEqual(['5.00 Hz · 0.20 s', '±30 ct · 0.59 ms late']);
    expect(vibratoScreen({ depth: 300 }, { context: free(0.5) }).readouts?.[1].value).toBe('±164 ct (held) · 30.0 ms late');
    expect(vibratoScreen({ depth: 30 }, { context: onBeats('1/8') }).readouts?.[0].value).toBe('1/8 · 0.25 s');
    // The LFO off, or at Depth 0: still.
    expect(vibratoScreen({ depth: 30, lfoOn: 'off' }, { context: free(5) }).stateLabel).toBe('Still · 0 ct');
    expect(vibratoScreen({ depth: 30 }, { context: { lfoBank: panelBank({ '1x': { rateIn: 'hz', hz: 5, depth: 0 } }) } }).stateLabel).toBe('Still · 0 ct');
  });

  it('stays within the screen budget at its busiest (Depth 300, 1/32 or free 21 Hz, Spread 50 %): ≤ 120 items', () => {
    for (const s of [at({ depth: 300, spread: 50 }, onBeats('1/32')), at({ depth: 300, spread: 50 }, free(21))]) {
      expect(slideScene(s, slideBine(s, undefined, null, 0.15), 0.62).length).toBeLessThanOrEqual(120);
    }
  });
});
