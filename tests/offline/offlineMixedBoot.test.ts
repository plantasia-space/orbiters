// The read half of a mixed collection. Storing an orbiter or a world is useless unless the boot hands
// them back: the playability check judged every entry on AUDIO and a hardcoded `track` release key, so
// an orbiter — which has no audio file anywhere — read as "missing" and was dropped from the roster.
import { describe, expect, it, vi } from 'vitest';
import type { StoredManifestEntry } from '../../src/offline/offlineLibraryStore';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));

const { buildOfflineCollectionData } = await import('../../src/offline/offlineCollectionBoot');

const trackEntry = {
  voiceId: 'v-t', itemId: 'i-t', entityType: 'track', trackId: 't1', trackVersion: 3,
  orbiterId: 'orb-1', orbiterVersion: 9, entangledWorldId: 'world-1', entangledWorldVersion: 4,
  title: 'A track', audio: ['track:t1:version:3:variant:compressed:format:mp3'],
};
const orbiterEntry = {
  voiceId: 'v-o', itemId: 'i-o', entityType: 'orbiter', trackId: null, trackVersion: null,
  orbiterId: 'orb-7', orbiterVersion: 5, entangledWorldId: 'fallback-world', entangledWorldVersion: 3,
  title: 'A synth', audio: [], cover: 'cover:orbiter:orb-7:version:5',
};
const worldEntry = {
  voiceId: 'v-w', itemId: 'i-w', entityType: 'world', trackId: null, trackVersion: null,
  orbiterId: null, orbiterVersion: null, entangledWorldId: 'world-7', entangledWorldVersion: 9,
  title: 'A place', audio: [], cover: 'cover:world:world-7:version:9',
};

const releases = new Map([
  ['track:t1:version:3', { release: { version: 3 } }],
  ['orbiter:orb-7:version:5', { release: { version: 5 } }],
  ['world:world-7:version:9', { release: { version: 9 } }],
]);

function boot(entries: StoredManifestEntry[], covers = new Map()) {
  return buildOfflineCollectionData({ collectionId: 'c1', entries }, releases, covers);
}

describe('booting a collection that is not only tracks', () => {
  it('keeps every kind on the roster, each called what it is', () => {
    const data = boot([trackEntry, orbiterEntry, worldEntry]);

    expect(data.roster.map((item) => item.entityType)).toEqual(['track', 'orbiter', 'world']);
  });

  // Each kind boots from its OWN release row. A single hardcoded `track` key handed an orbiter
  // `hydrated: null`, which leaves the voice reaching for a network that is not there.
  it('hands each entry the release its own kind is stored under', () => {
    const [track, orbiter, world] = boot([trackEntry, orbiterEntry, worldEntry]).roster;

    expect(track.hydrated).toEqual({ release: { version: 3 } });
    expect(orbiter.hydrated).toEqual({ release: { version: 5 } });
    expect(world.hydrated).toEqual({ release: { version: 9 } });
  });

  it('carries a fallback world for an orbiter without misclassifying a world as an orbiter', () => {
    const [, orbiter, world] = boot([trackEntry, orbiterEntry, worldEntry]).roster;

    expect(orbiter.entangledWorldId).toBe('fallback-world');
    expect(world.orbiterId).toBeNull();
  });

  it('puts restored standalone entity covers back on their cards', () => {
    const data = boot(
      [orbiterEntry, worldEntry],
      new Map([
        ['v-o', 'blob:orbiter-cover'],
        ['v-w', 'blob:world-cover'],
      ]),
    );

    expect(data.roster.map((entry) => entry.image)).toEqual([
      'blob:orbiter-cover',
      'blob:world-cover',
    ]);
  });

  // Manifests stored before entries were typed held only tracks, which is what an absent value means.
  it('reads an untyped entry as a track', () => {
    const untyped = { ...trackEntry, entityType: undefined };

    expect(boot([untyped]).roster[0].entityType).toBe('track');
    expect(boot([untyped]).roster[0].hydrated).toEqual({ release: { version: 3 } });
  });
});
