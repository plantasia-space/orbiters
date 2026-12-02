// The library's memory: entries survive, a patch merges, an order is remembered per collection, and
// a handle-shaped object round-trips (IndexedDB structured-clones it; the fake does too).
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

let store: typeof import('../../src/local/localLibraryStore');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  store = await import('../../src/local/localLibraryStore');
  store.resetLocalLibraryStoreForTests();
});

const entry = (over: Record<string, unknown> = {}) => ({
  id: 'local:11111111-1111-4111-8111-111111111111',
  name: 'take.wav',
  size: 1234,
  lastModified: 1,
  mimeType: 'audio/wav',
  durationSec: null,
  peaks: null,
  loudness: null,
  analysis: 'pending',
  handle: null,
  path: null,
  folder: '~/Music',
  orbiterId: null,
  orbiterVersion: null,
  entangledWorldId: null,
  entangledWorldVersion: null,
  addedAt: 10,
  ...over,
});

describe('localLibraryStore', () => {
  it('writes, lists in insertion order, patches and deletes', async () => {
    await store.writeLocalEntry(entry());
    await store.writeLocalEntry(entry({ id: 'local:2', name: 'two.mp3', addedAt: 5 }));
    const listed = await store.listLocalEntries();
    expect(listed.map((e) => e.name)).toEqual(['two.mp3', 'take.wav']);

    const patched = (await store.patchLocalEntry('local:2', { analysis: 'ready', durationSec: 12.5 }))!;
    expect(patched.analysis).toBe('ready');
    expect((await store.readLocalEntry('local:2'))!.durationSec).toBe(12.5);

    expect(await store.patchLocalEntry('local:missing', { analysis: 'ready' })).toBeNull();
    await store.deleteLocalEntry('local:2');
    expect((await store.listLocalEntries()).map((e) => e.id)).toEqual([entry().id]);
  });

  it('keeps a structured-cloneable location object with the row', async () => {
    const handle = { kind: 'file', name: 'take.wav' };
    await store.writeLocalEntry(entry({ handle }));
    expect((await store.readLocalEntry(entry().id))!.handle).toEqual(handle);
  });

  it('remembers the rail order per scope', async () => {
    expect(await store.readLocalRailArrangement('c1')).toEqual({ ids: [], stages: {}, swaps: {}, panel: {} });
    await store.writeLocalRailArrangement('c1', { ids: ['local:b', 'local:a'], stages: { 0: 'local:a' } });
    await store.writeLocalRailArrangement('c2', { ids: ['local:z'] });
    expect(await store.readLocalRailArrangement('c1')).toEqual({ ids: ['local:b', 'local:a'], stages: { 0: 'local:a' }, swaps: {}, panel: {} });
    // One collection's arrangement says nothing about another's.
    expect(await store.readLocalRailArrangement('c2')).toEqual({ ids: ['local:z'], stages: {}, swaps: {}, panel: {} });
  });

  it("remembers the local-files panel with the FILES, per scope", async () => {
    // The panel shows files only this machine has, so how it was left belongs here and not in the
    // collection's arrangement — where it was one person's viewing preference stored in everyone's
    // record, opening a panel for viewers over a list of files they do not have.
    await store.writeLocalRailPanel('c1', { open: true, width: 480 });
    expect((await store.readLocalRailArrangement('c1')).panel).toEqual({ open: true, width: 480 });
    // ...and it says nothing about any other collection, or about anyone else.
    expect((await store.readLocalRailArrangement('c2')).panel).toEqual({});
  });

  it('a panel write leaves the rail and its placements exactly as stored', async () => {
    // Two tabs on one collection. The other tab moved a file onto a stage; this tab only toggles the
    // panel. Writing the panel must not carry this tab's stale copy of the rail along with it.
    await store.writeLocalRailArrangement('c4', { ids: ['local:a'], stages: { 0: 'local:a' } });
    await store.writeLocalRailArrangement('c4', { ids: ['local:a', 'local:b'], stages: { 1: 'local:b' } });
    await store.writeLocalRailPanel('c4', { open: true });

    const row = await store.readLocalRailArrangement('c4');
    expect(row.ids).toEqual(['local:a', 'local:b']);
    expect(row.stages).toEqual({ 1: 'local:b' });
    expect(row.panel).toEqual({ open: true });
  });

  it('a rail write leaves the panel exactly as stored', async () => {
    // Including the rail rewrite the duplicate merge does, which never knew about the panel at all.
    await store.writeLocalRailPanel('c5', { open: true, width: 500 });
    await store.writeLocalRailArrangement('c5', { ids: ['local:z'], stages: {} });
    expect((await store.readLocalRailArrangement('c5')).panel).toEqual({ open: true, width: 500 });
  });

  it('reads a row written before the panel was remembered as a panel nobody has opened', async () => {
    // Nothing migrates. An absent `panel` is the default, which is closed.
    await store.writeLocalRailArrangement('c3', { ids: ['local:a'] });
    expect((await store.readLocalRailArrangement('c3')).panel).toEqual({});
  });

  it('remembers the last known name of a collection', async () => {
    expect(await store.readLocalScopeNames()).toEqual({});
    await store.writeLocalScopeName('c1', 'Field recordings');
    await store.writeLocalScopeName('c2', '  Drafts  ');
    // A blank name is not a name: nothing is written, and nothing overwrites what is there.
    await store.writeLocalScopeName('c1', '   ');
    expect(await store.readLocalScopeNames()).toEqual({ c1: 'Field recordings', c2: 'Drafts' });
  });

  it('is empty, not broken, when IndexedDB is absent', async () => {
    delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    store.resetLocalLibraryStoreForTests();
    expect(await store.listLocalEntries()).toEqual([]);
    expect(await store.writeLocalEntry(entry())).toBeNull();
  });
});

// The version-1 shape held ONE collection per entry. Upgrading has to turn that into a set without
// losing a row, because those rows are the only record of files whose bytes are on this disk.
describe('upgrading a library that predates multi-collection files', () => {
  /** Write rows through a raw version-1 connection, exactly as the old build left them. */
  function seedVersionOne(rows: Record<string, unknown>[]) {
    return new Promise<void>((resolve, reject) => {
      const request = globalThis.indexedDB.open('orbiters-local-library', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('entries', { keyPath: 'id' });
        request.result.createObjectStore('meta', { keyPath: 'key' });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('entries', 'readwrite');
        rows.forEach((row) => tx.objectStore('entries').put(row));
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  it('rewrites every single scope into a one-element set, and keeps a scopeless row', async () => {
    await seedVersionOne([
      entry({ id: 'local:a', scope: 'col-1' }),
      entry({ id: 'local:b', scope: null, addedAt: 20 }),
    ]);
    store.resetLocalLibraryStoreForTests();

    const rows = await store.listLocalEntries();
    expect(rows.map((row) => row.id)).toEqual(['local:a', 'local:b']);
    expect(rows.map((row) => row.scopes)).toEqual([['col-1'], []]);
    expect(rows.some((row) => 'scope' in row)).toBe(false);
    // The rest of the row is untouched — the bytes it points at are still on the disk.
    expect(rows[0].folder).toBe('~/Music');
  });

  it('gives a row the new shape on read even if the rewrite never reached it', () => {
    expect(store.normalizeLocalEntry({ id: 'local:a', scope: 'col-1' })).toEqual({ id: 'local:a', scopes: ['col-1'] });
    expect(store.normalizeLocalEntry({ id: 'local:a', scope: null })).toEqual({ id: 'local:a', scopes: [] });
    expect(store.normalizeLocalEntry({ id: 'local:a', scope: 'col-1', scopes: ['col-1'] })).toEqual({ id: 'local:a', scopes: ['col-1'] });
    // A row already in the new shape is handed back as it is — every read of every row goes through
    // here, and rebuilding each one would be a cost a large library on a phone would feel.
    const current = { id: 'local:a', scopes: ['col-1'] };
    expect(store.normalizeLocalEntry(current)).toBe(current);
  });
});
