// @vitest-environment node
/**
 * The Step Sequencer clocked by another dimension's Drum Sequencer, as a head plays it: the compiled
 * program inside the committed worklet runtime, its note layer running the drums' player silent
 * (`clockPlayer.ts`) and writing each hit into the module's clock controls (`ps_time.lib`).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { CLOCK_MESSAGE_TYPE, type ClockSetup } from '../../../../src/audio/modules/engines/faust/clockPlayer';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import { STEP_SEQUENCER_MANIFEST } from '../../../../src/audio/modules/midi-effects/stepSequencer/latest';
import { DEFAULT_PATTERN } from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { patternKey } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import type { DrumHit, DrumPattern, ParamValues } from '../../../../src/rack/types';

const SR = 48000;
const LANES = 4;
const START = 256;
/** 120 BPM: a beat is 24 000 samples, a sixteenth 6 000. */
const STEP = 6000;
const BEAT = 4 * STEP;
const KICK = 0;
const HAT = 4;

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

const LABELS = STEP_SEQUENCER_MANIFEST.render === 'faust' ? STEP_SEQUENCER_MANIFEST.dsp.controls : {};

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
});

/** Sixteen steps, every one on, note i on step i (chromatic from C3), half a step long. */
const MELODY: ParamValues = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [[patternKey('on', i), 1], [patternKey('note', i), i]]).flat());

const clockOf = (voices: number[], pattern: DrumPattern = DEFAULT_PATTERN, anchors: Array<[number, number]> = [[0, 0]]): ClockSetup => ({
  lead: { kind: 'drums', drums: { pattern, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false } }, lanes: voices, fallbackBeats: 0.25, windowBeats: 0, anchors,
});

function unit(values: ParamValues, clock: ClockSetup | null, from = 0): OfflineWorklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  const post = (key: string, value: number) => worklet.post({ type: 'param', data: { path: `/psVoice/${LABELS[key] ?? key}`, value }, frame: 0 });
  Object.entries({ length: 16, ...values }).forEach(([key, value]) => post(key, Number(value)));
  post('psTonalityRoot', 0);
  post('psTonalityMask', 4095);
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ positionBeats: from }) });
  if (clock) worklet.post({ type: CLOCK_MESSAGE_TYPE, slot: 0, clock });
  return worklet;
}

/** Lane 0's notes: where each starts (frames after START), its key and how long it sounds. */
function notes(out: Float32Array[]): Array<{ at: number; key: number; frames: number }> {
  const [gate, key] = [out[0], out[1]];
  const found: Array<{ at: number; key: number; frames: number }> = [];
  for (let f = 1; f < gate.length; f += 1) {
    if (!(gate[f] > 0 && gate[f - 1] <= 0)) continue;
    let end = f;
    while (end < gate.length && gate[end] > 0) end += 1;
    found.push({ at: f - START, key: key[f], frames: end - f });
  }
  return found;
}
const render = (worklet: OfflineWorklet, frames: number) => worklet.render(Math.ceil((START + frames) / 128) * 128);

describe('the Step Sequencer clocked by a Drum Sequencer', () => {
  it('on the Kick: one step per kick, in order, each half the span to the next', () => {
    const played = notes(render(unit(MELODY, clockOf([KICK])), 6 * BEAT));
    expect(played.map((n) => Math.round(n.at / STEP))).toEqual([0, 4, 8, 12, 16, 20]);
    expect(played.map((n) => n.key)).toEqual([60, 61, 62, 63, 64, 65]);
    // Length 0.5 of a step is half the span: half a beat.
    played.slice(1).forEach((n) => expect(Math.abs(n.frames - BEAT / 2)).toBeLessThanOrEqual(2));
  });

  it('on Kick + Open hat: walks faster where the hats are', () => {
    const played = notes(render(unit(MELODY, clockOf([KICK, HAT])), 2 * BEAT));
    expect(played.map((n) => Math.round(n.at / STEP))).toEqual([0, 2, 4, 6]);
    expect(played.map((n) => n.key)).toEqual([60, 61, 62, 63]);
  });

  it('Swing does nothing while clocked', () => {
    const straight = notes(render(unit(MELODY, clockOf([KICK, HAT])), 2 * BEAT));
    const swung = notes(render(unit({ ...MELODY, swing: 60 }, clockOf([KICK, HAT])), 2 * BEAT));
    expect(swung).toEqual(straight);
  });

  it('a drum Chance drops: the follower drops that step, it does not skip a note', () => {
    const hits: DrumHit[] = [0, 4, 8, 12].map((step) => [KICK, step, 100, 50, 1, 0]);
    const played = notes(render(unit(MELODY, clockOf([KICK], { v: 1, beats: [{ bars: 1, hits }] })), 16 * BEAT));
    expect(played.length).toBeGreaterThan(3);
    expect(played.length).toBeLessThan(13);
    // Every hit that plays is the next step: the melody walks on, note after note.
    expect(played.map((n) => n.key)).toEqual(played.map((_, i) => 60 + (i % 16)));
  });

  it('a late joiner lands on the step a continuous run plays there', () => {
    const continuous = notes(render(unit(MELODY, clockOf([KICK])), 8 * BEAT)).filter((n) => n.at >= 4 * BEAT);
    // Joined at beat 4, with the main thread's count there (4 kicks before it).
    const joined = notes(render(unit(MELODY, clockOf([KICK], DEFAULT_PATTERN, [[0, 0], [4, 4]]), 4), 4 * BEAT));
    expect(joined.map((n) => n.key)).toEqual(continuous.map((n) => n.key));
  });

  it('with no clock it steps on its note value, as before', () => {
    const played = notes(render(unit(MELODY, null), BEAT - STEP / 2));
    expect(played.map((n) => Math.round(n.at / STEP))).toEqual([0, 1, 2, 3]);
  });

  it('the source powered off: back on the note value at once', () => {
    const worklet = unit(MELODY, clockOf([KICK]));
    render(worklet, 2 * BEAT);
    worklet.post({ type: CLOCK_MESSAGE_TYPE, slot: 0, bypass: true });
    const after = notes(worklet.render(Math.ceil(BEAT / 128) * 128));
    // A sixteenth apart again.
    const gaps = after.slice(1).map((n, i) => Math.round((n.at - after[i].at) / STEP));
    expect(gaps.length).toBeGreaterThan(1);
    expect(gaps.every((g) => g === 1)).toBe(true);
  });
});
