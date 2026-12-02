// @vitest-environment node
/**
 * The modules' LFO (`ps_synth.lib`) and the main thread's (`src/sync/lfoClock.ts`) are one LFO: for
 * the same definition and the same time they give the same value, every stop of the Shape and three
 * blends between them, free and synced, alone from Play and an hour into a room.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { artifactCompiler } from './libFaust';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet } from './notes/offlineWorklet';
import { cyclesAt, syncedAt, valueAt, type LfoFollower } from '../../src/sync/lfoClock';

const SR = 48000;
const START = 256;
const FRAMES = START + 2 * SR;
/** On the target's 1/1024 Hz grid, so alone (the phasor at the exact rate) and the target agree. */
const HZ = 3.25;
const START_PHASE = 0.1;
const SLOT = 5;
const ROOM = 77;
/** Synced: one cycle every 3 / 4 beats at 120 BPM (2 beats a second). */
const N = 3;
const D = 4;
const BPS = 2;

let compile: Awaited<ReturnType<typeof artifactCompiler>>;
beforeAll(async () => { compile = await artifactCompiler(); }, 120000);

/** The Shape knob (0 … 1): every stop, then three blends. */
const SHAPES = [0, 1, 2, 3, 4, 5, 1.5, 3.25, 4.5].map((stop) => stop / 5);
const lfos = (sync: number) => SHAPES.map((s) => `syn.lfo(${sync}, ${HZ}, ${N}, ${D}, ${s}, ${START_PHASE}, ${SLOT})`).join(', ');
/** Free LFOs then synced, one per Shape position. */
const SOURCE = `syn = library("ps_synth.lib");
process = ${lfos(0)}, ${lfos(1)};`;

/** The program's outputs, its transport playing from START, its seconds `secondsIn` at START. */
async function render(secondsIn: number, shared: boolean): Promise<Float32Array[]> {
  const artifact = await compile(SOURCE, 'lfoAgreement');
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  artifact.paramAddresses.filter((path) => path.endsWith('/psNotesRoom'))
    .forEach((path) => worklet.post({ type: 'param', data: { path, value: shared ? ROOM : 0 }, frame: 0 }));
  const message: TransportMessage = {
    epoch: 1, running: true, positionBeats: 0, beatsPerSec: BPS, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 },
    secondsOrigin: START - secondsIn * SR, sharedSeconds: shared,
  };
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  return worklet.render(FRAMES);
}

/** The worst difference from the clock over the render, per output. */
function worst(outputs: Float32Array[], secondsIn: number, room: number): number[] {
  const at: LfoFollower = { phase: 0, cycle: 0 };
  return outputs.map((out, i) => {
    const synced = i >= SHAPES.length;
    const def = { hz: synced ? (BPS * D) / N : HZ, shape: SHAPES[i % SHAPES.length], amplitude: 1, start: START_PHASE };
    let max = 0;
    for (let f = START; f < FRAMES; f += 1) {
      if (!synced) cyclesAt(HZ, secondsIn + (f - START) / SR, at);
      else syncedAt(N, D, ((f - START) * BPS) / SR, at);
      max = Math.max(max, Math.abs(out[f] - valueAt(def, at, room, SLOT)));
    }
    return max;
  });
}

/** The sine reads a 2048-cell table: a phase a hair apart may read the next cell. Else 1e-3. */
const tolerance = (i: number) => (SHAPES[i % SHAPES.length] < 0.2 ? (2 * Math.PI) / 2048 + 1e-5 : 1e-3);

describe('one LFO: the modules\' and the main thread\'s', () => {
  it('alone, from Play: every stop and blend of the Shape, free and synced', async () => {
    const outputs = await render(0, false);
    // Play starts a free LFO at its start phase.
    expect(outputs[0][START]).toBeCloseTo(Math.sin(2 * Math.PI * Math.floor(START_PHASE * 2048) / 2048), 5);
    worst(outputs, 0, 0).forEach((error, i) => expect(error).toBeLessThan(tolerance(i)));
  }, 120000);

  it('an hour into a room: the free LFO is on the room\'s phase from its first sample', async () => {
    const outputs = await render(3600.123, true);
    worst(outputs, 3600.123, ROOM).forEach((error, i) => expect(error).toBeLessThan(tolerance(i)));
  }, 120000);
});
