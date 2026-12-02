// @vitest-environment jsdom
/**
 * The bug this ticket started from: map a controller, download a collection, go offline, and the
 * mappings are gone with nothing said about it. `MIDIController` logged a `console.error` and
 * applied nothing, so every widget read as never-mapped — which looks like lost work rather than
 * unreachable work.
 *
 * These cover the mirror that ends it, and the three things that make a mirror trustworthy rather
 * than merely present: it belongs to ONE person, it keeps up with WRITES and not only reads, and it
 * knows the difference between an empty answer and no answer.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

const service = vi.hoisted(() => ({
  readMidiMappings: vi.fn(),
  saveMidiMapping: vi.fn().mockResolvedValue({}),
  clearMidiMappingRemote: vi.fn().mockResolvedValue({}),
  MIDI_SCOPE_PREFERENCE_PARAM_ID: 'collection-midi-scope',
}));

vi.mock('../../src/api/midiLearnService', () => service);

let store: typeof import('../../src/offline/offlineLibraryStore');
let pack: typeof import('../../src/config/configurationMirror');
let slices: typeof import('../../src/input/midi/midiSliceSource');

/** The server answering with one orbiter's bindings. */
const orbiterAnswer = (bindings: Record<string, unknown>) => ({
  outcome: 'network',
  value: { midiLearn: { orbiters: { 'orb-A': bindings } } },
  message: null,
});

/** The server not answering at all — offline, a timeout, a 5xx. */
const unreachable = () => ({ outcome: 'unavailable', value: null, message: 'offline' });

async function freshModules() {
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
  pack = await import('../../src/config/configurationMirror');
  slices = await import('../../src/input/midi/midiSliceSource');
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.clearAllMocks();
  await freshModules();
});

afterEach(() => {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

describe('MIDI mappings with no server to ask', () => {
  it('come back from this browser once they have been seen once', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    // A new page, no network. Same browser, same person.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(unreachable());

    const resolved = await slices.loadMidiSlices(['orbiter:orb-A']);
    expect(resolved.get('orbiter:orb-A')!.slice).toEqual({ 'x.knob': { cc: 21, channel: 1 } });
    expect(resolved.get('orbiter:orb-A')!.source).toBe('disk');
  });

  it('say so when there is nothing stored either, instead of reading as never-mapped', async () => {
    service.readMidiMappings.mockResolvedValue(unreachable());
    await store.reconcileOfflineLibraryOwner('uid-A');

    const resolved = await slices.loadMidiSlices(['orbiter:orb-A']);
    // `none` is the answer a caller can act on. `{}` — what the old service returned for this —
    // is indistinguishable from a person who never mapped anything.
    expect(resolved.get('orbiter:orb-A')!.source).toBe('none');
    expect(resolved.get('orbiter:orb-A')!.slice).toBeNull();
  });

  it('are not handed to the next person on the browser', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-B');
    service.readMidiMappings.mockResolvedValue(unreachable());

    expect((await slices.loadMidiSlices(['orbiter:orb-A'])).get('orbiter:orb-A')!.source).toBe('none');
  });
});

describe('what the mirror does with each kind of answer', () => {
  it('forgets a mapping the server says is gone, instead of resurrecting it forever', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    // The person deleted their mappings elsewhere; the server now has nothing for this orbiter.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue({
      outcome: 'network',
      value: { midiLearn: { orbiters: {} } },
      message: null,
    });
    expect((await slices.loadMidiSlices(['orbiter:orb-A'])).get('orbiter:orb-A')!.slice).toBeNull();

    // And it stays gone offline, rather than coming back from a row nobody cleared.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(unreachable());
    expect((await slices.loadMidiSlices(['orbiter:orb-A'])).get('orbiter:orb-A')!.source).toBe('none');
  });

  it('does not overwrite a good copy with a response it could not read', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue({ outcome: 'invalid-response', value: null, message: null });

    const resolved = await slices.loadMidiSlices(['orbiter:orb-A']);
    expect(resolved.get('orbiter:orb-A')!.slice).toEqual({ 'x.knob': { cc: 21, channel: 1 } });
    expect(resolved.get('orbiter:orb-A')!.source).toBe('disk');
  });

  it('serves nothing at all when the server will not confirm who is asking', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue({ outcome: 'unauthorized', value: null, message: null });

    // Account state does not go to a session whose identity was just declined — even though a copy
    // of it is sitting right there on disk.
    expect((await slices.loadMidiSlices(['orbiter:orb-A'])).get('orbiter:orb-A')!.source).toBe('none');
  });
});

describe('a mapping just learned', () => {
  it('is on disk without waiting for another read, because nothing re-reads after a save', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({}));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    await slices.saveMidiBinding({
      scope: 'orbiter',
      entityId: 'orb-A',
      parameterId: 'x.knob',
      binding: { deviceId: 'dev-1', channel: 1, cc: 21 },
    });

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(unreachable());

    const resolved = await slices.loadMidiSlices(['orbiter:orb-A']);
    expect(resolved.get('orbiter:orb-A')!.slice!['x.knob']).toEqual({ deviceId: 'dev-1', channel: 1, cc: 21 });
  });

  it('is forgotten locally when it is unmapped', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    await slices.clearMidiBinding({ scope: 'orbiter', entityId: 'orb-A', parameterId: 'x.knob' });

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(unreachable());

    expect((await slices.loadMidiSlices(['orbiter:orb-A'])).get('orbiter:orb-A')!.slice).toEqual({});
  });
});

describe('the collection MIDI-scope preference', () => {
  const collectionAnswer = (slice: Record<string, unknown> | null) => ({
    outcome: 'network',
    value: { midiLearn: { collections: { 'col-1': slice } } },
    message: null,
  });

  it('comes out of the same slice the mappings do — one request, not two', async () => {
    service.readMidiMappings.mockResolvedValue(
      collectionAnswer({ 'collection-midi-scope': { value: 'collection' }, 'slot-1': { cc: 40, channel: 1 } }),
    );
    await store.reconcileOfflineLibraryOwner('uid-A');

    await slices.loadMidiSlices(['collection:col-1']);
    expect(await slices.readMidiScopePreference('col-1')).toBe('collection');
    expect(service.readMidiMappings).toHaveBeenCalledTimes(1);
  });

  it('survives an offline boot, like the mappings it rides with', async () => {
    service.readMidiMappings.mockResolvedValue(collectionAnswer({ 'collection-midi-scope': { value: 'orbiter' } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.readMidiScopePreference('col-1');

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(unreachable());

    expect(await slices.readMidiScopePreference('col-1')).toBe('orbiter');
  });

  it('is still inferred from stage mappings when no preference was ever written', async () => {
    service.readMidiMappings.mockResolvedValue(collectionAnswer({ 'slot-2::layered:x': { cc: 41, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    expect(await slices.readMidiScopePreference('col-1')).toBe('collection');
  });

  it('is null when there is nothing to go on, so the caller keeps its default', async () => {
    service.readMidiMappings.mockResolvedValue(unreachable());
    await store.reconcileOfflineLibraryOwner('uid-A');
    expect(await slices.readMidiScopePreference('col-1')).toBeNull();
  });
});

describe('resolving the same slice twice in one page', () => {
  it('costs one request', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');

    await Promise.all([
      slices.loadMidiSlices(['orbiter:orb-A']),
      slices.loadMidiSlices(['orbiter:orb-A']),
    ]);
    await slices.loadMidiSlices(['orbiter:orb-A']);

    expect(service.readMidiMappings).toHaveBeenCalledTimes(1);
  });

  it('asks again once somebody else is here', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    pack.resetConfigurationMirror();
    await store.reconcileOfflineLibraryOwner('uid-B');
    await slices.loadMidiSlices(['orbiter:orb-A']);

    expect(service.readMidiMappings).toHaveBeenCalledTimes(2);
  });
});
