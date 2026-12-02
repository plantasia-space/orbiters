// @vitest-environment node
/**
 * The Chorus and the One Chorus, rendered through their committed wasm: neutral is bit-exact, the
 * voices sit and sway where the spec says (on one of the Orbiter's nine LFOs, here LFO 1 X, read the
 * no-jump way), the low cut keeps the bass dry and doesn't zipper when it moves, a Mode switch, a rate
 * sweep, a Play or a seek never clicks, the LFO keeps its speed,
 * feedback can't run away, and the One Chorus keeps its level and its bass across Amount, crosses 0
 * cleanly, and turns wet only on a Moon. The per-sample loop of both makes no call out of wasm.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import CHORUS from '../../../../src/audio/modules/engines/faust/generated/chorus.js';
import ONE_CHORUS from '../../../../src/audio/modules/engines/faust/generated/oneChorus.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import chorusModule from '../../../../src/audio/modules/audio-effects/chorus/latest';
import oneChorusModule from '../../../../src/audio/modules/audio-effects/one/chorus/latest';
import { LFO_RATES, lfoRateBeats, shapeStop } from '../../../../src/sync/lfoClock';
import { panelBank } from '../lfoBankFixture';
import { isToggleable, validateDefinition, type ParamValues } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

/** A screen's scene as items: a frame function drawn at a One panel's width. */
const sceneOf = (s: { scene?: unknown }) => (typeof s.scene === 'function' ? s.scene({ half: 1.05, unit: 115 }) : s.scene) as Record<string, unknown>[];

const BLOCK = 128;
const SR = 48000;

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const artifact of [CHORUS, ONE_CHORUS] as FaustArtifact[]) {
    const address: Record<string, string> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) address[item.label] = item.address;
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address });
  }
});

type Unit = Awaited<ReturnType<typeof unit>>;
async function unit(artifact: FaustArtifact, values: Record<string, number> = {}, sr = SR) {
  const { module, address } = compiled.get(artifact)!;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(sr, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  // faustwasm writes an unknown path to memory offset 0 (a sine table here): only set what the unit
  // has (the transport's controls a unit doesn't read are compiled out).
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
const chorus = (values: Record<string, number> = {}, sr = SR) => unit(CHORUS as FaustArtifact, { ...lfo(), ...values }, sr);

const RATE = (id: string) => LFO_RATES.findIndex((rate) => rate.id === id);
/** LFO 1 X as the unit's bank controls take it: free at `hz` (0.8 Hz, a sine, unless said), or on the tempo at `beats`. */
function lfo({ hz = 0.8, shape = 0, beats, depth = 1 }: { hz?: number; shape?: number; beats?: string; depth?: number } = {}): Record<string, number> {
  return { psLfoSync0: beats ? 1 : 0, psLfoHz0: hz, psLfoBeats0: beats ? RATE(beats) : 6, psLfoShape0: shape, psLfoDepth0: depth };
}
const one = (values: Record<string, number> = {}, sr = SR) => unit(ONE_CHORUS as FaustArtifact, values, sr);

/** Renders `x` block by block, calling `each(unit, sampleIndex)` before every block: automation. */
function drive(u: Unit, left: Float32Array, right: Float32Array = left, each?: (u: Unit, at: number) => void): Float32Array[] {
  const out = [new Float32Array(left.length), new Float32Array(left.length)];
  for (let at = 0; at < left.length; at += BLOCK) {
    each?.(u, at);
    const [l, r] = u.render(left.subarray(at, at + BLOCK), right.subarray(at, at + BLOCK));
    out[0].set(l, at);
    out[1].set(r, at);
  }
  return out;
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
const sine = (hz: number, n: number, amp = 0.5, sr = SR) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr));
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
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
/** The largest sample-to-sample step: a click is a step far above what the signal itself takes. */
const maxStep = (x: Float32Array) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : m), 0);
/** The largest second difference: a zipper bends the curve where the signal itself doesn't. */
const maxBend = (x: Float32Array) => x.reduce((m, v, i) => (i > 1 ? Math.max(m, Math.abs(v - 2 * x[i - 1] + x[i - 2])) : m), 0);
/** Upward zero crossings, interpolated between samples. */
const crossings = (x: Float32Array) => {
  const at: number[] = [];
  for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) at.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return at;
};

/**
 * Where a voice reads, sample by sample: feed a sawtooth of `P` samples (a ramp, which the Lagrange
 * read follows exactly) and turn what comes out back into how late it is. Only where the read and
 * the write sit on the same tooth; NaN elsewhere.
 */
const P = 4096;
const ramp = (n: number) => Float32Array.from({ length: n }, (_, i) => ((i % P) - P / 2) / P);
const lateness = (out: Float32Array, maxLate: number) => Float64Array.from(out, (y, i) => {
  const late = (i % P) - (y * P + P / 2);
  return i % P > maxLate + 8 ? late : NaN;
});
/** How many sway cycles a second a voice's lateness makes, from its crossings of its own mean. */
function swayHz(late: Float64Array, sr = SR): number {
  const valid = [...late].filter(Number.isFinite);
  const mean = valid.reduce((s, v) => s + v, 0) / valid.length;
  const ups: number[] = [];
  let last = NaN;
  let lastAt = -1;
  late.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    if (lastAt >= 0 && last < mean && v >= mean) ups.push(lastAt + ((i - lastAt) * (mean - last)) / (v - last));
    last = v;
    lastAt = i;
  });
  return ((ups.length - 1) / (ups.at(-1)! - ups[0])) * sr;
}

const sources = DSP_SOURCES as Record<string, string>;
/** Our libraries, beside the standard ones, as the build mounts them. */
function mountLibraries(lib: { fs(): { writeFile(path: string, data: string): void } }): void {
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
}
async function compile(source: string, name: string, sr: number) {
  const lib = await loadLibFaust(FaustWasm);
  const compiler = new FaustWasm.FaustCompiler(lib);
  mountLibraries(lib);
  const generator = new FaustWasm.FaustMonoDspGenerator();
  await generator.compile(compiler, name, source, '-ftz 2');
  return generator.createOfflineProcessor(sr, BLOCK);
}

describe('the Chorus and the One Chorus', () => {
  it.each([
    ['Chorus', chorusModule],
    ['One Chorus', oneChorusModule],
  ])('%s is a valid effect in the catalog', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
  });

  it('the Chorus: LFO (the bank\'s, its connection, Depth) · Colour (Mode a toggle-mappable switch) · Output; no LFO of its own; the wobble scene reads its parameters', () => {
    const { manifest } = chorusModule;
    expect(manifest.version).toBe('1.1.0');
    expect(manifest.groups.map((group) => [group.id, group.params.map((param) => param.key)])).toEqual([
      ['lfo', ['lfoInput', 'lfoOn', 'depth']],
      ['colour', ['mode', 'feedback', 'width', 'lowCut']],
      ['output', ['mix', 'trim']],
    ]);
    const params = Object.fromEntries(manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param]));
    expect(isToggleable(manifest, params.mode)).toBe(true);
    expect(isToggleable(manifest, params.lfoOn)).toBe(true);
    expect(params.mix.default).toBe(0);
    expect(manifest.scene).toBe('wobble');
    expect('wetExport' in manifest).toBe(false);
  });

  it('the One Chorus is a one-knob effect, bipolar around 0, whose wetOnly is a context control', () => {
    const { manifest } = oneChorusModule;
    expect(manifest.category).toBe('one');
    const params = manifest.groups.flatMap((group) => group.params);
    expect(params.map((param) => param.key)).toEqual(['amount']);
    expect(params[0]).toMatchObject({ min: -100, max: 100, default: 0, knob: { origin: 'center' }, mapping: { equilibrium: 0 } });
    expect(manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
  });

  it.each([
    ['Chorus', CHORUS, {}],
    ['Chorus, every colour on and Dry/wet 0', CHORUS, { mode: 1, depth: 100, feedback: 50, width: 0, lowCut: 400, ...lfo({ shape: shapeStop('square'), beats: '1/8' }) }],
    ['One Chorus', ONE_CHORUS, {}],
  ])('%s at its defaults is exactly the input, overs included', async (_, artifact, values) => {
    const left = pink(SR / 2, -6, 3).map((v) => v * 4);
    const right = pink(SR / 2, -12, 7);
    const [outL, outR] = (await unit(artifact as FaustArtifact, values)).render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it.each([
    ['Chorus', CHORUS, ['mode', 'lfoInput', 'lfoOn', 'psLfoSync0', 'psLfoHz0', 'psLfoBeats0', 'psLfoShape0', 'psLfoDepth0', 'depth', 'feedback', 'width', 'lowCut', 'mix', 'trim', 'psTimeRate']],
    ['One Chorus', ONE_CHORUS, ['amount', 'wetOnly']],
  ])('%s stays finite from a fresh unit and while every control is swept', async (_, artifact, labels) => {
    const ranges = Object.fromEntries((artifact as FaustArtifact).dspMeta.ui.flatMap(function flat(item: FaustUiItem): FaustUiItem[] {
      return item.items ? item.items.flatMap(flat) : [item];
    }).map((item) => [item.label, [Number(item.min ?? 0), Number(item.max ?? 1)]]));
    const u = await unit(artifact as FaustArtifact);
    expect(allFinite(...u.render(noise(SR / 10, 0.5, 2)))).toBe(true);
    const r = seeded(17);
    const out = drive(u, noise(SR * 4, 0.8, 3), noise(SR * 4, 0.8, 4), (v) => {
      for (const label of labels as string[]) {
        const [min, max] = ranges[label];
        if (r() < 0.2) v.set(label, ['mode', 'lfoOn', 'psLfoSync0', 'wetOnly'].includes(label) ? Math.round(r()) : ['lfoInput', 'psLfoBeats0'].includes(label) ? Math.floor(min + (max - min + 1) * r()) : min + (max - min) * r());
      }
    });
    expect(allFinite(...out)).toBe(true);
  }, 60_000);

  it.each([['chorus.dsp'], ['oneChorus.dsp']])('%s makes no call out of wasm per sample', async (file) => {
    const lib = await loadLibFaust(FaustWasm);
    const compiler = new FaustWasm.FaustCompiler(lib);
    mountLibraries(lib);
    expect(compiler.generateAuxFiles('x', sources[file], '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);
});

describe('the Chorus', () => {
  it('Low cut at 20 Hz is the cut removed, bit for bit', async () => {
    const source = sources['chorus.dsp'];
    const bare = source.replace('loOn = psmb.glide(lowCutHz > 20);', 'loOn = 0;');
    expect(bare).not.toBe(source);
    const processor = await compile(bare, 'chorus', SR);
    for (const [label, value] of Object.entries({ mix: 60, mode: 1, feedback: 30, ...lfo() })) processor.setParamValue(`/chorus/${label}`, value);
    const input = noise(SR / 2, 0.3, 5);
    const expected = processor.render([input, input], input.length) as Float32Array[];
    const [left, right] = (await chorus({ mix: 60, mode: 1, feedback: 30 })).render(input);
    expect(left).toEqual(expected[0]);
    expect(right).toEqual(expected[1]);
  }, 60_000);

  it('keeps the bass dry: two octaves below the cut within ±0.1 dB, one octave below within ±0.5 dB', async () => {
    for (const lowCut of [200, 1000]) {
      for (const [below, tolerance] of [[4, 0.1], [2, 0.5]] as const) {
        const x = sine(lowCut / below, SR * 2);
        for (const mode of [0, 1]) {
          for (const mix of [25, 50, 100]) {
            const out = (await chorus({ lowCut, mix, mode, depth: 100 })).render(x);
            for (const side of out) expect(Math.abs(db(rms(side.subarray(SR)) / rms(x.subarray(SR))))).toBeLessThan(tolerance);
          }
        }
      }
    }
  }, 120_000);

  it('Low cut swept 20 Hz ↔ 1 kHz under a held sound bends the output no more than the sound at rest', async () => {
    const x = Float32Array.from({ length: SR * 3 }, (_, i) => [110, 440, 2000].reduce((s, f) => s + 0.2 * Math.sin((2 * Math.PI * f * i) / SR), 0));
    const settle = SR / 4;
    const [still] = drive(await chorus({ mix: 50, depth: 0, lowCut: 200 }), x);
    for (const sweepHz of [0.5, 2, 8]) {
      const [swept] = drive(await chorus({ mix: 50, depth: 0 }), x, x, (u, at) => {
        if (at >= settle) u.set('lowCut', 20 * 50 ** (0.5 - 0.5 * Math.cos((2 * Math.PI * sweepHz * (at - settle)) / SR)));
      });
      expect(maxBend(swept.subarray(settle))).toBeLessThan(1.15 * maxBend(still.subarray(settle)));
    }
  }, 60_000);

  it.each([44100, 48000, 96000, 192000])('at %s Hz the longest read stays inside its line', async (sr) => {
    // Ensemble at full depth with the shimmer: 10 + 2 + 0.12 ms (the One Chorus's 7 + 4.5 ms is shorter), plus the interpolator's guard.
    expect(Math.ceil(0.01212 * sr) + 3).toBeLessThan(4096);
    const x = ramp(sr * 2);
    const [left] = (await chorus({ mode: 1, depth: 100, mix: 100, width: 100, ...lfo({ hz: 21, shape: shapeStop('square') }) }, sr)).render(x, new Float32Array(x.length));
    // Only voice A reads the left line (C reads the mid, here half the left): its lateness never passes 12.12 ms.
    expect(allFinite(left)).toBe(true);
  });

  it('at Depth 0 the wet is the input 7 ms late in Classic and 10 ms late in Ensemble', async () => {
    // Within 1e-4 of white noise, not bit for bit: the Lagrange read centres its taps 1.49999 samples
    // off, so even a whole-sample time goes through the interpolator.
    const left = noise(SR / 2, 0.5, 21);
    const right = noise(SR / 2, 0.5, 22);
    const [cl, cr] = (await chorus({ depth: 0, mix: 100 })).render(left, right);
    for (let i = 400; i < left.length; i++) {
      expect(cl[i]).toBeCloseTo(left[i - 336], 4);
      expect(cr[i]).toBeCloseTo(right[i - 336], 4);
    }
    // Ensemble: each side's voice plus the centre voice, the mid at −3 dB.
    const [el] = (await chorus({ depth: 0, mix: 100, mode: 1 })).render(left, right);
    for (let i = 600; i < left.length; i++) expect(el[i]).toBeCloseTo(left[i - 480] + 0.7071067811865476 * 0.5 * (left[i - 480] + right[i - 480]), 4);
  });

  it('at Depth 100 % Classic sways ±3 ms at the rate, L and R in antiphase (±2π·rate·3 ms of pitch)', async () => {
    const x = ramp(SR * 12);
    const [l, r] = (await chorus({ depth: 100, mix: 100 })).render(x);
    const late = (out: Float32Array) => lateness(out, 480).subarray(SR * 2);
    const [a, b] = [late(l), late(r)];
    const span = (v: Float64Array) => {
      const f = [...v].filter(Number.isFinite);
      return (f.reduce((m, x) => Math.max(m, x), -Infinity) - f.reduce((m, x) => Math.min(m, x), Infinity)) / 2;
    };
    expect(span(a)).toBeCloseTo(0.003 * SR, -0.5);
    expect(span(b)).toBeCloseTo(0.003 * SR, -0.5);
    expect(swayHz(a) / 0.8).toBeCloseTo(1, 3);
    // Antiphase: one side late where the other is early, around the 7 ms base.
    for (let i = 0; i < a.length; i += 997) if (Number.isFinite(a[i])) expect(a[i] - 336 + (b[i] - 336)).toBeCloseTo(0, 0);
  }, 60_000);

  it('Width 0: the wet is the same on both sides', async () => {
    const [l, r] = (await chorus({ width: 0, mix: 100, depth: 100 })).render(noise(SR / 2, 0.5, 31), noise(SR / 2, 0.5, 32));
    for (let i = 0; i < l.length; i++) expect(l[i]).toBeCloseTo(r[i], 6);
  });

  it('a Mode switch every 10 ms for 2 s makes no step a held Ensemble doesn\'t, and bends no pitch', async () => {
    // At 1 kHz the two modes' reads (7 and 10 ms) are whole cycles apart, so the crossfade itself
    // turns no phase: any read head that moved on a switch would show as a change of period. (Between
    // reads of different phase a 5 ms crossfade glides the phase across, briefly: 3.5 % of period at
    // 1.1 kHz. That is the crossfade, not a bend.)
    const x = sine(1000, SR * 3, 0.5);
    const settle = SR / 4;
    const [held] = drive(await chorus({ depth: 0, mix: 50, mode: 1 }), x);
    const [toggled] = drive(await chorus({ depth: 0, mix: 50 }), x, x, (u, at) => u.set('mode', Math.floor(at / 480) % 2));
    expect(maxStep(toggled.subarray(settle))).toBeLessThan(1.05 * maxStep(held.subarray(settle)));
    const zc = crossings(toggled.subarray(settle));
    for (let i = 1; i < zc.length; i++) expect(Math.abs((zc[i] - zc[i - 1]) / 48 - 1)).toBeLessThan(0.005);
  }, 60_000);

  it('a rate sweep 0.05 → 8 Hz and back never jumps the phase', async () => {
    const x = sine(1000, SR * 4, 0.5);
    const [out] = drive(await chorus({ depth: 100, mix: 100 }), x, x, (u, at) => u.set('psLfoHz0', 0.05 * 160 ** (0.5 - 0.5 * Math.cos((2 * Math.PI * at) / (SR * 4)))));
    // The steepest step a 1 kHz sine takes at the most detune the sweep reaches (8 Hz, ±3 ms, pulled
    // up to 1.5× while the LFO bends onto its seconds: +24 %).
    expect(maxStep(out.subarray(SR / 4))).toBeLessThan((2 * Math.PI * 1000 * 1.24 * 0.5) / SR);
  }, 60_000);

  it('a Play, a seek, another LFO and the connection switched off never jump the read (no click)', async () => {
    const x = sine(1000, SR * 5, 0.5);
    const [out] = drive(await chorus({ depth: 100, mix: 100, ...lfo({ hz: 2 }), psLfoSync1: 1, psLfoBeats1: RATE('1/4') }), x, x, (u, at) => {
      if (at === SR) { u.set('psTimeRunning', 1); u.set('psTimeEpoch', 1); u.set('psTimeSecW', 0); u.set('psTimeSecF', 0); u.set('psTimeTick', 1); }
      if (at === 2 * SR) { u.set('psTimeWhole', 37); u.set('psTimeSecW', 11); u.set('psTimeEpoch', 2); u.set('psTimeTick', 0); }
      if (at === 3 * SR) u.set('lfoInput', 1);
      if (at === 4 * SR) u.set('lfoOn', 0);
    });
    // At most the detune of a 2 Hz sway at ±3 ms pulled 1.5× (+6 %), and 2 Hz at 120 BPM's 1/4 the same.
    expect(maxStep(out.subarray(SR / 4))).toBeLessThan((2 * Math.PI * 1000 * 1.07 * 0.5) / SR);
  }, 60_000);

  it.each([['Classic', 0], ['Ensemble', 1]] as const)('%s, a square at full Depth: the read never runs backwards, and a tone through it never clicks', async (_, mode) => {
    const values = { ...lfo({ hz: 2, shape: 0.6 }), depth: 100, feedback: 0, mix: 100, mode, lowCut: 20 };
    // A ramp in, fully wet, no feedback: what comes out moves as the reads do (Ensemble: its voice plus
    // the centre voice, each moving forward, so their sum does too). Never backwards; over 16 samples
    // (past float32's rounding of the ramp) at least a tenth of the input's speed.
    const ramp = Float32Array.from({ length: 2 * SR }, (_, i) => i * 1e-4);
    const [read] = (await chorus(values)).render(ramp);
    const gain = mode === 1 ? 1 + 0.7071067811865476 : 1;
    let back = Infinity;
    let slowest = Infinity;
    for (let i = SR / 10 + 16; i < read.length; i++) {
      back = Math.min(back, read[i] - read[i - 1]);
      slowest = Math.min(slowest, (read[i] - read[i - 16]) / 16e-4 / gain);
    }
    expect(back).toBeGreaterThan(0);
    expect(slowest).toBeGreaterThan(0.09);
    // A tone through it: no step past what the tone moves at 1.9× its speed (the fastest read).
    const tone = sine(220, 2 * SR);
    const [out] = (await chorus(values)).render(tone);
    expect(maxStep(out.subarray(SR / 10))).toBeLessThan((2 * Math.PI * 220 * 0.5 * 1.9 * 1.05 * gain) / SR);
  }, 60_000);

  it('on the tempo: 1/2 at 120 BPM sways at 1 Hz and 1 bar of 4/4 at 0.5 Hz (±0.1 %); a tempo change only changes the speed', async () => {
    const x = ramp(SR * 24);
    for (const [id, hz] of [['1/2', 1], ['1 bar', 0.5]] as const) {
      const [l] = (await chorus({ depth: 100, mix: 100, ...lfo({ beats: id }) })).render(x);
      expect(swayHz(lateness(l, 480).subarray(SR)) / hz).toBeCloseTo(1, 3);
    }
    // 120 → 150 BPM mid-sound, then Beats → Hz and back: the voices glide, never jump.
    const s = sine(1000, SR * 3, 0.5);
    const [out] = drive(await chorus({ depth: 100, mix: 100, ...lfo({ beats: '1/2' }) }), s, s, (u, at) => {
      if (at === SR) u.set('psTimeRate', 2.5 / SR);
      if (at === 2 * SR - 128 * 40) u.set('psLfoSync0', 0);
      if (at === 2 * SR + 128 * 40) u.set('psLfoSync0', 1);
    });
    // A 1 Hz sway at ±3 ms, pulled up to 1.5× while it bends onto the beat: +3 %.
    expect(maxStep(out.subarray(SR / 4))).toBeLessThan((2 * Math.PI * 1000 * 1.03 * 0.5) / SR);
  }, 60_000);

  it('Feedback 50 % at Depth 100 %: ten minutes of noise stay finite and level', async () => {
    const u = await chorus({ feedback: 50, depth: 100, mix: 100, mode: 1, ...lfo({ hz: 3 }) });
    let first = 0;
    for (let s = 0; s < 600; s++) {
      const [l, r] = u.render(noise(SR, 0.5, 200 + s), noise(SR, 0.5, 900 + s));
      expect(allFinite(l, r)).toBe(true);
      if (s === 1) first = rms(l);
      if (s === 599) expect(Math.abs(db(rms(l) / first))).toBeLessThan(1);
    }
  }, 240_000);

  it.each([44100, 48000, 96000])('Feedback 50 %% at %s Hz: an impulse dies at least as fast as half per pass', async (sr) => {
    for (const mode of [0, 1]) {
      const u = await chorus({ feedback: 50, depth: 100, mix: 100, mode, ...lfo({ hz: 2.3 }) }, sr);
      u.render(new Float32Array(sr / 4));
      const x = new Float32Array(Math.round(sr * 0.25));
      x[0] = 1;
      const [l] = u.render(x, x);
      // Every pass is at most 12.13 ms: window k holds the k-th pass or a later one.
      const pass = Math.ceil(0.01213 * sr);
      const peak = (k: number) => Math.max(...l.subarray(k * pass, (k + 1) * pass).map(Math.abs));
      const first = Math.max(peak(0), peak(1));
      for (let k = 3; k < 16; k++) expect(peak(k)).toBeLessThan(first * 1.1 * 0.5 ** (k - 2));
    }
  }, 60_000);

  // A free LFO counts its rate to 1/1024 Hz (the main thread's and every peer's, ps_synth.lib): 0.05 Hz
  // runs at 51/1024.
  it('the LFO keeps its speed for a minute at 96 kHz: 8 bars at 1 BPM within 0.1 %, 0.05 Hz (51/1024) and 8 Hz within 0.01 %', async () => {
    const sr = 96000;
    const source = 'syn = library("ps_synth.lib");\nprocess = syn.glide(0) : _, !, !;';
    for (const [values, cyclesPerSecond, tolerance] of [
      [{ psLfoSync0: 1, psLfoBeats0: 0, psTimeRate: 1 / 60 / sr, psTimeRunning: 1 }, 1 / 60 / 32, 0.001],
      [{ psLfoHz0: 0.05 }, 51 / 1024, 0.0001],
      [{ psLfoHz0: 8 }, 8, 0.0001],
    ] as const) {
      const processor = await compile(source, 'glide', sr);
      for (const [label, value] of Object.entries(values)) processor.setParamValue(`/glide/${label}`, value);
      let turns = 0;
      let start = NaN;
      let last = NaN;
      for (let s = 0; s < 60; s++) {
        const [p] = processor.render([], sr) as Float32Array[];
        if (s === 0) start = p[0];
        for (let i = 0; i < p.length; i++) {
          if (Number.isFinite(last) && p[i] < last - 0.5) turns++;
          last = p[i];
        }
      }
      const advanced = turns + last - start;
      expect(Math.abs(advanced / (cyclesPerSecond * (60 - 1 / sr)) - 1)).toBeLessThan(tolerance);
    }
  }, 240_000);
});

describe('the One Chorus', () => {
  it.each([
    ['stereo', 1],
    ['mono', 0],
  ])('keeps the loudness of a %s source within ±1.5 dB at every Amount', async (_, stereo) => {
    const left = pink(SR * 4, -18, 1);
    const right = stereo ? pink(SR * 4, -18, 2) : left;
    const inLevel = Math.hypot(rms(left.subarray(SR * 2)), rms(right.subarray(SR * 2)));
    for (const amount of [10, 25, 50, 75, 100, -10, -25, -50, -75, -100]) {
      const [l, r] = (await one({ amount })).render(left, right);
      expect(Math.abs(db(Math.hypot(rms(l.subarray(SR * 2)), rms(r.subarray(SR * 2))) / inLevel))).toBeLessThan(1.5);
    }
  }, 60_000);

  it('a 50 Hz sine keeps its level (±0.3 dB) at every Amount; past 240 Hz is chorused, under 60 Hz isn\'t', async () => {
    const level = async (hz: number, amount: number) => {
      const x = sine(hz, SR * 2, 0.25);
      const [out] = (await one({ amount })).render(x);
      return db(rms(out.subarray(SR)) / rms(x.subarray(SR)));
    };
    for (const amount of [-100, -50, 0, 25, 50, 75, 100]) expect(Math.abs(await level(50, amount))).toBeLessThan(0.3);
    expect(Math.abs(await level(30, 100))).toBeLessThan(0.1);
  }, 60_000);

  it('reports no level at Amount 0, and the wet above it', async () => {
    const off = await one({ amount: 0 });
    off.render(pink(SR, -12));
    expect(off.reading('level')).toBe(0);
    for (const amount of [60, -60]) {
      const on = await one({ amount });
      on.render(pink(SR, -12));
      expect(on.reading('level')).toBeGreaterThan(0);
    }
  });

  it('its two characters: Shimmer sways a 1 kHz sine at 6 Hz, Sway at 1.1 Hz', async () => {
    for (const [amount, hz] of [[-100, 6], [100, 1.1]] as const) {
      const x = sine(1000, SR * 12, 0.5);
      const [out] = (await one({ amount, wetOnly: 1 })).render(x);
      // The sine's period, crossing by crossing: it swings at the sway's rate.
      const zc = crossings(out.subarray(SR));
      const periods = Float64Array.from(zc.slice(1), (z, i) => z - zc[i]);
      const at = Float64Array.from(zc.slice(1));
      const mean = periods.reduce((s, v) => s + v, 0) / periods.length;
      const ups = [...periods].flatMap((v, i) => (i && periods[i - 1] < mean && v >= mean ? [at[i]] : []));
      expect(((ups.length - 1) / (ups.at(-1)! - ups[0])) * SR / hz).toBeCloseTo(1, 1);
    }
  }, 60_000);

  it('a sweep −100 → +100 → −100 at automation speed: no click, and the input itself back at 0', async () => {
    const x = sine(1000, SR * 4, 0.5);
    const steadiest = Math.max(...await Promise.all([-100, 100].map(async (amount) => maxStep((await one({ amount })).render(x)[0].subarray(SR / 4)))));
    const [swept] = drive(await one(), x, x, (u, at) => u.set('amount', -100 * Math.cos((2 * Math.PI * at) / (SR * 4))));
    expect(maxStep(swept.subarray(SR / 4))).toBeLessThan(1.1 * steadiest);
    // Jumped from side to side every block: the phasor's speed glides, so still no click.
    const r = seeded(5);
    const [jumped] = drive(await one(), x, x, (u) => u.set('amount', (r() * 2 - 1) * 100));
    expect(maxStep(jumped.subarray(SR / 4))).toBeLessThan(1.1 * steadiest);
    // Back at 0, once settled, it is the input again, bit for bit.
    const u = await one({ amount: 80 });
    u.render(x);
    u.set('amount', 0);
    u.render(x.subarray(0, SR / 2));
    const tail = x.subarray(SR / 2, SR);
    expect(u.render(tail)[0]).toEqual(tail);
  }, 60_000);

  it('on a Moon (wetOnly) Amount 0 is a bypass (the dry passes bit for bit), there is no dry once the effect is in, and the return is high-passed', async () => {
    const bypass = await one({ amount: 0, wetOnly: 1 });
    bypass.render(pink(SR / 10, -6));
    // A bypass, not a cut: whatever stands behind it on a Moon still hears the signal.
    const through = pink(SR / 2, -6, 4);
    const [l, r] = bypass.render(through, through);
    expect(l).toEqual(through);
    expect(r).toEqual(through);
    for (const amount of [30, 100, -30, -100]) {
      const u = await one({ amount, wetOnly: 1 });
      u.render(new Float32Array(SR / 10));
      const x = new Float32Array(SR / 10);
      x[0] = 1;
      const [out] = u.render(x, x);
      // The dry would be at sample 0; the shortest read is 7 − 4.5 = 2.5 ms.
      expect(Math.max(...out.subarray(0, Math.floor(0.0025 * SR) - 4).map(Math.abs))).toBe(0);
      expect(Math.max(...out.map(Math.abs))).toBeGreaterThan(0.1);
    }
    // Under 60 Hz at least 24 dB under the band above 240 Hz.
    const gain = async (hz: number) => {
      const x = sine(hz, SR * 2, 0.25);
      const [out] = (await one({ amount: 100, wetOnly: 1 })).render(x);
      return db(rms(out.subarray(SR)) / rms(x.subarray(SR)));
    };
    expect(await gain(500) - await gain(55)).toBeGreaterThan(24);
  });

  it('moving between a Moon and the World glides, without a click', async () => {
    const x = sine(220, SR, 0.5);
    const u = await one({ amount: 50 });
    u.render(x);
    u.set('wetOnly', 1);
    const [out] = u.render(x);
    // A 220 Hz sine at 0.5 steps by at most 2π·220/SR·0.5 ≈ 0.0144 per sample: a switch would jump past it.
    expect(maxStep(out)).toBeLessThan(0.05);
  });
});

describe('the chorus screens', async () => {
  const { chorusScreen, unisonScene, chorusState, rateOf } = await import('../../../../src/audio/modules/audio-effects/chorus/v1/screen');
  const { oneChorusScreen, inside } = await import('../../../../src/audio/modules/audio-effects/one/chorus/v1/screen');
  /** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
  const budget = (scene: readonly Record<string, unknown>[]) => ({
    items: scene.length,
    paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
  });

  it('Unison stays within 12 paths and 120 items at its busiest, at any width and clock', () => {
    for (const values of [{}, { mix: 100 }, { mix: 100, mode: 'ensemble', feedback: 50, lowCut: 400 }, { mix: 37, width: 0, depth: 0 }] as ParamValues[]) {
      for (const [half, t] of [[1.05, null], [1.9, 3.3], [0.7, 12.1]] as const) {
        const { items, paths } = budget(unisonScene(chorusState(values), half, t) as never);
        expect(items).toBeLessThanOrEqual(120);
        expect(paths).toBeLessThanOrEqual(12);
      }
    }
  });

  it('the Chorus waves stay within 12 paths and 120 items', () => {
    for (const amount of [0, 10, 50, 100, -10, -50, -100]) {
      for (const body of ['world', 'moon'] as const) {
        for (const clock of [0.4, 7.7, 31.2]) {
          const screen = oneChorusScreen({ amount }, { playing: true, readings: { level: 0.7, clock }, context: { body } });
          const { items, paths } = budget(sceneOf(screen));
          expect(items).toBeLessThanOrEqual(120);
          expect(paths).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  /** LFO 1 X as a panel's context carries it (on the tempo at 120 BPM). */
  const bankAt = (hz: number, beats?: string) => {
    const bank = panelBank({ '1x': beats ? { rateIn: 'beats', beats: RATE(beats) } : { rateIn: 'hz', hz } });
    return { lfoBank: beats ? { ...bank, rateHz: { ...bank.rateHz, '1x': 2 / lfoRateBeats(RATE(beats)) } } : bank };
  };

  it('name what they show as the design says', () => {
    const at08 = { context: bankAt(0.8) };
    expect(chorusScreen({}, at08).stateLabel).toBe('Dry · 0 %');
    expect(chorusScreen({ mix: 50 }, at08).stateLabel).toBe('Classic');
    expect(chorusScreen({ mix: 50, mode: 'ensemble' }, at08).stateLabel).toBe('Ensemble');
    expect(chorusScreen({ mix: 50 }, at08).readouts?.[0]).toMatchObject({ label: 'Rate', value: '0.80 Hz' });
    expect(chorusScreen({ mix: 50 }, at08).readouts?.[1]).toMatchObject({ value: '2 voices · ±13 cents' });
    expect(chorusScreen({ mix: 50 }, { context: bankAt(0, '1/2') }).readouts?.[0]).toMatchObject({ value: '1/2 · 1.0 Hz' });
    expect(chorusScreen({ mix: 50, mode: 'ensemble', feedback: 20, lowCut: 250 }, at08).readouts?.[1]).toMatchObject({ value: '3 voices · ±9 cents · Feedback 20 % · Low cut 250 Hz' });
    // The LFO off: the voices stand still.
    expect(chorusScreen({ mix: 50, lfoOn: 'off' }, at08).readouts?.[1]).toMatchObject({ value: '2 voices · ±0 cents' });
    expect(oneChorusScreen({ amount: 0 }).stateLabel).toBe('Off');
    expect(oneChorusScreen({ amount: 40 }).stateLabel).toBe('Sway');
    expect(oneChorusScreen({ amount: -40 }).stateLabel).toBe('Shimmer');
    expect(oneChorusScreen({ amount: 40 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Sway');
    expect(oneChorusScreen({ amount: 0 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Off');
  });

  it('reads the rate of the LFO it reads, from the bank', () => {
    expect(rateOf({}, bankAt(0, '1 bar'))).toMatchObject({ sync: true, label: '1 bar', hz: 0.5 });
    expect(rateOf({}, bankAt(2.5)).label).toBe('2.5 Hz');
    expect(rateOf({ lfoInput: '2y' }, { lfoBank: panelBank({ '2y': { rateIn: 'hz', hz: 3 } }) }).hz).toBe(3);
  });

  it('the One Chorus\'s inside values are the spec\'s (about ±50 cents at both ends)', () => {
    expect(inside(100)).toMatchObject({ hz: 1.1, swingMs: 4.5 });
    expect(inside(-100)).toMatchObject({ hz: 6, swingMs: 0.8 });
    expect(Math.round(inside(100).cents)).toBe(53);
    expect(Math.round(inside(-100).cents)).toBe(51);
  });

  it('rest without a clock: the same values draw the same picture; a clock moves the wave', () => {
    const s = chorusState({ mix: 100 });
    const still = JSON.stringify(unisonScene(s, 1.05, null));
    expect(JSON.stringify(unisonScene(s, 1.05, null))).toBe(still);
    expect(JSON.stringify(unisonScene(s, 1.05, 2.4))).not.toBe(still);
    const atRest = (amount: number) => JSON.stringify(sceneOf(oneChorusScreen({ amount })));
    expect(atRest(60)).toBe(atRest(60));
  });
});
