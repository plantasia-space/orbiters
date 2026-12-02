// @vitest-environment node
/**
 * The Arpeggiator clocked by another dimension's Drum Sequencer, as a head plays it: the compiled
 * program inside the committed worklet runtime, its note layer running the drums' player silent
 * (`clockPlayer.ts`) and writing each hit into the module's clock controls (`ps_time.lib`).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { CLOCK_MESSAGE_TYPE, type ClockSetup } from '../../../../src/audio/modules/engines/faust/clockPlayer';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import { ARPEGGIATOR_MANIFEST } from '../../../../src/audio/modules/midi-effects/arpeggiator/latest';
import { DEFAULT_PATTERN } from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import type { ParamValues } from '../../../../src/rack/types';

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
process = nt.chainEntry(${LANES}) : library("arpeggiator.dsp")[SLOT = 0;].notes(${LANES}) : nt.toPlay(${LANES});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  artifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const LABELS = ARPEGGIATOR_MANIFEST.render === 'faust' ? ARPEGGIATOR_MANIFEST.dsp.controls : {};

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
});

const clockOf = (voices: number[], windowBeats = 0, anchors: Array<[number, number]> = [[0, 0]]): ClockSetup => ({
  lead: { kind: 'drums', drums: { pattern: DEFAULT_PATTERN, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false } }, lanes: voices, fallbackBeats: 0.25, windowBeats, anchors,
});

/** C, E and G held from the start; the arpeggio Up. */
function unit(values: ParamValues, clock: ClockSetup | null, from = 0): OfflineWorklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  const post = (key: string, value: number) => worklet.post({ type: 'param', data: { path: `/psVoice/${LABELS[key] ?? key}`, value }, frame: 0 });
  Object.entries(values).forEach(([key, value]) => post(key, Number(value)));
  post('psTonalityRoot', 0);
  post('psTonalityMask', 4095);
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ positionBeats: from }) });
  [60, 64, 67].forEach((pitch, i) => worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', id: `k${i}`, pitch, velocity: 1, source: 'room', dimension: 'I', time: 0 }));
  if (clock) worklet.post({ type: CLOCK_MESSAGE_TYPE, slot: 0, clock });
  return worklet;
}

/** Every lane's strikes after the transport starts, in sixteenths from it, with their keys. */
function strikes(out: Float32Array[]): Array<{ at: number; key: number }> {
  const found: Array<{ at: number; frame: number; key: number }> = [];
  for (let lane = 0; lane < LANES; lane += 1) {
    const [gate, key] = [out[3 * lane], out[3 * lane + 1]];
    for (let f = START + 1; f < gate.length; f += 1) if (gate[f] > 0 && gate[f - 1] <= 0) found.push({ frame: f, at: Math.round((f - START) / STEP), key: key[f] });
  }
  return found.sort((a, b) => a.frame - b.frame).map(({ at, key }) => ({ at, key }));
}
const render = (worklet: OfflineWorklet, frames: number) => worklet.render(Math.ceil((START + frames) / 128) * 128);

describe('the Arpeggiator clocked by a Drum Sequencer', () => {
  it('on the Kick: its next note per kick, in order', () => {
    const played = strikes(render(unit({}, clockOf([KICK])), 4 * BEAT - STEP));
    expect(played).toEqual([{ at: 0, key: 60 }, { at: 4, key: 64 }, { at: 8, key: 67 }, { at: 12, key: 60 }]);
  });

  it('Restart stays on the bar: the first hit of each bar starts the figure again', () => {
    // Kick + Open hat: a hit every second sixteenth, eight a bar; C E G from each bar's first.
    const played = strikes(render(unit({ restart: 2 }, clockOf([KICK, HAT], 4)), 8 * BEAT - STEP));
    const bar = [60, 64, 67, 60, 64, 67, 60, 64];
    expect(played.map((n) => n.at)).toEqual(Array.from({ length: 16 }, (_, i) => 2 * i));
    expect(played.map((n) => n.key)).toEqual([...bar, ...bar]);
  });

  it('Restart on the bar: a late joiner mid-bar plays where a continuous run does', () => {
    const continuous = strikes(render(unit({ restart: 2 }, clockOf([KICK, HAT], 4)), 8 * BEAT - STEP)).filter((n) => n.at >= 24);
    // Joined at beat 6 (two hits a beat before it: 12), half way through the second bar.
    const joined = strikes(render(unit({ restart: 2 }, clockOf([KICK, HAT], 4, [[0, 0], [6, 12]]), 6), 2 * BEAT - STEP));
    expect(joined.map((n) => n.key)).toEqual(continuous.map((n) => n.key));
    expect(joined[0].key).toBe(64);
  });

  it('without Restart the figure runs on across the bar', () => {
    const played = strikes(render(unit({}, clockOf([KICK, HAT])), 8 * BEAT - STEP));
    expect(played.map((n) => n.key)).toEqual(Array.from({ length: 16 }, (_, i) => [60, 64, 67][i % 3]));
  });

  it('Swing does nothing while clocked', () => {
    const straight = strikes(render(unit({}, clockOf([KICK, HAT])), 2 * BEAT));
    const swung = strikes(render(unit({ swing: 60 }, clockOf([KICK, HAT])), 2 * BEAT));
    expect(swung).toEqual(straight);
  });

  it('with no clock it steps on its note value, as before', () => {
    const played = strikes(render(unit({}, null), BEAT - STEP / 2));
    expect(played).toEqual([{ at: 0, key: 60 }, { at: 1, key: 64 }, { at: 2, key: 67 }, { at: 3, key: 60 }]);
  });
});
