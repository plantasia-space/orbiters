// @vitest-environment jsdom
/**
 * The pack in the small: what a read outcome does to the local copy, and the round trip every
 * registered kind has to survive — server, to pack, to disk, and back out for the same person.
 *
 * The round trip is machinery rather than a convention somebody has to remember. Adding a kind to
 * `CONFIGURATION_KINDS` without giving it a real home in the store turns this red.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

type ReadResult = { outcome?: string; value?: unknown };
type Land = (result: ReadResult) => void;

let pack: typeof import('../../src/config/configurationMirror');
let store: typeof import('../../src/offline/offlineLibraryStore');

async function freshModules() {
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
  pack = await import('../../src/config/configurationMirror');
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  await freshModules();
});

afterEach(() => {
  delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
});

/** Wait until a read has actually been issued — the pack settles who it is for first. */
async function until(condition: () => unknown): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('the read was never issued');
}

/** A value shaped differently per kind, so a kind cannot pass on another kind's row. */
const sampleFor = (kind: string) => ({ kind, learned: [1, 2, 3], nested: { of: kind } });

describe('every registered kind round-trips', () => {
  it('server → pack → disk → back, for the same person', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    const kinds = Object.values(pack.CONFIGURATION_KINDS);
    expect(kinds.length).toBeGreaterThan(0);

    for (const kind of kinds) {
      await pack.readThrough({
        kind,
        resourceKey: 'resource-1',
        read: async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: sampleFor(kind) }),
      });
    }

    // A new page: nothing in memory, and no server to ask.
    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-A');

    for (const kind of kinds) {
      const answer = await pack.readThrough({
        kind,
        resourceKey: 'resource-1',
        read: async () => ({ outcome: pack.READ_OUTCOME.UNAVAILABLE, value: null }),
      });
      expect(answer.source, `${kind} did not come back from disk`).toBe('disk');
      expect(answer.value).toEqual(sampleFor(kind));
    }
  });

  it('and never crosses from one person to another', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    for (const kind of Object.values(pack.CONFIGURATION_KINDS)) {
      await pack.readThrough({
        kind,
        resourceKey: 'resource-1',
        read: async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: sampleFor(kind) }),
      });
    }

    await freshModules();
    await store.reconcileOfflineLibraryOwner('uid-B');

    for (const kind of Object.values(pack.CONFIGURATION_KINDS)) {
      const answer = await pack.readThrough({
        kind,
        resourceKey: 'resource-1',
        read: async () => ({ outcome: pack.READ_OUTCOME.UNAVAILABLE, value: null }),
      });
      expect(answer.source, `${kind} leaked to the next person`).toBe('none');
    }
  });
});

describe('an answer that lands after somebody else has arrived', () => {
  it('is not filed under the person who arrived', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');

    // The read starts as A, and B signs in before it lands. Without the owner guard the answer —
    // A's mappings — is written into B's rows by a race with no gesture behind it.
    let landed = undefined as Land | undefined;
    const inFlight = pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: () => new Promise((resolve) => { landed = resolve; }),
    });
    await store.reconcileOfflineLibraryOwner('uid-B');
    landed!({ outcome: pack.READ_OUTCOME.NETWORK, value: { 'x.knob': { cc: 21, channel: 1 } } });
    await inFlight;

    pack.resetConfigurationMirror();
    const asB = await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: async () => ({ outcome: pack.READ_OUTCOME.UNAVAILABLE, value: null }),
    });
    expect(asB.source).toBe('none');
  });
});

describe('a read that outlived the person it was for', () => {
  it('does not take the next persons read of the same resource down with it', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    let landA = undefined as Land | undefined;
    const asA = pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: () => new Promise((resolve) => { landA = resolve; }),
    });
    await until(() => landA);

    // Somebody else arrives and asks for the same slice while A's read is still out.
    pack.resetConfigurationMirror();
    let landB = undefined as Land | undefined;
    const asB = pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: () => new Promise((resolve) => { landB = resolve; }),
    });
    await until(() => landB);

    // A's read settles. Tidying up after itself by key rather than by identity, it took B's
    // in-flight entry with it — and the next caller started a third request for the same slice.
    landA!({ outcome: pack.READ_OUTCOME.NETWORK, value: { 'x.knob': { cc: 21, channel: 1 } } });
    await asA;

    const third = vi.fn(async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: { cc: 99 } }));
    const alsoB = pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: third,
    });
    landB!({ outcome: pack.READ_OUTCOME.NETWORK, value: { 'y.knob': { cc: 9, channel: 1 } } });

    expect(third).not.toHaveBeenCalled();
    expect((await alsoB).value).toEqual({ 'y.knob': { cc: 9, channel: 1 } });
    expect((await asB).value).toEqual({ 'y.knob': { cc: 9, channel: 1 } });
  });
});

describe('what is worth remembering for the life of a page', () => {
  it('is what the server said, and nothing else', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    // No answer at all — offline, a timeout, a 5xx. Remembered, this stands for the whole page: a
    // slice served from the mirror is never asked for again once there is a network to ask.
    await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: async () => ({ outcome: pack.READ_OUTCOME.UNAVAILABLE, value: null }),
    });

    const read = vi.fn(async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: { cc: 7 } }));
    const second = await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read,
    });

    expect(read).toHaveBeenCalledTimes(1);
    expect(second.value).toEqual({ cc: 7 });
  });

  it('and a session the server declined can ask again once it is signed in', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: async () => ({ outcome: pack.READ_OUTCOME.UNAUTHORIZED, value: null }),
    });

    const second = await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: { cc: 7 } }),
    });
    expect(second.value).toEqual({ cc: 7 });
  });
});

describe('reading the same resource twice in one page', () => {
  it('asks once, and both callers get the same answer', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    const read = vi.fn(async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: { cc: 7 } }));

    const both = await Promise.all([
      pack.readThrough({ kind: pack.CONFIGURATION_KINDS.MIDI, resourceKey: 'orbiter:orb-A', read }),
      pack.readThrough({ kind: pack.CONFIGURATION_KINDS.MIDI, resourceKey: 'orbiter:orb-A', read }),
    ]);

    expect(read).toHaveBeenCalledTimes(1);
    expect(both[0].value).toEqual({ cc: 7 });
    expect(both[1].value).toEqual({ cc: 7 });
  });

  it('does not remember a read the caller cancelled', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: async () => ({ outcome: pack.READ_OUTCOME.ABORTED, value: null }),
    });

    const second = await pack.readThrough({
      kind: pack.CONFIGURATION_KINDS.MIDI,
      resourceKey: 'orbiter:orb-A',
      read: async () => ({ outcome: pack.READ_OUTCOME.NETWORK, value: { cc: 9 } }),
    });
    expect(second.value).toEqual({ cc: 9 });
  });
});
