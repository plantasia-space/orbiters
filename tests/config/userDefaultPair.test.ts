// The person's own default pair — rung 2 of the three every surface follows (the content's own
// pair, then theirs, then the platform's). What is pinned here is that it stays quiet unless
// somebody actually chose: a guest, a failed settings read and an untouched account all answer the
// same empty pair, which is the shape every caller already had before this existed.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../src/api/settingsApi', () => ({ fetchUserSettings: vi.fn() }));

import { fetchUserSettings } from '../../src/api/settingsApi';
import {
  readUserDefaultPair,
  resetUserDefaultPair,
  resolveUserDefaultPair,
} from '../../src/config/userDefaultPair';

beforeEach(() => {
  vi.clearAllMocks();
  resetUserDefaultPair();
});

describe('the user default pair', () => {
  it('reads both halves out of the account', async () => {
    vi.mocked(fetchUserSettings).mockResolvedValue({
      playback: { defaultOrbiterId: 'orbiter-mine', defaultEntangledWorldId: 'world-mine' },
    });

    await expect(resolveUserDefaultPair()).resolves.toEqual({
      orbiterId: 'orbiter-mine',
      worldId: 'world-mine',
    });
  });

  it('carries one half alone, so choosing an orbiter leaves the world to the platform', async () => {
    vi.mocked(fetchUserSettings).mockResolvedValue({ playback: { defaultOrbiterId: 'orbiter-mine' } });

    const pair = await resolveUserDefaultPair();
    expect(pair.orbiterId).toBe('orbiter-mine');
    expect(pair.worldId).toBeNull();
  });

  it('answers an empty pair for a guest, an untouched account and a settings read that failed', async () => {
    const empty = { orbiterId: null, worldId: null };

    vi.mocked(fetchUserSettings).mockResolvedValue(null);
    await expect(resolveUserDefaultPair()).resolves.toEqual(empty);

    resetUserDefaultPair();
    vi.mocked(fetchUserSettings).mockResolvedValue({ usage: { audioQuality: 'high' } });
    await expect(resolveUserDefaultPair()).resolves.toEqual(empty);

    resetUserDefaultPair();
    vi.mocked(fetchUserSettings).mockRejectedValue(new Error('offline'));
    await expect(resolveUserDefaultPair()).resolves.toEqual(empty);
  });

  it('ignores an id that is not a usable string', async () => {
    vi.mocked(fetchUserSettings).mockResolvedValue({
      playback: { defaultOrbiterId: '   ', defaultEntangledWorldId: 42 },
    });

    await expect(resolveUserDefaultPair()).resolves.toEqual({ orbiterId: null, worldId: null });
  });

  it('asks the account once and shares the answer, however many voices boot', async () => {
    vi.mocked(fetchUserSettings).mockResolvedValue({ playback: { defaultOrbiterId: 'orbiter-mine' } });

    const [first, second] = await Promise.all([
      resolveUserDefaultPair(),
      resolveUserDefaultPair(),
    ]);
    const third = await resolveUserDefaultPair();

    expect(fetchUserSettings).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('reads as empty until the account has answered, so nothing waits on it', async () => {
    vi.mocked(fetchUserSettings).mockResolvedValue({ playback: { defaultOrbiterId: 'orbiter-mine' } });

    expect(readUserDefaultPair()).toEqual({ orbiterId: null, worldId: null });
    await resolveUserDefaultPair();
    expect(readUserDefaultPair().orbiterId).toBe('orbiter-mine');
  });

  it('does not latch a read that failed — the next fallback asks again', async () => {
    vi.mocked(fetchUserSettings).mockRejectedValueOnce(new Error('offline'));
    await expect(resolveUserDefaultPair()).resolves.toEqual({ orbiterId: null, worldId: null });

    vi.mocked(fetchUserSettings).mockResolvedValue({ playback: { defaultOrbiterId: 'orbiter-mine' } });
    await expect(resolveUserDefaultPair()).resolves.toEqual({
      orbiterId: 'orbiter-mine',
      worldId: null,
    });
  });

  // A guest and a read that broke are the same null, and there is no third answer to tell them
  // apart with. Between asking a guest again on the next fallback and ignoring a signed-in
  // person's chosen orbiter for the rest of the session, the cheap mistake is the retry.
  it('asks again for a guest, since a guest and a failed read are the same answer', async () => {
    vi.mocked(fetchUserSettings).mockResolvedValue(null);
    await resolveUserDefaultPair();
    await resolveUserDefaultPair();
    expect(fetchUserSettings).toHaveBeenCalledTimes(2);
  });

  it('does not let an in-flight answer cross an identity reset', async () => {
    let answerFirst = undefined as ((settings: object | null) => void) | undefined;
    vi.mocked(fetchUserSettings)
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce({ playback: { defaultOrbiterId: 'orbiter-new' } });
    const resolving = resolveUserDefaultPair();

    resetUserDefaultPair();
    answerFirst!({ playback: { defaultOrbiterId: 'orbiter-old' } });

    await expect(resolving).resolves.toEqual({ orbiterId: 'orbiter-new', worldId: null });
    expect(readUserDefaultPair().orbiterId).toBe('orbiter-new');
  });
});
