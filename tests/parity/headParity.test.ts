// @vitest-environment node
/**
 * Edit/play parity: an Orbiter sounds in play mode as its author heard it in the Studio.
 *
 * Audio effects need no check here: both modes run them as the same units through one owner. A note
 * head is where the two differ. The Studio plays the note modules and the instrument as ONE program;
 * a release files them as TWO (notes, then instrument), shrunk, and play mode reads them back and
 * chains them in one processor. Both come from the same `.dsp`, so they must put out the same sound,
 * post the same notes and answer at the same addresses, for every instrument the catalog offers, alone
 * and behind each kind of note module.
 *
 * A difference is reported by how loud it is against the reference, overall and per octave band
 * (`compare.ts`), naming the head and the band. The last test alters one module on one side only and
 * proves the check catches it.
 *
 * Slow (every head is compiled twice): `npm run test:parity`, outside `npm test`.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../audio/libFaust';
import { createOfflineWorklet, BLOCK, type OfflineWorklet } from '../audio/notes/offlineWorklet';
import { compareRenders, describeFailing, NULL_LIMIT_DB } from './compare';

import { DSP_SOURCES, DSP_LIBRARIES, FAUSTWASM_VERSION } from '../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import {
  buildVoiceProgram, exportHead, HEAD_PROGRAM_NAME, MAX_NOTE_LANES, type HeadExportTools, type VoiceSlot,
} from 'entangled-worlds-orbiters-shared/faust';
import { collectParamAddresses, type FaustArtifact, type FaustUiItem } from '../../src/audio/modules/engines/faust/faustArtifact';
import { COMPILE_OPTIONS } from '../../src/audio/modules/engines/faust/faustCompiler';
import { SOURCES_FINGERPRINT } from '../../src/audio/modules/engines/faust/generated/sources-fingerprint.js';
import { HEAD_RUNTIME_VERSION } from '../../src/audio/modules/engines/faust/headRuntime';
import { NOTE_MESSAGE_TYPE, TAP_MESSAGE_TYPE } from '../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../src/audio/modules/engines/faust/musicalTime';
import {
  SAMPLES_OPTION, SAMPLES_READY_TYPE, SAMPLES_URL, samplesFloats, type SamplesMessage,
} from '../../src/audio/modules/engines/faust/samplesProcessor';
import { readReleasedPrograms, releasedHead } from '../../src/audio/modules/engines/faust/releasedPrograms';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import { isFaustDefinition, listParams, slotNotes, type FaustModuleDefinition, type ParamValues } from '../../src/audio/modules/schema';
import { DRUMS_MESSAGE_TYPE, type DrumsSetup } from '../../src/audio/modules/engines/faust/drumPlayer';
import { DEFAULT_PATTERN, slotNumber } from '../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { instrumentMessage } from '../../src/audio/samples/instrumentData';
import { WAVETABLE_FLOATS, wavetablesMessage } from '../../src/audio/wavetables/load';
import { shrinkWasm, SHRINK_VERSION } from '../../scripts/shrinkWasm';

const SR = 48000;
/** The built-in wavetables, as the app loads them (read in `beforeAll`). */
let TABLES: Float32Array;
const FRAMES = 400 * BLOCK;

// ---------------------------------------------------------------------------------------------
// The heads: every note instrument and every note module the catalog offers, at their defaults.
// ---------------------------------------------------------------------------------------------

const faustModules = MODULE_CATALOG.list().filter((d): d is FaustModuleDefinition => isFaustDefinition(d));
const slotOf = (definition: FaustModuleDefinition, params: ParamValues = {}): VoiceSlot => ({
  dspFileName: definition.manifest.dsp.file,
  notes: slotNotes(definition.manifest, params),
});
const noteSlots = (kind: 'instrument' | 'generator' | 'midi') => faustModules
  .map((definition) => ({ name: definition.manifest.type, slot: slotOf(definition), definition }))
  .filter(({ slot }) => slot.notes?.kind === kind);

const INSTRUMENTS = noteSlots('instrument');
const GENERATORS = noteSlots('generator');
const MIDI_EFFECTS = noteSlots('midi');
// Not asserted here: a renamed `.dsp` must fail the catalog test below, not crash the collection.
const byFile = (list: typeof INSTRUMENTS, file: string) => list.find(({ slot }) => slot.dspFileName === file);
/** The front every instrument is heard behind: one generator, one MIDI effect that adds lanes. */
const ARPEGGIATOR = byFile(GENERATORS, 'arpeggiator.dsp');
const CHORD = byFile(MIDI_EFFECTS, 'chord.dsp');
/** The instrument every note module is heard in front of. */
const SUBTRACTIVE = byFile(INSTRUMENTS, 'subtractive.dsp');

/** An instrument behind `front`, at the most voices whose lanes still fit (as an author would set it). */
const behind = (front: VoiceSlot, { slot, definition }: typeof INSTRUMENTS[number]): VoiceSlot => {
  const per = front.notes?.kind === 'instrument' ? 1 : front.notes?.lanesPerLane ?? 1;
  const polyphony = slot.notes?.kind === 'instrument' ? slot.notes.polyphony : 1;
  return polyphony * per <= MAX_NOTE_LANES ? slot : slotOf(definition, { polyphony: Math.floor(MAX_NOTE_LANES / per) });
};

/**
 * A head, and for a kit the Drum Sequencer that plays it: a player inside the kit's own processor
 * (`drumPlayer.ts`), not a program in the head, so both runtimes get the same pattern as a message.
 */
interface Head { label: string; slots: VoiceSlot[]; instrument: FaustModuleDefinition; drums?: boolean }

const DRUM_SEQUENCER = MODULE_CATALOG.list().find((definition) => definition.manifest.type === 'Drum sequencer');
const drumsSetup = (): DrumsSetup => ({
  pattern: DEFAULT_PATTERN,
  values: Object.fromEntries(listParams(DRUM_SEQUENCER!.manifest).map(({ param }) => [param.key, param.default])) as ParamValues,
  seed: 1, slot: slotNumber('parity'), dimension: 'I', bypass: false,
});

const HEADS: Head[] = !(ARPEGGIATOR && CHORD && SUBTRACTIVE && DRUM_SEQUENCER) ? [] : [
  ...INSTRUMENTS.flatMap((entry) => [
    { label: `${entry.name} alone`, slots: [entry.slot], instrument: entry.definition },
    // A kit is played from the Drum Sequencer; a pitched instrument from the Arpeggiator.
    entry.definition.kit
      ? { label: `${DRUM_SEQUENCER.manifest.type} → ${entry.name}`, slots: [entry.slot], instrument: entry.definition, drums: true }
      : { label: `${ARPEGGIATOR.name} → ${entry.name}`, slots: [ARPEGGIATOR.slot, behind(ARPEGGIATOR.slot, entry)], instrument: entry.definition },
    { label: `${CHORD.name} → ${entry.name}`, slots: [CHORD.slot, behind(CHORD.slot, entry)], instrument: entry.definition },
  ]),
  ...[...GENERATORS, ...MIDI_EFFECTS]
    .filter(({ slot }) => slot !== ARPEGGIATOR.slot && slot !== CHORD.slot)
    .map(({ name, slot }) => ({ label: `${name} → ${SUBTRACTIVE.name}`, slots: [slot, behind(slot, SUBTRACTIVE)], instrument: SUBTRACTIVE.definition })),
];

// ---------------------------------------------------------------------------------------------
// The two runtimes.
// ---------------------------------------------------------------------------------------------

type Compile = HeadExportTools['compile'];

/** A compiler with the modules and our libraries mounted; `sources` replaces some `.dsp` text. */
async function compilerWith(fw: typeof FaustWasm, sources: Record<string, string> = {}): Promise<Compile> {
  const libFaust = await loadLibFaust(fw);
  Object.entries({ ...DSP_SOURCES, ...sources }).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  return async (name, source) => {
    // faustwasm keeps factories by the program's own text, whatever the mounted `.dsp` hold: a
    // compiler with other sources would be handed the first one's program.
    (fw.FaustCompiler as unknown as { gFactories: Map<string, unknown> }).gFactories.clear();
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(compiler, name, source, COMPILE_OPTIONS);
    const factory = generator.factory!;
    return { code: factory.code, json: factory.json, shaKey: factory.shaKey };
  };
}

/** The Studio: the head as one program, composed in the page. */
async function studioHead(compile: Compile, slots: VoiceSlot[]): Promise<FaustArtifact> {
  const factory = await compile(HEAD_PROGRAM_NAME, buildVoiceProgram({ voiceName: HEAD_PROGRAM_NAME, slots }));
  const dspMeta = JSON.parse(factory.json);
  return {
    processorName: factory.shaKey, dspName: HEAD_PROGRAM_NAME, dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}

/**
 * Play mode: the head exported at release (compiled, shrunk, filed as JSON), then read back by the
 * same code play mode downloads a release's programs with.
 */
async function releasedFiles(compile: Compile, slots: VoiceSlot[], sources = SOURCES_FINGERPRINT): Promise<FaustArtifact> {
  const head = await exportHead(slots, {
    compile,
    shrink: shrinkWasm,
    stamp: { runtime: HEAD_RUNTIME_VERSION, faust: FAUSTWASM_VERSION, options: COMPILE_OPTIONS, shrink: SHRINK_VERSION, sources },
  });
  const address = (sources: string, key: string) => `https://programs.test/${sources}/${key}.json`;
  const files = new Map<string, string>();
  for (const part of [head.notes, head.instrument]) if (part) files.set(address(head.stamp.sources, part.key), JSON.stringify(part.artifact));
  const load = (async (url: string) => {
    const body = files.get(url);
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => JSON.parse(body!) };
  }) as unknown as typeof fetch;
  const programs = readReleasedPrograms(JSON.parse(JSON.stringify({
    runtime: head.stamp.runtime, sources: head.stamp.sources,
    heads: { I: { notes: head.notes?.key ?? null, instrument: head.instrument.key, heavy: head.instrument.heavy } },
  })));
  const played = await releasedHead(programs, slots, { address, load });
  if (!played) throw new Error('[parity] play mode found no program in the release for this head');
  return played;
}

// ---------------------------------------------------------------------------------------------
// One performance, played into either.
// ---------------------------------------------------------------------------------------------

const sine = (hz: number, seconds: number) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / SR));

/** What an instrument reads its sound from, loaded as the app loads it. */
function samplesFor(slots: VoiceSlot[]): { floats: number; message: SamplesMessage } | null {
  const file = slots.at(-1)!.dspFileName;
  if (file === 'sampler.dsp') {
    const zone = { lokey: 0, hikey: 127, lovel: 0, hivel: 127, root: 69, gain: 0, rr: 0, audio: sine(440, 1) };
    return { floats: samplesFloats(SR * 2, SAMPLES_URL), message: instrumentMessage('parity', [zone], SR) };
  }
  if (file === 'wavetable.dsp') {
    return { floats: WAVETABLE_FLOATS, message: wavetablesMessage(TABLES, SR) };
  }
  return null;
}

/** Each program's controls: two of every slot, moved inside a block, so smoothing and the seam are heard. */
function movesFor(artifact: FaustArtifact, slots: VoiceSlot[]): Array<[path: string, value: number, frame: number]> {
  const controls: FaustUiItem[] = [];
  const walk = (items: FaustUiItem[]) => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address && typeof item.min === 'number' && typeof item.max === 'number' && item.max > item.min && /slider|nentry/.test(item.type)) controls.push(item);
  });
  walk(artifact.dspMeta.ui as FaustUiItem[]);
  return slots.flatMap((_, index) => {
    const own = controls.filter((item) => item.address!.includes(`/s${index}/`));
    return [own[0], own[Math.floor(own.length / 2)]].filter(Boolean).map((item, k): [string, number, number] => [
      item.address!, item.min! + (item.max! - item.min!) * (k ? 0.3 : 0.7), 9001 + 7919 * (index * 2 + k),
    ]);
  });
}

interface Performance { out: Float32Array[]; taps: unknown[] }

/** Keys a kit has pads on (General MIDI kick, snare, closed hat); any keys for the rest. */
const KIT_KEYS = [36, 38, 42];
const KEYS = [60, 64, 67];

function perform(artifact: FaustArtifact, { slots, instrument, drums }: Head, moves: Array<[string, number, number]>): Performance {
  const samples = samplesFor(slots);
  const worklet: OfflineWorklet = createOfflineWorklet(artifact, {
    sampleRate: SR, ...(samples ? { processorOptions: { [SAMPLES_OPTION]: { floats: samples.floats } } } : {}),
  });
  if (samples) {
    const ready = () => (worklet.processor.port as unknown as { sent: Array<{ type?: string }> }).sent.some((m) => m?.type === SAMPLES_READY_TYPE);
    worklet.post(samples.message);
    for (let i = 0; i < 400 && !ready(); i += 1) worklet.render(BLOCK);
    if (!ready()) throw new Error('[parity] the instrument never took its samples');
  }
  // A kit's pads at their defaults, as the engine sends them.
  if (instrument.kit) worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'kit', pads: instrument.kit({}, { sampleRate: SR }) });
  if (drums) worklet.post({ type: DRUMS_MESSAGE_TYPE, drums: drumsSetup() });
  const start = worklet.currentFrame;
  const transport: TransportMessage = { epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: start + 256, tempoBpm: 120, bar: { n: 4, d: 1 } };
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport });
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'mode' });
  // Off the block grid on purpose: every write has to land on its own sample in both.
  // The Drum Sequencer plays alone: what sounds is its pattern, not keys.
  const keys = drums ? [] : instrument.kit ? KIT_KEYS : KEYS;
  keys.map((pitch, index) => [pitch, [300, 1001, 5003][index]]).forEach(([pitch, frame], index) => worklet.post({
    type: NOTE_MESSAGE_TYPE, op: 'on', id: `k${index}`, pitch, velocity: 0.8, time: (start + frame) / SR, source: 'keys', dimension: 'I',
  }));
  moves.forEach(([path, value, frame]) => worklet.post({ type: 'param', data: { path, value }, frame: start + frame }));
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', id: 'k1', time: (start + 30011) / SR });
  const out = worklet.render(FRAMES);
  const taps = (worklet.processor.port as unknown as { sent: Array<{ type?: string }> }).sent.filter((m) => m?.type === TAP_MESSAGE_TYPE);
  return { out, taps };
}

const loudest = (channels: Float32Array[]) => channels.reduce((max, channel) => channel.reduce((m, s) => Math.max(m, Math.abs(s)), max), 0);

/** Both runtimes, one head: what differs, said in one line per kind of difference (empty when none). */
/**
 * `sources`: the fingerprint the release is filed under. Play mode keeps what it downloaded by
 * fingerprint and key, so other sources must say so, as a real release's fingerprint would.
 */
async function differences(studio: Compile, release: Compile, head: Head, sources?: string): Promise<string[]> {
  const { label, slots } = head;
  const one = await studioHead(studio, slots);
  const two = await releasedFiles(release, slots, sources);
  const found: string[] = [];
  const addresses = (artifact: FaustArtifact) => [...artifact.paramAddresses].sort().join('\n');
  if (addresses(one) !== addresses(two)) found.push(`${label}: the controls answer at other addresses`);
  if (one.dspMeta.outputs !== two.dspMeta.outputs) found.push(`${label}: ${one.dspMeta.outputs} outputs in the Studio, ${two.dspMeta.outputs} released`);
  if (found.length) return found;

  const moves = movesFor(one, slots);
  const reference = perform(one, head, moves);
  const released = perform(two, head, moves);
  if (loudest(reference.out) < 1e-3) found.push(`${label}: silent in the Studio, nothing to compare`);
  if (JSON.stringify(reference.taps) !== JSON.stringify(released.taps)) found.push(`${label}: other notes reported (${reference.taps.length} taps against ${released.taps.length})`);
  const comparison = compareRenders(reference.out, released.out, SR);
  if (comparison.failing.length) {
    const module = slots.length > 1 ? 'the note modules or the instrument' : 'the instrument';
    found.push(`${label}: ${module} sound${slots.length > 1 ? '' : 's'} different released, ${describeFailing(comparison)} (null ${comparison.nullDb.toFixed(1)} dB)`);
  }
  return found;
}

// ---------------------------------------------------------------------------------------------

let fw: typeof FaustWasm;
let compile: Compile;

beforeAll(async () => {
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  compile = await compilerWith(fw);
  // Node's own module, loaded by name: this project's types don't include Node's.
  const fs: string = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fs) as { readFileSync(path: URL): Uint8Array };
  const bytes = readFileSync(new URL('../../src/audio/wavetables/wavetables.f32', import.meta.url));
  TABLES = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}, 300000);

describe('the catalog, as this check covers it', () => {
  it('finds every note instrument and note module, and the front each instrument is heard behind', () => {
    expect(INSTRUMENTS.length).toBeGreaterThanOrEqual(5);
    expect(GENERATORS.length + MIDI_EFFECTS.length).toBeGreaterThanOrEqual(5);
    expect(ARPEGGIATOR, 'arpeggiator.dsp').toBeDefined();
    expect(CHORD, 'chord.dsp').toBeDefined();
    expect(SUBTRACTIVE, 'subtractive.dsp').toBeDefined();
    expect(DRUM_SEQUENCER, 'the Drum sequencer').toBeDefined();
  });
});

describe('a head plays the same in the Studio and from its release', () => {
  it.each(HEADS.map((head) => [head.label, head] as const))('%s', async (_label, head) => {
    expect(await differences(compile, compile, head)).toEqual([]);
  }, 600000);
});

describe('the check itself', () => {
  it('fails, naming the head and the bands, when one module differs on one side only', async () => {
    // A shelf above 4 kHz in the released Subtractive only: heard in the top bands, not the bottom ones.
    const file = 'subtractive.dsp';
    const altered = DSP_SOURCES[file as keyof typeof DSP_SOURCES] as string;
    const tail = 'fi.dcblockerat(5) <: _, _';
    expect(altered.split(tail)).toHaveLength(2);
    const release = await compilerWith(fw, { [file]: altered.replace(tail, 'fi.dcblockerat(5) : fi.high_shelf(3, 4000) <: _, _') });

    const [arpeggiator, subtractive] = [ARPEGGIATOR!, SUBTRACTIVE!];
    const found = await differences(compile, release, { label: `${arpeggiator.name} → ${subtractive.name}`, slots: [arpeggiator.slot, behind(arpeggiator.slot, subtractive)], instrument: subtractive.definition }, `${SOURCES_FINGERPRINT.slice(0, -1)}${SOURCES_FINGERPRINT.endsWith('0') ? '1' : '0'}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`^${arpeggiator.name} → ${subtractive.name}: `));
    const named = new Map([...found[0].matchAll(/(\d+(?:\.\d+)?) Hz band (-?[\d.]+) dB/g)].map((m) => [Number(m[1]), Number(m[2])]));
    expect([...named.keys()][0], 'the loudest difference is in the shelf').toBeGreaterThanOrEqual(4000);
    expect(named.has(4000), 'the 4 kHz band is named').toBe(true);
    // The shelf's phase reaches every band; its level only the top ones. A band not named is under the limit.
    expect(named.get(4000)! - (named.get(31.5) ?? NULL_LIMIT_DB)).toBeGreaterThan(20);
    console.info(`[parity] the altered Subtractive: ${found[0]}`);
  }, 600000);
});
