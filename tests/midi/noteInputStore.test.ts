// @vitest-environment jsdom
/**
 * A head dimension's MIDI From is saved beside the learned bindings, in the same slice, and follows
 * the same Orbiter / Collection choice. It never becomes a CC route.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const saveMidiBinding = vi.fn(async () => ({}));
const clearMidiBinding = vi.fn(async () => ({}));
vi.mock('../../src/input/midi/midiSliceSource', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  saveMidiBinding: (...args: unknown[]) => saveMidiBinding(...(args as [])),
  clearMidiBinding: (...args: unknown[]) => clearMidiBinding(...(args as [])),
}));

const { ScopedMidiMap } = await import('../../src/input/midi/ScopedMidiMap');
const { installNoteInputSlices } = await import('../../src/input/midi/engine/noteInputSlices');
const { decodeNoteInput, encodeNoteInput, getNoteInput, setNoteInput } = await import('../../src/input/notes/noteInputs');
const { DEFAULT_NOTE_INPUT, deviceInput } = await import('../../src/input/notes/noteRouter');

beforeEach(() => {
  saveMidiBinding.mockClear();
  clearMidiBinding.mockClear();
});

describe('the wire format', () => {
  it('stores the channel 1-based under its own name, and All Channels as nothing', () => {
    expect(encodeNoteInput({ input: deviceInput('Keystep'), channel: 15 })).toEqual({ input: 'device:Keystep', inputChannel: 16 });
    expect(encodeNoteInput({ input: 'all', channel: null })).toEqual({ input: 'all' });
    expect(decodeNoteInput({ input: 'device:Keystep', inputChannel: 16 })).toEqual({ input: 'device:Keystep', channel: 15 });
    expect(decodeNoteInput({ input: 'all', inputChannel: 17 })).toEqual({ input: 'all', channel: null });
    expect(decodeNoteInput({ cc: 7, channel: 1 })).toBeNull();
  });
});

describe('ScopedMidiMap', () => {
  it('loads MIDI From into its own lane, never among the CC routes', () => {
    const map = new ScopedMidiMap();
    map.loadSlice('orbiter:o1', {
      'noteInput:EW::II': { input: 'all', inputChannel: 2 },
      'slot-2::noteInput:EW::I': { input: 'keyboard' },
      knob: { cc: 7, channel: 1 },
    });
    expect([...map.bindingsFor('orbiter:o1').keys()]).toEqual(['knob']);
    expect(map.noteInputsFor('orbiter:o1').get('noteInput:EW::II')).toEqual({ input: 'all', channel: 1 });
    expect(map.noteInputsFor('orbiter:o1').get('slot-2::noteInput:EW::I')).toEqual({ input: 'keyboard', channel: null });
  });

  it('writes like a learn: the epoch moves (a raced fetch loses) and listeners hear it', () => {
    const map = new ScopedMidiMap();
    const heard = vi.fn();
    map.subscribe(heard);
    const epoch = map.epoch('orbiter:o1');
    map.setNoteInput('orbiter:o1', 'noteInput:EW::I', { input: 'all', channel: 0 });
    expect(heard).toHaveBeenCalledWith('orbiter:o1', 'noteInput:EW::I');
    expect(map.loadSlice('orbiter:o1', {}, epoch)).toBe(false);
    map.setNoteInput('orbiter:o1', 'noteInput:EW::I', null);
    expect(map.noteInputsFor('orbiter:o1').size).toBe(0);
  });
});

describe('the MIDI From kept in the slices', () => {
  /** A real slice store, and the slice resolution stubbed to the case under test. */
  function install(collectionStage: number | null) {
    const scopedMidiMap = new ScopedMidiMap();
    const loadOnce = vi.fn(async () => {});
    const scope = {
      noteInputVoice: (voiceId: string | null) => voiceId,
      scopeKeyFor: () => (collectionStage ? 'collection:c1' : 'orbiter:o1'),
      sliceKeyFor: (_meta: unknown, key: string) => (collectionStage ? `slot-${collectionStage}::${key}` : key),
    };
    const installed = installNoteInputSlices({ scope: scope as never, slices: scopedMidiMap, loadOnce, inputs: () => [] });
    const read = (dimension: string) => getNoteInput({ voice: 'v1', dimension });
    const write = (dimension: string, from: Parameters<typeof setNoteInput>[1]) => setNoteInput({ voice: 'v1', dimension }, from);
    return { scopedMidiMap, loadOnce, read, write, uninstall: installed.uninstall };
  }

  it('saves a dimension’s MIDI From in the Orbiter’s slice, and reads it back', () => {
    const { scopedMidiMap, read, write, uninstall } = install(null);
    scopedMidiMap.loadSlice('orbiter:o1', {});
    write('EW::II', { input: deviceInput('Keystep'), channel: 1 });
    expect(saveMidiBinding).toHaveBeenCalledWith({
      scope: 'orbiter', entityId: 'o1', parameterId: 'noteInput:EW::II', binding: { input: 'device:Keystep', inputChannel: 2 },
    });
    expect(read('EW::II')).toEqual({ input: 'device:Keystep', channel: 1 });
    expect(read('EW::I')).toEqual(DEFAULT_NOTE_INPUT);
    uninstall();
  });

  it('saves on the collection’s stage when the collection holds the mappings', () => {
    const { scopedMidiMap, write, uninstall } = install(3);
    scopedMidiMap.loadSlice('collection:c1', {});
    write('EW::I', { input: 'keyboard', channel: null });
    expect(saveMidiBinding).toHaveBeenCalledWith(expect.objectContaining({ scope: 'collection', entityId: 'c1', parameterId: 'slot-3::noteInput:EW::I' }));
    uninstall();
  });

  it('clears the stored entry when a dimension goes back to All Ins, All Channels', () => {
    const { scopedMidiMap, read, write, uninstall } = install(null);
    scopedMidiMap.loadSlice('orbiter:o1', { 'noteInput:EW::I': { input: 'none' } });
    write('EW::I', DEFAULT_NOTE_INPUT);
    expect(clearMidiBinding).toHaveBeenCalledWith({ scope: 'orbiter', entityId: 'o1', parameterId: 'noteInput:EW::I' });
    expect(read('EW::I')).toEqual(DEFAULT_NOTE_INPUT);
    uninstall();
  });

  it('fetches a slice nobody loaded yet, and answers the default meanwhile', () => {
    const { read, loadOnce, uninstall } = install(null);
    expect(read('EW::I')).toEqual(DEFAULT_NOTE_INPUT);
    expect(loadOnce).toHaveBeenCalledWith('orbiter:o1');
    // Read on every note and wheel message: a slice that didn't load is not asked for again.
    read('EW::II');
    read('EW::I');
    expect(loadOnce).toHaveBeenCalledTimes(1);
    uninstall();
  });
});
