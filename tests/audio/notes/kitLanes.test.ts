// @vitest-environment node
/**
 * A kit's pads in the note layer (instruments standard §3.8), heard through a test kit compiled here:
 * each lane a sine whose level is a pad value (`level<lane>`, tagged `ps_notes:lane`). The note layer
 * writes the struck pad's level into the lane, and a pad changed while it rings reaches it at once.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import {
  KIT_HITS_MESSAGE_TYPE, NOTE_MESSAGE_TYPE, padLaneAddresses, tunedLanes, type KitHitsMessage, type NoteOp,
} from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import type { KitPad } from '../../../src/audio/modules/schema';
import { BLOCK, createOfflineWorklet, type OfflineWorklet } from './offlineWorklet';

const SR = 48000;
let testKit: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  // A strike holds its level for a while (no envelope: the gate is a one-frame trigger), then the
  // velocity's fade, so a choke or a steal is heard as the level falling to 0.
  await generator.compile(new fw.FaustCompiler(libFaust), 'testKit', `import("stdfaust.lib"); nt = library("ps_notes.lib");
voice(i, g, k, v) = attach(os.osc(440) * (nt.velocity(100, v) : si.smooth(ba.tau2pole(0.001))) * level, g + k)
with { level = hslider("level%i[ps_notes:lane]", 0, 0, 1, 0.001); };
play(n) = par(i, n, voice(i)) :> _;
process = nt.entry(2) : play(2);`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  testKit = {
    processorName: factory.shaKey, dspName: 'testKit', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const pad = (key: number, level: number, choke = 0): KitPad => ({ key, lanes: { level }, busy: 1, choke });
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const strike = (worklet: OfflineWorklet, key: number, frame: number) => note(worklet, {
  op: 'on', id: `${key}@${frame}`, pitch: key, velocity: 1, time: frame / SR, source: 'keys', dimension: 'I',
});
const peak = (samples: Float32Array, from: number, to: number) => samples.subarray(from, to).reduce((m, s) => Math.max(m, Math.abs(s)), 0);

function kit(pads: KitPad[]): OfflineWorklet {
  const worklet = createOfflineWorklet(testKit, { sampleRate: SR });
  note(worklet, { op: 'kit', pads });
  return worklet;
}

describe('a kit in the note layer', () => {
  it('finds the pad controls of each lane, apart from the entry\'s', () => {
    const lanes = padLaneAddresses(testKit.dspMeta.ui);
    expect(lanes).toEqual([{ level: '/testKit/level0' }, { level: '/testKit/level1' }]);
    // They are the layer's, not AudioParams.
    const names = (createOfflineWorklet(testKit, { sampleRate: SR }).processor.constructor as unknown as { parameterDescriptors: Array<{ name: string }> })
      .parameterDescriptors.map((d) => d.name);
    expect(names.some((name) => /level\d$/.test(name))).toBe(false);
  });

  it('writes the struck pad\'s values into its lane on the strike\'s frame', () => {
    const worklet = kit([pad(36, 1), pad(38, 0.25)]);
    strike(worklet, 36, 0);
    strike(worklet, 38, 4 * BLOCK);
    const out = worklet.render(16 * BLOCK)[0];
    expect(peak(out, 0, 4 * BLOCK)).toBeCloseTo(1, 1);
    // Two lanes now: the kick's 1 and the snare's 0.25.
    expect(peak(out, 8 * BLOCK, 16 * BLOCK)).toBeCloseTo(1.25, 1);
  });

  it('plays nothing for a key that is no pad', () => {
    const worklet = kit([pad(36, 1)]);
    strike(worklet, 60, 0);
    expect(peak(worklet.render(8 * BLOCK)[0], 0, 8 * BLOCK)).toBe(0);
  });

  it('writes a pad changed while it rings to its lane at once', () => {
    const worklet = kit([pad(36, 1)]);
    strike(worklet, 36, 0);
    const before = worklet.render(8 * BLOCK)[0];
    note(worklet, { op: 'kit', pads: [pad(36, 0.5)] });
    const after = worklet.render(8 * BLOCK)[0];
    expect(peak(before, 0, 8 * BLOCK)).toBeCloseTo(1, 1);
    expect(peak(after, 2 * BLOCK, 8 * BLOCK)).toBeCloseTo(0.5, 1);
  });

  it('chokes: a strike fades the other pad of its group within ≈ 5 ms', () => {
    const worklet = kit([pad(42, 0.25, 1), pad(46, 1, 1)]);
    strike(worklet, 46, 0);
    strike(worklet, 42, 8 * BLOCK);
    const out = worklet.render(24 * BLOCK)[0];
    expect(peak(out, 0, 8 * BLOCK)).toBeCloseTo(1, 1);
    // 10 ms after the closed hat only it is left.
    expect(peak(out, 8 * BLOCK + 480, 24 * BLOCK)).toBeCloseTo(0.25, 1);
  });

  it('takes a pad changed during a steal\'s fade: the strike writes the pad as it is when it lands', () => {
    const worklet = kit([pad(36, 1), pad(38, 0.25), pad(40, 0.5)]);
    strike(worklet, 36, 0);
    strike(worklet, 38, 0);
    // Both lanes busy: 40 steals the kick's lane, its strike ≈ 5 ms later (the next block).
    strike(worklet, 40, 8 * BLOCK);
    worklet.render(9 * BLOCK);
    note(worklet, { op: 'kit', pads: [pad(36, 1), pad(38, 0.25), pad(40, 0.75)] });
    const out = worklet.render(8 * BLOCK)[0];
    expect(peak(out, 4 * BLOCK, 8 * BLOCK)).toBeCloseTo(1, 1);
  });

  it('plays a pad made Empty during a steal\'s fade as it was queued, then fades it: never the stolen pad', () => {
    const worklet = kit([pad(36, 1), pad(38, 0.25), pad(40, 0.5)]);
    strike(worklet, 36, 0);
    strike(worklet, 38, 0);
    strike(worklet, 40, 8 * BLOCK);
    worklet.render(9 * BLOCK);
    note(worklet, { op: 'kit', pads: [pad(36, 1), pad(38, 0.25)] });
    const out = worklet.render(8 * BLOCK)[0];
    // The kick's 1 never comes back on its lane: at most the queued 0.5 beside the snare, fading.
    expect(peak(out, BLOCK, 8 * BLOCK)).toBeLessThan(0.8);
    expect(peak(out, 6 * BLOCK, 8 * BLOCK)).toBeCloseTo(0.25, 1);
  });

  it('reports each strike to the main thread, with its velocity and time', () => {
    const worklet = kit([pad(36, 1)]);
    strike(worklet, 36, 300);
    worklet.render(4 * BLOCK);
    const port = (worklet.processor as unknown as { port: { sent: unknown[] } }).port;
    const hits = port.sent.filter((m): m is KitHitsMessage => (m as KitHitsMessage)?.type === KIT_HITS_MESSAGE_TYPE).flatMap((m) => m.hits);
    expect(hits).toEqual([[36, 1, 300 / SR]]);
  });

  it('sends the same pads again as nothing (a reconcile, a value that changed none)', async () => {
    const { samePads } = await import('../../../src/audio/modules/engines/faust/notesUnit');
    const pads = [pad(36, 1), pad(38, 0.5)];
    const was = new Map(pads.map((p) => [p.key, p]));
    expect(samePads(was, pads.map((p) => ({ ...p, lanes: { ...p.lanes } })))).toBe(true);
    expect(samePads(was, [pad(36, 1), pad(38, 0.6)])).toBe(false);
    expect(samePads(was, [pad(36, 1)])).toBe(false);
  });
});

describe('a tuned strike on a kit', () => {
  // The test kit's only pad value is its level: declared as the pad's pitch (a rate), an octave up doubles it.
  const pitched = (key: number, level: number): KitPad => ({ ...pad(key, level), pitch: { rates: ['level'] } });
  const tuned = (worklet: OfflineWorklet, key: number, frame: number, tune: number) => note(worklet, {
    op: 'on', id: `${key}@${frame}`, pitch: key, velocity: 1, time: frame / SR, source: 'keys', dimension: 'I', tune,
  });

  it('strikes the pad of the key and moves that pad\'s own pitch lane', () => {
    const worklet = kit([pitched(36, 0.25), pitched(48, 0.9)]);
    // An octave up from pad 36: pad 36 at twice its value, never pad 48 (the key an octave up).
    tuned(worklet, 36, 0, 12);
    const out = worklet.render(8 * BLOCK)[0];
    expect(peak(out, 2 * BLOCK, 8 * BLOCK)).toBeCloseTo(0.5, 1);
    const port = (worklet.processor as unknown as { port: { sent: unknown[] } }).port;
    const hits = port.sent.filter((m): m is KitHitsMessage => (m as KitHitsMessage)?.type === KIT_HITS_MESSAGE_TYPE).flatMap((m) => m.hits);
    expect(hits.map(([key]) => key)).toEqual([36]);
  });

  it('strikes the same pad untuned again at its own value', () => {
    const worklet = kit([pitched(36, 0.25)]);
    tuned(worklet, 36, 0, 12);
    strike(worklet, 36, 8 * BLOCK);
    const out = worklet.render(24 * BLOCK)[0];
    expect(peak(out, 2 * BLOCK, 8 * BLOCK)).toBeCloseTo(0.5, 1);
    expect(peak(out, 12 * BLOCK, 24 * BLOCK)).toBeCloseTo(0.25, 1);
  });

  it('plays a pad with no pitch untuned', () => {
    const worklet = kit([pad(36, 0.25)]);
    tuned(worklet, 36, 0, 12);
    expect(peak(worklet.render(8 * BLOCK)[0], 2 * BLOCK, 8 * BLOCK)).toBeCloseTo(0.25, 1);
  });

  it('keeps a ringing pad at its tune when its values change', () => {
    const worklet = kit([pitched(36, 0.25)]);
    tuned(worklet, 36, 0, 12);
    worklet.render(8 * BLOCK);
    note(worklet, { op: 'kit', pads: [pitched(36, 0.4)] });
    expect(peak(worklet.render(8 * BLOCK)[0], 2 * BLOCK, 8 * BLOCK)).toBeCloseTo(0.8, 1);
  });

  it('moves each kind of pitch lane its own way, and leaves the rest', () => {
    const made: KitPad = {
      key: 36, busy: 1, choke: 0,
      lanes: { key: 40, hz: 200, c: -2 * 0.9 * Math.cos(0.3), g: 0.5, r: 0.81, c2: -2 * 0.9 * Math.cos(2), g2: 0.5, r2: 0.81, c3: 0, g3: 0, r3: 0, decay: 0.3 },
      pitch: {
        keys: ['key'], rates: ['hz'],
        turns: [
          { lane: 'c', amp: -1.8, angle: 0.3, gain: 'g', level: 0.5, ring: 'r', decay: 0.81 },
          { lane: 'c2', amp: -1.8, angle: 2, gain: 'g2', level: 0.5, ring: 'r2', decay: 0.81 },
          // Out of reach at the pad's own pitch: all three lanes rest at 0.
          { lane: 'c3', amp: -1.8, angle: 3.5, gain: 'g3', level: 0.25, ring: 'r3', decay: 0.81 },
        ],
      },
    };
    const up = tunedLanes(made, 7);
    const ratio = 2 ** (7 / 12);
    expect(up.key).toBe(47);
    expect(up.hz).toBeCloseTo(200 * ratio, 9);
    expect(up.c).toBeCloseTo(-1.8 * Math.cos(0.3 * ratio), 12);
    expect(up.g).toBe(0.5);
    expect([up.g, up.r]).toEqual([0.5, 0.81]);
    // A resonator turned past Nyquist's reach is left out: its coefficient, its gain and its ring.
    expect([up.c2, up.g2, up.r2]).toEqual([0, 0, 0]);
    // One out of reach at the pad's own pitch comes back when the tune turns it within reach.
    const down = tunedLanes(made, -12);
    expect(down.c3).toBeCloseTo(-1.8 * Math.cos(1.75), 12);
    expect([down.g3, down.r3]).toEqual([0.25, 0.81]);
    expect(up.decay).toBe(0.3);
    // Untuned, and without a pitch: the pad's own values, the same object.
    expect(tunedLanes(made, 0)).toBe(made.lanes);
    expect(tunedLanes({ ...made, pitch: undefined }, 7)).toEqual(made.lanes);
    // Worked out once per pad and tune.
    expect(tunedLanes(made, 7)).toBe(up);
  });
});
