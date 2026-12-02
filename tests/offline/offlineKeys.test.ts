// One name per set of bytes. These pin down the two properties the whole store leans on: a
// downloaded track is named exactly as a played one, and a namespace is left free for files that
// are not releases at all.
import { describe, it, expect } from 'vitest';
import {
  KEY_NAMESPACE,
  collectionCoverKey,
  coverKey,
  entityCoverKey,
  keyNamespace,
  skyKey,
  textureKey,
  toCacheRequestUrl,
  trackAudioKey,
  waveformKey,
} from '../../src/offline/offlineKeys';

describe('the key scheme', () => {
  it('names a track by id, version, variant and format', () => {
    expect(trackAudioKey({ trackId: 't1', version: 3 })).toBe(
      'track:t1:version:3:variant:compressed:format:mp3',
    );
  });

  it('gives a different version a different name, because it is different bytes', () => {
    expect(trackAudioKey({ trackId: 't1', version: 3 })).not.toBe(
      trackAudioKey({ trackId: 't1', version: 4 }),
    );
  });

  it('gives the lossless variant its own name and format', () => {
    expect(trackAudioKey({ trackId: 't1', version: 3, variant: 'lossless' })).toBe(
      'track:t1:version:3:variant:lossless:format:pcm',
    );
  });

  it('refuses to name a track with no version — an unversioned key would collide', () => {
    expect(trackAudioKey({ trackId: 't1', version: null })).toBeNull();
  });

  it('keys a texture by the world release that names it', () => {
    const url = 'https://herbarium.test/default/clouds/04-clouds.ktx2';
    expect(textureKey({ worldId: 'w1', version: 3, url })).toBe(
      `texture:world:w1:version:3:${url}`,
    );
    expect(textureKey({ worldId: 'w1', version: 3, url })).not.toBe(
      textureKey({ worldId: 'w1', version: 4, url }),
    );
  });

  it('keys unversioned collection artwork by URL', () => {
    const url = 'https://herbarium.test/collections/c1/cover.jpg';
    expect(collectionCoverKey(url)).toBe(`cover:collection:${url}`);
  });

  it('keys an unversioned sky file by URL', () => {
    expect(skyKey('https://api.test/v1/sky/earth')).toBe('sky:https://api.test/v1/sky/earth');
    expect(skyKey(null)).toBeNull();
  });

  it('keeps the waveform and the cover pinned to the same release as the audio', () => {
    expect(waveformKey({ trackId: 't1', version: 3 })).toContain(':version:3');
    expect(coverKey({ trackId: 't1', version: 3 })).toContain(':version:3');
  });

  it('names standalone entity covers by kind, id and release', () => {
    expect(entityCoverKey({ entityType: 'orbiter', entityId: 'o1', version: 4 })).toBe(
      'cover:orbiter:o1:version:4',
    );
    expect(entityCoverKey({ entityType: 'world', entityId: 'w1', version: 7 })).toBe(
      'cover:world:w1:version:7',
    );
    expect(entityCoverKey({ entityType: 'world', entityId: 'w1', version: null })).toBeNull();
  });

  it('refuses local-first names that have no authoritative version', () => {
    expect(textureKey({ worldId: 'w1', version: null, url: 'https://h.test/a.ktx2' })).toBeNull();
  });

  it('reserves a namespace for files that are not releases', () => {
    // A user's own file has no platform id and no version, and must never be given a faked one —
    // the reservation is what makes that possible without moving anything already stored.
    expect(KEY_NAMESPACE.LOCAL).toBe('local');
    expect(keyNamespace('local:whatever')).toBe('local');
    expect(keyNamespace('track:t1:version:1')).toBe('track');
    expect(keyNamespace('something-else:x')).toBeNull();
  });
});

describe('the cache request URL', () => {
  it('carries the identity as a query parameter, same-origin', () => {
    const url = toCacheRequestUrl('track:t1:version:3:variant:compressed:format:mp3');
    expect(url).toContain('/__orbiters/audio-cache__');
    expect(new URL(url!).searchParams.get('key')).toBe(
      'track:t1:version:3:variant:compressed:format:mp3',
    );
  });

  it('is what playback keys the bucket by, so a download pins the entry playing writes', async () => {
    // The proof that there is ONE key scheme rather than two: the playback module builds its own
    // request URL, and it has to come out identical.
    const { resolvePlaybackAudioSource } = await import('../../src/audio/playback/audioAssetSource');
    const resolved = resolvePlaybackAudioSource({
      trackId: 't1',
      version: 3,
      hasAudioMP3: true,
    });

    expect(resolved.logicalCacheRequestUrl).toBe(
      toCacheRequestUrl(trackAudioKey({ trackId: 't1', version: 3 })),
    );
  });
});
