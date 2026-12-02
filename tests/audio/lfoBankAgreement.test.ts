// @vitest-environment node
/**
 * The Orbiter's LFO bank in the audio (`ps_synth.lib`'s `syn.bank`) and on the main thread
 * (`lfoBankModel.ts` + `lfoClock.ts`) are one bank: a module reading LFO n gives what an axis reading
 * it gives, for every rate in (Hz, a body at its octave, Beats), alone from Play and in a room, the
 * random stop on the LFO's own slot and the room's seed. The definitions reach the DSP as the
 * worklet hears them from the voice (`ps-lfo` messages), and a free LFO is pulled onto its seconds
 * alone too: after a change of rate it settles on the main thread's phase. An effect reads the same
 * LFO the no-jump way (`syn.glide` / `syn.glideAt`): never landed at a Play or a seek, bent there, and
 * once there on the main thread's values too.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { artifactCompiler } from './libFaust';
import { PS_LFO_MESSAGE_TYPE, PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet } from './notes/offlineWorklet';
import { cyclesAt, lfoRateBeats, syncedAt, valueAt, type LfoFollower } from '../../src/sync/lfoClock';
import { DEFAULT_LFO_VALUES, audioValuesOf, rateHz, type BodyRates, type LfoValues } from '../../src/input/lfoBankModel';

const SR = 48000;
const START = 256;
const FRAMES = START + SR;
const ROOM = 77;
const BPS = 2;
const BODIES: BodyRates = { mass: 0.40625 };

/** Three LFOs of the bank, each a rate in: Hz, a body an octave up (random, at half depth), Beats (1/8D). */
const LFOS: LfoValues[] = Array.from({ length: 9 }, () => ({ ...DEFAULT_LFO_VALUES }));
LFOS[0] = { ...DEFAULT_LFO_VALUES, rateIn: 'hz', hz: 3.25, shape: 0.2 };
LFOS[4] = { ...DEFAULT_LFO_VALUES, rateIn: 'mass', octave: 3, shape: 1, depth: 0.5 };
LFOS[8] = { ...DEFAULT_LFO_VALUES, rateIn: 'beats', beats: 7, shape: 0.6, depth: 0.8 };
const READ = [0, 4, 8];

let compile: Awaited<ReturnType<typeof artifactCompiler>>;
beforeAll(async () => { compile = await artifactCompiler(); }, 120000);

const SOURCE = `syn = library("ps_synth.lib");
process = ${READ.map((k) => `syn.bank(${k})`).join(', ')};`;
/** The no-jump form, as an effect reads it. */
const GLIDE = `syn = library("ps_synth.lib");
process = ${READ.map((k) => `(syn.glide(${k}) : \\(p, c, inc).(syn.glideAt(${k}, p, c, inc)))`).join(', ')};`;

async function render(lfos: LfoValues[], secondsIn: number, shared: boolean, change?: { frame: number; lfos: LfoValues[] }, source = SOURCE, frames = FRAMES): Promise<Float32Array[]> {
  const artifact = await compile(source, source === SOURCE ? 'lfoBankAgreement' : 'lfoBankGlide');
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR, processorOptions: { psLfo: audioValuesOf(lfos, BODIES) } });
  artifact.paramAddresses.filter((path) => path.endsWith('/psNotesRoom'))
    .forEach((path) => worklet.post({ type: 'param', data: { path, value: shared ? ROOM : 0 }, frame: 0 }));
  const message: TransportMessage = {
    epoch: 1, running: true, positionBeats: 0, beatsPerSec: BPS, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 },
    secondsOrigin: START - secondsIn * SR, sharedSeconds: shared,
  };
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  if (!change) return worklet.render(frames);
  const before = worklet.render(change.frame);
  worklet.post({ type: PS_LFO_MESSAGE_TYPE, values: audioValuesOf(change.lfos, BODIES) });
  const after = worklet.render(frames - change.frame);
  return before.map((channel, i) => {
    const out = new Float32Array(frames);
    out.set(channel);
    out.set(after[i], change.frame);
    return out;
  });
}

/** What the main thread reads for LFO k at frame f (the bank's clock: seconds, or the beat). */
function expected(lfos: LfoValues[], k: number, f: number, secondsIn: number, room: number, at: LfoFollower): number {
  const values = lfos[k];
  const hz = rateHz(values, BODIES, null);
  if (values.rateIn === 'beats') {
    const beats = lfoRateBeats(values.beats);
    syncedAt(beats * 8, 8, ((f - START) * BPS) / SR, at);
  } else {
    cyclesAt(hz, secondsIn + (f - START) / SR, at);
  }
  const edgeHz = values.rateIn === 'beats' ? BPS / lfoRateBeats(values.beats) : hz;
  return valueAt({ hz: edgeHz, shape: values.shape, amplitude: values.depth, start: 0 }, at, room, k);
}

function worst(outputs: Float32Array[], lfos: LfoValues[], secondsIn: number, room: number, from = START): number[] {
  const at: LfoFollower = { phase: 0, cycle: 0 };
  return outputs.map((out, i) => {
    let max = 0;
    for (let f = from; f < out.length; f += 1) max = Math.max(max, Math.abs(out[f] - expected(lfos, READ[i], f, secondsIn, room, at)));
    return max;
  });
}

/** The sine reads a 2048-cell table: a phase a hair apart may read the next cell. */
const TOLERANCE = (2 * Math.PI) / 2048 + 1e-3;

describe('one LFO bank: the modules\' and the main thread\'s', () => {
  it('alone, from Play: Hz, a body at its octave (random, half depth), Beats', async () => {
    const outputs = await render(LFOS, 0, false);
    worst(outputs, LFOS, 0, 0).forEach((error) => expect(error).toBeLessThan(TOLERANCE));
  }, 120000);

  it('an hour into a room: on the room\'s phase and its seed from the first sample', async () => {
    const outputs = await render(LFOS, 3600.123, true);
    worst(outputs, LFOS, 3600.123, ROOM).forEach((error) => expect(error).toBeLessThan(TOLERANCE));
  }, 120000);

  it('alone, a new rate is pulled onto the seconds\' phase, as the main thread\'s follower is', async () => {
    const changed = LFOS.map((values, i) => (i === 0 ? { ...values, hz: 4.5 } : values));
    const moved = await render(LFOS, 0, false, { frame: START + 128 * 94, lfos: changed });
    // Half a second after the change the free LFO sits on 4.5 Hz × its seconds, never having jumped.
    const [free] = worst(moved, changed, 0, 0, START + Math.round(0.85 * SR));
    expect(free).toBeLessThan(TOLERANCE);
    let step = 0;
    for (let f = START + 1; f < FRAMES; f += 1) step = Math.max(step, Math.abs(moved[0][f] - moved[0][f - 1]));
    // A sine at 4.5 Hz moves at most 2π · 4.5 / SR a sample (the pull at most half as much again).
    expect(step).toBeLessThan((2 * Math.PI * 4.5 * 1.5) / SR + 1e-3);
  }, 120000);

  describe('the no-jump form (an effect\'s)', () => {
    const LONG = START + 3 * SR;

    it.each([['alone, from Play', 0, false], ['an hour into a room', 3600.123, true]] as const)('%s: bent onto the main thread\'s values, then on them (Hz, a body, Beats)', async (_, secondsIn, shared) => {
      const outputs = await render(LFOS, secondsIn, shared, undefined, GLIDE, LONG);
      worst(outputs, LFOS, secondsIn, shared ? ROOM : 0, START + 2 * SR).forEach((error) => expect(error).toBeLessThan(TOLERANCE));
    }, 120000);

    it('a Play, a seek and a stop bend it, never jump it: no step past what 1.5× its speed moves', async () => {
      const artifact = await compile(GLIDE, 'lfoBankGlide');
      const worklet = createOfflineWorklet(artifact, { sampleRate: SR, processorOptions: { psLfo: audioValuesOf(LFOS, BODIES) } });
      const at = (epoch: number, running: boolean, positionBeats: number, atFrame: number, secondsOrigin: number): TransportMessage => ({
        epoch, running, positionBeats, beatsPerSec: BPS, loop: null, atFrame, tempoBpm: 120, bar: { n: 4, d: 1 }, secondsOrigin, sharedSeconds: false,
      });
      const chunks: Float32Array[][] = [];
      worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: at(1, false, 0, 0, 0) });
      chunks.push(worklet.render(SR));
      // Play from 7.3 beats: the seconds start over, the beat is elsewhere.
      worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: at(2, true, 7.3, SR, SR) });
      chunks.push(worklet.render(SR));
      // A seek back to 1.1 beats.
      worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: at(3, true, 1.1, 2 * SR, 2 * SR) });
      chunks.push(worklet.render(SR));
      // A stop.
      worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: at(4, false, 3.2, 3 * SR, 3 * SR) });
      chunks.push(worklet.render(SR));
      READ.forEach((k, i) => {
        const out = Float32Array.from(chunks.flatMap((chunk) => [...chunk[i]]));
        const values = LFOS[k];
        const hz = values.rateIn === 'beats' ? BPS / lfoRateBeats(values.beats) : rateHz(values, BODIES, null);
        // A sine moves at most 2π·hz a second at full depth (1.5× while pulled); an edge, a drop or a
        // random step crosses its whole swing over 4 ms, whatever the pull.
        const bound = values.shape > 0 ? (2 * values.depth * 1.05) / (0.004 * SR) : (2 * Math.PI * hz * 1.5 * values.depth * 1.05) / SR;
        let step = 0;
        for (let f = 1; f < out.length; f += 1) step = Math.max(step, Math.abs(out[f] - out[f - 1]));
        expect(step, `LFO ${k}`).toBeLessThan(bound + 1e-4);
      });
    }, 120000);
  });

  it('`glideRate` is the LFO\'s own rate while `glide`\'s phase is pulled onto a new one (what the Multimode\'s Spin runs on)', async () => {
    const RATES = `syn = library("ps_synth.lib");
process = syn.glideRate(0) * ma.SR, (syn.glide(0) : !, !, _) * ma.SR;`.replace('syn = library', 'ma = library("maths.lib");\nsyn = library');
    const changed = LFOS.map((values, i) => (i === 0 ? { ...values, hz: 4.5 } : values));
    const [rate, speed] = await render(LFOS, 0, false, { frame: START + 128 * 94, lfos: changed }, RATES);
    const from = START + 128 * 94 + Math.round(0.15 * SR);
    let rateOff = 0;
    let speedOff = 0;
    for (let f = from; f < START + Math.round(0.6 * SR); f += 1) {
      rateOff = Math.max(rateOff, Math.abs(rate[f] - 4.5) / 4.5);
      speedOff = Math.max(speedOff, Math.abs(speed[f] - 4.5) / 4.5);
    }
    expect(rateOff).toBeLessThan(1e-3);
    // The phase is being pulled there meanwhile: its speed is not the rate.
    expect(speedOff).toBeGreaterThan(0.01);
  }, 120000);

  describe('a fixed rate that follows a knob (`syn.glideHz`, a One module\'s)', () => {
    const PROBE = `syn = library("ps_synth.lib");
process = syn.glideHz(hslider("hz", 0.2, 0.01, 10, 0.0001)) : _, !;`;

    it('five minutes in, a sweep of its rate only changes its speed: no pull onto seconds × rate', async () => {
      const artifact = await compile(PROBE, 'glideHzProbe');
      const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
      const path = artifact.paramAddresses.find((address) => address.endsWith('/hz'))!;
      const message: TransportMessage = {
        epoch: 1, running: true, positionBeats: 0, beatsPerSec: BPS, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 },
        secondsOrigin: -300 * SR, sharedSeconds: false,
      };
      worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
      const set = (value: number) => worklet.post({ type: 'param', data: { path, value }, frame: worklet.currentFrame });
      set(0.2);
      const chunks: Float32Array[] = [worklet.render(SR)[0]];
      // An Amount turned over two seconds: the rate it sets goes 0.2 → 2 Hz, a step every block.
      const blocks = (2 * SR) / 128;
      for (let b = 0; b < blocks; b += 1) {
        set(0.2 + (1.8 * (b + 1)) / blocks);
        chunks.push(worklet.render(128)[0]);
      }
      chunks.push(worklet.render(SR)[0]);
      const out = Float32Array.from(chunks.flatMap((chunk) => [...chunk]));
      const speed = (f: number) => (((out[f] - out[f - 1] + 0.5) % 1 + 1) % 1 - 0.5) * SR;
      let low = Infinity;
      let high = 0;
      for (let f = SR / 2; f < out.length; f += 1) { low = Math.min(low, speed(f)); high = Math.max(high, speed(f)); }
      // Its speed stays inside the rates the knob passed through (a free phasor's): a pull onto
      // 300 s × the new rate would run it up to ½ faster or slower.
      expect(low).toBeGreaterThan(0.2 * 0.99);
      expect(high).toBeLessThan(2 * 1.01);
      // Held at 2 Hz, it runs at 2 Hz.
      for (let f = out.length - SR / 2; f < out.length; f += 1) expect(Math.abs(speed(f) - 2)).toBeLessThan(0.02);
    }, 120000);

    it('alone a Play, a seek or a stop never moves it; joining a room an hour in, it is pulled onto the room\'s phase, never jumped', async () => {
      const HZ = 1.5;
      const INC = HZ / SR;
      // Whole blocks: about half and a quarter of a second.
      const HALF = 128 * 188;
      const QUARTER = 128 * 94;
      const artifact = await compile(PROBE, 'glideHzProbe');
      const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
      const path = artifact.paramAddresses.find((address) => address.endsWith('/hz'))!;
      worklet.post({ type: 'param', data: { path, value: HZ }, frame: 0 });
      const time = (epoch: number, running: boolean, secondsOrigin: number, sharedSeconds: boolean): void => worklet.post({
        type: PS_TIME_MESSAGE_TYPE,
        message: { epoch, running, positionBeats: 0, beatsPerSec: BPS, loop: null, atFrame: worklet.currentFrame, tempoBpm: 120, bar: { n: 4, d: 4 }, secondsOrigin, sharedSeconds },
      });
      // Alone, made 0.3 s after its seconds started.
      time(1, true, -0.3 * SR, false);
      const chunks: Float32Array[] = [worklet.render(HALF)[0]];
      // A stop, a Play (alone the seconds restart there) and a seek: it runs on, free.
      time(2, false, worklet.currentFrame, false);
      chunks.push(worklet.render(QUARTER)[0]);
      time(3, true, worklet.currentFrame, false);
      chunks.push(worklet.render(QUARTER)[0]);
      time(4, true, worklet.currentFrame, false);
      chunks.push(worklet.render(QUARTER)[0]);
      const alone = Float32Array.from(chunks.flatMap((chunk) => [...chunk]));
      const step = (x: Float32Array, f: number) => ((x[f] - x[f - 1] + 1.5) % 1) - 0.5;
      for (let f = 1; f < alone.length; f += 1) expect(Math.abs(step(alone, f) - INC)).toBeLessThan(1e-6);
      // The voice joins a room an hour in, half a cycle off where the unit is (the farthest it can be).
      const joined = worklet.currentFrame;
      const ROOM_S = 3600 + ((alone[alone.length - 1] + 0.5) % 1) / HZ;
      time(5, true, joined - ROOM_S * SR, true);
      const room = Float32Array.from([alone[alone.length - 1], ...worklet.render(4 * SR)[0]]);
      // Never a jump: each step is the rate's, bent at most ±½ of it.
      for (let f = 1; f < room.length; f += 1) {
        expect(step(room, f)).toBeGreaterThan(0.5 * INC - 1e-6);
        expect(step(room, f)).toBeLessThan(1.5 * INC + 1e-6);
      }
      // On the room's phase within 2.5 s of the takeover (half a cycle: the farthest), and held there.
      const off = (f: number) => Math.abs(((room[f] - ((HZ * (ROOM_S + (f - 1) / SR)) % 1) + 1.5) % 1) - 0.5);
      expect(off(1)).toBeGreaterThan(0.45);
      for (let f = Math.round(2.5 * SR); f < room.length; f += 97) expect(off(f)).toBeLessThan(3e-4);
      // It has met it: free again at its rate, the pull gone.
      for (let f = room.length - SR; f < room.length; f += 1) expect(Math.abs(step(room, f) - INC)).toBeLessThan(1e-6);
    }, 120000);
  });
});
