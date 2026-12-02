// The manifest is what an offline boot has instead of a server. These cover what has to be in it —
// the pinned versions, the files a world actually draws with — and what deliberately is not.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('entangled-worlds-orbiters-shared/config', () => ({
  resolvePublicUrl: (key: string) => `https://herbarium.test${key.startsWith('/') ? '' : '/'}${key}`,
}));

const { buildManifestEntry, manifestAssets } = await import('../../src/offline/collectionManifest');

const rosterEntry = { voiceId: 'v1', itemId: 'i1', trackId: 't1', title: 'A track' };

function hydrated({ version = 3, worldMetadata = {}, hasCompressed = true, waveform = true } = {}) {
  return {
    trackId: 't1',
    release: {
      version,
      assets: {
        hasCompressed,
        ...(waveform ? { waveformURL: 'https://herbarium.test/wave.json' } : {}),
      },
      images: { 'square-cover': { mid: 'https://herbarium.test/cover.jpg' } },
      metadata: {},
    },
    hydration: {
      orbiterId: 'orb-1',
      orbiterRelease: { version: 9, metadata: {} },
      worldId: 'world-1',
      worldRelease: { version: 4, metadata: worldMetadata },
    },
  };
}

describe('a manifest entry', () => {
  it('pins the track, orbiter and world versions it was built from', () => {
    // An unpinned request resolves version null and seeds the wrong cache key — the pins are what
    // make an offline boot ask for the release whose bytes are actually stored.
    const entry = (buildManifestEntry(rosterEntry, hydrated()))!;

    expect(entry.trackVersion).toBe(3);
    expect(entry.orbiterVersion).toBe(9);
    expect(entry.entangledWorldVersion).toBe(4);
    expect(entry.orbiterId).toBe('orb-1');
    expect(entry.entangledWorldId).toBe('world-1');
  });

  it('keeps fallback release ids paired with their fallback releases', () => {
    const payload = hydrated();
    (payload as { hydration: unknown }).hydration = {
      orbiterRelease: { unavailable: true },
      orbiterFallbackId: 'fallback-orbiter',
      orbiterFallbackRelease: { version: 12, metadata: {} },
      worldRelease: { unavailable: true },
      worldFallbackId: 'fallback-world',
      worldFallbackRelease: {
        version: 14,
        metadata: { worldTexture: { url: 'https://herbarium.test/fallback-world.ktx2' } },
      },
    };

    const entry = buildManifestEntry(rosterEntry, payload)!;

    expect(entry).toMatchObject({
      orbiterId: 'fallback-orbiter',
      orbiterVersion: 12,
      entangledWorldId: 'fallback-world',
      entangledWorldVersion: 14,
    });
    expect(entry.assets.find((item) => item.kind === 'texture')?.identity)
      .toContain('texture:world:fallback-world:version:14');
  });

  it('names the audio, the waveform and the cover', () => {
    const entry = (buildManifestEntry(rosterEntry, hydrated()))!;

    expect(entry.audio).toHaveLength(1);
    expect(entry.audio[0]).toContain('variant:compressed');
    expect(entry.waveform).toContain('waveform:track:t1');
    expect(entry.cover).toContain('cover:track:t1');
  });

  it('resolves the sphere, cloud and moon textures a world actually draws with', () => {
    const entry = buildManifestEntry(
      rosterEntry,
      hydrated({
        worldMetadata: {
          worldTexture: { url: 'https://herbarium.test/planet.ktx2' },
          preview: {
            clouds: { textureKey: '/default/clouds/04-clouds.ktx2' },
            moons: { textureKey: '/default/textures/moons/moon.ktx2' },
          },
        },
      }),
    );

    expect(entry!.textures).toEqual([
      'https://herbarium.test/planet.ktx2',
      'https://herbarium.test/default/clouds/04-clouds.ktx2',
      'https://herbarium.test/default/textures/moons/moon.ktx2',
    ]);
  });

  it('takes only this world\'s textures, not the whole platform catalog', () => {
    const entry = buildManifestEntry(
      rosterEntry,
      hydrated({ worldMetadata: { worldTexture: { url: 'https://herbarium.test/planet.ktx2' } } }),
    );

    expect(entry!.textures).toHaveLength(1);
  });

  it('carries every asset with the URL its bytes come from, so a lost entry can be repaired', () => {
    const entry = (buildManifestEntry(rosterEntry, hydrated()))!;

    for (const asset of entry.assets) {
      expect(asset.key).toContain('/__orbiters/audio-cache__');
      expect(asset.url).toMatch(/^https:\/\//);
    }
  });

  it('marks only audio and world textures as required', () => {
    const entry = buildManifestEntry(
      rosterEntry,
      hydrated({ worldMetadata: { worldTexture: { url: 'https://herbarium.test/planet.ktx2' } } }),
    );

    expect(entry!.assets.find((item) => item.kind === 'audio')?.optional).not.toBe(true);
    expect(entry!.assets.find((item) => item.kind === 'texture')?.optional).not.toBe(true);
    expect(entry!.assets.find((item) => item.kind === 'waveform')?.optional).toBe(true);
    expect(entry!.assets.find((item) => item.kind === 'cover')?.optional).toBe(true);
  });

  it('points the audio at the proxy, never at a signed URL that will expire', () => {
    const entry = (buildManifestEntry(rosterEntry, hydrated()))!;
    const audio = (entry.assets.find((asset) => asset.kind === 'audio'))!;

    expect(audio.url).toBe('https://api.test/v1/tracks/t1/audio?v=3&variant=compressed');
  });

  it('refuses a draft, which has no stable URL to pin', () => {
    expect(buildManifestEntry(rosterEntry, hydrated({ version: 0 }))).toBeNull();
  });

  it('refuses a track with no compressed variant, rather than storing the lossless one', () => {
    expect(buildManifestEntry(rosterEntry, hydrated({ hasCompressed: false }))).toBeNull();
  });

  it('is not derailed by a track with no waveform', () => {
    const entry = (buildManifestEntry(rosterEntry, hydrated({ waveform: false })))!;

    expect(entry.waveform).toBeNull();
    expect(entry.audio).toHaveLength(1);
  });
});

describe('the assets a manifest needs', () => {
  it('counts a texture two tracks share exactly once', () => {
    const shared = {
      worldMetadata: { worldTexture: { url: 'https://herbarium.test/shared.ktx2' } },
    };
    const first = buildManifestEntry(rosterEntry, hydrated(shared));
    const second = buildManifestEntry(
      { ...rosterEntry, voiceId: 'v2', trackId: 't1' },
      hydrated(shared),
    );

    const assets = manifestAssets({ entries: [first, second] });
    const textures = assets.filter((asset) => asset.kind === 'texture');

    expect(textures).toHaveLength(1);
  });
});
