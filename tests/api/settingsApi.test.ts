import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { fetchJsonFromApi } from '../../src/api/httpClient';
import { ensureFirebaseAuthFromSession } from '../../src/auth/sessionAuth';
import { fetchUserSettings, saveUserSettings } from '../../src/api/settingsApi';
import { resetConfigurationMirror } from '../../src/config/configurationMirror';

vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(),
}));

vi.mock('../../src/auth/sessionAuth', () => ({
  ensureFirebaseAuthFromSession: vi.fn(),
}));

/** The page signed in as `uid`, whose Firebase session hands out `token`. */
function signedIn(token: string, uid: string) {
  (ensureFirebaseAuthFromSession as unknown as Mock).mockResolvedValue({ uid, getIdToken: async () => token });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Each case is a fresh person on a fresh page: the read this page remembers goes with them.
  resetConfigurationMirror();
});

describe('fetchUserSettings', () => {
  it('still calls /me/users/settings when no token is available so cookies can authenticate', async () => {
    (ensureFirebaseAuthFromSession as unknown as Mock).mockResolvedValue(null);
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      ok: false,
      status: 401,
      json: vi.fn(),
    });

    const result = await fetchUserSettings();

    expect(result).toBeNull();
    expect(fetchJsonFromApi).toHaveBeenCalledWith('/me/users/settings', {
      method: 'GET',
      signal: undefined,
      authToken: null,
      credentials: 'include',
    });
  });

  it('unwraps the API response', async () => {
    const settings = { general: { themeMode: 'dark' } };
    signedIn('firebase-id-token', 'u1');
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      ok: true,
      json: vi.fn(() => Promise.resolve({ settings })),
    });

    await expect(fetchUserSettings()).resolves.toBe(settings);

    expect(fetchJsonFromApi).toHaveBeenCalledWith('/me/users/settings', {
      method: 'GET',
      signal: undefined,
      authToken: 'firebase-id-token',
      credentials: 'include',
    });
  });

  it('also accepts a raw settings object for compatibility with older clients/mocks', async () => {
    const settings = { version: 1, general: { themeMode: 'light' } };
    signedIn('firebase-id-token', 'u1');
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      ok: true,
      json: vi.fn(() => Promise.resolve(settings)),
    });

    await expect(fetchUserSettings()).resolves.toBe(settings);
  });
});

describe('one read of the settings document per page', () => {
  function answerWith(settings: unknown) {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({ ok: true, json: vi.fn(() => Promise.resolve({ settings })) });
  }

  beforeEach(() => {
    signedIn('firebase-id-token', 'u1');
  });

  it('answers every module that wants a slice from the first request', async () => {
    // Five modules read one field each at boot, and each used to fetch the whole document.
    const settings = { usage: { performanceMode: true } };
    answerWith(settings);

    const answers = await Promise.all([fetchUserSettings(), fetchUserSettings(), fetchUserSettings()]);
    const later = await fetchUserSettings();

    expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    expect([...answers, later]).toEqual([settings, settings, settings, settings]);
  });

  it('asks again after a read that came back with nothing', async () => {
    // Null is a guest AND a blip. Kept, one dropped connection would hide the person's settings
    // from every later module for the rest of the page.
    (fetchJsonFromApi as unknown as Mock).mockResolvedValueOnce({ ok: false, status: 503, json: vi.fn() });
    expect(await fetchUserSettings()).toBeNull();

    answerWith({ version: 1 });
    expect(await fetchUserSettings()).toEqual({ version: 1 });
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });

  it('asks again after a save, so the next read carries what was written', async () => {
    answerWith({ usage: { performanceMode: false } });
    await fetchUserSettings();

    answerWith({ usage: { performanceMode: true } });
    await saveUserSettings({ usage: { performanceMode: true } });

    expect(await fetchUserSettings()).toEqual({ usage: { performanceMode: true } });
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(3);
  });

  it('does not keep a read that was out while a save went through', async () => {
    // The GET can be answered with the document from before the PUT. Kept, it masks the write.
    let answerRead;
    (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(new Promise((resolve) => { answerRead = resolve; }));
    const read = fetchUserSettings();
    await vi.waitFor(() => expect(fetchJsonFromApi).toHaveBeenCalledTimes(1));

    answerWith({ usage: { performanceMode: true } });
    await saveUserSettings({ usage: { performanceMode: true } });
    answerRead!({ ok: true, json: vi.fn(() => Promise.resolve({ settings: { usage: { performanceMode: false } } })) });
    await read;

    expect(await fetchUserSettings()).toEqual({ usage: { performanceMode: true } });
  });

  it('never hands the previous person\'s answer to the person who arrived', async () => {
    // Including a request that was still out when they arrived — joining it would give them the
    // document of the account that just left.
    let answerFirst;
    (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }));
    const forFirst = fetchUserSettings();
    await vi.waitFor(() => expect(fetchJsonFromApi).toHaveBeenCalledTimes(1));

    resetConfigurationMirror();
    answerWith({ owner: 'second' });
    const forSecond = fetchUserSettings();
    answerFirst!({ ok: true, json: vi.fn(() => Promise.resolve({ settings: { owner: 'first' } })) });

    expect(await forSecond).toEqual({ owner: 'second' });
    await forFirst;
    expect(await fetchUserSettings()).toEqual({ owner: 'second' });
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });

  it('asks again when the viewer signs in, even mid-read', async () => {
    // Joining the signed-out read would hand the person that read's null, and their own theme would
    // never be applied.
    (ensureFirebaseAuthFromSession as unknown as Mock).mockResolvedValue(null);
    let answerBoot;
    (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(new Promise((resolve) => { answerBoot = resolve; }));
    const boot = fetchUserSettings();
    await vi.waitFor(() => expect(fetchJsonFromApi).toHaveBeenCalledTimes(1));

    signedIn('firebase-id-token', 'u1');
    answerWith({ owner: 'signed-in' });
    const afterSignIn = fetchUserSettings();
    answerBoot!({ ok: false, status: 401, json: vi.fn() });

    expect(await afterSignIn).toEqual({ owner: 'signed-in' });
    expect(await boot).toBeNull();
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });

  it('does not hand one account\'s settings to the next', async () => {
    answerWith({ owner: 'first' });
    await fetchUserSettings();

    signedIn('second-id-token', 'u2');
    answerWith({ owner: 'second' });
    expect(await fetchUserSettings()).toEqual({ owner: 'second' });
  });

  it('asks the server when a caller needs the answer as it is now', async () => {
    // The room's sound preference can be changed in another tab, where this page cannot see it.
    answerWith({ usage: { interfaceSoundsEnabled: true } });
    await fetchUserSettings();

    answerWith({ usage: { interfaceSoundsEnabled: false } });
    expect(await fetchUserSettings({ fresh: true })).toEqual({ usage: { interfaceSoundsEnabled: false } });
    // And what it found is the page's answer from then on.
    expect(await fetchUserSettings()).toEqual({ usage: { interfaceSoundsEnabled: false } });
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });

  it('lets one caller stop waiting without cancelling the read for the others', async () => {
    const settings = { usage: { midiTakeover: 'always' } };
    answerWith(settings);
    const controller = new AbortController();

    const abandoned = fetchUserSettings({ signal: controller.signal });
    const kept = fetchUserSettings();
    controller.abort();

    expect(await abandoned).toBeNull();
    expect(await kept).toBe(settings);
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
  });
});
