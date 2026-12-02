// @vitest-environment node
/**
 * The MIDI chain in the play runtime: `test transpose → test instrument → an effect` composed into one
 * program as lanes (`ps_notes.lib`), compiled the way `faustCompiler.ts` compiles it, and played
 * through the committed worklet runtime with notes sent as the note layer receives them.
 *
 * The strongest check is an identity: a transpose of +12 on key 57 must render the very samples the
 * same program renders for key 69 with the transpose at 0. Anything the chain did wrong (a lane
 * crossed, a key late, a gate lost) breaks it.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { buildVoiceProgram, voiceCacheKey, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { laneAddresses, NOTE_MESSAGE_TYPE, TAP_MESSAGE_TYPE, type TapEvent } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { BLOCK, createOfflineWorklet, firstSound } from './offlineWorklet';

const SR = 48000;

/**
 * Test-only note modules, mounted beside the real ones: an effect that adds an octave above every
 * note (one lane in, two out: the note first, then its copy), and a probe that puts out its seed.
 */
const TEST_SOURCES: Record<string, string> = {
  'octaveUp.dsp': `import("stdfaust.lib");
notes(n) = si.bus(4 * n) <: (si.bus(4 * n), par(i, n, (_, +(12), _, _)));
process = notes(2);`,
  // A generator: ignores what comes in and plays key 64 on lane 0, a step every 1024 samples.
  'pulseSteps.dsp': `import("stdfaust.lib");
notes(n) = si.bus(4 * n) : par(i, 4 * n, !) : (step, 64, 100, 0), par(i, 4 * (n - 1), 0)
with { step = (ba.time % 1024) < 512; };
process = notes(2);`,
  'seedProbe.dsp': `import("stdfaust.lib"); nt = library("ps_notes.lib"); SLOT = 0;
process = nt.draw(SLOT, ba.time / 64 : floor);`,
};

let compile: (source: string) => Promise<FaustArtifact>;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  // As the play runtime mounts them: the modules at the root, our libraries beside the standard ones.
  Object.entries({ ...DSP_SOURCES, ...TEST_SOURCES }).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  compile = async (source) => {
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(compiler, 'psVoice', source, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    return {
      processorName: factory.shaKey,
      dspName: 'psVoice',
      dspMeta,
      paramAddresses: collectParamAddresses(dspMeta.ui),
      wasmBase64: Buffer.from(factory.code).toString('base64'),
      sampleSize: 4,
    };
  };
}, 60000);

const transpose: VoiceSlot = { dspFileName: 'noteTestTranspose.dsp', notes: { kind: 'midi', lanesPerLane: 1 } };
const octaveUp: VoiceSlot = { dspFileName: 'octaveUp.dsp', notes: { kind: 'midi', lanesPerLane: 2 } };
const instrument = (polyphony = 8): VoiceSlot => ({ dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony } });
const effect: VoiceSlot = { dspFileName: 'faustTestGain.dsp' };
const voice = (...slots: VoiceSlot[]) => compile(buildVoiceProgram({ voiceName: 'psVoice', slots }));

type Worklet = ReturnType<typeof createOfflineWorklet>;
const param = (worklet: Worklet, path: string, value: number, frame = 0) => worklet.post({ type: 'param', data: { path, value }, frame });
const on = (worklet: Worklet, id: string, pitch: number, frame: number) => worklet.post({
  type: NOTE_MESSAGE_TYPE, op: 'on', id, pitch, velocity: 1, time: frame / SR, source: 'keys', dimension: 'I',
});
const off = (worklet: Worklet, id: string, frame: number) => worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', id, time: frame / SR });
const same = (a: Float32Array, b: Float32Array) => a.every((sample, i) => sample === b[i]);
const loudest = (samples: Float32Array) => samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);

describe('the MIDI chain, composed', () => {
  it('writes one entry at the head, each note module in its bypass, and the instrument playing every lane', () => {
    const source = buildVoiceProgram({ voiceName: 'psVoice', slots: [transpose, instrument(), effect] });
    expect(source).toContain('nt.chainEntry(8)');
    expect(source).toContain('nt.toPlay(8)');
    expect(source).toContain('hgroup("s0", nt.bypass(8, 1, library("noteTestTranspose.dsp")[SLOT = 0;].notes(8)))');
    expect(source).toContain('hgroup("s1", library("noteTest.dsp")[SLOT = 1;].play(8))');
    expect(source).toContain('hgroup("s2", component("faustTestGain.dsp"))');
  });

  it('multiplies the lanes through a module that adds notes, and refuses more than sixteen', () => {
    expect(buildVoiceProgram({ voiceName: 'v', slots: [octaveUp, instrument(4)] })).toContain('play(8)');
    // Told its lanes out per lane in, since notes(n) is told only n.
    expect(buildVoiceProgram({ voiceName: 'v', slots: [octaveUp, instrument(4)] })).toContain('[SLOT = 0; LANES_OUT = 2;].notes(4)');
    expect(() => buildVoiceProgram({ voiceName: 'v', slots: [octaveUp, octaveUp, instrument(5)] })).toThrow(/20 note lanes/);
    expect(() => buildVoiceProgram({ voiceName: 'v', slots: [transpose, effect] })).toThrow(/notes instrument/);
    expect(() => buildVoiceProgram({ voiceName: 'v', slots: [effect, instrument()] })).toThrow(/only generators and MIDI effects/);
  });

  it('keys the cache by the lane counts too: they shape the program', () => {
    expect(voiceCacheKey([transpose, instrument(8)])).not.toBe(voiceCacheKey([transpose, instrument(4)]));
    expect(voiceCacheKey([transpose, instrument(8)])).toBe(voiceCacheKey([transpose, instrument(8)]));
  });
});

describe('the MIDI chain, playing', () => {
  let chain: FaustArtifact;
  beforeAll(async () => { chain = await voice(transpose, instrument(), effect); }, 60000);

  it('puts the lanes at the head of the voice, and the effect\'s bypass in its slot', () => {
    const lanes = laneAddresses(chain.dspMeta.ui);
    expect(lanes).toHaveLength(8);
    expect(lanes?.[0].gate).toBe('/psVoice/lanes/gate0');
    expect(chain.paramAddresses).toEqual(expect.arrayContaining(['/psVoice/s0/semitones', '/psVoice/s0/bypass', '/psVoice/s1/release']));
  });

  it('plays test transpose → test instrument → an effect: +12 on key 57 is key 69, sample for sample', () => {
    const render = (semitones: number, pitch: number) => {
      const worklet = createOfflineWorklet(chain, { sampleRate: SR });
      param(worklet, '/psVoice/s0/semitones', semitones);
      on(worklet, 'n', pitch, 300);
      return worklet.render(24 * BLOCK)[0];
    };
    const moved = render(12, 57);
    expect(loudest(moved)).toBeGreaterThan(0.01);
    expect(same(moved, render(0, 69))).toBe(true);
    expect(same(moved, render(0, 57))).toBe(false);
  });

  it('lands every note of a chord on its own sample through the chain', () => {
    const frames = [700, 701, 1500];
    const render = (count: number) => {
      const worklet = createOfflineWorklet(chain, { sampleRate: SR });
      param(worklet, '/psVoice/s0/semitones', -5);
      frames.slice(0, count).forEach((frame, i) => on(worklet, `n${i}`, 55 + 5 * i, frame));
      return worklet.render(24 * BLOCK)[0];
    };
    for (let count = 1; count <= frames.length; count += 1) {
      const without = render(count - 1);
      expect(firstSound(render(count).map((sample, i) => sample - without[i]))).toBe(frames[count - 1]);
    }
  });

  it('bypasses in the note domain: a sounding note keeps its pitch, the next one passes unchanged', () => {
    const bypassAt = 8 * BLOCK;
    const secondAt = 16 * BLOCK;
    const render = (semitones: number, bypass: boolean, first: number, second: number) => {
      const worklet = createOfflineWorklet(chain, { sampleRate: SR });
      param(worklet, '/psVoice/s0/semitones', semitones);
      on(worklet, 'a', first, 100);
      if (bypass) param(worklet, '/psVoice/s0/bypass', 1, bypassAt);
      on(worklet, 'b', second, secondAt);
      return worklet.render(32 * BLOCK)[0];
    };
    // Bypassed while `a` sounds: `a` stays up an octave; `b`, struck after, plays as it came.
    expect(same(render(12, true, 57, 60), render(0, false, 69, 60))).toBe(true);
  });

  it('keeps a transposed key through the release: a knob turned after the off never bends the tail', () => {
    const render = (turn: boolean) => {
      const worklet = createOfflineWorklet(chain, { sampleRate: SR });
      param(worklet, '/psVoice/s0/semitones', 7);
      on(worklet, 'n', 60, 0);
      off(worklet, 'n', 4 * BLOCK);
      if (turn) param(worklet, '/psVoice/s0/semitones', -12, 5 * BLOCK);
      return worklet.render(16 * BLOCK)[0];
    };
    expect(same(render(true), render(false))).toBe(true);
  });
});

describe('a module that adds notes', () => {
  it('sounds its added lane, and bypassed releases it from the next note on', async () => {
    const withOctave = await voice(octaveUp, instrument(4));
    const plain = await voice(instrument(8));
    expect(laneAddresses(withOctave.dspMeta.ui)).toHaveLength(4);
    const bypassAt = 8 * BLOCK;
    const render = (artifact: FaustArtifact, notes: Array<[string, number, number]>, bypass = false) => {
      const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
      notes.forEach(([id, pitch, frame]) => on(worklet, id, pitch, frame));
      if (bypass) param(worklet, '/psVoice/s0/bypass', 1, bypassAt);
      return worklet.render(24 * BLOCK)[0];
    };
    // Bypassed before any note: only the note that came in plays — the added lane never sounds.
    const bypassedFirst = (() => {
      const worklet = createOfflineWorklet(withOctave, { sampleRate: SR });
      param(worklet, '/psVoice/s0/bypass', 1);
      on(worklet, 'n', 60, 300);
      return worklet.render(24 * BLOCK)[0];
    })();
    const octave = render(withOctave, [['n', 60, 300]]);
    expect(same(octave, bypassedFirst)).toBe(false);
    expect(loudest(octave.map((sample, i) => sample - bypassedFirst[i]))).toBeGreaterThan(0.01);
    // Bypassed while held: the octave keeps sounding (it began before the bypass).
    expect(same(render(withOctave, [['n', 60, 300]], true), octave)).toBe(true);
    expect(plain.dspMeta.outputs).toBe(2);
  }, 60000);
});

describe('a generator', () => {
  it('bypassed, falls silent from its next step, and comes back from its next step after', async () => {
    const steps = await voice({ dspFileName: 'pulseSteps.dsp', notes: { kind: 'generator', lanesPerLane: 1 } }, instrument(4));
    const render = (bypassOn: boolean, offAt?: number) => {
      const worklet = createOfflineWorklet(steps, { sampleRate: SR });
      if (bypassOn) param(worklet, '/psVoice/s0/bypass', 1);
      if (offAt !== undefined) param(worklet, '/psVoice/s0/bypass', 0, offAt);
      return worklet.render(32 * BLOCK)[0];
    };
    expect(loudest(render(false))).toBeGreaterThan(0.01);
    expect(loudest(render(true))).toBe(0);
    // Turned back on mid-step: silent until the next step begins (sample 2048), then playing.
    const back = render(true, 1500);
    expect(firstSound(back)).toBe(2048);
  }, 60000);
});

describe('the seed', () => {
  it('draws the same numbers for the same (room, slot, step), and others for another slot or room', async () => {
    const probe = (slot: number) => compile(`import("stdfaust.lib"); process = library("seedProbe.dsp")[SLOT = ${slot};].process;`);
    const [a, b, other] = await Promise.all([probe(3), probe(3), probe(4)]);
    const draw = (artifact: FaustArtifact, room = 0) => {
      const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
      if (room) param(worklet, `/psVoice/psNotesRoom`, room);
      return worklet.render(8 * BLOCK)[0];
    };
    const first = draw(a);
    // One draw per 64 samples, each in [0, 1), and not all alike.
    expect(first.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(new Set(first).size).toBeGreaterThan(8);
    expect(same(first, draw(b))).toBe(true);
    expect(same(first, draw(other))).toBe(false);
    expect(same(first, draw(a, 12345))).toBe(false);
  }, 60000);
});

describe('Scale → Pitch → an instrument, in the tonality the engine writes', () => {
  const scale: VoiceSlot = { dspFileName: 'scale.dsp', notes: { kind: 'midi', lanesPerLane: 1 } };
  const pitch: VoiceSlot = { dspFileName: 'pitch.dsp', notes: { kind: 'midi', lanesPerLane: 1 } };
  let chain: FaustArtifact;
  beforeAll(async () => { chain = await voice(scale, pitch, instrument()); }, 60000);

  const render = (pitchKey: number, setup: (worklet: Worklet) => void) => {
    const worklet = createOfflineWorklet(chain, { sampleRate: SR });
    setup(worklet);
    on(worklet, 'n', pitchKey, 300);
    return worklet.render(24 * BLOCK)[0];
  };
  // C minor, as the notes unit writes it: root 0, the mask of C D E♭ F G A♭ B♭.
  const cMinor = (worklet: Worklet) => {
    param(worklet, '/psVoice/s0/psTonalityRoot', 0);
    param(worklet, '/psVoice/s0/psTonalityMask', 0b10110101101);
    param(worklet, '/psVoice/s1/psTonalityRoot', 0);
    param(worklet, '/psVoice/s1/psTonalityMask', 0b10110101101);
  };

  it('snaps to the tonality: E3 in C minor plays E♭3, sample for sample', () => {
    const snapped = render(64, cMinor);
    expect(loudest(snapped)).toBeGreaterThan(0.01);
    expect(same(snapped, render(63, () => {}))).toBe(true);
  });

  it('passes every note with no scale (the default tonality), then moves it by degrees in the key', () => {
    // No scale: C♯ stays C♯ (in C minor it would snap to C).
    expect(same(render(61, () => {}), render(60, () => {}))).toBe(false);
    expect(same(render(61, cMinor), render(60, () => {}))).toBe(true);
    const shifted = render(60, (worklet) => {
      cMinor(worklet);
      param(worklet, '/psVoice/s1/unit', 1);
      param(worklet, '/psVoice/s1/degrees', 2);
    });
    expect(same(shifted, render(63, () => {}))).toBe(true);
  });
});

describe('the taps between the note modules', () => {
  /** Every tap event the worklet posted, with the time of its block. */
  const tapped = (worklet: Worklet) => (worklet.processor.port as unknown as { sent: Array<{ type: string; time: number; events: TapEvent[] }> }).sent
    .filter((m) => m.type === TAP_MESSAGE_TYPE)
    .flatMap((m) => m.events.map((event) => ({ ...event, time: m.time })));

  it('report the note leaving each module, as it changed it (the entry has no tap)', async () => {
    const worklet = createOfflineWorklet(await voice(transpose, instrument()), { sampleRate: SR });
    param(worklet, '/psVoice/s0/semitones', 12);
    on(worklet, 'a', 60, 4 * BLOCK);
    off(worklet, 'a', 20 * BLOCK);
    worklet.render(32 * BLOCK);
    const events = tapped(worklet).map(({ place, op, key, vel, time }) => ({ place, op, key, vel, block: Math.round((time * SR) / BLOCK) }));
    expect(events).toEqual([
      { place: 0, op: 'on', key: 72, vel: 127, block: 4 },
      { place: 0, op: 'off', key: 72, vel: 127, block: 20 },
    ]);
  });

  it('report an echo\'s repeats after it, and through the module after it', async () => {
    const echo: VoiceSlot = { dspFileName: 'noteEcho.dsp', notes: { kind: 'midi', lanesPerLane: 2 } };
    const velocity: VoiceSlot = { dspFileName: 'velocity.dsp', notes: { kind: 'midi', lanesPerLane: 1 } };
    const worklet = createOfflineWorklet(await voice(echo, velocity, instrument(4)), { sampleRate: SR });
    // 0 ms apart is every repeat at once; Level 50 %.
    param(worklet, '/psVoice/s0/level', 50);
    param(worklet, '/psVoice/s0/sync', 0);
    param(worklet, '/psVoice/s0/timeMs', 1);
    on(worklet, 'a', 60, 4 * BLOCK);
    worklet.render(16 * BLOCK);
    const ons = tapped(worklet).filter((e) => e.op === 'on').map(({ place, key, vel }) => ({ place, key, vel }));
    expect(ons).toEqual([
      { place: 0, key: 60, vel: 127 }, { place: 0, key: 60, vel: 64 },
      { place: 1, key: 60, vel: 127 }, { place: 1, key: 60, vel: 64 },
    ]);
  });

  it('report a generator\'s own notes, with nothing coming in', async () => {
    const pulse: VoiceSlot = { dspFileName: 'pulseSteps.dsp', notes: { kind: 'generator', lanesPerLane: 1 } };
    const worklet = createOfflineWorklet(await voice(pulse, instrument(2)), { sampleRate: SR });
    worklet.render(24 * BLOCK);
    const events = tapped(worklet);
    expect(events.filter((e) => e.place === 'in')).toEqual([]);
    // A step every 1024 samples (8 blocks), held for half of it.
    expect(events.filter((e) => e.place === 0).map(({ op, key }) => `${op}${key}`)).toEqual(['on64', 'off64', 'on64', 'off64', 'on64', 'off64']);
  });

  it('leave the taps out of the runtime\'s own bargraph posting', async () => {
    const worklet = createOfflineWorklet(await voice(transpose, instrument()), { sampleRate: SR });
    on(worklet, 'a', 60, 0);
    worklet.render(32 * BLOCK);
    const outParams = (worklet.processor.port as unknown as { sent: Array<{ type: string; path?: string }> }).sent.filter((m) => m.type === 'out-param');
    expect(outParams.filter((m) => m.path?.includes('/tap'))).toEqual([]);
  });
});
