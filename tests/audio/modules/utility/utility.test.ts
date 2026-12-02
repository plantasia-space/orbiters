// @vitest-environment node
/**
 * The Utility, rendered through its committed wasm: the defaults and every move-and-back are the input
 * bit for bit; Ø, Channel, Width, Mono, the Mid/Side levels and solos, Bass mono (the Stereo widener's
 * shared filter, the same table) and its Audition, Balance, Gain, Mute and DC each do exactly their job;
 * no control jumped in one block clicks; the readings report the output; nothing goes non-finite; no call
 * out of wasm per sample. The panel hides what can't act in each mode, in two-column grids; the monitor
 * controls (Audition, the solos) are never mappable, toggled or stored. The screen is the signal flow,
 * left to right, drawn for play's landscape box.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import UTILITY from '../../../../src/audio/modules/engines/faust/generated/utility.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import utilityModule from '../../../../src/audio/modules/audio-effects/utility/latest';
import { picture, tagsOf, utilityScreen, utilityState, wordOf, balTxt, dbInt, dbTxt } from '../../../../src/audio/modules/audio-effects/utility/v1/screen';
import { isMappable, isToggleable, listParams, switchValues, validateDefinition, whenHolds, type ParamValues, type When } from '../../../../src/audio/modules/schema';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const SOURCE = (DSP_SOURCES as Record<string, string>)['utility.dsp'];
const { manifest } = utilityModule;

type Processor = { setParamValue(path: string, v: number): void; getParamValue(path: string): number; render(i: Float32Array[], n: number): Float32Array[] };
let compiled: { module: WebAssembly.Module; address: Record<string, string> };

const addressesOf = (ui: readonly FaustUiItem[]): Record<string, string> => {
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(ui);
  return address;
};

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const artifact = UTILITY as FaustArtifact;
  compiled = { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address: addressesOf(artifact.dspMeta.ui) };
}, 60_000);

/** An enum's .dsp value: its option's index (MDS §4). */
const OPTION: Record<string, Record<string, number>> = {
  mode: { stereo: 0, ms: 1 },
  channel: { stereo: 0, left: 1, right: 2, swap: 3 },
};
const toDsp = (key: string, value: number | string): number =>
  (typeof value === 'number' ? value : OPTION[key]?.[value] ?? (value === 'on' ? 1 : 0));

async function unit(values: Readonly<Record<string, number | string>> = {}) {
  const processor = (await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module: compiled.module, json: JSON.stringify((UTILITY as FaustArtifact).dspMeta) })) as unknown as Processor;
  const set = (label: string, value: number | string) => {
    if (!compiled.address[label]) throw new Error(`no control ${label}`);
    processor.setParamValue(compiled.address[label], toDsp(label, value));
  };
  for (const [label, value] of Object.entries(values)) set(label, value);
  const u = {
    set,
    reading: (label: string) => processor.getParamValue(compiled.address[label]),
    /** Block by block, applying `events` (sample → values) at the block that holds them. */
    render(left: Float32Array, right: Float32Array = left, events: readonly [number, Record<string, number | string>][] = []) {
      const out = [new Float32Array(left.length), new Float32Array(left.length)];
      for (let i = 0; i < left.length; i += BLOCK) {
        for (const [at, vals] of events) if (at >= i && at < i + BLOCK) for (const [k, v] of Object.entries(vals)) set(k, v);
        const [l, r] = processor.render([left.slice(i, i + BLOCK), right.slice(i, i + BLOCK)], Math.min(BLOCK, left.length - i));
        out[0].set(l.subarray(0, Math.min(BLOCK, left.length - i)), i);
        out[1].set(r.subarray(0, Math.min(BLOCK, left.length - i)), i);
      }
      return out;
    },
  };
  return u;
}

const seeded = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const noise = (n: number, peak = 0.25, seed = 1) => {
  const r = seeded(seed);
  return Float32Array.from({ length: n }, () => (r() * 2 - 1) * peak);
};
const sine = (n: number, hz: number, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const sumSq = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return s;
};
const db = (a: number, b: number) => 10 * Math.log10(a / b);
const bitExact = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const negated = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === -b[i]);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
const steepest = (o: Float32Array[], from: number, to: number) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i++) for (const c of o) m = Math.max(m, Math.abs(c[i] - c[i - 1]));
  return m;
};
/** After settling: the last half second of a one-second render. */
const settled = (x: Float32Array) => x.subarray(SR / 2);
const left = noise(SR, 0.9, 3);
const right = noise(SR, 0.3, 7);

describe('the Utility', () => {
  it('is a valid effect in the catalog: no Output section, a position scene, no context, two readings', () => {
    expect(validateDefinition(utilityModule).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(MODULE_CATALOG.get('ps.utility')?.kind).toBe('effect');
    expect(manifest).toMatchObject({ type: 'Utility', label: null, scene: 'position', version: '1.0.0' });
    expect('context' in manifest).toBe(false);
    expect('wetExport' in manifest).toBe(false);
    expect(utilityModule.readings).toEqual(['image', 'level']);
    expect(utilityModule).toMatchObject({ picture: true });
    expect(SOURCE).toContain('declare version "1.0.0"');
  });

  it('two groups, Utility and Output, each a two-column grid; every knob 64 px; a tooltip on everything', () => {
    // Titles only where there is room.
    expect(manifest.groups.map((group) => [group.caption, group.titleWhenRoom])).toEqual([['Utility', true], ['Output', true]]);
    expect(utilityModule.grow).toBe(true);
    // The titles follow the drawer, not the panel's grow.
    expect(validateDefinition({ ...utilityModule, grow: false }).errors).toEqual([]);
    expect(manifest.groups.map((group) => [group.id, group.modeGrid, group.params.map((param) => param.key)])).toEqual([
      ['utility', 2, ['mode', 'invertL', 'invertR', 'channel', 'mono', 'soloMid', 'soloSide', 'bassOn', 'bassAudition', 'width', 'midLevel', 'sideLevel', 'bassMono']],
      ['output', 2, ['mute', 'dc', 'gain', 'balance']],
    ]);
    for (const { param } of listParams(manifest)) {
      expect(param.description, param.key).toBeTruthy();
      if (param.type === 'float' || param.type === 'int') expect(param.control, param.key).toBeUndefined();
    }
    expect(utilityModule.formats.gain(-60)).toBe('−∞');
    expect(utilityModule.formats.gain(2.5)).toBe('+2.5 dB');
    expect(utilityModule.formats.balance(-20)).toBe('L 20');
    expect(utilityModule.formats.balance(0)).toBe('C');
    expect(utilityModule.formats.sideLevel(12)).toBe('+12 dB');
    expect(utilityModule.formats.bassMono(120)).toBe('120 Hz');
  });

  it('Channel is a menu of four, never toggled; Audition and the solos are monitors: never mapped, toggled or carried by a preset', () => {
    const param = (key: string) => listParams(manifest).find(({ param: p }) => p.key === key)!.param;
    expect(isToggleable(manifest, param('channel'))).toBe(false);
    expect(isToggleable(manifest, param('mono'))).toBe(true);
    for (const key of ['bassAudition', 'soloMid', 'soloSide']) {
      expect(param(key).monitor, key).toBe(true);
      expect(isMappable(param(key)), key).toBe(false);
      expect(isToggleable(manifest, param(key)), key).toBe(false);
      expect(switchValues(manifest, key), key).toBeNull();
      expect(param(key).default, key).toBe('off');
    }
  });

  describe('the panel hides what can\'t act (never greyed)', () => {
    const shown = (values: ParamValues) => {
      const groups = modulePanelProps(utilityModule, values, { skipScreen: true }).groups;
      const list = (g: number) => {
        const modes = groups[g].modes;
        const sets = modes === undefined ? [] : Array.isArray(modes) ? modes : [modes];
        return [...sets.map((set) => set.label), '|', ...groups[g].controls.map((control) => control.label)];
      };
      expect(groups.map((g) => [g.modeGrid, g.titleWhenRoom, g.title])).toEqual([[2, true, 'Utility'], [2, true, 'Output']]);
      return [list(0), list(1)];
    };
    it.each([
      ['Stereo at rest', {}, ['Mode', 'Ø L', 'Ø R', 'Channel', 'Mono', 'Bass mono', '|', 'Width'], ['Mute', 'DC', '|', 'Gain', 'Balance']],
      ['Bass mono on', { bassOn: 'on' }, ['Mode', 'Ø L', 'Ø R', 'Channel', 'Mono', 'Bass mono', 'Audition', '|', 'Width', 'Bass mono'], ['Mute', 'DC', '|', 'Gain', 'Balance']],
      ['Mono on (Width and Bass mono step aside)', { mono: 'on', bassOn: 'on' }, ['Mode', 'Ø L', 'Ø R', 'Channel', 'Mono', '|'], ['Mute', 'DC', '|', 'Gain', 'Balance']],
      ['Channel Left', { channel: 'left', bassOn: 'on' }, ['Mode', 'Ø L', 'Ø R', 'Channel', '|'], ['Mute', 'DC', '|', 'Gain', 'Balance']],
      ['Channel Swap', { channel: 'swap' }, ['Mode', 'Ø L', 'Ø R', 'Channel', 'Mono', 'Bass mono', '|', 'Width'], ['Mute', 'DC', '|', 'Gain', 'Balance']],
      ['Mid/Side', { mode: 'ms' }, ['Mode', 'Solo M', 'Solo S', 'Bass mono', '|', 'Mid', 'Side'], ['Mute', 'DC', '|', 'Gain']],
      // Stereo's Left and Mono kept, unseen, in Mid/Side: Bass mono still shows there.
      ['Mid/Side, Bass mono on, Stereo left at Left with Mono', { mode: 'ms', bassOn: 'on', channel: 'left', mono: 'on' }, ['Mode', 'Solo M', 'Solo S', 'Bass mono', 'Audition', '|', 'Mid', 'Side', 'Bass mono'], ['Mute', 'DC', '|', 'Gain']],
    ])('%s', (_, values, utility, output) => {
      const [u, o] = shown(values as ParamValues);
      expect(u.map((label) => label.split(' · ')[0])).toEqual(utility);
      expect(o.map((label) => label.split(' · ')[0])).toEqual(output);
    });

    it('a list of conditions shows a control while any one holds', () => {
      const when: When = [{ mode: ['ms'] }, { mode: ['stereo'], mono: ['off'] }];
      expect(whenHolds(when, { mode: 'ms', mono: 'on' })).toBe(true);
      expect(whenHolds(when, { mode: 'stereo', mono: 'off' })).toBe(true);
      expect(whenHolds(when, { mode: 'stereo', mono: 'on' })).toBe(false);
      expect(whenHolds(undefined, {})).toBe(true);
    });
  });

  it('makes no call out of wasm per sample', async () => {
    const lib = await loadLibFaust(FaustWasm);
    for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
    const compiler = new FaustWasm.FaustCompiler(lib);
    expect(compiler.generateAuxFiles('x', SOURCE, '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('neutral', () => {
    it('the defaults are the input, bit for bit', async () => {
      const [l, r] = (await unit()).render(left, right);
      expect(bitExact(l, left) && bitExact(r, right)).toBe(true);
    });

    it.each([
      ['Width 180', { width: 180 }, { width: 100 }],
      ['Width 0', { width: 0 }, { width: 100 }],
      ['Mono', { mono: 'on' }, { mono: 'off' }],
      ['Ø L and Ø R', { invertL: 'on', invertR: 'on' }, { invertL: 'off', invertR: 'off' }],
      ['Channel Swap', { channel: 'swap' }, { channel: 'stereo' }],
      ['Channel Left', { channel: 'left' }, { channel: 'stereo' }],
      ['Bass mono 300 Hz with Audition', { bassOn: 'on', bassMono: 300, bassAudition: 'on' }, { bassOn: 'off', bassAudition: 'off' }],
      ['Mid/Side, Mid −12 dB, Solo S', { mode: 'ms', midLevel: -12, soloSide: 'on' }, { mode: 'stereo', midLevel: 0, soloSide: 'off' }],
      ['Balance R 30', { balance: 30 }, { balance: 0 }],
      ['Gain −6 dB', { gain: -6 }, { gain: 0 }],
      ['Gain −∞', { gain: -60 }, { gain: 0 }],
      ['Mute', { mute: 'on' }, { mute: 'off' }],
      ['DC', { dc: 'on' }, { dc: 'off' }],
    ])('%s and back: the input again, bit for bit, once settled', async (_, there, back) => {
      const u = await unit();
      u.render(left, right);
      for (const [k, v] of Object.entries(there)) u.set(k, v);
      u.render(left, right);
      for (const [k, v] of Object.entries(back)) u.set(k, v);
      u.render(left, right);
      const [l, r] = u.render(left, right);
      expect(bitExact(l, left)).toBe(true);
      expect(bitExact(r, right)).toBe(true);
    });
  });

  describe('Stereo', () => {
    it('Ø L alone on a mono input: L = −R bit for bit, the mono sum 0; both: the whole sound flipped', async () => {
      const [l, r] = (await unit({ invertL: 'on' })).render(left);
      expect(negated(settled(l), settled(r))).toBe(true);
      expect(settled(l).every((v, i) => v + settled(r)[i] === 0)).toBe(true);
      const [a, b] = (await unit({ invertL: 'on', invertR: 'on' })).render(left, right);
      expect(negated(settled(a), settled(left)) && negated(settled(b), settled(right))).toBe(true);
    });

    it('Channel: Left in both speakers, Right in both, Swap exchanged, bit for bit', async () => {
      const [lL, rL] = (await unit({ channel: 'left' })).render(left, right);
      expect(bitExact(settled(lL), settled(left)) && bitExact(settled(rL), settled(left))).toBe(true);
      const [lR, rR] = (await unit({ channel: 'right' })).render(left, right);
      expect(bitExact(settled(lR), settled(right)) && bitExact(settled(rR), settled(right))).toBe(true);
      const [lS, rS] = (await unit({ channel: 'swap' })).render(left, right);
      expect(bitExact(settled(lS), settled(right)) && bitExact(settled(rS), settled(left))).toBe(true);
      // After the polarity: Left with Ø L is the flipped left in both.
      const [lF, rF] = (await unit({ channel: 'left', invertL: 'on' })).render(left, right);
      expect(negated(settled(lF), settled(left)) && negated(settled(rF), settled(left))).toBe(true);
    });

    it('Width 0 is mono (L = R bit for bit); 200 % on two unrelated sides is +3.98 dB (no level hold); a mono input never moves', async () => {
      const [l0, r0] = (await unit({ width: 0 })).render(left, right);
      expect(bitExact(l0, r0)).toBe(true);
      const a = noise(SR * 2, 0.25, 11), b = noise(SR * 2, 0.25, 13);
      const [l, r] = (await unit({ width: 200 })).render(a, b);
      expect(Math.abs(db(sumSq(l, SR) + sumSq(r, SR), sumSq(a, SR) + sumSq(b, SR)) - 3.98)).toBeLessThan(0.05);
      const [m1, m2] = (await unit({ width: 200 })).render(left);
      expect(bitExact(settled(m1), settled(left)) && bitExact(settled(m2), settled(left))).toBe(true);
    });

    it('Mono: L = R = the mid, bit for bit', async () => {
      const [l, r] = (await unit({ mono: 'on' })).render(left, right);
      expect(bitExact(settled(l), settled(r))).toBe(true);
      expect(Math.abs(settled(l)[100] - (settled(left)[100] + settled(right)[100]) / 2)).toBeLessThan(1e-6);
    });

    it('Balance: +50 silences the left and leaves the right bit for bit; ±25 takes the far side down 6.02 dB', async () => {
      const [l, r] = (await unit({ balance: 50 })).render(left, right);
      expect(settled(l).every((v) => v === 0)).toBe(true);
      expect(bitExact(settled(r), settled(right))).toBe(true);
      const [a, b] = (await unit({ balance: -25 })).render(left, right);
      expect(bitExact(settled(a), settled(left))).toBe(true);
      expect(Math.abs(db(sumSq(settled(b)), sumSq(settled(right))) + 6.02)).toBeLessThan(0.01);
    });
  });

  describe('Mid/Side', () => {
    it('Mid and Side levels: Side −∞ is mono, Mid −∞ the side alone, +6 dB doubles the mid', async () => {
      const [l, r] = (await unit({ mode: 'ms', sideLevel: -60 })).render(left, right);
      expect(bitExact(settled(l), settled(r))).toBe(true);
      const [a, b] = (await unit({ mode: 'ms', midLevel: -60 })).render(left, right);
      expect(negated(settled(a), settled(b))).toBe(true);
      const mono = noise(SR, 0.25, 5);
      const [c] = (await unit({ mode: 'ms', midLevel: 6 })).render(mono);
      expect(Math.abs(db(sumSq(settled(c)), sumSq(settled(mono))) - 6)).toBeLessThan(0.05);
    });

    it('Solo M is the mid in both speakers, Solo S the side (L = −R); both on, the whole sound', async () => {
      const [l, r] = (await unit({ mode: 'ms', soloMid: 'on' })).render(left, right);
      expect(bitExact(settled(l), settled(r))).toBe(true);
      const [a, b] = (await unit({ mode: 'ms', soloSide: 'on' })).render(left, right);
      expect(negated(settled(a), settled(b))).toBe(true);
      const [c, d] = (await unit({ mode: 'ms', soloMid: 'on', soloSide: 'on' })).render(left, right);
      expect(Math.abs(db(sumSq(settled(c)) + sumSq(settled(d)), sumSq(settled(left)) + sumSq(settled(right))))).toBeLessThan(0.01);
    });

    it('Ø, Channel, Mono, Width and Balance are Stereo\'s: in Mid/Side at 0 dB they leave the sound as it is', async () => {
      const values = { mode: 'ms', invertL: 'on', channel: 'left', mono: 'on', width: 0, balance: 50 };
      const [l, r] = (await unit(values)).render(left, right);
      expect(Math.abs(db(sumSq(settled(l)), sumSq(settled(left))))).toBeLessThan(0.01);
      expect(Math.abs(db(sumSq(settled(r)), sumSq(settled(right))))).toBeLessThan(0.01);
    });
  });

  describe('Bass mono and Audition', () => {
    const N = SR * 2;
    const z = new Float32Array(N);
    const sideDb = (out: Float32Array[], x: Float32Array, hz: number) => {
      let a = 0, b = 0, c = 0;
      for (let i = SR; i < N; i++) {
        const ph = (2 * Math.PI * hz * i) / SR;
        const s = (out[0][i] - out[1][i]) / 2;
        a += s * Math.sin(ph); b += s * Math.cos(ph); c += (x[i] / 2) * Math.sin(ph);
      }
      return 20 * Math.log10(Math.hypot(a, b) / Math.abs(c));
    };

    it('the Stereo widener\'s table (one shared filter), in both modes', async () => {
      const table: Record<number, number[]> = {
        80: [-34.2, -12.4, -1.6, -0.1, 0.0, 0.0],
        120: [-48.2, -24.6, -6.0, -0.5, 0.0, 0.0],
        200: [-65.9, -41.9, -18.8, -3.4, -0.3, 0.0],
      };
      for (const mode of ['stereo', 'ms']) {
        for (const [cut, row] of Object.entries(table)) {
          for (const [j, hz] of [30, 60, 120, 240, 480, 1000].entries()) {
            const x = sine(N, hz);
            const out = (await unit({ mode, bassOn: 'on', bassMono: Number(cut) })).render(x, z);
            expect(Math.abs(sideDb(out, x, hz) - row[j]), `${mode} ${cut} Hz cut at ${hz} Hz`).toBeLessThan(0.5);
          }
        }
      }
    });

    it('a hard-left part two and four times the cut stays left', async () => {
      for (const hz of [500, 1000]) {
        const [l, r] = (await unit({ bassOn: 'on', bassMono: 250 })).render(sine(N, hz), z);
        expect(db(sumSq(r, SR), sumSq(l, SR)), `${hz} Hz`).toBeLessThan(hz === 500 ? -20 : -30);
      }
    });

    it('Audition: L = R, the crossover\'s low band of the mid (lows through, highs gone), at the output\'s level', async () => {
      const lo = sine(N, 30), hi = sine(N, 1000);
      const x = lo.map((v, i) => v + hi[i]);
      const [l, r] = (await unit({ bassOn: 'on', bassMono: 120, bassAudition: 'on', gain: -6 })).render(x, z);
      expect(bitExact(settled(l), settled(r))).toBe(true);
      // The mid is half the left: the 30 Hz part at −6 dB, then Gain's −6.
      expect(Math.abs(db(sumSq(l, SR), sumSq(lo, SR)) + 12)).toBeLessThan(0.3);
      // Off with Bass mono: Audition does nothing on its own.
      const [a, b] = (await unit({ bassAudition: 'on' })).render(left, right);
      expect(bitExact(a, left) && bitExact(b, right)).toBe(true);
    });
  });

  describe('Gain, Mute, DC', () => {
    it('Gain −6 dB is × 0.501; −∞ is exactly 0', async () => {
      const [l] = (await unit({ gain: -6 })).render(left, right);
      expect(Math.abs(settled(l)[200] / settled(left)[200] - 0.501)).toBeLessThan(0.001);
      const [a, b] = (await unit({ gain: -60 })).render(left, right);
      expect(settled(a).every((v) => v === 0) && settled(b).every((v) => v === 0)).toBe(true);
    });

    it('Mute: a 5 ms glide (−60 dB by 35 ms), then exactly 0; the input again, bit for bit, once it snaps back', async () => {
      const u = await unit();
      const out = u.render(left, right, [[SR / 4, { mute: 'on' }], [SR / 2, { mute: 'off' }]]);
      const settle = (40 * SR) / 1000 + BLOCK;
      // Up to the block where Mute goes off again.
      expect(out[0].subarray(SR / 4 + settle, SR / 2 - BLOCK).every((v) => v === 0)).toBe(true);
      // Half way down after about 3.5 ms (the glide's time constant is 5 ms).
      const at = SR / 4 + BLOCK + (5 * SR) / 1000;
      expect(Math.abs(out[0][at] / left[at])).toBeLessThan(0.45);
      expect(bitExact(out[0].subarray(SR / 2 + settle), left.subarray(SR / 2 + settle))).toBe(true);
    });

    it('DC: a 0.5 offset under a 1 kHz sine is under −60 dB within 0.25 s; a 20 Hz sine loses 0.26 dB', async () => {
      const x = sine(SR, 1000, 0.25).map((v) => v + 0.5);
      const [l] = (await unit({ dc: 'on' })).render(x);
      let mean = 0;
      for (let i = SR / 4; i < SR / 4 + 48; i++) mean += l[i] / 48;
      expect(Math.abs(mean)).toBeLessThan(0.0005);
      const s = sine(SR * 2, 20);
      const [m] = (await unit({ dc: 'on' })).render(s);
      expect(Math.abs(db(sumSq(m, SR), sumSq(s, SR)) + 0.26)).toBeLessThan(0.3);
    });
  });

  it('no control jumped in one block clicks: within 1.1× the steady steepness', async () => {
    const N = SR * 4;
    const x = sine(N, 300);
    const z = new Float32Array(N);
    const jumps: [string, Record<string, number | string>, Record<string, number | string>][] = [
      ['Mode Stereo → Mid/Side', {}, { mode: 'ms' }],
      ['Mode Mid/Side → Stereo', { mode: 'ms' }, { mode: 'stereo' }],
      ['Ø L on', {}, { invertL: 'on' }],
      ['Ø R off', { invertR: 'on' }, { invertR: 'off' }],
      ['Channel Stereo → Right', {}, { channel: 'right' }],
      ['Channel Left → Swap', { channel: 'left' }, { channel: 'swap' }],
      ['Mono on', {}, { mono: 'on' }],
      ['Mono off', { mono: 'on' }, { mono: 'off' }],
      ['Width 100 → 0', {}, { width: 0 }],
      ['Width 0 → 200', { width: 0 }, { width: 200 }],
      ['Width 200 → 100', { width: 200 }, { width: 100 }],
      ['Bass mono on at 500', { bassMono: 500 }, { bassOn: 'on' }],
      ['Bass mono off', { bassOn: 'on', bassMono: 500 }, { bassOn: 'off' }],
      ['Audition on', { bassOn: 'on', bassMono: 500 }, { bassAudition: 'on' }],
      ['Mid −60 → +6', { mode: 'ms', midLevel: -60 }, { midLevel: 6 }],
      ['Side 12 → −60', { mode: 'ms', sideLevel: 12 }, { sideLevel: -60 }],
      ['Solo M on', { mode: 'ms' }, { soloMid: 'on' }],
      ['Solo S on', { mode: 'ms' }, { soloSide: 'on' }],
      ['Balance −50 → +50', { balance: -50 }, { balance: 50 }],
      ['Gain −60 → +24', { gain: -60 }, { gain: 24 }],
      ['Mute on', {}, { mute: 'on' }],
      ['DC on', {}, { dc: 'on' }],
    ];
    for (const [name, a, b] of jumps) {
      const out = (await unit(a)).render(x, z, [[2 * SR + 37, b]]);
      const steady = Math.max(steepest(out, SR, 2 * SR - BLOCK), steepest(out, 3 * SR, N));
      const ratio = steepest(out, 2 * SR - BLOCK, 3 * SR) / steady;
      expect(ratio, name).toBeLessThanOrEqual(1.1);
    }
  });

  it('reads the output: a hard-left sine has as much side as mid, and only a left level', async () => {
    const u = await unit();
    const x = sine(SR / 2, 300);
    u.render(x, new Float32Array(x.length));
    const image = u.reading('image'), level = u.reading('level');
    expect(Math.floor(image / 32)).toBe(image % 32);
    expect(Math.floor(image / 32)).toBe(5);
    // The 0.5 peak, in twentieths (the 10 ms follower lands just under it).
    expect(Math.floor(level / 32)).toBeGreaterThanOrEqual(9);
    expect(level % 32).toBe(0);
    const m = await unit({ mute: 'on' });
    m.render(x);
    expect(m.reading('level')).toBe(0);
  });

  it('never goes non-finite and flushes to 0 after sound; every control at random', async () => {
    const cases: Record<string, number | string>[] = [{}, { width: 200, bassOn: 'on', bassMono: 500, dc: 'on' }, { mode: 'ms', sideLevel: 12, bassOn: 'on', bassAudition: 'on', bassMono: 50 }];
    for (const values of cases) {
      const u = await unit(values);
      const out = u.render(noise(SR / 10, 0.5, 2), noise(SR / 10, 0.5, 4));
      expect(allFinite(...out) && noDenormal(...out), JSON.stringify(values)).toBe(true);
      const tail = u.render(new Float32Array(SR * 4));
      expect(allFinite(...tail)).toBe(true);
      // Under −600 dB after three seconds (DC's 5 Hz pole is the slowest). A low cut's crossover can sit
      // there on float rounding (about 1e-37 at 50 Hz: normal numbers, no denormal cost); without Bass
      // mono the output is 0 again.
      expect(tail.every((x) => x.subarray(3 * SR).every((v) => Math.abs(v) < 1e-30)), JSON.stringify(values)).toBe(true);
      if (values.bassOn !== 'on') expect(tail.every((x) => x.subarray(3 * SR).every((v) => v === 0)), JSON.stringify(values)).toBe(true);
    }
    const u = await unit();
    const r = seeded(21);
    const l = noise(SR * 2, 0.5, 6), rr = noise(SR * 2, 0.5, 8);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    for (let start = 0; start < l.length; start += BLOCK) {
      u.set('mode', pick(['stereo', 'ms'])); u.set('channel', pick(['stereo', 'left', 'right', 'swap']));
      for (const k of ['invertL', 'invertR', 'mono', 'bassOn', 'bassAudition', 'soloMid', 'soloSide', 'mute', 'dc']) u.set(k, pick(['off', 'on']));
      u.set('width', r() * 200); u.set('bassMono', 50 + r() * 450); u.set('midLevel', -60 + r() * 66); u.set('sideLevel', -60 + r() * 72);
      u.set('balance', -50 + r() * 100); u.set('gain', -60 + r() * 84);
      expect(allFinite(...u.render(l.subarray(start, start + BLOCK), rr.subarray(start, start + BLOCK)))).toBe(true);
    }
  });

  describe('the screen', () => {
    it('the bypass: Stereo · As is, the readouts, a still diagram', () => {
      const screen = utilityScreen({});
      expect(screen).toMatchObject({ label: 'Stereo', state: 'neutral', stateLabel: 'As is' });
      expect(screen.readouts?.map((r) => r.value)).toEqual(['0.0 dB', 'in phase +0.50']);
      expect(typeof screen.art).toBe('function');
      expect(utilityScreen({}, { bypassed: true })).toMatchObject({ state: 'bypassed', stateLabel: 'Bypassed' });
    });

    it('the state words', () => {
      const word = (values: ParamValues) => wordOf(utilityState(values));
      expect(word({ mute: 'on' })).toBe('Muted');
      expect(word({ gain: -60 })).toBe('Silent');
      expect(word({ bassOn: 'on', bassAudition: 'on' })).toBe('Audition · Bass mono\'s lows');
      expect(word({ mode: 'ms', soloMid: 'on' })).toBe('Mid only');
      expect(word({ mode: 'ms', soloSide: 'on' })).toBe('Side only');
      expect(word({ mode: 'ms' })).toBe('Mid / Side');
      expect(word({ channel: 'left' })).toBe('Left only');
      expect(word({ channel: 'swap' })).toBe('Swapped');
      expect(word({ mono: 'on' })).toBe('Mono');
      expect(word({ invertL: 'on' })).toBe('Out of phase');
      expect(word({ width: 150 })).toBe('Wide');
      expect(word({ width: 50 })).toBe('Narrow');
      expect(word({ gain: 3 })).toBe('Adjusted');
      expect([dbTxt(-6), dbInt(12), balTxt(20)]).toEqual(['−6.0 dB', '+12 dB', 'R 20']);
    });

    it('while a signal plays, the correlation and the Out bars come from the readings', () => {
      const s = utilityState({}, { image: 10 * 32 + 10, level: 20 * 32 + 0 });
      expect(s.corr).toBe(0);
      expect([s.lL, s.lR]).toEqual([1, 0]);
      expect(utilityScreen({ invertL: 'on' }, { playing: true, readings: { image: 2 * 32 + 10, level: 10 * 32 + 10 } }).readouts?.[1].value).toMatch(/^out of phase −0\.92$/);
    });

    it('the landscape box (half 0.7 to 1.9, plot 84 to 300 px): the figure fills the height, nothing past the plot, every name clear of the next, in every state', () => {
      const states: ParamValues[] = [{}, { mode: 'ms', bassOn: 'on', bassAudition: 'on', midLevel: -60, sideLevel: 12 }, { channel: 'swap', width: 200, balance: -50, gain: 24, mute: 'on', dc: 'on', bassOn: 'on' }];
      for (const half of [1.05, 1.33, 1.9]) {
        for (const values of states) {
          const { scene, tags } = picture(utilityState(values), half);
          const ys = scene.flatMap((item) => item.rect ? [item.rect[1], item.rect[3]] : (item.pts ?? []).map((p) => p[1]));
          const xs = scene.flatMap((item) => item.rect ? [item.rect[0], item.rect[2]] : (item.pts ?? []).map((p) => p[0]));
          // The figure's drawn height: about three quarters of the plot, between the corner words.
          expect(Math.min(...ys), `${half}`).toBeGreaterThanOrEqual(0.08);
          expect(Math.max(...ys) - Math.min(...ys), `${half}`).toBeGreaterThanOrEqual(0.45);
          expect(Math.max(...tags.map((g) => g.y)), `${half}`).toBeLessThanOrEqual(0.92);
          expect(Math.min(...xs), `${half}`).toBeGreaterThanOrEqual(-half);
          expect(Math.max(...xs), `${half}`).toBeLessThanOrEqual(half);
          // Looks stay few: items of one look share a path.
          expect(new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size, `${half}`).toBeLessThanOrEqual(10);
          // The column names (the top row): a char is 4.6 px at most; the columns share the width, and
          // the narrowest drawer's plot (Compact) is about 300 px wide.
          const names = tags.filter((g) => g.y > 0.8).sort((x, y) => x.x - y.x);
          const unit = 290 / (2 * half);
          for (let i = 1; i < names.length; i++) {
            expect((names[i].x - names[i - 1].x) * unit, `${half}`).toBeGreaterThanOrEqual(((names[i].t.length + names[i - 1].t.length) / 2) * 4.6);
          }
          for (const g of tagsOf(tags, half, 95)) expect([g.x, g.y].every((v) => v >= 0 && v <= 1)).toBe(true);
        }
      }
    });

    it('each switch’s whole block is its target, the names press or drag too, the amounts drag', () => {
      const half = 1.4;
      const inside = (r: readonly number[], p: readonly number[]) => p[0] >= r[0] && p[0] <= r[2] && p[1] >= r[1] && p[1] <= r[3];
      const { scene, hits, drags, tags } = picture(utilityState({}), half);
      const names = tags.filter((g) => g.y > 0.8);
      // Every block drawn wholly inside a target (a tap or a drag), and every name but Out's in one.
      const targets = [...hits.map((h) => h.rect), ...drags.map((d) => d.rect)];
      const blocks = scene.filter((item) => item.rect && item.ink !== 'none');
      const outX = names.find((g) => g.t === 'Out')!.x;
      for (const b of blocks.filter((item) => Math.abs(item.rect![0] - outX) > 0.1)) {
        expect(targets.some((r) => inside(r, [b.rect![0], b.rect![1]]) && inside(r, [b.rect![2], b.rect![3]])), JSON.stringify(b.rect)).toBe(true);
      }
      for (const g of names.filter((n) => n.t !== 'Out')) expect(targets.some((r) => inside(r, [g.x, g.y])), g.t).toBe(true);
      expect(drags.map((d) => d.key)).toEqual(['width', 'balance', 'gain']);
      expect(drags[0].tap?.sets).toEqual([['mono', 'on']]);
      expect(picture(utilityState({ invertR: 'on' }), half).hits.find((h) => h.label === 'Ø off')?.sets).toEqual([['invertL', 'off'], ['invertR', 'off']]);
      expect(picture(utilityState({ mode: 'ms' }), half).drags.map((d) => d.key)).toEqual(['midLevel', 'sideLevel', 'gain']);
      // On the screen: the taps with their boxes, the amounts as sliders with no handle of their own.
      const commits: Array<[string, unknown]> = [];
      const screen = utilityScreen({}, { onParamCommit: (k, v) => commits.push([k, v]) });
      const frame = { half, unit: 100 };
      const taps = typeof screen.taps === 'function' ? screen.taps(frame) : screen.taps ?? [];
      expect(taps.every((t) => t.rect)).toBe(true);
      const sliders = typeof screen.sliders === 'function' ? screen.sliders(frame) : screen.sliders ?? [];
      expect(sliders.map((x) => [x.id, !!x.area])).toEqual([['width', true], ['balance', true], ['gain', true]]);
      sliders[0].onTap?.();
      sliders[2].onCommit?.(1);
      expect(commits).toEqual([['mono', 'on'], ['gain', 24]]);
    });

    it('a name that flips two switches writes them in one commit; Width driven by an axis keeps Mono pressable', () => {
      const frame = { half: 1.4, unit: 100 };
      const batches: Array<Record<string, unknown>> = [];
      const screen = utilityScreen({ invertR: 'on' }, { onParamCommit: () => {}, onParamsCommit: (v) => batches.push(v) });
      const taps = typeof screen.taps === 'function' ? screen.taps(frame) : [];
      taps.find((t) => t.label === 'Ø off')!.onTap();
      expect(batches).toEqual([{ invertL: 'off', invertR: 'off' }]);
      const commits: Array<[string, unknown]> = [];
      const driven = utilityScreen({}, { onParamCommit: (k, v) => commits.push([k, v]), mappings: { width: { axis: 'x' } } });
      expect((typeof driven.sliders === 'function' ? driven.sliders(frame) : []).map((x) => x.id)).toEqual(['balance', 'gain']);
      (typeof driven.taps === 'function' ? driven.taps(frame) : []).find((t) => t.label === 'Mono on')!.onTap();
      expect(commits).toEqual([['mono', 'on']]);
      // A switch an axis toggle holds is the toggle's: no tap writes it, Width still drags.
      const held = utilityScreen({}, { onParamCommit: () => {}, switches: { mono: 'x' } });
      expect((typeof held.taps === 'function' ? held.taps(frame) : []).some((t) => t.label === 'Mono on')).toBe(false);
      expect((typeof held.sliders === 'function' ? held.sliders(frame) : []).find((x) => x.id === 'width')?.onTap).toBeUndefined();
    });

    it('the screen carries both the shapes (scene) and the words (art), in step with the plot', () => {
      const screen = utilityScreen({ width: 150 });
      const frame = { half: 1.2, unit: 94 };
      expect(typeof screen.scene).toBe('function');
      const art = typeof screen.art === 'function' ? screen.art({ width: 2 * 1.2 * 94, height: 100 }) : screen.art;
      expect(art?.tags?.map((g) => g.t)).toContain('Width');
      expect((screen.scene as (f: typeof frame) => unknown[])(frame).length).toBeGreaterThan(10);
    });
  });
});
