// @vitest-environment node
/**
 * The step sequencer's pattern switch, on the sample: a whole pattern (its 192 step values, the loop
 * and the four lane lengths) written a little before a step's boundary plays from that step on, and
 * the note of the pattern before it sounds for its own length. Rendered through the committed worklet
 * runtime, which applies a timed parameter write on its own frame, inside a block.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import { LEAD_FRAMES, frameOfBeat } from '../../../../src/audio/modules/engines/faust/timedWrites';
import { STEP_SEQUENCER_MANIFEST } from '../../../../src/audio/modules/midi-effects/stepSequencer/latest';
import { STEP_COUNT, STEP_FIELDS, patternKey, stepEvent, stepValue } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
const LANES = 4;
const START = 256;
/** What a pattern holds besides its steps. */
const SHAPE = ['start', 'length', 'octLength', 'lenLength', 'velLength', 'chanceLength'] as const;

let artifact: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : library("stepSequencer.dsp")[SLOT = 0;].notes(${LANES}) : nt.toPlay(${LANES});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  artifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const LABELS: Record<string, string> = STEP_SEQUENCER_MANIFEST.render === 'faust' ? STEP_SEQUENCER_MANIFEST.dsp.controls : {};

/** Every value a pattern holds, written out: 198 of them. */
function whole(pattern: ParamValues): Record<string, number> {
  const all: Record<string, number> = {};
  for (let i = 0; i < STEP_COUNT; i += 1) STEP_FIELDS.forEach((field) => { all[patternKey(field, i)] = stepValue(pattern, field, i); });
  SHAPE.forEach((key) => { all[key] = Number(pattern[key] ?? (key === 'start' ? 1 : key === 'length' ? 16 : 0)); });
  return all;
}

const write = (worklet: OfflineWorklet, values: Record<string, number>, frame: number) => Object.entries(values).forEach(([key, value]) => {
  worklet.post({ type: 'param', data: { path: `/psVoice/${LABELS[key]}`, value }, frame });
});

/** Pattern A: every step on, a note per step (0, 1, 2, …), a step and a half long. */
const A: ParamValues = Object.fromEntries(Array.from({ length: STEP_COUNT }, (_, i) => [
  [patternKey('on', i), 1], [patternKey('note', i), i % 12], [patternKey('vel', i), 20 + i], [patternKey('len', i), 1.5],
]).flat());
/** Pattern B: seven steps, an octave up, every second one on from its second step, its own velocity lane. */
const B: ParamValues = {
  length: 7, start: 3, velLength: 3,
  ...Object.fromEntries(Array.from({ length: STEP_COUNT }, (_, i) => [
    [patternKey('on', i), i % 2], [patternKey('note', i), 12 + (i % 7)], [patternKey('vel', i), 90 + i], [patternKey('len', i), 0.25],
  ]).flat()),
};

interface Note { on: number; off: number; key: number; vel: number }

/** The pattern's lane: each note's first and last-plus-one frame. */
function notes(out: Float32Array[]): Note[] {
  const [gate, key, vel] = out;
  const found: Note[] = [];
  for (let f = 1; f < gate.length; f += 1) {
    if (gate[f] > 0 && gate[f - 1] <= 0) found.push({ on: f, off: gate.length, key: key[f], vel: vel[f] });
    else if (gate[f] <= 0 && gate[f - 1] > 0 && found.length) found[found.length - 1].off = f;
  }
  return found;
}

interface Switch { beatsPerSec: number; at: number; lead: number; steps?: number; late?: number }

/**
 * A plays, then B is written `lead` frames before step `at` starts, on the frame the engine's own
 * arithmetic names for that beat (`frameOfBeat`). `late`: written that many steps after it instead,
 * as a peer that hears the switch late writes it, at once.
 */
function run({ beatsPerSec, at, lead, steps = 40, late }: Switch) {
  const step = SR / beatsPerSec / 4;
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  write(worklet, whole(A), 0);
  worklet.post({ type: 'param', data: { path: '/psVoice/psNotesRoom', value: 0 }, frame: 0 });
  const message: TransportMessage = { epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec, loop: null, atFrame: START, tempoBpm: beatsPerSec * 60, bar: { n: 4, d: 1 } };
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  // A step is a quarter of a beat at 1/16.
  const boundary = Math.round(frameOfBeat(message, at / 4, SR)!);
  write(worklet, whole(B), late === undefined ? boundary - lead : Math.round(boundary + late * step));
  const out = worklet.render(Math.ceil((START + steps * step + 2) / 128) * 128);
  // Only the steps asked for: the render ends on a whole block, a little past them.
  return { step, boundary, found: notes(out).filter((n) => Math.round((n.on - 1 - START) / step) < steps) };
}

/** What the model says plays: A's steps before `at`, B's from it. */
const expected = (at: number, steps: number) => Array.from({ length: steps }, (_, s) => stepEvent(s < at ? A : B, s, { running: true }))
  .filter((ev) => ev.plays).map((ev) => ({ s: ev.s, key: ev.key, vel: ev.vel }));

describe('the step sequencer: a pattern switch on a step', () => {
  for (const beatsPerSec of [2, 2.0085]) {
    for (const at of [16, 21, 32]) {
      it(`plays the new pattern from step ${at} on its sample, at ${(beatsPerSec * 60).toFixed(1)} BPM`, () => {
        const { step, found } = run({ beatsPerSec, at, lead: LEAD_FRAMES });
        const played = found.map((n) => ({ s: Math.round((n.on - 1 - START) / step), key: n.key, vel: n.vel }));
        expect(played).toEqual(expected(at, 40));
        // Each strike within a sample of its own step's start.
        found.forEach((n, i) => expect(Math.abs(n.on - 1 - START - played[i].s * step)).toBeLessThanOrEqual(1));
      });
    }
  }

  it('leaves the note before the switch its own length', () => {
    // B rests on steps 16 and 18 (its loop from stored step 3: 16 mod 7 = 2 → stored 4, off … ), so
    // A's step 15, a step and a half long, sounds past the boundary to 16.5.
    const at = 16;
    const { step, found } = run({ beatsPerSec: 2, at, lead: LEAD_FRAMES });
    const last = found.filter((n) => n.on - 1 - START < at * step).pop()!;
    const next = stepEvent(B, at, { running: true });
    expect(next.plays).toBe(false);
    expect(Math.round((last.on - 1 - START) / step)).toBe(15);
    expect(Math.abs(last.off - 1 - START - 16.5 * step)).toBeLessThanOrEqual(1);
  });

  it('needs the write 32 frames ahead: the unit copies a step a sample into its tables', () => {
    const good = (lead: number) => {
      const { step, found } = run({ beatsPerSec: 2, at: 16, lead });
      const played = found.map((n) => ({ s: Math.round((n.on - 1 - START) / step), key: n.key, vel: n.vel }));
      return JSON.stringify(played) === JSON.stringify(expected(16, 40));
    };
    expect([0, 16, 33, 48, 64, 128, 200].map(good)).toEqual([false, false, true, true, true, true, true]);
    expect(LEAD_FRAMES).toBeGreaterThanOrEqual(33);
  });

  it('two peers switch on the same step; one that hears it late switches at once, at the right place', () => {
    for (const beatsPerSec of [2, 2.0085]) {
      const at = 16;
      const onTime = run({ beatsPerSec, at, lead: LEAD_FRAMES });
      const late = run({ beatsPerSec, at, lead: LEAD_FRAMES, late: 2.3 });
      const steps = (r: typeof onTime) => r.found.map((n) => ({ s: Math.round((n.on - 1 - START) / r.step), key: n.key, vel: n.vel, on: n.on }));
      // On time: the new pattern from its first step. Late: the old one for the steps it missed
      // (16 … 18), then the same notes on the same frames as the peer that was on time.
      expect(steps(onTime).filter((n) => n.s >= at).map(({ s, key, vel }) => ({ s, key, vel }))).toEqual(expected(at, 40).filter((n) => n.s >= at));
      expect(steps(late).filter((n) => n.s >= 19)).toEqual(steps(onTime).filter((n) => n.s >= 19));
      expect(steps(late).filter((n) => n.s < 19).map(({ s, key, vel }) => ({ s, key, vel }))).toEqual(expected(19, 19));
    }
  });
});
