// @vitest-environment jsdom
/**
 * Gestures and answers that are still in the air when the person they were for leaves.
 *
 * The identity an operation captures before it issues anything is only worth what it is re-checked
 * against, and these cover the two places the capture alone is not enough: the gesture still
 * WAITING to be issued when the switch happens — sent afterwards, it goes out on the arriving
 * person's session and lands in their account on the server — and the answer still SETTLING, which
 * is a mirror row read off disk while the rows still say who they said before.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const service = vi.hoisted(() => ({
  readMidiMappings: vi.fn(),
  saveMidiMapping: vi.fn().mockResolvedValue({}),
  clearMidiMappingRemote: vi.fn().mockResolvedValue({}),
  MIDI_SCOPE_PREFERENCE_PARAM_ID: 'collection-midi-scope',
}));

vi.mock('../../src/api/midiLearnService', () => service);

let store: Loose;
let pack: Loose;
let slices: Loose;

/** The server answering with one collection's bindings. */
const collectionAnswer = (bindings: Loose) => ({
  outcome: 'network',
  value: { midiLearn: { collections: { 'col-1': bindings } } },
  message: null,
});

/** The server not answering at all — offline, a timeout, a 5xx. */
const unreachable = () => ({ outcome: 'unavailable', value: null, message: 'offline' });

/** A deferred answer, so the switch can be placed exactly mid-request. */
function deferredAnswer() {
  let land: Loose;
  service.readMidiMappings.mockReturnValue(new Promise((resolve) => { land = resolve; }));
  return (answer: Loose) => land(answer);
}

/** Every queued continuation runs; anything still waiting is waiting on something real. */
const settleMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

async function until(condition: Loose) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await settleMicrotasks();
  }
  throw new Error('the request was never issued');
}

async function freshModules() {
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
  pack = await import('../../src/config/configurationMirror');
  slices = await import('../../src/input/midi/midiSliceSource');
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  service.readMidiMappings.mockReset();
  service.saveMidiMapping.mockReset().mockResolvedValue({});
  service.clearMidiMappingRemote.mockReset().mockResolvedValue({});
  await freshModules();
});

afterEach(() => {
  delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
});

describe('a gesture waiting to find out whose it is', () => {
  /**
   * A host swapping accounts runs the identity edge TWICE in a row — the token cleared, then the
   * next one set. The first arms the owner gate a gesture blocks on; the second bumps the epoch
   * while it is still blocked there.
   */
  const swapUnderAWaitingGesture = async () => {
    pack.resetConfigurationMirror();
    await store.reconcileOfflineLibraryOwner('uid-B');
  };

  it('is not sent once the person who made it has gone', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    store.expectOwnerReconcile();

    const learn = slices.saveMidiBinding({
      scope: 'orbiter',
      entityId: 'orb-A',
      parameterId: 'x.knob',
      binding: { deviceId: 'dev-1', channel: 1, cc: 21 },
    });
    await swapUnderAWaitingGesture();
    await learn;

    // Sent anyway, this PUT is authenticated as B: A's mapping written into B's account on the
    // server, where nothing local can take it back.
    expect(service.saveMidiMapping).not.toHaveBeenCalled();
  });

  it('and neither is an unmap, which would delete out of the arriving account', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    store.expectOwnerReconcile();

    const unmap = slices.clearMidiBinding({ scope: 'orbiter', entityId: 'orb-A', parameterId: 'x.knob' });
    await swapUnderAWaitingGesture();
    await unmap;

    expect(service.clearMidiMappingRemote).not.toHaveBeenCalled();
  });
});

describe('an answer still settling when the person changes', () => {
  it('is not handed to the caller, so the arriving account keeps its own scope preference', async () => {
    // What A left on this device: a collection they had chosen to map at collection scope.
    await store.reconcileOfflineLibraryOwner('uid-A');
    service.readMidiMappings.mockResolvedValue(collectionAnswer({ 'collection-midi-scope': { value: 'collection' } }));
    expect(await slices.readMidiScopePreference('col-1')).toBe('collection');

    // A later page with no server to ask, so the answer can only come off disk.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');
    const land = deferredAnswer();
    const preference = slices.readMidiScopePreference('col-1');
    await until(() => service.readMidiMappings.mock.calls.length > 0);

    // The identity edge arms the owner gate — which is what a mirror read waits on — and the read
    // is now parked inside it, PAST the check that covers the request.
    store.expectOwnerReconcile();
    land(unreachable());
    await settleMicrotasks();
    pack.resetConfigurationMirror();
    // The reconcile opens the gate again with the rows unchanged, which is what a session whose
    // identity could not be confirmed leaves behind — so the mirror still answers as A.
    await store.reconcileOfflineLibraryOwner('uid-A');

    // Applied, this switches the collection the arriving account is looking at to a scope they
    // never chose.
    expect(await preference).toBeNull();
  });
});
