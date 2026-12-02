// The address book a download already wrote, read back. These pin down the reason this module exists
// at all: nothing read the pinned textures and waveforms back, so a complete offline collection drew
// no planet — and the map that fixes it must come from the manifests rather than be a second record.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { StoredAssetRow } from '../../src/offline/offlineAssetIndex';
import {
  OFFLINE_COLLECTIONS_STORE,
  OFFLINE_LIBRARY_DB_NAME,
  buildPinnedAssetIndex,
  readPinnedAssetIndex,
} from '../../src/offline/offlineAssetIndex';

const TEXTURE = {
  kind: 'texture',
  url: 'https://dev-herbarium.test/user-uploads/w1/surface-texture-a.ktx2',
  key: '/__orbiters/audio-cache__?key=texture%3Asurface-a',
  identity: 'texture:surface-a',
};
const WAVEFORM = {
  kind: 'waveform',
  url: 'https://dev-api.test/waveforms/t1.json',
  key: '/__orbiters/audio-cache__?key=waveform%3Atrack%3At1',
  identity: 'waveform:track:t1',
};
const AUDIO = {
  kind: 'audio',
  url: 'https://dev-api.test/v1/tracks/t1/audio?v=3&variant=compressed',
  key: '/__orbiters/audio-cache__?key=track%3At1',
  identity: 'track:t1',
};

function manifestRow(overrides = {}) {
  return {
    recordId: 'uid:u1|c1',
    collectionId: 'c1',
    assets: [{ kind: 'collection-cover', url: 'https://cdn.test/c1.jpg', key: '/k/cover', identity: 'cover:collection:c1' }],
    entries: [{ trackId: 't1', assets: [AUDIO, WAVEFORM, TEXTURE] }],
    ...overrides,
  };
}

describe('building the index from stored manifests', () => {
  it('maps the remote url a page will ask for to the entry holding its bytes', () => {
    const index = buildPinnedAssetIndex([manifestRow()]);
    expect(index.get(TEXTURE.url)).toEqual([TEXTURE.key]);
    expect(index.get(WAVEFORM.url)).toEqual([WAVEFORM.key]);
  });

  // A cover is keyed by release VERSION, so one URL can be stored under two keys by two manifests on
  // one browser. Keeping only the first meant that if the v1 pin had been released and its bytes
  // evicted, the lookup resolved to the dead key and failed with the v2 bytes sitting in the bucket.
  it('keeps every key a url was stored under, in the order the manifests named them', () => {
    const url = 'https://cdn.test/cover.jpg';
    const index = buildPinnedAssetIndex([
      manifestRow({ entries: [{ assets: [{ kind: 'cover', url, key: '/k/v1' }] }], assets: [] }),
      manifestRow({
        recordId: 'uid:u2|c2',
        entries: [{ assets: [{ kind: 'cover', url, key: '/k/v2' }] }],
        assets: [],
      }),
    ]);
    expect(index.get(url)).toEqual(['/k/v1', '/k/v2']);
  });

  it('does not list the same key twice for one url', () => {
    const index = buildPinnedAssetIndex([manifestRow(), manifestRow({ recordId: 'uid:u2|c1' })]);
    expect(index.get(TEXTURE.url)).toEqual([TEXTURE.key]);
  });

  it('includes the collection cover, which lives beside the entries rather than in one', () => {
    const index = buildPinnedAssetIndex([manifestRow()]);
    expect(index.get('https://cdn.test/c1.jpg')).toEqual(['/k/cover']);
  });

  // Playback resolves audio by logical key before it ever considers a URL, and a pinned entry is a
  // whole 200 — the wrong answer to the Range request a media element makes.
  it('leaves audio out, because nothing asks for audio by URL', () => {
    expect(buildPinnedAssetIndex([manifestRow()]).has(AUDIO.url)).toBe(false);
  });

  it('holds one entry for a file two collections share', () => {
    const index = buildPinnedAssetIndex([
      manifestRow(),
      manifestRow({ recordId: 'uid:u2|c2', collectionId: 'c2' }),
    ]);
    expect(index.size).toBe(3);
  });

  // The bucket is one refcounted store shared by everyone on the machine. Filtering by owner would
  // mean a second person's offline boot re-downloading files that are already on the disk.
  it('does not care whose library an asset was listed in', () => {
    const theirs = manifestRow({ recordId: 'uid:someone-else|c1', ownerUid: 'someone-else' });
    expect(buildPinnedAssetIndex([theirs]).get(TEXTURE.url)).toEqual([TEXTURE.key]);
  });

  it('skips an asset missing either half — a url with no key can never be found', () => {
    const broken = manifestRow({
      entries: [{ assets: [{ kind: 'texture', url: 'https://x.test/a.ktx2' }, { kind: 'texture', key: '/k/b' }] }],
      assets: [],
    });
    expect(buildPinnedAssetIndex([broken]).size).toBe(0);
  });

  it('answers with an empty map for nothing at all', () => {
    expect(buildPinnedAssetIndex(undefined).size).toBe(0);
    expect(buildPinnedAssetIndex([null, {}] as StoredAssetRow[]).size).toBe(0);
  });
});

describe('reading the index out of the library database', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  async function seed(rows: Record<string, unknown>[]) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = globalThis.indexedDB.open(OFFLINE_LIBRARY_DB_NAME, 3);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(OFFLINE_COLLECTIONS_STORE, { keyPath: 'recordId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OFFLINE_COLLECTIONS_STORE, 'readwrite');
      for (const row of rows) tx.objectStore(OFFLINE_COLLECTIONS_STORE).put(row);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  it('reads what a download stored', async () => {
    await seed([manifestRow()]);
    const index = await readPinnedAssetIndex();
    expect(index.get(TEXTURE.url)).toEqual([TEXTURE.key]);
  });

  // The read opens WITHOUT a version so it sees whatever the app has upgraded to — which means a
  // database that does not exist would be CREATED, empty, by a worker nobody asked to do that.
  it('does not create the database when nothing has been downloaded', async () => {
    const index = await readPinnedAssetIndex();
    expect(index.size).toBe(0);
    const known = await globalThis.indexedDB.databases();
    expect(known.some((entry) => entry.name === OFFLINE_LIBRARY_DB_NAME)).toBe(false);
  });

  it('answers empty rather than throwing when the store is not there', async () => {
    await new Promise<void>((resolve) => {
      const request = globalThis.indexedDB.open(OFFLINE_LIBRARY_DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('something-else', { keyPath: 'key' });
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    await expect(readPinnedAssetIndex()).resolves.toEqual(new Map());
  });

  it('answers empty rather than throwing when there is no IndexedDB at all', async () => {
    await expect(readPinnedAssetIndex({ indexedDB: undefined })).resolves.toEqual(new Map());
  });
});
