// @vitest-environment node
/**
 * The Analog Drum Synth (its SPEC): the kit plays on the Drum Sequencer's keys, one-shot strikes and
 * their busy time, choke, re-strikes and the phase, the noise-only pads, drive's stability, headroom,
 * names in the keymap, rooms, a rack.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import analogDrumSynthModule, { ANALOG_DRUM_MANIFEST, PADS, PAD_DEFAULTS, ampAt, padBusy, padNow } from '../../../../src/audio/modules/instruments/analogDrumSynth/latest';
import { kitPads, padKey } from '../../../../src/audio/modules/instruments/analogDrumSynth/v1/pads';
import { tunedLanes } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import analogArtifact from '../../../../src/audio/modules/engines/faust/generated/analogDrumSynth.js';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { isMappable, listParams, textValue, uncontrolledParams, validateDefinition, type ParamValues, type TextParam } from '../../../../src/audio/modules/schema';
import { keyLabel } from '../../../../src/audio/notes/keyNames';
import { DEFAULT_NOTES, DEFAULT_PATTERN } from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { normalizeRack, validateRack } from '../../../../src/rack/index';
import { makeRack } from '../../../rack/fixtures';
import { loadLibFaust } from '../../libFaust';
import { BLOCK, createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

const SR = 48000;
/** Frames rendered before a test's frame 0: the smoothed kit controls settle. */
const WARM = 94 * BLOCK;
const ms = (t: number, sr = SR) => Math.round((t / 1000) * sr);
const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
const peak = (x: Float32Array, from = 0, to = x.length) => {
  let m = 0;
  for (let i = from; i < to; i += 1) m = Math.max(m, Math.abs(x[i]));
  return m;
};
const peak2 = ([l, r]: Float32Array[], from?: number, to?: number) => Math.max(peak(l, from, to), peak(r, from, to));
const rms = (x: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = from; i < to; i += 1) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
};
/** The largest step between two samples in a window: a click shows here. */
const maxStep = (x: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i += 1) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};

interface Kit {
  worklet: OfflineWorklet;
  strike(key: number, frame: number, velocity?: number): void;
  set(values: ParamValues): void;
  render(frames: number): Float32Array[];
}

let strikes = 0;
/** The kit in the note layer, its pads sent as the engine sends them, at these values and kit controls. */
function kit(values: ParamValues = {}, controls: Record<string, number> = {}, artifact = analogArtifact as FaustArtifact, sampleRate = SR): Kit {
  const worklet = createOfflineWorklet(artifact, { sampleRate });
  const note = (op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
  Object.entries(controls).forEach(([key, value]) => worklet.post({ type: 'param', data: { path: `/analogDrumSynth/${key}`, value } }));
  let current = { ...values };
  note({ op: 'kit', pads: kitPads(current) });
  worklet.render(WARM);
  return {
    worklet,
    strike(key, frame, velocity = 1) {
      strikes += 1;
      note({ op: 'on', id: `s${strikes}`, pitch: key, velocity, time: (WARM + frame) / sampleRate, source: 'test', dimension: 'I' });
    },
    set(next) {
      current = { ...current, ...next };
      note({ op: 'kit', pads: kitPads(current) });
    },
    render: (frames) => worklet.render(Math.ceil(frames / BLOCK) * BLOCK),
  };
}

let fw: typeof FaustWasm;
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;
/** The kit compiled here at another polyphony. */
async function compiledAt(lanes: number): Promise<FaustArtifact> {
  const source = DSP_SOURCES['analogDrumSynth.dsp'].replace(/^N = 6;$/m, `N = ${lanes};`);
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'analogDrumSynth', source, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  return {
    processorName: factory.shaKey, dspName: 'analogDrumSynth', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}

beforeAll(async () => {
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  compiler = new fw.FaustCompiler(libFaust);
}, 120000);

describe('Analog Drum Synth: the module', () => {
  it('is a valid kit: the kit row as controls, every pad value through the lanes, names as text', () => {
    expect(validateDefinition(analogDrumSynthModule).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(ANALOG_DRUM_MANIFEST.notesMode).toBe('kit');
    const uncontrolled = uncontrolledParams(ANALOG_DRUM_MANIFEST);
    expect(['tune01', 'cutoff16', 'choke05', 'name01', 'mute03'].every((key) => uncontrolled.has(key))).toBe(true);
    expect(['tune', 'tone', 'decayScale', 'level'].some((key) => uncontrolled.has(key))).toBe(false);
    // 16 × 24 pad keys (with the name and the mute), the kit's ten, Voices.
    expect(listParams(ANALOG_DRUM_MANIFEST)).toHaveLength(395);
    expect(listParams(ANALOG_DRUM_MANIFEST).find(({ param }) => param.key === 'name05')!.param).toMatchObject({ type: 'text', maxLength: 12 });
  });

  it('suggests every pad mapping from the pad\'s default, inside the range; choke and names are never mapped', () => {
    let floats = 0;
    for (const { param } of listParams(ANALOG_DRUM_MANIFEST)) {
      if (!isMappable(param)) {
        expect(['enum', 'text', 'int'], param.key).toContain(param.type);
        continue;
      }
      floats += 1;
      expect(param.description, param.key).toBeTruthy();
      expect(param.mapping?.equilibrium, param.key).toBe(param.default);
      expect(param.mapping!.min!, param.key).toBeGreaterThanOrEqual(param.min);
      expect(param.mapping!.max!, param.key).toBeLessThanOrEqual(param.max);
    }
    // The kit row and 16 × 21 pad floats (spec §7).
    expect(floats).toBe(346);
  });

  it('sits its pads on the Drum Sequencer\'s first sixteen voices; the hats share choke group 1', () => {
    expect(PADS.map((p) => p.key)).toEqual(DEFAULT_NOTES.slice(0, 16));
    const pads = kitPads({});
    expect(pads.map((p) => p.key)).toEqual(DEFAULT_NOTES.slice(0, 16));
    expect(pads.filter((p) => p.choke === 1).map((p) => p.key)).toEqual([42, 46]);
  });

  it('keeps a strike\'s lane busy for its whole amp envelope at the kit\'s factors, plus 5 ms', () => {
    // The crash: 0.1 ms attack, 1.8 s decay.
    expect(padBusy({}, 11)).toBeCloseTo((0.1 + 1800) / 1000 + 0.005, 6);
    expect(padBusy({ attackScale: 400, decayScale: 50 }, 11)).toBeCloseTo((0.4 + 900) / 1000 + 0.005, 6);
    // The kick holds 10 ms before its decay.
    expect(padBusy({}, 1)).toBeCloseTo((0.1 + 10 + 450) / 1000 + 0.005, 6);
  });

  it('names its keys after the pads: the author\'s names, the short one their first six characters, empty reads as the default', () => {
    const label = (values: ParamValues, key: number) => keyLabel(analogDrumSynthModule.keymap(values), key);
    expect(label({}, 36).name).toBe('Kick');
    expect(label({}, 42).name).toBe('Closed hat');
    expect(label({ [padKey('name', 1)]: 'Boom box' }, 36)).toMatchObject({ name: 'Boom box', short: 'Boom b' });
    expect(label({ [padKey('name', 2)]: '   ' }, 38).name).toBe('Snare');
    expect(label({ [padKey('name', 3)]: 'A name far too long' }, 37).name).toBe('A name far t');
    // A key that is no pad is silent.
    expect(label({}, 60).silent).toBe(true);
    const param = listParams(ANALOG_DRUM_MANIFEST).find(({ param: p }) => p.key === 'name07')!.param as TextParam;
    expect(textValue(param, '')).toBe('Low tom');
  });

  it('draws the amp envelope it plays: attack, hold, then −60 dB at the end of the decay', () => {
    const p = padNow({}, 1);
    expect(ampAt(p, 0.05)).toBeCloseTo(0.5, 6);
    expect(ampAt(p, 5)).toBe(1);
    expect(db(ampAt(p, p.attack + p.hold + p.decay / 2))).toBeCloseTo(-30, 3);
    expect(ampAt(p, p.attack + p.hold + p.decay + 1)).toBe(0);
  });
});

describe('Analog Drum Synth: the sound', { timeout: 120000 }, () => {
  it('plays every pad of the default kit on its key', () => {
    for (const pad of PADS) {
      const k = kit();
      k.strike(pad.key, 0);
      expect(db(peak2(k.render(SR / 2))), pad.name).toBeGreaterThan(-30);
    }
  });

  it('never gives a lane to a key that is no pad', () => {
    const k = kit();
    [60, 61, 35, 127].forEach((key, i) => k.strike(key, i * 100));
    expect(peak2(k.render(SR / 4))).toBe(0);
  });

  it('plays a strike to its end whatever the note: a short note-off does nothing', () => {
    const k = kit();
    k.strike(38, 0);
    k.worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', id: `s${strikes}`, time: (WARM + 10) / SR });
    const [x] = k.render(ms(150));
    expect(rms(x, ms(100), ms(150))).toBeGreaterThan(1e-3);
  });

  it('decays to exactly 0 once a strike\'s amp envelope has run', () => {
    const k = kit();
    k.strike(36, 0);
    const [l, r] = k.render(SR);
    const end = ms(10 + 450 + 1);
    expect(peak(l, end + ms(10)) + peak(r, end + ms(10))).toBeLessThan(1e-4);
  });

  it('keeps a crash\'s tail on 6 lanes under a dense beat: its busy time holds the lane', () => {
    const alone = kit();
    alone.strike(49, 0);
    const solo = alone.render(SR * 1.5)[0];
    const busy = kit();
    busy.strike(49, 0);
    // Five other pads, struck again and again: never more than five others ring at once.
    const others = [36, 38, 42, 39, 45];
    for (let s = 1; s < 40; s += 1) busy.strike(others[s % others.length], s * ms(30));
    const dense = busy.render(SR * 1.5)[0];
    // The crash still rings at 1 s: what the others add is short, the crash's tail is there.
    expect(rms(dense, SR, SR + ms(200))).toBeGreaterThan(0.5 * rms(solo, SR, SR + ms(200)));
  });

  it('chokes: the closed hat cuts the open hat', () => {
    const open = kit();
    open.strike(46, 0);
    const alone = open.render(ms(300))[0];
    const both = kit();
    both.strike(46, 0);
    both.strike(42, ms(50));
    const cut = both.render(ms(300))[0];
    // The closed hat's 50 ms is over by 120 ms; choked, nothing is left after it.
    expect(rms(alone, ms(150), ms(300))).toBeGreaterThan(20 * rms(cut, ms(150), ms(300)));
  });

  it('strikes a ringing pad again from where it is: no click', () => {
    // A low tom, struck again at its loudest ringing.
    const k = kit();
    k.strike(45, 0);
    k.strike(45, ms(60));
    const [x] = k.render(ms(200));
    const ringStep = maxStep(x, ms(40), ms(59));
    expect(maxStep(x, ms(60) - 4, ms(60) + 4)).toBeLessThan(2 * ringStep + 1e-3);
  });

  it('starts the oscillators at the pad\'s own phase only from silence: two lone strikes are alike', () => {
    const k = kit();
    k.strike(47, 0);
    k.strike(47, SR);
    const [x] = k.render(SR + ms(30));
    for (let i = 0; i < ms(20); i += 1) expect(Math.abs(x[i] - x[SR + i]), `sample ${i}`).toBeLessThan(1e-4);
  });

  it('finds the filters at rest after silence, even at full resonance: two lone strikes are alike', () => {
    // At full resonance the ladder oscillates on its own; a silent lane's state is cleared.
    const k = kit({ [padKey('reso', 8)]: 100, [padKey('cutoff', 8)]: 800 }, { resonance: 100 });
    k.strike(47, 0);
    k.strike(47, SR);
    const [x] = k.render(SR + ms(30));
    for (let i = 0; i < ms(20); i += 1) expect(Math.abs(x[i] - x[SR + i]), `sample ${i}`).toBeLessThan(1e-4);
  });

  it('plays the clap and the shaker as noise only: no tone in their lanes, and they differ between peers', () => {
    for (const pad of [4, 12]) {
      const lanes = kitPads({})[pad - 1].lanes;
      expect(lanes.gTone, PADS[pad - 1].name).toBeCloseTo(0, 6);
      expect(lanes.gPre + lanes.gPost).toBeGreaterThan(0.9);
    }
    const play = (offset: number) => {
      const k = kit();
      if (offset) k.render(offset);
      k.strike(39, offset);
      return k.render(ms(100))[0];
    };
    const a = play(0);
    const b = play(4096);
    expect(peak(new Float32Array(a.map((v, i) => v - b[i])))).toBeGreaterThan(1e-3);
  });

  it('plays the same on every peer but its noise: a tom (no noise) is sample-identical', () => {
    const play = (offset: number) => {
      const k = kit();
      if (offset) k.render(offset);
      k.strike(45, offset);
      return k.render(ms(100))[0];
    };
    const a = play(0);
    const b = play(4096);
    expect(peak(new Float32Array(a.map((v, i) => v - b[i])))).toBeLessThan(1e-5);
  });

  it.each([44100, 48000, 96000])('stays stable at full drive and resonance, every level at +6 dB, at %i Hz', async (rate) => {
    const values: ParamValues = {};
    for (const { n } of PADS) Object.assign(values, { [padKey('drive', n)]: 100, [padKey('reso', n)]: 100, [padKey('level', n)]: 6 });
    const k = kit(values, { level: 6, drive: 100, resonance: 100 }, analogArtifact as FaustArtifact, rate);
    k.strike(38, 0);
    const out = k.render(rate * 0.5);
    const decay = PAD_DEFAULTS[1].decay;
    const end = ms(decay + 50, rate);
    console.info(`drive 100 %, resonance 100 %, +6 dB at ${rate} Hz: peak ${db(peak2(out)).toFixed(1)} dBFS`);
    expect(Number.isFinite(peak2(out))).toBe(true);
    expect(peak2(out, end)).toBeLessThan(1e-4);
  });

  it('peaks under −1 dBFS on the busiest bar: kick, snare, open hat and crash at once, then the default beat', () => {
    const k = kit();
    [36, 38, 46, 49].forEach((key) => k.strike(key, 0));
    const once = db(peak2(k.render(SR)));
    const beat = kit();
    const step = ms(125);
    for (let bar = 0; bar < 2; bar += 1) {
      for (const [voice, s] of DEFAULT_PATTERN.beats[0].hits) beat.strike(DEFAULT_NOTES[voice], (bar * 16 + s) * step);
    }
    const bars = db(peak2(beat.render(32 * step + SR)));
    console.info(`headroom: four at once ${once.toFixed(1)} dBFS, the default beat ${bars.toFixed(1)} dBFS`);
    expect(once).toBeLessThan(-1);
    expect(bars).toBeLessThan(-1);
  });

  it('reports the adversarial peak: sixteen pads at once at +6 dB, full drive and resonance (the master limiter catches it)', async () => {
    const values: ParamValues = {};
    for (const { n } of PADS) Object.assign(values, { [padKey('drive', n)]: 100, [padKey('reso', n)]: 100, [padKey('level', n)]: 6 });
    const k = kit(values, {}, await compiledAt(16));
    PADS.forEach(({ key }) => k.strike(key, 0));
    const level = db(peak2(k.render(SR)));
    console.info(`adversarial: sixteen at once peak ${level.toFixed(1)} dBFS`);
    expect(Number.isFinite(level)).toBe(true);
  });

  it('plays a lone kick equally loud at 1, 6, 8 and 16 lanes', async () => {
    const loud = async (lanes: number) => {
      const k = kit({}, {}, lanes === 6 ? analogArtifact as FaustArtifact : await compiledAt(lanes));
      k.strike(36, 0);
      return db(peak2(k.render(SR / 2)));
    };
    const six = await loud(6);
    expect(await loud(1)).toBeCloseTo(six, 3);
    expect(await loud(8)).toBeCloseTo(six, 3);
    expect(await loud(16)).toBeCloseTo(six, 3);
  });

  it('moves every pad with the kit row: Tune up an octave doubles the kick\'s pitch, Decay at 50 % halves its ring', () => {
    const zeroCrossings = (x: Float32Array, from: number, to: number) => {
      let c = 0;
      for (let i = from + 1; i < to; i += 1) if ((x[i - 1] < 0) !== (x[i] < 0)) c += 1;
      return c;
    };
    const tom = (controls: Record<string, number>) => {
      const k = kit({ [padKey('pitch', 7)]: 0 }, controls);
      k.strike(45, 0);
      return k.render(ms(400))[0];
    };
    const plain = tom({});
    const up = tom({ tune: 12 });
    const ratio = zeroCrossings(up, ms(20), ms(120)) / zeroCrossings(plain, ms(20), ms(120));
    expect(ratio).toBeGreaterThan(1.9);
    expect(ratio).toBeLessThan(2.1);
    const short = tom({ decayScale: 50 });
    expect(peak(short, ms(200))).toBeLessThan(1e-4);
    expect(peak(plain, ms(200))).toBeGreaterThan(1e-3);
  });
});

describe('Analog Drum Synth: in a rack', () => {
  it('round-trips in World I behind a Drum Sequencer, with names and an axis on a pad', () => {
    const raw = makeRack();
    const world = raw.bodies.world.dimensions[0];
    world.sound.rack = [
      { slotId: 'd', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: {} },
      { slotId: 'k', moduleId: 'ps.analogDrumSynth', moduleVersion: '1.0.0', params: { name01: 'Boom', tune04: 300, choke07: '2', decayScale: 150, polyphony: 12 } },
    ];
    world.axes.x.mappings = [{ module: 'k', parameter: 'decay06', min: 210, equilibrium: 420, max: 840, curveLow: 'exp', curveHigh: 'exp' }];
    const rack = normalizeRack(raw)!;
    expect(normalizeRack(JSON.parse(JSON.stringify(rack)))).toEqual(rack);
    const slot = rack.bodies.world.dimensions[0].sound.rack.find((s) => s.slotId === 'k')!;
    expect(slot.params.name01).toBe('Boom');
    const resolveNotes = (id: string, version: string | null, params: ParamValues) => MODULE_CATALOG.resolveNotes(id, version, params);
    const resolveKind = (id: string) => MODULE_CATALOG.get(id)?.kind;
    const ours = validateRack(rack, { resolveNotes, resolveKind }).errors.filter((e) => e.path.startsWith('bodies.world.dimensions[0]'));
    expect(ours.map((e) => `${e.code} ${e.message}`)).toEqual([]);
  });
});

describe('a strike\'s tune on the Analog Drum Synth', () => {
  it('moves the pad\'s oscillators by its semitones and nothing else', () => {
    const snare = kitPads({})[1];
    const up = tunedLanes(snare, 7);
    expect(up.tuneKey).toBeCloseTo(snare.lanes.tuneKey + 7, 9);
    for (const name of Object.keys(snare.lanes)) if (name !== 'tuneKey') expect(up[name]).toBe(snare.lanes[name]);
  });

  it('plays a pad that is all noise untuned', () => {
    // The default clap: noise alone, no audio-rate modulation.
    const clap = kitPads({})[3];
    expect(clap.lanes.gTone).toBeCloseTo(0, 9);
    expect(clap.lanes.audioMod).toBe(0);
    expect(clap.pitch).toBeUndefined();
    expect(tunedLanes(clap, 7)).toBe(clap.lanes);
    // Every pad with a tone has a pitch.
    kitPads({}).forEach((pad) => { if (pad.lanes.gTone > 1e-6) expect(pad.pitch).toEqual({ keys: ['tuneKey'] }); });
  });
});
