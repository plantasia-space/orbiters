// The synthetic release a local entry boots from has to satisfy the same readers a hosted release
// does: the normalizer, the playable-audio check, the duration and gain fields the adapter reads,
// the waveform URL the stage fetches, and the hydration check the release cache trusts.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { LocalEntry } from '../../src/local/localLibraryStore';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test', fetchJsonFromApi: vi.fn() }));

import { buildLocalTrackRelease } from '../../src/local/localLibrary';
import { normalizeTrackRelease, trackHasPlayableAudio } from '../../src/api/dataManager/normalizers';
import { resolveTrackBpmFromTrackData } from 'entangled-worlds-orbiters-shared/clock/track-metadata';
import { resolveTrackDurationMs } from '../../src/audio/playback/trackDuration';
import { primeTrackReleaseCache, fetchTrackRelease } from '../../src/api/dataManager/loaders';
import { Constants } from '../../src/config/Constants';
import { DEFAULT_ORBITER_FALLBACK } from '../../src/defaults/orbiterFallback';
import { DEFAULT_ENTANGLED_WORLD_FALLBACK } from '../../src/defaults/entangledWorldFallback';

const defaults = {
  orbiterId: DEFAULT_ORBITER_FALLBACK.orbiterId,
  orbiterVersion: DEFAULT_ORBITER_FALLBACK.release.version,
  orbiterRelease: DEFAULT_ORBITER_FALLBACK.release,
  worldId: DEFAULT_ENTANGLED_WORLD_FALLBACK.worldId,
  worldVersion: DEFAULT_ENTANGLED_WORLD_FALLBACK.release.version,
  worldRelease: DEFAULT_ENTANGLED_WORLD_FALLBACK.release,
};

const entry = {
  id: 'local:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  name: 'bruna_take_04.wav',
  durationSec: 73.85,
  peaks: { version: 2, channels: 1, sample_rate: 48000, samples_per_pixel: 2400, bits: 8, length: 2, data: [-3, 4, -5, 6] },
  loudness: { integratedLufs: -27, truePeakDb: -6, playbackGainDb: 4, maxAllowableGainDb: 6 },
  orbiterId: null,
  entangledWorldId: null,
} as LocalEntry;

beforeEach(() => {
  Constants.clearAllCaches();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:https://local.plantasia.space/peaks-1');
  globalThis.URL.revokeObjectURL = vi.fn();
});

describe('the local release', () => {
  it('normalizes into a playable track with duration, gain, waveform and the default pair', () => {
    const payload = buildLocalTrackRelease(entry, defaults);
    const track = normalizeTrackRelease(payload)!;
    expect(track.trackId).toBe(entry.id);
    expect(trackHasPlayableAudio(track)).toBe(true);
    expect(track.audioFileMP3URL).toBeNull();
    expect(resolveTrackDurationMs(track)).toBeCloseTo(73850, 0);
    expect(track.metadata.audioNormalization.playbackGainDb).toBe(4);
    expect(track.waveformJSONURL).toBe('blob:https://local.plantasia.space/peaks-1');
    expect(track.defaultOrbiterId).toBe(defaults.orbiterId);
    expect(track.defaultEntangledWorldId).toBe(defaults.worldId);
    expect(track.trackName).toBe('bruna_take_04.wav');
  });

  it('carries a hydrated pair the release cache accepts, so a hydrated fetch never reaches the network', async () => {
    const payload = buildLocalTrackRelease(entry, defaults);
    expect(primeTrackReleaseCache(entry.id, payload)).toBe(true);
    const fetched = await fetchTrackRelease(entry.id, { hydrate: 2 });
    expect(fetched).toBe(payload);
    expect(fetched!.hydration.orbiterId).toBe(defaults.orbiterId);
    expect(fetched!.hydration.worldRelease).toBe(defaults.worldRelease);
  });

  it('has no waveform until the peaks exist', () => {
    const track = (normalizeTrackRelease(buildLocalTrackRelease({ ...entry, peaks: null }, defaults)))!;
    expect(track.waveformJSONURL).toBeNull();
  });

  it('forgets assembled sessions of a track when asked', () => {
    Constants.setCurrentConfig(`${entry.id}|orb|world`, { a: 1 });
    Constants.setCurrentConfig('other|orb|world', { b: 2 });
    Constants.dropConfigsForTrack(entry.id);
    expect(Constants.getCurrentConfig(`${entry.id}|orb|world`)).toBeNull();
    expect(Constants.getCurrentConfig('other|orb|world')).toEqual({ b: 2 });
  });
});

// What the file says about itself reaches the card through exactly the path a hosted release
// takes: the same `metadata.artists`, the same normalizer, the same display-name rule. A local
// card that had to be taught about local files separately is the split this shape avoids.
describe('the tags a file carries', () => {
  it('become the release title and the release artist', () => {
    const tagged = { ...entry, tags: { title: 'Hologram', artist: 'Bedouin', album: 'Salt Water' } };
    const release = (normalizeTrackRelease(buildLocalTrackRelease(tagged, defaults)))!;
    expect(release.trackName).toBe('Hologram');
    expect(release.artists).toEqual([{ displayName: 'Bedouin' }]);
  });

  it('leave the FILE NAME as the title when the file names none', () => {
    const release = (normalizeTrackRelease(buildLocalTrackRelease(entry, defaults)))!;
    expect(release.trackName).toBe('bruna_take_04.wav');
    expect(release.artists).toEqual([]);
  });

  it('do not invent an artist out of an empty tag', () => {
    const blank = { ...entry, tags: { title: null, artist: null, album: null } };
    const release = (normalizeTrackRelease(buildLocalTrackRelease(blank, defaults)))!;
    expect(release.trackName).toBe('bruna_take_04.wav');
    expect(release.artists).toEqual([]);
  });
});

// The tempo is the whole reason a local file can warp against a hosted one, and it reaches the
// engine through the SAME resolver a hosted release uses. So what is pinned here is not the field
// but the answer the resolver gives when it reads it.
describe('the detected tempo', () => {
  it('lands where the shared resolver looks for a hosted track s tempo', () => {
    const release = buildLocalTrackRelease({ ...entry, tempoBpm: 128.37 }, defaults);
    expect(release.release.metadata.audioAnalysis.analysis!.tempo_bpm).toBe(128.37);
    expect(resolveTrackBpmFromTrackData(release)).toBe(128.37);
    // Duration still sits beside it, in the shape it already had.
    expect(release.release.metadata.audioAnalysis.duration_sec).toBe(73.85);
  });

  it('is absent, not zero or guessed, when the analysis would not vouch for one', () => {
    const release = buildLocalTrackRelease({ ...entry, tempoBpm: null }, defaults);
    expect(release.release.metadata.audioAnalysis.analysis).toBeUndefined();
    // Null is what the resolver already returns for a track with no grid — the state a deck reads
    // as "do not warp" rather than as a tempo of zero.
    expect(resolveTrackBpmFromTrackData(release)).toBeNull();
  });

  it('survives the normalizer that every release payload passes through', () => {
    const release = normalizeTrackRelease(buildLocalTrackRelease({ ...entry, tempoBpm: 91.5 }, defaults));
    expect(resolveTrackBpmFromTrackData(release)).toBe(91.5);
  });

  it('says nothing for a row written before tempo was ever detected', () => {
    const legacy = { ...entry };
    delete legacy.tempoBpm;
    const release = buildLocalTrackRelease(legacy, defaults);
    expect(resolveTrackBpmFromTrackData(release)).toBeNull();
    expect(release.release.metadata.audioAnalysis.duration_sec).toBe(73.85);
  });
});
