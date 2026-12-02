// @vitest-environment jsdom
/**
 * Whose mappings these are, when the answer arrives after the person has changed.
 *
 * A request cannot be un-started. The embed swaps host tokens, the page drops everything it
 * resolved — and every request already out keeps running, lands, and writes what it found. These
 * cover the rule that makes that safe: an operation captures the identity it is FOR before it
 * issues anything, and nothing it learns afterwards is kept for anybody else.
 *
 * They also cover the two ways a mirror row was lost without anybody deleting a mapping: a save
 * that rebuilt the slice from an empty page memo, and a response that did not answer about the
 * entity that was asked for.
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

const KEY = 'orbiter:orb-A';

/** The server answering with one orbiter's bindings. */
const orbiterAnswer = (bindings: Record<string, unknown>) => ({
  outcome: 'network',
  value: { midiLearn: { orbiters: { 'orb-A': bindings } } },
  message: null,
});

/** The server not answering at all — offline, a timeout, a 5xx. */
const unreachable = () => ({ outcome: 'unavailable', value: null, message: 'offline' });

/** A deferred answer, so a change of identity can be placed exactly mid-request. */
function deferredAnswer() {
  let land: (answer: unknown) => void = () => {};
  const promise = new Promise((resolve) => {
    land = resolve;
  });
  service.readMidiMappings.mockReturnValue(promise);
  return (answer: unknown) => land(answer);
}

/** The page swapping to somebody else, in the order `sessionAuth` does it. */
async function somebodyElseArrives(uid: string | null) {
  pack.resetConfigurationMirror();
  store.expectOwnerReconcile();
  slices.resetMidiSliceSource();
  await store.reconcileOfflineLibraryOwner(uid);
}

async function freshModules() {
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
  pack = await import('../../src/config/configurationMirror');
  slices = await import('../../src/input/midi/midiSliceSource');
}

/** What a later page, with no network, still finds for this owner. */
async function asALaterPage(uid: string | null) {
  await freshModules();
  await store.reconcileOfflineLibraryOwner(uid);
  service.readMidiMappings.mockResolvedValue(unreachable());
  return (await slices.loadMidiSlices([KEY])).get(KEY);
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  // Reset, not clear: several of these put an identity change INSIDE a request, and a lingering
  // implementation would swap accounts in the middle of the next test's save.
  service.readMidiMappings.mockReset();
  service.saveMidiMapping.mockReset().mockResolvedValue({});
  service.clearMidiMappingRemote.mockReset().mockResolvedValue({});
  await freshModules();
});

afterEach(() => {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

describe('a read that outlives the person it was for', () => {
  it('is not applied, so the arriving account never inherits the previous ones bindings', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    const land = deferredAnswer();
    const inFlight = slices.loadMidiSlices([KEY]);

    await somebodyElseArrives('uid-B');
    land(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));

    // Nothing to hand a widget: the answer is about somebody who has left.
    expect((await inFlight).get(KEY)!.source).toBe('none');
  });

  it('does not answer the next person from the page memo either', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    const land = deferredAnswer();
    const inFlight = slices.loadMidiSlices([KEY]);

    await somebodyElseArrives('uid-B');
    land(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await inFlight;

    // Remembered, this is worse than a stale read: it answers every LATER read for this slice
    // without asking anybody, for the rest of the page.
    expect(pack.peekResolvedConfiguration('midi', KEY)).toBeNull();
  });

  it('does not delete the arriving accounts mirror when it says the slice is gone', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    const land = deferredAnswer();
    const inFlight = slices.loadMidiSlices([KEY]);

    await somebodyElseArrives('uid-B');
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'y.knob': { cc: 9, channel: 1 } }));
    await slices.loadMidiSlices([KEY]);

    // A's read finally lands, and the server has nothing for A.
    land({ outcome: 'network', value: { midiLearn: { orbiters: {} } }, message: null });
    await inFlight;

    // B mapped that knob and was never asked about anything.
    expect((await asALaterPage('uid-B'))!.slice).toEqual({ 'y.knob': { cc: 9, channel: 1 } });
  });
});

describe('the MIDI runtime', () => {
  it('is told when the slices this page holds stop belonging to the person here', async () => {
    // It cannot be reached from `sessionAuth` — that would pull the whole MIDI stack into the auth
    // module graph — so it registers here, where the slices come from.
    const told = vi.fn();
    const stop = slices.onMidiIdentityChange(told);
    slices.resetMidiSliceSource();
    expect(told).toHaveBeenCalledTimes(1);

    stop();
    slices.resetMidiSliceSource();
    expect(told).toHaveBeenCalledTimes(1);
  });
});

describe('who a request was issued as', () => {
  it('is the person it started for, not the one who arrived while it was out', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    // The change of identity lands WHILE the request is out — captured afterwards, the answer is
    // filed under whoever arrived, which is how one account's mappings end up in another's rows.
    service.readMidiMappings.mockImplementation(async () => {
      store.expectOwnerReconcile();
      void store.reconcileOfflineLibraryOwner('uid-B');
      return orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } });
    });

    await slices.loadMidiSlices([KEY]);

    expect((await asALaterPage('uid-B'))!.source).toBe('none');
  });
});

describe('a binding the server has accepted', () => {
  it('is mirrored for the person who learned it, however long the round trip took', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({}));
    await slices.loadMidiSlices([KEY]);

    // The host swaps accounts while the PUT is out. The server still accepted this binding for A.
    service.saveMidiMapping.mockImplementation(async () => {
      await somebodyElseArrives('uid-B');
      return {};
    });

    await slices.saveMidiBinding({
      scope: 'orbiter',
      entityId: 'orb-A',
      parameterId: 'x.knob',
      binding: { deviceId: 'dev-1', channel: 1, cc: 21 },
    });

    expect(pack.peekResolvedConfiguration('midi', KEY)).toBeNull();
    expect((await asALaterPage('uid-B'))!.source).toBe('none');
  });

  it('does not wipe the rest of the slice when this page never resolved it', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(
      orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 }, 'y.knob': { cc: 22, channel: 1 } }),
    );
    await slices.loadMidiSlices([KEY]);

    // A new page. Nothing has been read here, so the memo holds nothing — and a learn arrives
    // anyway, which is what happens whenever a widget is mapped before its own slice has loaded.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.saveMidiBinding({
      scope: 'orbiter',
      entityId: 'orb-A',
      parameterId: 'z.knob',
      binding: { deviceId: 'dev-1', channel: 1, cc: 23 },
    });

    expect((await asALaterPage('uid-A'))!.slice).toEqual({
      'x.knob': { cc: 21, channel: 1 },
      'y.knob': { cc: 22, channel: 1 },
      'z.knob': { deviceId: 'dev-1', channel: 1, cc: 23 },
    });
  });
});

describe('an answer that is not the servers', () => {
  it('is asked again once there is a server to ask, rather than standing for the page', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices([KEY]);

    // A later page with no network serves the mirror — and then the network comes back, with a
    // mapping that changed on another device.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(unreachable());
    expect((await slices.loadMidiSlices([KEY])).get(KEY)!.source).toBe('disk');

    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 55, channel: 1 } }));
    const back = await slices.loadMidiSlices([KEY]);
    expect(back.get(KEY)!.source).toBe('network');
    expect(back.get(KEY)!.slice).toEqual({ 'x.knob': { cc: 55, channel: 1 } });
  });
});

describe('a response that does not carry the branch it was asked about', () => {
  it('is a shape nobody expected, not an account with no mappings', async () => {
    service.readMidiMappings.mockResolvedValue(orbiterAnswer({ 'x.knob': { cc: 21, channel: 1 } }));
    await store.reconcileOfflineLibraryOwner('uid-A');
    await slices.loadMidiSlices([KEY]);

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    // Asked about an orbiter, answered about collections.
    service.readMidiMappings.mockResolvedValue({
      outcome: 'network',
      value: { midiLearn: { collections: { 'col-1': {} } } },
      message: null,
    });

    const answer = ((await slices.loadMidiSlices([KEY])).get(KEY))!;
    expect(answer.outcome).toBe('invalid-response');
    // The mappings are still there — served from the mirror, and still on disk afterwards.
    expect(answer.slice).toEqual({ 'x.knob': { cc: 21, channel: 1 } });
    expect((await asALaterPage('uid-A'))!.slice).toEqual({ 'x.knob': { cc: 21, channel: 1 } });
  });
});
