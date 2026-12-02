// @vitest-environment node
/**
 * Axis Notes, compiled as a voice's note head plays it (the entry, then the generator) and rendered
 * through the committed worklet runtime on the transport's beat. The main thread's arithmetic
 * (notes.ts) is the oracle: the key a voice strikes is the one keyIn says the Pitch input picks.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import { CLOCK_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/clockPlayer';
import { DEFAULT_PATTERN } from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import axisNotesModule, { AXIS_NOTES_MANIFEST } from '../../../../src/audio/modules/midi-effects/axisNotes/latest';
import { keyIn, tonalityOf, voiceOf } from '../../../../src/audio/modules/midi-effects/axisNotes/v1/notes';
import { enumOptions, isMappable, findParam, slotNotes, validateDefinition } from '../../../../src/audio/modules/schema';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { scaleMask, type Tonality } from '../../../../src/sync/tonality';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
const LANES = 4;
const START = 256;
/** 120 BPM: a sixteenth is 6 000 samples. */
const STEP = 6000;
const C_MAJOR: Tonality = { root: 0, scale: 'major' };

const artifacts: Record<number, FaustArtifact> = {};

async function compile(random: 1 | 2): Promise<FaustArtifact> {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : library("axisNotes.dsp")[SLOT = 0; RANDOM = ${random};].notes(${LANES}) : nt.toPlay(${LANES});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  return { processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui), wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4 };
}

beforeAll(async () => {
  artifacts[1] = await compile(1);
  artifacts[2] = await compile(2);
}, 180000);

const LABELS: Readonly<Record<string, string>> = AXIS_NOTES_MANIFEST.render === 'faust' ? AXIS_NOTES_MANIFEST.dsp.controls : {};
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(AXIS_NOTES_MANIFEST, key).findIndex((option) => option.value === value));

const transport = (positionBeats = 0): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 },
});

/** A worklet with its values (some from a frame: an axis moving), in C major, the transport running. */
function unit(values: ParamValues, later: { at: number; values: ParamValues }[] = [], random: 1 | 2 = 1, from = 0): OfflineWorklet {
  const worklet = createOfflineWorklet(artifacts[random], { sampleRate: SR });
  const post = (vals: ParamValues, frame: number) => Object.entries(vals).forEach(([key, value]) => {
    worklet.post({ type: 'param', data: { path: `/psVoice/${LABELS[key]}`, value: sent(key, value as number | string) }, frame });
  });
  post(values, 0);
  worklet.post({ type: 'param', data: { path: '/psVoice/psTonalityRoot', value: 0 }, frame: 0 });
  worklet.post({ type: 'param', data: { path: '/psVoice/psTonalityMask', value: scaleMask('major') }, frame: 0 });
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport(from) });
  later.forEach(({ at, values: vals }) => post(vals, at));
  return worklet;
}

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
interface Strike { step: number; key: number; vel: number; frames: number }

/** Lane `lane`'s strikes: where its gate rises, the key and velocity, and how many frames it stays up. */
function strikes(out: Float32Array[], lane = 0): Strike[] {
  const gate = out[lane * 3];
  const key = out[lane * 3 + 1];
  const vel = out[lane * 3 + 2];
  const found: Strike[] = [];
  for (let f = 1; f < gate.length; f += 1) {
    if (!(gate[f] > 0 && gate[f - 1] <= 0)) continue;
    let end = f;
    while (end < gate.length && gate[end] > 0) end += 1;
    found.push({ step: Math.round((f - 1 - START) / STEP), key: key[f], vel: vel[f], frames: end - f });
  }
  return found;
}

const render = (worklet: OfflineWorklet, steps: number) => worklet.render(blocks(START + steps * STEP + 2));
const mirrorKey = (values: ParamValues, v = 0) => keyIn(voiceOf(values, v, tonalityOf(values, C_MAJOR)), Number(values.pitch ?? 50) / 100);

describe('Axis Notes: the definition', () => {
  it('is valid, in the catalogue, and binds every parameter it plays to a control', () => {
    expect(validateDefinition(axisNotesModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.axisNotes')).toBe(axisNotesModule);
  });

  it('compiles Random out while it is off: no draw, no Random control', () => {
    const labels = (random: 1 | 2) => JSON.stringify(artifacts[random].paramAddresses);
    expect(labels(1)).not.toMatch(/chance|velRandom|lenRandom/);
    expect(labels(2)).toMatch(/chance/);
    // Random's switch reaches the composer as a program constant, as a slot's shape.
    expect(slotNotes(AXIS_NOTES_MANIFEST, {})).toEqual({ kind: 'generator', lanesPerLane: 1, constants: { RANDOM: 1 } });
    expect(slotNotes(AXIS_NOTES_MANIFEST, { randomOn: 'on' })).toEqual({ kind: 'generator', lanesPerLane: 1, constants: { RANDOM: 2 } });
  });

  it('lets an axis map the Expression controls, which the host plays and the .dsp never sees', () => {
    for (const key of ['modWheel', 'pressure', 'slideAmount']) expect(isMappable(findParam(AXIS_NOTES_MANIFEST, key))).toBe(true);
    expect(LABELS).not.toHaveProperty('modWheel');
  });
});

describe('Axis Notes: on the grid, when it moves', () => {
  it('plays once at Start, then nothing while the input stands still', () => {
    const values = { pitch: 50 };
    const played = strikes(render(unit(values), 8));
    expect(played.map((s) => [s.step, s.key])).toEqual([[0, mirrorKey(values)]]);
  });

  it('plays the new note on the next step once the input moves onto it, and nothing for a move inside one note', () => {
    const at = START + 2 * STEP + 1000;
    const out = render(unit({ pitch: 50 }, [{ at, values: { pitch: 51 } }, { at: START + 4 * STEP + 500, values: { pitch: 90 } }]), 8);
    const played = strikes(out);
    // 50 → 51 % stays on the same note of C3 … C5 in C major (15 notes); 90 % is another.
    expect(mirrorKey({ pitch: 51 })).toBe(mirrorKey({ pitch: 50 }));
    expect(played.map((s) => [s.step, s.key])).toEqual([[0, mirrorKey({ pitch: 50 })], [5, mirrorKey({ pitch: 90 })]]);
  });

  it('strikes the key the main thread says, across the range, in the tonality', () => {
    for (const pitch of [0, 13, 37, 64, 88, 100]) {
      const values = { pitch, low1: 55, high1: 79 };
      const [first] = strikes(render(unit(values), 1));
      expect(first.key).toBe(mirrorKey(values));
    }
    // High under Low runs the range downwards.
    const down = { pitch: 0, low1: 84, high1: 60 };
    expect(strikes(render(unit(down), 1))[0].key).toBe(84);
  });

  it('gives each voice its own range, velocity and length, from the same inputs', () => {
    const values = { pitch: 25, velocity: 100, length: 0, voice2: 'on', voice3: 'on' };
    const out = render(unit(values), 4);
    const [one] = strikes(out, 0);
    const [two] = strikes(out, 1);
    const [three] = strikes(out, 2);
    expect([one.key, two.key, three.key]).toEqual([mirrorKey(values, 0), mirrorKey(values, 1), mirrorKey(values, 2)]);
    expect([one.vel, two.vel, three.vel]).toEqual([110, 100, 90]);
    // Length 0 %: each voice's Low length in steps (1/2, 1, 1/4).
    expect([one.frames, two.frames, three.frames].map((f) => Math.round(f / (STEP / 4)) / 4)).toEqual([0.5, 1, 0.25]);
  });

  it('plays nothing on a voice that is off', () => {
    expect(strikes(render(unit({ pitch: 25 }), 2), 1)).toEqual([]);
  });
});

describe('Axis Notes: Random', () => {
  it('Chance 0 % plays nothing, 100 % everything', () => {
    expect(strikes(render(unit({ randomOn: 'on', chance: 0 }, [], 2), 2))).toEqual([]);
    expect(strikes(render(unit({ randomOn: 'on', chance: 100 }, [], 2), 2))).toHaveLength(1);
  });
});

describe('Axis Notes: Expression', () => {
  const play = axisNotesModule.expression!;
  it('hands nothing while off, and the mod wheel and pressure as set while on', () => {
    expect(play({ modWheel: 40 })).toBeNull();
    expect(play({ expressionOn: 'on', modWheel: 40, pressure: 75 })).toEqual({ mod: 0.4, pressure: 0.75 });
  });

  it('Slide: a held note follows the Pitch input from the note it holds, after the gate rises on the whole note', () => {
    // C3 … C5 in C major: 15 notes, a note every 1/14. Pitch on C4 (50 %), then a third of the way to D4.
    const between = 50 + (100 / 14) / 3;
    const values = { pitch: 50, expressionOn: 'on', slide: 'on', slideAmount: 100, lenLow1: 16, lenHigh1: 16 };
    const out = render(unit(values, [{ at: START + STEP / 2, values: { pitch: between } }]), 1);
    const key = out[1];
    const [strike] = strikes(out);
    expect(strike.key).toBe(72);
    // Inside the step, past the change: C4 bent a third of the way to D4 (two semitones).
    expect(key[START + STEP - 10]).toBeCloseTo(72 + 2 / 3, 2);
    // Off: the key holds.
    const still = render(unit({ ...values, slide: 'off' }, [{ at: START + STEP / 2, values: { pitch: between } }]), 1)[1];
    expect(still[START + STEP - 10]).toBe(72);
  });
});

describe('Axis Notes: the first step after a start mid-step', () => {
  it('strikes on the next boundary even with the input standing still', () => {
    // Started a tenth of a beat in: the next sixteenth starts the line.
    const played = strikes(render(unit({ pitch: 50 }, [], 1, 0.1), 3));
    expect(played).toHaveLength(1);
    expect(played[0].key).toBe(mirrorKey({ pitch: 50 }));
  });
});

describe('Axis Notes: the main thread picks as the unit does', () => {
  it('breaks a tie as the unit does (half to even, on the whole degree), whatever Low is', () => {
    // Two notes each time: 50 % is exactly between them.
    for (const [low1, high1] of [[60, 62], [62, 64], [64, 65], [65, 67]]) {
      const values = { pitch: 50, low1, high1 };
      expect(strikes(render(unit(values), 1))[0].key).toBe(mirrorKey(values));
    }
  });

  it('plays the scale\'s next note when the range holds none', () => {
    const values = { pitch: 50, low1: 61, high1: 61 };
    expect(mirrorKey(values)).toBe(62);
    expect(strikes(render(unit(values), 1))[0].key).toBe(62);
  });
});

describe('Axis Notes: its panel', () => {
  const ranges = (values: ParamValues, page = 0) => {
    const group = modulePanelProps(axisNotesModule, values, { pages: { ranges: page }, onPageChange: () => {}, onParamChange: () => {} }).groups.find((g) => g.id === 'ranges')!;
    return group.pages![page].table!;
  };

  // A design library from 0.60 draws a range cell; an older one gets the two ends as number boxes.
  const ends = (cells: readonly unknown[]) => {
    const [first, second] = cells as { kind: string; low?: { id: string }; high?: { id: string }; control?: { id: string } }[];
    return first.kind === 'range' ? [first.low!.id, first.high!.id] : [first.control!.id, second.control!.id];
  };

  it('draws each voice\'s three ranges, Low and High the same way round on every row', () => {
    const table = ranges({});
    expect(table.rows.map((row) => row.label)).toEqual(['Notes', 'Velocity', 'Length']);
    expect(table.rows.map((row) => ends(row.cells))).toEqual([['low1', 'high1'], ['velLow1', 'velHigh1'], ['lenLow1', 'lenHigh1']]);
  });

  it('monitors where each input lands, where the library draws range cells', () => {
    const rows = ranges({ pitch: 100, velocity: 0, length: 100 }).rows;
    const cells = rows.map((row) => row.cells[0] as unknown as { kind: string; live?: number; liveText?: string; low: { log?: boolean } });
    if (cells[0].kind !== 'range') return;
    const [notes, velocity, length] = cells;
    expect([notes.live, notes.liveText]).toEqual([84, 'C5']);
    expect(velocity.live).toBe(40);
    expect(length.live).toBe(4);
    expect(length.low.log).toBe(true);
  });
});

describe('Axis Notes: clocked by another dimension', () => {
  /** Clocked on a Drum Sequencer's Kick (beat 0, then every fourth sixteenth). */
  const clocked = (worklet: OfflineWorklet) => {
    worklet.post({ type: CLOCK_MESSAGE_TYPE, slot: 0, clock: {
      lead: { kind: 'drums', drums: { pattern: DEFAULT_PATTERN, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false } }, lanes: [0], fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0]],
    } });
    return worklet;
  };

  it('Repeat on hits off: a move lands on the next hit, not the next step of the grid', () => {
    const later = [{ at: START + STEP + 1000, values: { pitch: 90 } }];
    const onGrid = strikes(render(unit({ pitch: 50, repeat: 'off' }, later), 8));
    const onKick = strikes(render(clocked(unit({ pitch: 50, repeat: 'off' }, later)), 8));
    expect(onGrid.map((s) => s.step)).toEqual([0, 2]);
    expect(onKick.map((s) => [s.step, s.key])).toEqual([[0, mirrorKey({ pitch: 50 })], [4, mirrorKey({ pitch: 90 })]]);
  });

  it('Repeat on hits (the default): every hit plays the note the Pitch is on, still or not', () => {
    const later = [{ at: START + STEP + 1000, values: { pitch: 90 } }];
    const onKick = strikes(render(clocked(unit({ pitch: 50 }, later)), 12));
    const high = mirrorKey({ pitch: 90 });
    expect(onKick.map((s) => [s.step, s.key])).toEqual([[0, mirrorKey({ pitch: 50 })], [4, high], [8, high], [12, high]]);
  });

  it('Playing on hits, a still Pitch is silence even with Repeat on: a rest stays a rest', () => {
    const worklet = unit({ pitch: 50 });
    worklet.post({ type: CLOCK_MESSAGE_TYPE, slot: 0, clock: {
      lead: { kind: 'drums', drums: { pattern: DEFAULT_PATTERN, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false } }, lanes: [0], fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0]], gate: true,
    } });
    const later = [{ at: START + 5 * STEP + 1000, values: { pitch: 90 } }];
    const moved = unit({ pitch: 50 }, later);
    moved.post({ type: CLOCK_MESSAGE_TYPE, slot: 0, clock: {
      lead: { kind: 'drums', drums: { pattern: DEFAULT_PATTERN, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false } }, lanes: [0], fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0]], gate: true,
    } });
    // Still: only the first step after Play. Moved: the move lands on the next own step a kick is in.
    expect(strikes(render(worklet, 12)).map((s) => s.step)).toEqual([0]);
    expect(strikes(render(moved, 12)).map((s) => [s.step, s.key])).toEqual([[0, mirrorKey({ pitch: 50 })], [8, mirrorKey({ pitch: 90 })]]);
  });

  it('Repeat on hits does nothing on the grid: a still Pitch is silence', () => {
    expect(strikes(render(unit({ pitch: 50 }), 8)).map((s) => s.step)).toEqual([0]);
  });
});
