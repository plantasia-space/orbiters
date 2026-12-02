// @vitest-environment node
/**
 * The engine's note heads: which slots make a head, when it compiles, and where values, bypass and
 * notes go. The browser compile is replaced by a recording stand-in (the MIDI chain test compiles
 * for real); the units are the real notes units on a recording context.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '../fakeWorklet';

import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import type { FaustArtifact, FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';
import type { FaustContext } from '../../../src/audio/modules/engines/faust/faustHost';
import { NOTE_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { createNoteHeads } from '../../../src/audio/modules/engines/faust/noteHeads';
import { createModuleRegistry } from '../../../src/audio/modules/registry';
import { TEST_NOTE_MODULES } from '../../../src/audio/modules/devNoteModules';
import audioPlayerModule from '../../../src/audio/modules/instruments/audioPlayer/latest';
import fmModule from '../../../src/audio/modules/instruments/fm/latest';
import drumSequencerModule from '../../../src/audio/modules/midi-effects/drumSequencer/latest';
import { DRUMS_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/drumPlayer';
import { joinNotesRoom, roomSeedOf } from '../../../src/audio/notes/notesRoom';
import { scaleMask, type Tonality } from '../../../src/sync/tonality';

/** What the stand-in compiler hands back: the test instrument's program, as a composed head's. */
const composedUi: FaustUiItem[] = [
  ...(noteTest.dspMeta.ui as FaustUiItem[]),
  { type: 'nentry', label: 'psNotesRoom', address: '/noteTest/s0/psNotesRoom', meta: [{ ps_notes: 'room' }] },
  { type: 'nentry', label: 'psTonalityRoot', address: '/noteTest/s0/psTonalityRoot', meta: [{ ps_notes: 'tonality' }] },
  { type: 'nentry', label: 'psTonalityMask', address: '/noteTest/s0/psTonalityMask', meta: [{ ps_notes: 'tonality' }] },
  // A carried count (ps_notes.lib, `carry`): its offsets in, its counts out.
  ...Array.from({ length: 12 }, (_, c): FaustUiItem[] => [
    { type: 'nentry', label: `carry${c}`, address: `/noteTest/s0/carry${c}`, meta: [{ ps_notes: 'carry' }] },
    { type: 'hbargraph', label: `carried${c}`, address: `/noteTest/s0/carried${c}`, meta: [{ ps_notes: 'carry' }] },
  ]).flat(),
];
const composed = { ...noteTest, processorName: 'composedHead', dspMeta: { ...noteTest.dspMeta, ui: composedUi } } as FaustArtifact;
const compileNoteHead = vi.fn(async () => composed);
vi.mock('../../../src/audio/modules/engines/faust/noteHead', () => ({ compileNoteHead: (...args: unknown[]) => compileNoteHead(...(args as [])) }));

type FakeNode = {
  posted: Array<Record<string, unknown>>;
  params: Map<string, { setValueAtTime: ReturnType<typeof vi.fn> }>;
  reply(data: unknown): void;
};

function fakeContext(extra: readonly string[] = []) {
  const nodes: FakeNode[] = [];
  const addresses = [
    ...extra,
    ...(noteTest.paramAddresses as readonly string[]),
    '/noteTest/s0/rate', '/noteTest/s0/mode', '/noteTest/s0/bypass', '/noteTest/s0/psNotesRoom', '/noteTest/s1/release', '/noteTest/s1/level', '/noteTest/s0/level',
    '/noteTest/s0/psTonalityRoot', '/noteTest/s0/psTonalityMask',
    ...Array.from({ length: 12 }, (_, c) => `/noteTest/s0/carry${c}`),
  ];
  const context = {
    currentTime: 1,
    audioWorklet: { addModule: async () => {} },
    createAudioWorkletNode: () => {
      const params = new Map(addresses.map((a) => [a, { setValueAtTime: vi.fn() }]));
      const node = {
        posted: [] as Array<Record<string, unknown>>,
        params,
        parameters: params,
        // A message port: what the unit posts is kept; nothing replies here.
        port: {
          postMessage: (m: Record<string, unknown>) => node.posted.push(m),
          addEventListener: vi.fn((_type: string, listener: (event: { data: unknown }) => void) => node.listeners.push(listener)),
          removeEventListener: vi.fn(),
          start: vi.fn(),
        },
        listeners: [] as Array<(event: { data: unknown }) => void>,
        /** What the worklet posts back, as it would. */
        reply: (data: unknown) => node.listeners.forEach((listener) => listener({ data })),
        connect: vi.fn(),
        disconnect: vi.fn(),
        failed: [] as Array<() => void>,
        /** The processor failing after the node was made, as a worklet reports it. */
        addEventListener: (type: string, listener: () => void) => { if (type === 'processorerror') node.failed.push(listener); },
      };
      nodes.push(node);
      return node as unknown as AudioWorkletNode;
    },
    createGain: () => ({ gain: { setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }) as unknown as GainNode,
  };
  return { context: context as unknown as FaustContext, nodes };
}

const catalog = createModuleRegistry([...TEST_NOTE_MODULES, audioPlayerModule, drumSequencerModule, fmModule]);
const synth = (params = {}) => ({ slotId: 'world.I.sound.1', moduleId: 'test.notes.instrument', params });
const arp = (params = {}) => ({ slotId: 'world.I.sound.0', moduleId: 'test.notes.arp', params });
const written = (node: FakeNode, address: string) => node.params.get(address)?.setValueAtTime.mock.calls.map(([value]) => value);
const noteOps = (node: FakeNode) => node.posted.filter((m) => m.type === NOTE_MESSAGE_TYPE && m.op !== 'release').map((m) => m.op);

let connected: string[];
function heads(tonality?: () => Tonality, released?: Parameters<typeof createNoteHeads>[0]['released']) {
  const { context, nodes } = fakeContext();
  connected = [];
  const noteHeads = createNoteHeads({
    context: () => context,
    resolve: (id) => catalog.get(id),
    connect: (_output, dimensionId) => connected.push(dimensionId),
    tonality,
    released,
  });
  return { noteHeads, nodes };
}

beforeEach(() => {
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
  compileNoteHead.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the note heads', () => {
  it('play a Drum Sequencer from the note layer: no compile, its setup and values to the player, stopped on a rebuild and a drop', async () => {
    const { noteHeads, nodes } = heads();
    const drums = { slotId: 'world.I.sound.0', moduleId: 'ps.drumSequencer', params: { swing: 50 } };
    const drumMessages = (node: FakeNode) => node.posted.filter((m) => m.type === DRUMS_MESSAGE_TYPE);
    expect(await noteHeads.sync('I', [drums, synth({ polyphony: 8 })])).toBe(true);
    expect(compileNoteHead).not.toHaveBeenCalled();
    expect(drumMessages(nodes[0])).toHaveLength(1);
    expect((drumMessages(nodes[0])[0].drums as { slotId: string }).slotId).toBe('world.I.sound.0');
    // The same ask again sends nothing; a value goes on its own.
    await noteHeads.sync('I', [drums, synth({ polyphony: 8 })]);
    expect(drumMessages(nodes[0])).toHaveLength(1);
    noteHeads.setParam('I', 'world.I.sound.0', 'swing', 60);
    expect(drumMessages(nodes[0]).at(-1)).toEqual({ type: DRUMS_MESSAGE_TYPE, values: { swing: 60 } });
    // A new shape: the old program's player stops at once, the new one gets the setup.
    await noteHeads.sync('I', [drums, synth({ polyphony: 4 })]);
    expect(drumMessages(nodes[0]).at(-1)).toEqual({ type: DRUMS_MESSAGE_TYPE, drums: null });
    expect(drumMessages(nodes[1])).toHaveLength(1);
    // Dropped (its instrument now plays the track): stopped too.
    await noteHeads.sync('I', [drums, { slotId: 'world.I.sound.1', moduleId: 'ps.trackPlayer', params: {} }]);
    expect(drumMessages(nodes[1]).at(-1)).toEqual({ type: DRUMS_MESSAGE_TYPE, drums: null });
  });

  it('play a notes instrument alone on its own artifact, with no compile, into its dimension', async () => {
    const { noteHeads, nodes } = heads();
    expect(await noteHeads.sync('I', [synth({ release: 50, polyphony: 8 })])).toBe(true);
    expect(compileNoteHead).not.toHaveBeenCalled();
    expect(connected).toEqual(['I']);
    expect(written(nodes[0], '/noteTest/release')).toEqual([50]);
    noteHeads.target('I')?.noteOn({ id: 'a', pitch: 60, velocity: 1, time: 0, source: 'keys' });
    expect(noteOps(nodes[0])).toEqual(['on']);
    expect(noteHeads.target('II')).toBeNull();
  });

  it("give the meter after the instrument the head's sound, and nothing for another slot", async () => {
    const { noteHeads } = heads();
    const instrument = synth({ release: 50, polyphony: 8 });
    await noteHeads.sync('I', [instrument]);
    expect(noteHeads.outputOf('I', instrument.slotId)).toBe(noteHeads.target('I')!.output);
    expect(noteHeads.outputOf('I', 'elsewhere')).toBeNull();
    expect(noteHeads.outputOf('II', instrument.slotId)).toBeNull();
  });

  it('compile an instrument alone at another polyphony, and fall back to its artifact without a compiler', async () => {
    const { noteHeads, nodes } = heads();
    await noteHeads.sync('I', [synth({ polyphony: 4 })]);
    expect(compileNoteHead).toHaveBeenCalledWith([{ dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: 4 } }], expect.any(Function));
    compileNoteHead.mockRejectedValueOnce(new Error('no compiler'));
    expect(await noteHeads.sync('I', [synth({ polyphony: 2 })])).toBe(true);
    expect(nodes).toHaveLength(2);
    // The fallback is the instrument as built: its own addresses, not a composed slot's.
    noteHeads.setParam('I', 'world.I.sound.1', 'release', 30);
    expect(written(nodes[1], '/noteTest/release')).toEqual([30]);
  });

  it('start a head with the values set while it compiled', async () => {
    const { noteHeads, nodes } = heads();
    let finish: (artifact: FaustArtifact) => void = () => {};
    compileNoteHead.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const building = noteHeads.sync('I', [arp({ rate: 2 }), synth()]);
    expect(noteHeads.setParam('I', 'world.I.sound.0', 'rate', 6)).toBe(true);
    await vi.waitFor(() => expect(compileNoteHead).toHaveBeenCalled());
    noteHeads.setBypass('I', 'world.I.sound.0', 1);
    finish(composed);
    expect(await building).toBe(true);
    expect(written(nodes[0], '/noteTest/s0/rate')).toEqual([6]);
    expect(written(nodes[0], '/noteTest/s0/bypass')?.at(-1)).toBe(1);
  });

  it('leave a dimension whose instrument plays the track, and stop the head it had', async () => {
    const { noteHeads, nodes } = heads();
    await noteHeads.sync('I', [synth()]);
    expect(await noteHeads.sync('I', [{ slotId: 's', moduleId: audioPlayerModule.id }])).toBe(false);
    expect(noteHeads.target('I')).toBeNull();
    expect(noteOps(nodes[0])).toEqual(['allOff']);
  });

  it('show a head compiling on its slots until it is in place, and drop that when a newer ask takes the dimension', async () => {
    const { anyHeadBuilding, headBuilding } = await import('../../../src/audio/modules/engines/faust/headBuilds');
    const { noteHeads } = heads();
    let finish = () => {};
    compileNoteHead.mockImplementationOnce((async (_shape: unknown, onCompile?: () => void) => {
      onCompile?.();
      await new Promise<void>((resolve) => { finish = resolve; });
      return composed;
    }) as never);
    const slow = noteHeads.sync('I', [arp(), synth()]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [arpSlot, synthSlot] = [arp(), synth()];
    expect(headBuilding(null, 'I', arpSlot.slotId) && headBuilding(null, 'I', synthSlot.slotId)).toBe(true);
    // The instrument alone: no compile, so nothing shows any more, and the old compile ending late changes nothing.
    await noteHeads.sync('I', [synth()]);
    expect(anyHeadBuilding(null)).toBe(false);
    finish();
    await slow;
    expect(anyHeadBuilding(null)).toBe(false);
  });

  it('compile a generator and its instrument as one head, and route each slot\'s values and bypass', async () => {
    const { noteHeads, nodes } = heads();
    await noteHeads.sync('I', [arp({ rate: 2 }), synth({ level: -6 })]);
    expect(compileNoteHead).toHaveBeenCalledWith([
      { dspFileName: 'noteTestArp.dsp', notes: { kind: 'generator', lanesPerLane: 1 } },
      { dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: 8 } },
    ], expect.any(Function));
    const node = nodes[0];
    expect(written(node, '/noteTest/s0/rate')).toEqual([2]);
    expect(written(node, '/noteTest/s1/level')).toEqual([-6]);
    expect(noteHeads.setParam('I', 'world.I.sound.0', 'mode', 2)).toBe(true);
    expect(written(node, '/noteTest/s0/mode')).toEqual([2]);
    // A note module's bypass is a switch; the instrument's is its fade.
    noteHeads.setBypass('I', 'world.I.sound.0', 0.7);
    expect(written(node, '/noteTest/s0/bypass')?.at(-1)).toBe(1);
    expect(noteHeads.setParam('I', 'nobody', 'mode', 1)).toBe(false);
  });

  it("play a release's finished program without compiling, and compile when the release has none for the shape", async () => {
    const finished = { ...composed, processorName: 'releasedHead' } as FaustArtifact;
    const released = vi.fn(async (shape: readonly { dspFileName: string }[]) => (shape[0].dspFileName === 'noteTestArp.dsp' ? finished : null));
    const { noteHeads, nodes } = heads(undefined, released);
    await noteHeads.sync('I', [arp({ rate: 2 }), synth({ level: -6 })]);
    expect(released).toHaveBeenCalledWith([
      { dspFileName: 'noteTestArp.dsp', notes: { kind: 'generator', lanesPerLane: 1 } },
      { dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: 8 } },
    ]);
    expect(compileNoteHead).not.toHaveBeenCalled();
    // The same head to everything after it: each slot's values at its own address.
    expect(written(nodes[0], '/noteTest/s0/rate')).toEqual([2]);
    expect(written(nodes[0], '/noteTest/s1/level')).toEqual([-6]);

    // An instrument alone is asked for too: a release keeps its sound, whatever the instrument's own
    // program has become since. Without one for it, the program built with the app plays: no compile.
    await noteHeads.sync('II', [{ ...synth(), slotId: 'world.II.sound.0' }]);
    expect(released).toHaveBeenCalledTimes(2);
    expect(compileNoteHead).not.toHaveBeenCalled();

    // A shape the release has no program for is built here, as without a release.
    await noteHeads.sync('III', [{ ...synth({ polyphony: 4 }), slotId: 'world.III.sound.0' }]);
    expect(released).toHaveBeenCalledTimes(3);
    expect(compileNoteHead).toHaveBeenCalledTimes(1);
  });

  it("play an instrument alone from its release's program, its controls under its slot", async () => {
    const finished = { ...composed, processorName: 'releasedAlone' } as FaustArtifact;
    const { noteHeads, nodes } = heads(undefined, async () => finished);
    await noteHeads.sync('I', [{ ...synth({ level: -6 }), slotId: 'world.I.sound.0' }]);
    expect(compileNoteHead).not.toHaveBeenCalled();
    expect(written(nodes[0], '/noteTest/s0/level')).toEqual([-6]);
  });

  it("build the head in the page, once, when the release's program fails in its processor", async () => {
    const finished = { ...composed, processorName: 'releasedBroken' } as FaustArtifact;
    const released = vi.fn(async () => finished);
    const { noteHeads, nodes } = heads(undefined, released);
    await noteHeads.sync('I', [arp(), synth()]);
    expect(nodes).toHaveLength(1);
    expect(compileNoteHead).not.toHaveBeenCalled();
    // The worklet reports the failure after the node exists: the head is built again, compiled here.
    (nodes[0] as unknown as { failed: Array<() => void> }).failed.forEach((fail) => fail());
    await vi.waitFor(() => expect(nodes).toHaveLength(2));
    expect(compileNoteHead).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    // That shape is no longer taken from the release, and a compiled head that fails is not built again.
    (nodes[1] as unknown as { failed: Array<() => void> }).failed.forEach((fail) => fail());
    await new Promise((done) => setTimeout(done, 0));
    expect(nodes).toHaveLength(2);
  });

  it('keep a head through a value change, and rebuild it for a new shape, striking the keys still down', async () => {
    vi.useFakeTimers();
    const { noteHeads, nodes } = heads();
    await noteHeads.sync('I', [arp(), synth()]);
    await noteHeads.sync('I', [arp({ rate: 3 }), synth()]);
    expect(compileNoteHead).toHaveBeenCalledTimes(1);
    expect(nodes).toHaveLength(1);
    noteHeads.target('I')?.noteOn({ id: 'held', pitch: 64, velocity: 1, time: 0, source: 'keys' });
    await noteHeads.sync('I', [arp({ rate: 3 }), synth({ polyphony: 4 })]);
    expect(compileNoteHead).toHaveBeenCalledTimes(2);
    expect(nodes).toHaveLength(2);
    expect(noteOps(nodes[0])).toEqual(['on', 'allOff']);
    expect(noteOps(nodes[1])).toEqual(['on']);
    expect(noteHeads.target('I')?.heldNotes().map((note) => note.id)).toEqual(['held']);
  });

  it('carry the counts a note module keeps: from a join snapshot, into the room\'s snapshot, and across a rebuild', async () => {
    vi.useFakeTimers();
    const { noteHeads, nodes } = heads();
    const counts = [3, 0, 1, 0, 2, 0, 0, 5, 0, 0, 0, 4];
    // A snapshot before the head runs waits for it, and is set once the head's start has been counted.
    noteHeads.carry('I', 'world.I.sound.0', counts);
    await noteHeads.sync('I', [arp(), synth()]);
    expect(written(nodes[0], '/noteTest/s0/carry0')).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(Array.from({ length: 12 }, (_, c) => written(nodes[0], `/noteTest/s0/carry${c}`)?.at(-1))).toEqual(counts);
    // The unit reports its counts: by dimension and slot.
    const report = (node: FakeNode, values: number[]) => values.forEach((value, c) => node.reply({ type: 'out-param', path: `/noteTest/s0/carried${c}`, value }));
    const moved = counts.map((count, c) => count + (c === 0 ? 2 : 0));
    report(nodes[0], moved);
    expect(noteHeads.carried()).toEqual({ I: { 'world.I.sound.0': moved } });
    // A rebuild reads on from the old program's last counts, once its re-struck notes are counted.
    await noteHeads.sync('I', [arp(), synth({ polyphony: 4 })]);
    vi.advanceTimersByTime(300);
    expect(Array.from({ length: 12 }, (_, c) => written(nodes[1], `/noteTest/s0/carry${c}`)?.at(-1))).toEqual(moved);
    // It counts a note struck again (it reports offset + its own count): set again, the offset
    // takes it back off, so it reads what it was told.
    report(nodes[1], moved.map((count, c) => (c === 0 ? count + 1 : count)));
    noteHeads.carry('I', 'world.I.sound.0', moved);
    vi.advanceTimersByTime(300);
    expect(written(nodes[1], '/noteTest/s0/carry0')?.at(-1)).toBe(moved[0] - 1);
  });

  it('drop a compile a newer sync overtook', async () => {
    const { noteHeads, nodes } = heads();
    const first = noteHeads.sync('I', [arp(), synth()]);
    const second = noteHeads.sync('I', [synth()]);
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(nodes).toHaveLength(1);
  });

  it('draw with the room\'s seed, and follow it into and out of a room', async () => {
    const { noteHeads, nodes } = heads();
    await noteHeads.sync('I', [arp(), synth()]);
    const leaveA = joinNotesRoom('room-a');
    // Room b replaces room a before a has finished leaving: a's late leave leaves b's seed alone.
    const leaveB = joinNotesRoom('room-b');
    leaveA();
    leaveB();
    expect(written(nodes[0], '/noteTest/s0/psNotesRoom')).toEqual([0, roomSeedOf('room-a'), roomSeedOf('room-b'), 0]);
  });

  it("start in the voice's tonality and follow it: its root and its scale as a mask (none = every note)", async () => {
    const { noteHeads, nodes } = heads(() => ({ root: 9, scale: 'minor' }));
    await noteHeads.sync('I', [arp(), synth()]);
    noteHeads.setTonality({ root: 2, scale: null });
    expect(written(nodes[0], '/noteTest/s0/psTonalityRoot')).toEqual([9, 2]);
    expect(written(nodes[0], '/noteTest/s0/psTonalityMask')).toEqual([scaleMask('minor'), 4095]);
  });
});

describe('the room seed', () => {
  it('is the same for the same room, another for another, never 0, and 24 bits', () => {
    expect(roomSeedOf('abc')).toBe(roomSeedOf('abc'));
    expect(roomSeedOf('abc')).not.toBe(roomSeedOf('abd'));
    for (const id of ['', 'a', 'room-42', 'x'.repeat(200)]) {
      expect(roomSeedOf(id)).toBeGreaterThan(0);
      expect(roomSeedOf(id)).toBeLessThanOrEqual(0xffffff);
    }
  });
});

describe('the note heads and the LFO bank\'s dimensions', () => {
  it('hear an LFO input of a dimension that doesn\'t exist as the head\'s place\'s, and as stored once it exists', async () => {
    // The stand-in compiler hands back the test program: the FM's controls sit under its slot there.
    const { context, nodes } = fakeContext(['/noteTest/s0/lfoInput']);
    const noteHeads = createNoteHeads({ context: () => context, resolve: (id) => catalog.get(id), connect: () => {} });
    noteHeads.setLfoDimensions(1);
    expect(await noteHeads.sync('EW::I', [{ slotId: 'world.I.sound.0', moduleId: fmModule.id, params: { lfoInput: '3y' } }])).toBe(true);
    const inputs = () => written(nodes[0], '/noteTest/s0/lfoInput');
    // 1cX (index 0) on a World of one dimension; 3cY (7) once dimension III is back.
    expect(inputs()).toEqual([0]);
    noteHeads.setLfoDimensions(3);
    expect(inputs()).toEqual([0, 7]);
    noteHeads.setParam('EW::I', 'world.I.sound.0', 'lfoInput', '2z');
    expect(inputs()!.at(-1)).toBe(5);
    noteHeads.setLfoDimensions(1);
    expect(inputs()!.at(-1)).toBe(0);
  });
});

