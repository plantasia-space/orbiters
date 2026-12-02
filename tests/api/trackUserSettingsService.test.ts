// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';

vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(),
}));

vi.mock('../../src/ui/loginPrompt', () => ({
  ensureLoginPrompt: vi.fn(),
  getLoginHref: vi.fn(() => '/login'),
}));

// Who is asking is what the remembered-absence latch is keyed by, so these tests drive it directly.
let viewer: { authToken: string | null; userId: string | null } = { authToken: 'Bearer test-token', userId: 'user-a' };
vi.mock('../../src/auth/viewerAuth', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveViewerAuth: vi.fn(async () => viewer),
}));

import { fetchJsonFromApi } from '../../src/api/httpClient';
import {
  readTrackUserSettings,
  resetMissingTrackUserSettings,
  saveTrackUserSettings,
} from '../../src/api/trackUserSettingsService';
import { resetConfigurationMirror } from '../../src/config/configurationMirror';

beforeEach(() => {
  (fetchJsonFromApi as unknown as Mock).mockReset();
  viewer = { authToken: 'Bearer test-token', userId: 'user-a' };
  window.sessionStorage.clear();
  // Each case is a fresh person on a fresh page: the reads this page remembers go with them.
  resetConfigurationMirror();
});

/** Both halves of what `sessionAuth.ts` does at a change of identity, for this module. */
function changeOfIdentity() {
  resetConfigurationMirror();
  resetMissingTrackUserSettings();
}

describe('readTrackUserSettings', () => {
  it('flattens ownerSettings.settings into the runtime sync shape', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({
        success: true,
        ownerSettings: {
          trackId: 'track-meter',
          settings: {
            sync: {
              meter: '6/8',
              trackBpm: 130,
            },
          },
        },
      }),
    });

    const result = await readTrackUserSettings('track-meter');

    expect(result.outcome).toBe('network');
    expect(result.value).toMatchObject({
      trackId: 'track-meter',
      sync: {
        meter: '6/8',
        trackBpm: 130,
      },
    });
  });

  // The distinction the whole guard rests on: an answer of "you have nothing saved" and no answer
  // at all used to be the same `null`, and only the first may be built a wholesale write on.
  it('tells an authoritative absence from a server that could not be reached', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({ status: 404, ok: false, json: async () => ({}) });
    expect(await readTrackUserSettings('gone')).toEqual({ outcome: 'absent', value: null });

    (fetchJsonFromApi as unknown as Mock).mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await readTrackUserSettings('offline-track')).toEqual({ outcome: 'unavailable', value: null });

    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({ status: 401, ok: false, json: async () => ({}) });
    expect(await readTrackUserSettings('denied')).toEqual({ outcome: 'unauthorized', value: null });

    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => { throw new SyntaxError('Unexpected token <'); },
    });
    expect(await readTrackUserSettings('garbled')).toEqual({ outcome: 'invalid-response', value: null });
  });
});

// ── a 200 that is not an answer ───────────────────────────────────────────────
describe('a body that names no settings at all', () => {
  it('is not counted as a successful read', async () => {
    // A proxy stub, a backend on a different schema, an error page served as JSON. It used to
    // normalize to a bare `{ trackId }` — a perfectly good-looking settings payload — which marked
    // the provenance authoritative and let the next commit replace real stored sync with whatever
    // defaults were in memory. The endpoint says "nothing saved" with a 404 or a 204, never with this.
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({ status: 200, ok: true, json: async () => ({}) });
    expect(await readTrackUserSettings('empty-200')).toEqual({ outcome: 'invalid-response', value: null });

    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ trackSettings: { trackId: 'shape-only' } }),
    });
    expect(await readTrackUserSettings('shape-only')).toEqual({ outcome: 'invalid-response', value: null });
  });

  it('still reads a body that carries a real block', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ trackSettings: { trackId: 'has-sync', settings: { sync: { trackBpm: 100 } } } }),
    });

    const result = await readTrackUserSettings('has-sync');
    expect(result.outcome).toBe('network');
    expect(result.value!.sync.trackBpm).toBe(100);
  });
});

// ── the remembered absence belongs to somebody ────────────────────────────────
describe('the "this track has no settings" shortcut', () => {
  async function read404(trackId: string) {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({ status: 404, ok: false, json: async () => ({}) });
    return readTrackUserSettings(trackId);
  }

  it('short-circuits only the account that was told so', async () => {
    // The latch used to be keyed by track id alone. One account's 404 answered the NEXT account's
    // read with an authoritative "you have nothing saved" without a request being made — and that is
    // the one answer the wholesale-write guard treats as safe to overwrite, so the second person's
    // real settings were replaced by defaults.
    expect(await read404('shared-track')).toEqual({ outcome: 'absent', value: null });
    (fetchJsonFromApi as unknown as Mock).mockClear();

    // The same person asking again is answered from the latch, request-free.
    expect(await readTrackUserSettings('shared-track')).toEqual({ outcome: 'absent', value: null });
    expect(fetchJsonFromApi).not.toHaveBeenCalled();

    viewer = { authToken: 'Bearer other-token', userId: 'user-b' };
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ trackSettings: { trackId: 'shared-track', settings: { sync: { trackBpm: 142 } } } }),
    });

    const result = await readTrackUserSettings('shared-track');
    expect(fetchJsonFromApi).toHaveBeenCalled();
    expect(result.outcome).toBe('network');
    expect(result.value!.sync.trackBpm).toBe(142);
  });

  it('is dropped outright at a change of identity', async () => {
    // Anonymous and host-token viewers share one bucket because the session cannot name them, so
    // the identity edges clear the lot rather than reason about which entries still apply.
    viewer = { authToken: 'Bearer host-token', userId: null };
    expect(await read404('embedded-track')).toEqual({ outcome: 'absent', value: null });

    changeOfIdentity();
    (fetchJsonFromApi as unknown as Mock).mockClear();
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ trackSettings: { trackId: 'embedded-track', settings: { sync: { trackBpm: 96 } } } }),
    });

    expect((await readTrackUserSettings('embedded-track')).outcome).toBe('network');
    expect(fetchJsonFromApi).toHaveBeenCalled();
  });
});

// ── a track is asked about once per page ──────────────────────────────────────
describe('reading the same track again', () => {
  function answerWith(trackBpm: number) {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ trackSettings: { trackId: 'track-1', settings: { sync: { trackBpm } } } }),
    });
  }

  it('costs one request, however many stages ask and however they overlap', async () => {
    // Two stages booting the same track at once, then a third one later: each used to be a request.
    answerWith(120);
    const [first, second] = await Promise.all([
      readTrackUserSettings('track-1'),
      readTrackUserSettings('track-1'),
    ]);
    const third = await readTrackUserSettings('track-1');

    expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    for (const read of [first, second, third]) {
      expect(read.outcome).toBe('network');
      expect(read.value!.sync.trackBpm).toBe(120);
    }
  });

  it('asks again after a read the server did not answer', async () => {
    // A failure is a fact about that moment. Kept, one blip would stand in for the person's settings
    // for the rest of the page — and an unanswered read is what keeps the wholesale save shut.
    (fetchJsonFromApi as unknown as Mock).mockResolvedValueOnce({ status: 503, ok: false, json: async () => ({}) });
    expect((await readTrackUserSettings('track-1')).outcome).toBe('unavailable');

    answerWith(120);
    expect((await readTrackUserSettings('track-1')).outcome).toBe('network');
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });

  it('asks again after a save, so the next read carries what was written', async () => {
    answerWith(120);
    await readTrackUserSettings('track-1');

    (fetchJsonFromApi as unknown as Mock).mockResolvedValueOnce({ status: 204, ok: true, json: async () => null });
    await saveTrackUserSettings('track-1', { sync: { trackBpm: 128 } });

    answerWith(128);
    expect((await readTrackUserSettings('track-1')).value!.sync.trackBpm).toBe(128);
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(3);
  });

  it('does not keep a read that was out while a save went through', async () => {
    // The GET can be answered with what was stored BEFORE the PUT landed. Kept, it would mask the
    // write for the rest of the page.
    let answerRead;
    (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(new Promise((resolve) => { answerRead = resolve; }));
    const read = readTrackUserSettings('track-1');
    await vi.waitFor(() => expect(fetchJsonFromApi).toHaveBeenCalledTimes(1));

    (fetchJsonFromApi as unknown as Mock).mockResolvedValueOnce({ status: 204, ok: true, json: async () => null });
    await saveTrackUserSettings('track-1', { sync: { trackBpm: 128 } });
    answerRead!({
      status: 200,
      ok: true,
      json: async () => ({ trackSettings: { trackId: 'track-1', settings: { sync: { trackBpm: 120 } } } }),
    });
    await read;

    answerWith(128);
    expect((await readTrackUserSettings('track-1')).value!.sync.trackBpm).toBe(128);
  });

  it('asks again when the viewer signs in, even mid-read', async () => {
    // Joining the signed-out read would hand them `unauthorized`: the person's own tempo and loop
    // never applied, and every save of theirs refused for the rest of the page.
    viewer = { authToken: null, userId: null };
    let answerBoot;
    (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(new Promise((resolve) => { answerBoot = resolve; }));
    const boot = readTrackUserSettings('track-1');
    await vi.waitFor(() => expect(fetchJsonFromApi).toHaveBeenCalledTimes(1));

    viewer = { authToken: 'Bearer user-token', userId: 'user-b' };
    answerWith(120);
    const afterToken = readTrackUserSettings('track-1');
    answerBoot!({ status: 401, ok: false, json: async () => ({}) });

    expect((await afterToken).outcome).toBe('network');
    expect((await boot).outcome).toBe('unauthorized');
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });

  it('does not hand one account\'s track settings to the next', async () => {
    viewer = { authToken: 'Bearer first-token', userId: 'user-a' };
    answerWith(120);
    await readTrackUserSettings('track-1');

    viewer = { authToken: 'Bearer second-token', userId: 'user-b' };
    answerWith(96);
    expect((await readTrackUserSettings('track-1')).value!.sync.trackBpm).toBe(96);
  });

  it('never hands the previous person\'s answer to the person who arrived', async () => {
    // The anonymous bucket is shared by whoever is not signed in, so the key alone cannot tell them
    // apart; the change of identity is what does.
    viewer = { authToken: null, userId: null };
    answerWith(120);
    await readTrackUserSettings('track-1');

    changeOfIdentity();
    answerWith(96);
    expect((await readTrackUserSettings('track-1')).value!.sync.trackBpm).toBe(96);
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
  });
});
