// Per-collection download quality: compressed by default, lossless as an explicit choice.
//
// The rules these cover are the ones that are easy to get wrong and expensive when they are:
// the variant is recorded per ENTRY (not per collection, or a half-finished switch reports most of
// its tracks as missing), a track lacking the asked-for variant takes the other one rather than
// being dropped, and a collection downloaded before any of this existed reads as compressed.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('entangled-worlds-orbiters-shared/config', () => ({
  resolvePublicUrl: (key: string) => `https://herbarium.test${key.startsWith('/') ? '' : '/'}${key}`,
}));

const { buildManifestEntry, manifestQuality } = await import(
  '../../src/offline/collectionManifest'
);

const rosterEntry = { voiceId: 'v1', itemId: 'i1', trackId: 't1', title: 'A track' };

function hydrated({ hasCompressed = true, hasLossless = false } = {}) {
  return {
    trackId: 't1',
    release: {
      version: 3,
      assets: { hasCompressed, hasLossless },
      images: null,
      metadata: {},
    },
    hydration: {
      orbiterId: 'orb-1',
      orbiterRelease: { version: 9, metadata: {} },
      worldId: 'world-1',
      worldRelease: { version: 4, metadata: {} },
    },
  };
}

describe('what quality an entry is stored at', () => {
  it('asks the proxy for the variant the collection was downloaded at', () => {
    const entry = buildManifestEntry(rosterEntry, hydrated({ hasLossless: true }), {
      quality: 'lossless',
    });
    expect(entry!.audioQuality).toBe('lossless');
    expect(entry!.audioVariant).toBe('lossless');
    expect(entry!.audioFormat).toBe('pcm');
    // The key and the URL have to agree, or a download pins one thing and playback looks for another.
    expect(entry!.audio[0]).toContain(':variant:lossless:format:pcm');
    expect(entry!.assets.find((a) => a.kind === 'audio')!.url).toContain('variant=lossless');
  });

  it('defaults to compressed when no quality is named', () => {
    const entry = (buildManifestEntry(rosterEntry, hydrated({ hasLossless: true })))!;
    expect(entry.audioQuality).toBe('compressed');
    expect(entry.audio[0]).toContain(':variant:compressed:format:mp3');
  });

  // A collection that silently omits two of its forty tracks is a worse promise than one that says
  // two of them are compressed — and the flags are known before a byte is fetched, so a quote can
  // include the substitution rather than discover it.
  it('takes the other variant when the one asked for does not exist', () => {
    const entry = buildManifestEntry(rosterEntry, hydrated({ hasCompressed: true, hasLossless: false }), {
      quality: 'lossless',
    });
    expect(entry!.audioQuality).toBe('compressed');
  });

  it('stores a lossless-only track even when compressed was asked for', () => {
    // This used to be dropped from the download entirely, and nothing said so.
    const entry = buildManifestEntry(rosterEntry, hydrated({ hasCompressed: false, hasLossless: true }), {
      quality: 'compressed',
    });
    expect(entry).not.toBeNull();
    expect(entry!.audioQuality).toBe('lossless');
  });

  it('skips a track that has neither variant', () => {
    expect(
      buildManifestEntry(rosterEntry, hydrated({ hasCompressed: false, hasLossless: false })),
    ).toBeNull();
  });
});

describe('what quality a collection is', () => {
  it('is what was asked for', () => {
    expect(manifestQuality({ requestedQuality: 'lossless', entries: [] })).toBe('lossless');
    expect(manifestQuality({ requestedQuality: 'compressed', entries: [] })).toBe('compressed');
  });

  // A lossless download is lossless even if one of its tracks had no lossless copy to take. That is
  // a fact about that track, not a third state for the collection to report.
  it('stays lossless when a track had to take the other variant', () => {
    expect(
      manifestQuality({
        requestedQuality: 'lossless',
        entries: [{ audioQuality: 'lossless' }, { audioQuality: 'compressed' }],
      } as unknown as Parameters<typeof manifestQuality>[0]),
    ).toBe('lossless');
  });

  // Downloaded before quality existed: no field, and an audio key that has always spelled it.
  it('reads a manifest with no recorded quality off its audio key', () => {
    expect(
      manifestQuality({ entries: [{ audio: ['track:t1:version:3:variant:compressed:format:mp3'] }] }),
    ).toBe('compressed');
    expect(manifestQuality({ entries: [{}] })).toBe('compressed');
  });
});
