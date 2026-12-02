// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import '../fakeWorklet';

import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { registerFaustModule, type FaustContext } from '../../../src/audio/modules/engines/faust/faustHost';
import { createFaustNotesUnit, rebuildNotesUnit } from '../../../src/audio/modules/engines/faust/notesUnit';
import { KIT_HITS_MESSAGE_TYPE, NOTE_MESSAGE_TYPE, VALUE_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { withFixedControls } from '../../../src/audio/modules/engines/faust/fixedControls';
import { CLIP_NOTES_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/clipPlayer';

/** A fake audio context that builds recording fakes: what a unit posts and writes is what is checked. */
function fakeContext(addresses: readonly string[] = noteTest.paramAddresses as readonly string[]) {
  const nodes: Array<{ posted: Array<Record<string, unknown>>; params: Map<string, { setValueAtTime: ReturnType<typeof vi.fn> }>; reply: (data: unknown) => void }> = [];
  const context = {
    currentTime: 1,
    audioWorklet: { addModule: async () => {} },
    createAudioWorkletNode: () => {
      const params = new Map(addresses.map((a) => [a, { setValueAtTime: vi.fn() }]));
      const listeners = new Set<(event: { data: unknown }) => void>();
      const node = {
        posted: [] as Array<Record<string, unknown>>,
        params,
        parameters: params,
        // A message port: what the unit posts is kept; `reply` is the worklet posting back.
        port: {
          postMessage: (m: Record<string, unknown>) => node.posted.push(m),
          addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.add(listener),
          removeEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.delete(listener),
          start: () => {},
        },
        reply: (data: unknown) => listeners.forEach((listener) => listener({ data })),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      nodes.push(node);
      return node as unknown as AudioWorkletNode;
    },
    createGain: () => ({ gain: { setTargetAtTime: vi.fn() }, disconnect: vi.fn() }) as unknown as GainNode,
  };
  return { context: context as unknown as FaustContext, nodes };
}

async function build() {
  const { context, nodes } = fakeContext();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
  await registerFaustModule(context, noteTest);
  const make = () => createFaustNotesUnit({ context, artifact: noteTest, dimension: 'II', values: { release: 80 } });
  return { make, nodes, context };
}
const notes = (posted: Array<Record<string, unknown>>) => posted.filter((m) => m.type === NOTE_MESSAGE_TYPE && m.op !== 'release');
const note = (id: string, pitch: number) => ({ id, pitch, velocity: 1, time: 2, source: 'keys' });

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a FAUST notes unit', () => {
  it('lights a kit\'s struck pads, and puts them out when choked, made Empty or by a panic', async () => {
    const { make, nodes } = await build();
    const unit = make();
    const pad = (key: number, choke = 0) => ({ key, lanes: {}, busy: 2, choke });
    unit.setKit([pad(36), pad(42, 1), pad(46, 1)]);
    const ringing = () => unit.ringingNotes().map((n) => n.pitch).sort();
    nodes[0].reply({ type: KIT_HITS_MESSAGE_TYPE, hits: [[46, 1, 1], [36, 1, 1]] });
    expect(ringing()).toEqual([36, 46]);
    // The closed hat chokes the open one.
    nodes[0].reply({ type: KIT_HITS_MESSAGE_TYPE, hits: [[42, 1, 1.01]] });
    expect(ringing()).toEqual([36, 42]);
    // The kick made Empty.
    unit.setKit([pad(42, 1), pad(46, 1)]);
    expect(ringing()).toEqual([42]);
    // A hit reported for a pad made Empty since lights nothing.
    nodes[0].reply({ type: KIT_HITS_MESSAGE_TYPE, hits: [[36, 1, 1.02]] });
    expect(ringing()).toEqual([42]);
    unit.allNotesOff();
    expect(ringing()).toEqual([]);
  });

  it('sees the clip\'s notes the worklet reports: sounding and recent, never struck again on a rebuild', async () => {
    const { make, nodes } = await build();
    const unit = make();
    unit.noteOn(note('k', 48));
    nodes[0].reply({ type: CLIP_NOTES_MESSAGE_TYPE, notes: [{ op: 'on', time: 1, id: 'c1', pitch: 64, velocity: 0.5 }, { op: 'on', time: 1, id: 'c2', pitch: 67, velocity: 0.5 }] });
    expect(unit.soundingNotes().map((n) => n.pitch)).toEqual([48, 64, 67]);
    expect(unit.heldNotes().map((n) => n.pitch)).toEqual([48]);
    expect(unit.recentNotes().map((n) => n.key)).toEqual([48, 64, 67]);
    nodes[0].reply({ type: CLIP_NOTES_MESSAGE_TYPE, notes: [{ op: 'off', time: 1, id: 'c1' }] });
    expect(unit.soundingNotes().map((n) => n.pitch)).toEqual([48, 67]);
    nodes[0].reply({ type: CLIP_NOTES_MESSAGE_TYPE, notes: [{ op: 'release', time: 2 }] });
    expect(unit.soundingNotes().map((n) => n.pitch)).toEqual([48]);
  });

  it('keeps a clip note held until the off the worklet reported with its on: a written note shows like a played one', async () => {
    const { make, nodes, context } = await build();
    const clock = context as unknown as { currentTime: number };
    const unit = make();
    // One block reports both: the on now, the off at the frame the note ends.
    nodes[0].reply({ type: CLIP_NOTES_MESSAGE_TYPE, notes: [{ op: 'on', time: 1, id: 'c1', pitch: 64, velocity: 0.5 }, { op: 'off', time: 1.5, id: 'c1' }] });
    expect(unit.soundingNotes().map((n) => n.pitch)).toEqual([64]);
    clock.currentTime = 1.49;
    expect(unit.soundingNotes().map((n) => n.pitch)).toEqual([64]);
    clock.currentTime = 1.5;
    expect(unit.soundingNotes()).toEqual([]);
  });

  it('sends notes to the worklet with its dimension, and tells the allocator its release', async () => {
    const { make, nodes } = await build();
    const unit = make();
    unit.noteOn(note('a', 60));
    unit.noteOff({ id: 'a', time: 3 });
    expect(nodes[0].posted[0]).toEqual({ type: NOTE_MESSAGE_TYPE, op: 'release', seconds: 0.08, tail: 0 });
    expect(nodes[0].params.get('/noteTest/release')?.setValueAtTime).toHaveBeenCalledWith(80, 1);
    expect(notes(nodes[0].posted)).toEqual([
      { type: NOTE_MESSAGE_TYPE, op: 'on', ...note('a', 60), dimension: 'II' },
      { type: NOTE_MESSAGE_TYPE, op: 'off', id: 'a', time: 3 },
    ]);
  });

  it('stamps each remembered note with its key-up, for a screen that draws notes past it', async () => {
    const { make, nodes } = await build();
    // One wall clock for every stamp, so only the context times differ.
    vi.spyOn(performance, 'now').mockReturnValue(5000);
    const unit = make();
    unit.noteOn(note('a', 60));
    unit.noteOn(note('b', 64));
    nodes[0].reply({ type: CLIP_NOTES_MESSAGE_TYPE, notes: [{ op: 'on', time: 1, id: 'c1', pitch: 67, velocity: 0.5 }] });
    expect(unit.recentNotes().map((n) => n.off)).toEqual([undefined, undefined, undefined]);
    unit.noteOff({ id: 'a', time: 3 });
    nodes[0].reply({ type: CLIP_NOTES_MESSAGE_TYPE, notes: [{ op: 'off', time: 1.5, id: 'c1' }] });
    const [a, b, c] = unit.recentNotes();
    // On the same clock as `at`: the key-up 2 s and 0.5 s after the context's now.
    expect(a.off! - a.at).toBe(1000);
    expect(b.off).toBeUndefined();
    expect(c.off! - c.at).toBe(500);
    unit.allNotesOff();
    expect(unit.recentNotes()[1].off).toBeDefined();
  });

  it('keeps the keys still down, and forgets them on all-notes-off', async () => {
    const { make } = await build();
    const unit = make();
    unit.noteOn(note('a', 60));
    unit.noteOn(note('b', 64));
    unit.noteOff({ id: 'a', time: 3 });
    expect(unit.heldNotes().map((n) => n.id)).toEqual(['b']);
    unit.allNotesOff();
    expect(unit.heldNotes()).toEqual([]);
  });

  it('releases every note when bypassed, and takes none until fully back', async () => {
    const { make, nodes } = await build();
    const unit = make();
    unit.noteOn(note('a', 60));
    unit.setBypass(0.4);
    unit.noteOn(note('b', 62));
    unit.setBypass(1);
    unit.setBypass(0);
    unit.noteOn(note('c', 64));
    expect(notes(nodes[0].posted).map((m) => m.op)).toEqual(['on', 'allOff', 'on']);
    expect(unit.heldNotes().map((n) => n.id)).toEqual(['c']);
  });

  it('on a rebuild, releases the old program and strikes the held keys again in the new one', async () => {
    vi.useFakeTimers();
    const { make, nodes } = await build();
    const previous = make();
    previous.noteOn(note('a', 60));
    previous.noteOn(note('b', 67));
    previous.noteOff({ id: 'a', time: 3 });
    const next = rebuildNotesUnit(previous, make(), 0.08);
    expect(notes(nodes[0].posted).at(-1)?.op).toBe('allOff');
    expect(notes(nodes[1].posted)).toEqual([{ type: NOTE_MESSAGE_TYPE, op: 'on', ...note('b', 67), time: 0, dimension: 'II' }]);
    expect(next.heldNotes().map((n) => n.id)).toEqual(['b']);
    // The old program goes once its release has run, not before.
    vi.advanceTimersByTime(80);
    expect(nodes[0].posted.some((m) => m.type === 'destroy')).toBe(false);
    vi.advanceTimersByTime(100);
    expect(nodes[0].posted.some((m) => m.type === 'destroy')).toBe(true);
  });

  it('in a composed note head, writes the instrument\'s controls in its slot and a note module\'s by slot index', async () => {
    // The instrument at slot 1, after a MIDI effect at slot 0 (addresses as the composer writes them).
    const head = { ...noteTest, dspName: 'psNotes_v1' };
    const { context, nodes } = fakeContext(['/psNotes_v1/s1/release', '/psNotes_v1/s1/bend', '/psNotes_v1/s0/semitones', '/psNotes_v1/s0/bypass']);
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    await registerFaustModule(context, head);
    const unit = createFaustNotesUnit({ context, artifact: head, dimension: 'I', values: { release: 50 }, instrumentSlot: 1 });
    unit.setExpression({ bend: 2, mod: 0 });
    unit.setSlotParam(0, 'semitones', 7);
    unit.setSlotParam(0, 'bypass', 1);
    const at = (path: string) => nodes[0].params.get(path)!.setValueAtTime;
    expect(at('/psNotes_v1/s1/release')).toHaveBeenCalledWith(50, 1);
    expect(at('/psNotes_v1/s1/bend')).toHaveBeenCalledWith(2, 1);
    expect(at('/psNotes_v1/s0/semitones')).toHaveBeenCalledWith(7, 1);
    expect(at('/psNotes_v1/s0/bypass')).toHaveBeenCalledWith(1, 1);
    // The allocator still hears the instrument's release.
    expect(nodes[0].posted[0]).toEqual({ type: NOTE_MESSAGE_TYPE, op: 'release', seconds: 0.05, tail: 0 });
  });
});

describe('a note with a tune', () => {
  it('goes to the worklet with its key and tune apart, and reads on the screens at the pitch it sounds', async () => {
    const { make, nodes } = await build();
    const unit = make();
    unit.noteOn({ ...note('pad', 38), tune: 7 });
    expect(notes(nodes[0].posted).at(-1)).toMatchObject({ op: 'on', id: 'pad', pitch: 38, tune: 7 });
    // No kit, no tune control of its own: the key moved by the tune is what sounds.
    expect(unit.soundingNotes().map((n) => n.pitch)).toEqual([45]);
  });

  it('tells the worklet when its keys are sounds, once', async () => {
    const { make, nodes } = await build();
    const unit = make();
    const modes = () => nodes[0].posted.filter((m) => m.type === NOTE_MESSAGE_TYPE && m.op === 'mode' && 'tuned' in m);
    unit.setTuned(false);
    expect(modes()).toEqual([]);
    unit.setTuned(true);
    unit.setTuned(true);
    expect(modes()).toEqual([{ type: NOTE_MESSAGE_TYPE, op: 'mode', tuned: true }]);
  });
});

describe('a released head\'s fixed controls on the main thread', () => {
  async function buildFixed() {
    const { context, nodes } = fakeContext();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    const artifact = withFixedControls(noteTest, new Set(['/noteTest/decay']));
    await registerFaustModule(context, artifact);
    const unit = createFaustNotesUnit({ context, artifact, dimension: 'II', values: { decay: 300, attack: 7 } });
    return { unit, node: nodes[0] };
  }
  const valueMessages = (posted: Array<Record<string, unknown>>) => posted.filter((m) => m.type === VALUE_MESSAGE_TYPE);

  it('sends a fixed control\'s values as messages, and leaves the others on their AudioParams', async () => {
    const { unit, node } = await buildFixed();
    unit.setParam('decay', 400);
    await Promise.resolve();
    expect(node.params.get('/noteTest/decay')!.setValueAtTime).not.toHaveBeenCalled();
    expect(node.params.get('/noteTest/attack')!.setValueAtTime).toHaveBeenCalledWith(7, 1);
    // The value set at creation went out ahead of the unit's own first message; the new one, in the next.
    expect(valueMessages(node.posted).flatMap((m) => m.ops as unknown[])).toEqual([{ path: '/noteTest/decay', value: 300 }, { path: '/noteTest/decay', value: 400 }]);
  });

  it('sends the values queued before a note ahead of it', async () => {
    const { unit, node } = await buildFixed();
    await Promise.resolve();
    unit.setParam('decay', 500);
    unit.noteOn(note('a', 60));
    const types = node.posted.map((m) => m.type);
    expect(types.lastIndexOf(VALUE_MESSAGE_TYPE)).toBeLessThan(types.lastIndexOf(NOTE_MESSAGE_TYPE));
  });
});
