// @vitest-environment jsdom
// (src/config/Constants.ts touches `navigator`/`window` at import time.)
/**
 * An Orbiter opened on its own: a session with no track. It plays its creator's audio when the
 * listener may hear it, else the platform's default. With no audio to play, the assembler
 * stands none in and takes the World asked for (or the default one). It refuses to substitute another
 * Orbiter for the one that was asked for by name.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/api/dataManager/loaders', () => ({
  fetchTrackRelease: vi.fn(),
  trackReleaseHasPlayableAudio: vi.fn(() => true),
  fetchOrbiterRelease: vi.fn(),
  fetchEntangledWorldRelease: vi.fn(),
  resolveStorageAssetURL: (value: unknown) => (typeof value === 'string' ? value : null),
}));
vi.mock('../../../src/core/AppNotifications', () => ({ default: { showToast: vi.fn() } }));
vi.mock('../../../src/room/roomGrant', () => ({ getRoomGrantHeaders: vi.fn(() => ({})) }));
vi.mock('../../../src/i18n/index', () => ({ getT: () => (key: string) => key }));

import { fetchEntangledWorldRelease, fetchOrbiterRelease, fetchTrackRelease } from '../../../src/api/dataManager/loaders';
import { assembleConfig, type AssembledConfig } from '../../../src/api/dataManager/assembler';
import { Constants } from '../../../src/config/Constants';
import { __setClientConfigForTests } from '../../../src/api/clientConfig';
import { buildSessionDescriptor } from '../../../src/session/sessionDescriptor';
import { getRoomGrantHeaders } from '../../../src/room/roomGrant';
import { resolveSessionEntities } from '../../../src/session/entityResolver';

/** A load these tests expect to succeed, with its World. */
type Assembled = AssembledConfig & { entangledWorld: NonNullable<AssembledConfig['entangledWorld']> };
const assembled = async (...args: Parameters<typeof assembleConfig>) => (await assembleConfig(...args)) as Assembled;

const orbiterPayload = (orbiterId = 'o1') => ({
  success: true,
  orbiterId,
  release: {
    version: 'ov1',
    metadata: {
      orbiterId,
      orbiterName: 'Test Orbiter',
      parameters: { speed: { axis: 'speed', value: 0.5, min: 0, max: 2 } },
      orbiterJSONURL: 'orbiter.json',
    },
  },
});
/** A track whose own links (its Orbiter, its World) are others than the ones asked for. */
const trackPayload = (trackId: string) => ({
  trackId,
  release: {
    version: 'tv1',
    metadata: { trackId, trackName: `Track ${trackId}`, defaultOrbiterId: 'oX', defaultOrbiterVersion: '3', defaultEntangledWorldId: 'wX' },
    assets: {},
  },
});
const notFound = () => Object.assign(new Error('track-not-found'), { unavailable: { reason: 'privacy' } });
/** An Orbiter release whose creator built it against `trackId`. */
const withCreatorAudio = (trackId: string, extra: Record<string, unknown> = {}) => {
  const payload = orbiterPayload();
  Object.assign(payload.release.metadata, { entitiesPreview: { trackId }, ...extra });
  return payload;
};
/** A saved rack whose World I plays notes (a drum synth): it plays no track. */
const notesSession = {
  schemaVersion: 7,
  bodies: { world: { dimensions: [{ id: 'I', enabled: true, sound: { rack: [{ moduleId: 'ps.analogDrumSynth', moduleVersion: '1.0.0' }] } }] } },
};
const worldPayload = (worldId = 'w1') => ({
  success: true,
  worldId,
  release: { version: 'wv1', metadata: { worldId, artName: 'Test World' }, assets: {} },
});

beforeEach(() => {
  Constants.clearAllCaches();
  vi.mocked(fetchTrackRelease).mockReset();
  vi.mocked(fetchOrbiterRelease).mockReset();
  vi.mocked(fetchEntangledWorldRelease).mockReset();
});

describe('an Orbiter opened with no audio', () => {
  beforeEach(() => {
    __setClientConfigForTests({ defaults: { trackId: 'default-track' } });
    vi.mocked(fetchEntangledWorldRelease).mockResolvedValue(worldPayload());
    return () => { __setClientConfigForTests({ answered: false }); };
  });

  it("plays its creator's audio", async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('creator-track'));
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => trackPayload(id as string));

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.track?.trackId).toBe('creator-track');
    expect(combined.orbiter.orbiterId).toBe('o1');
    expect(combined.request).toMatchObject({ trackId: 'creator-track', orbiterId: 'o1', entangledWorldId: 'w1' });
    expect(fetchTrackRelease).toHaveBeenCalledWith('creator-track', expect.objectContaining({ quiet: true }));
  });

  it("takes neither the Orbiter version nor the World the audio's track links to", async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('creator-track'));
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => trackPayload(id as string));

    const combined = await assembled({ orbiterId: 'o1' });

    expect(combined.orbiter.orbiterId).toBe('o1');
    for (const [id, opts] of vi.mocked(fetchOrbiterRelease).mock.calls) {
      expect(id).toBe('o1');
      expect((opts as { version?: unknown })?.version ?? null).toBeNull();
    }
    expect(fetchEntangledWorldRelease).not.toHaveBeenCalledWith('wX', expect.anything());
  });

  it('plays the default audio when the creator\'s is refused for any reason', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('private-track'));
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => {
      if (id === 'private-track') throw new Error('Track request failed (403).');
      return trackPayload(id as string);
    });

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.track?.trackId).toBe('default-track');
  });

  it('fetches no audio for an Orbiter that plays notes', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('creator-track', { orbiterSession: notesSession }));

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(fetchTrackRelease).not.toHaveBeenCalled();
    expect(combined.track).toBeNull();
  });

  it("plays its creator's audio in a room too: the room pins it", async () => {
    vi.mocked(getRoomGrantHeaders).mockReturnValue({ 'x-room-grant': 'g1' });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('creator-track'));
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => trackPayload(id as string));

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.track?.trackId).toBe('creator-track');
    vi.mocked(getRoomGrantHeaders).mockReturnValue({});
  });

  it('in a room, an audio the room left out is the default for every player', async () => {
    vi.mocked(getRoomGrantHeaders).mockReturnValue({ 'x-room-grant': 'g1' });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('private-track'));
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => {
      if (id === 'private-track') throw new Error('track-not-found');
      return trackPayload(id as string);
    });

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.track?.trackId).toBe('default-track');
    vi.mocked(getRoomGrantHeaders).mockReturnValue({});
  });

  it('in a room, a network error fails the load rather than quietly playing another audio', async () => {
    vi.mocked(getRoomGrantHeaders).mockReturnValue({ 'x-room-grant': 'g1' });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('creator-track'));
    vi.mocked(fetchTrackRelease).mockRejectedValue(new Error('Failed to fetch'));

    await expect(assembleConfig({ orbiterId: 'o1', entangledWorldId: 'w1' })).rejects.toThrow('Failed to fetch');
    vi.mocked(getRoomGrantHeaders).mockReturnValue({});
  });

  it("plays the default audio, without a word, when the creator's is not this listener's to hear", async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('private-track'));
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => {
      if (id === 'private-track') throw notFound();
      return trackPayload(id as string);
    });
    const notify = { notifyTrackUnavailable: vi.fn(), notifyWorldPreviewUnavailable: vi.fn(), notifyOrbiterPreviewUnavailable: vi.fn(), clearOrbiterFallback: vi.fn() };

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' }, { notify: notify as never });

    expect(combined.track?.trackId).toBe('default-track');
    expect(combined.orbiter.orbiterId).toBe('o1');
    expect(notify.notifyTrackUnavailable).not.toHaveBeenCalled();
  });

  it('plays the default audio when its creator picked none', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(orbiterPayload());
    vi.mocked(fetchTrackRelease).mockImplementation(async (id) => trackPayload(id as string));

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.track?.trackId).toBe('default-track');
  });

  it('plays on its own when no audio can be heard', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(withCreatorAudio('private-track'));
    vi.mocked(fetchTrackRelease).mockRejectedValue(notFound());

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.track).toBeNull();
    expect(combined.orbiter.orbiterId).toBe('o1');
  });

  it('reads no audio for an Orbiter it cannot read', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue({ error: new Error('gone'), orbiterId: 'o1', isNotFound: true });

    await expect(assembleConfig({ orbiterId: 'o1' })).rejects.toThrow('orbiter-not-found');
    expect(fetchTrackRelease).not.toHaveBeenCalled();
  });
});

describe('an Orbiter with no audio to play', () => {
  it('assembles with no track, and fetches none', async () => {
    const payload = orbiterPayload();
    Object.assign(payload.release.metadata, { orbiterSession: notesSession });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(payload);
    vi.mocked(fetchEntangledWorldRelease).mockResolvedValue(worldPayload());

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(fetchTrackRelease).not.toHaveBeenCalled();
    expect(combined.track).toBeNull();
    expect(combined.orbiter.orbiterId).toBe('o1');
    expect(combined.entangledWorld.worldId).toBe('w1');
    expect(combined.request).toMatchObject({ trackId: null, trackVersion: null, orbiterId: 'o1', entangledWorldId: 'w1' });
  });

  it("with no World named, no preview World and no person's own, opens in the platform's World (never the stub)", async () => {
    const { resetDefaultPair } = await import('../../../src/config/defaultPair');
    resetDefaultPair();
    __setClientConfigForTests({ defaults: { orbiterId: 'oP', worldId: 'wP' } });
    try {
      const payload = orbiterPayload();
      Object.assign(payload.release.metadata, { orbiterSession: notesSession });
      vi.mocked(fetchOrbiterRelease).mockImplementation(async (id) => (id === 'oP'
        ? { release: { version: 1, metadata: { orbiterId: 'oP' } } }
        : payload));
      vi.mocked(fetchEntangledWorldRelease).mockResolvedValue({
        release: { version: 2, metadata: { worldId: 'wP' }, assets: { selectedTextureURL: 'https://cdn.test/wP.png' } },
      } as never);

      const combined = await assembled({ orbiterId: 'o1' });

      expect(combined.entangledWorld.worldId).toBe('wP');
      expect(vi.mocked(fetchEntangledWorldRelease).mock.calls.map(([id]) => id)).toEqual(['wP']);
    } finally {
      __setClientConfigForTests({ answered: false });
      resetDefaultPair();
    }
  });

  it("in a room, with no World named, opens the platform's World, and fails rather than open another when it cannot be read", async () => {
    const { resetDefaultPair } = await import('../../../src/config/defaultPair');
    resetDefaultPair();
    __setClientConfigForTests({ defaults: { orbiterId: 'oP', worldId: 'wP' } });
    vi.mocked(getRoomGrantHeaders).mockReturnValue({ 'x-room-grant': 'g' });
    try {
      const payload = orbiterPayload();
      Object.assign(payload.release.metadata, { orbiterSession: notesSession });
      vi.mocked(fetchOrbiterRelease).mockImplementation(async (id) => (id === 'oP'
        ? { release: { version: 1, metadata: { orbiterId: 'oP' } } }
        : payload));
      vi.mocked(fetchEntangledWorldRelease).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(assembleConfig({ orbiterId: 'o1' })).rejects.toThrow();

      vi.mocked(fetchEntangledWorldRelease).mockResolvedValue({
        release: { version: 2, metadata: { worldId: 'wP' }, assets: {} },
      } as never);
      const combined = await assembled({ orbiterId: 'o1' });
      expect(combined.entangledWorld.worldId).toBe('wP');
    } finally {
      vi.mocked(getRoomGrantHeaders).mockReturnValue({});
      __setClientConfigForTests({ answered: false });
      resetDefaultPair();
    }
  });

  it("with no World named opens in its creator's preview World", async () => {
    const payload = orbiterPayload();
    Object.assign(payload.release.metadata, { entitiesPreview: { entangledWorldId: 'w-preview' }, orbiterSession: notesSession });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(payload);
    vi.mocked(fetchEntangledWorldRelease).mockImplementation(async (id) => worldPayload(id as string));

    const combined = await assembled({ orbiterId: 'o1' });

    expect(combined.entangledWorld.worldId).toBe('w-preview');
  });

  it('a World named on the session wins over the preview World', async () => {
    const payload = orbiterPayload();
    Object.assign(payload.release.metadata, { entitiesPreview: { entangledWorldId: 'w-preview' }, orbiterSession: notesSession });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(payload);
    vi.mocked(fetchEntangledWorldRelease).mockImplementation(async (id) => worldPayload(id as string));

    const combined = await assembled({ orbiterId: 'o1', entangledWorldId: 'w1' });

    expect(combined.entangledWorld.worldId).toBe('w1');
    expect(fetchEntangledWorldRelease).not.toHaveBeenCalledWith('w-preview', expect.anything());
  });

  it('passes over a preview World it cannot load', async () => {
    const payload = orbiterPayload();
    Object.assign(payload.release.metadata, { entitiesPreview: { entangledWorldId: 'w-gone' }, orbiterSession: notesSession });
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(payload);
    vi.mocked(fetchEntangledWorldRelease).mockRejectedValue(new Error('World request failed (404).'));

    const combined = await assembled({ orbiterId: 'o1' });

    expect(combined.entangledWorld).toBeTruthy();
    expect(combined.entangledWorld.worldId).not.toBe('w-gone');
  });

  it('with no World named still shows one', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(orbiterPayload());

    const combined = await assembled({ orbiterId: 'o1' });

    expect(combined.track).toBeNull();
    expect(combined.entangledWorld).toBeTruthy();
  });

  it('is not replaced by another Orbiter when it cannot be read', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue({ error: new Error('gone'), orbiterId: 'o1', isNotFound: true });

    await expect(assembleConfig({ orbiterId: 'o1' })).rejects.toThrow('orbiter-not-found');
  });

  it('resolves as a session', async () => {
    vi.mocked(fetchOrbiterRelease).mockResolvedValue(orbiterPayload());
    vi.mocked(fetchEntangledWorldRelease).mockResolvedValue(worldPayload());

    const resolution = await resolveSessionEntities({ descriptor: { orbiterId: 'o1', entangledWorldId: 'w1' } });

    expect(resolution.ok).toBe(true);
    expect(resolution.track).toBeNull();
    expect((resolution.orbiter as { orbiterId: string }).orbiterId).toBe('o1');
  });

  it('a session naming neither a track nor an Orbiter does not resolve', async () => {
    const resolution = await resolveSessionEntities({ descriptor: { entangledWorldId: 'w1' } });
    expect(resolution.ok).toBe(false);
  });
});

describe('the descriptor of an Orbiter on its own', () => {
  it('keeps no track when the request names the Orbiter and sets the track to none', () => {
    const requested = { trackId: null, orbiterId: 'o1', entangledWorldId: null };
    const descriptor = buildSessionDescriptor({ host: { requested, ...requested } } as never);

    expect(descriptor.trackId).toBeNull();
    expect(descriptor.orbiterId).toBe('o1');
  });

  it('is not replaced by what the session store last resolved', () => {
    // What the boot of an Orbiter-alone voice sends: its own request, nothing of the store's.
    const requested = { trackId: null, orbiterId: 'o1', entangledWorldId: null };
    const descriptor = buildSessionDescriptor({ host: { requested, resolved: null, source: 'app-init', ...requested } } as never);

    expect(descriptor.trackId).toBeNull();
    expect(descriptor.orbiterId).toBe('o1');
  });

  it('stands the default track in where an Orbiter alone is not a session (the Studio)', () => {
    const requested = { trackId: null, orbiterId: 'o1', entangledWorldId: null };
    const descriptor = buildSessionDescriptor({ host: { requested, ...requested }, fallback: { trackId: 'default-track' }, orbiterAlone: false } as never);
    expect(descriptor.trackId).toBe('default-track');
  });

  it('still stands the default track in when no Orbiter is named', () => {
    const descriptor = buildSessionDescriptor({ host: { trackId: null }, fallback: { trackId: 'default-track' } } as never);
    expect(descriptor.trackId).toBe('default-track');
  });
});
