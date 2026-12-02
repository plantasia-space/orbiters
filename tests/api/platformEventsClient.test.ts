// @vitest-environment jsdom
/**
 * The point of these tests is the same NEGATIVE case `tests/auth/sessionAuth.test.js` guards: an
 * anonymous visitor must not cause the Firebase SDK to load.
 *
 * `sessionAuth` was reordered to hold that line and was covered. This client was not, and it reached
 * the SDK by its own route — `getCurrentAuthToken()` called `getFirebaseApp()`, which fetches from a
 * third-party CDN and opens two IndexedDB stores, purely to discover that an anonymous visitor has
 * no token to attach. Usage events are emitted for every visitor from the first page view
 * (`ORBITER_VIEWED` / `ORBITER_EMBED_VIEWED` flush immediately), so that ran on load, including for
 * embedded players on someone else's site.
 *
 * Reading the code does not prove the absence of a load, and a future refactor could quietly swap
 * `getLoadedFirebaseApp()` back for `getFirebaseApp()` without any visible symptom — the events
 * would still post, just unauthenticated and with a CDN fetch nobody asked for. Hence the assertion.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getFirebaseApp = vi.fn();
const getFirebaseAuthModule = vi.fn();
const getLoadedFirebaseApp = vi.fn();

vi.mock('../../src/auth/firebaseClient', () => ({
  getFirebaseApp: (...a: unknown[]) => getFirebaseApp(...a),
  getFirebaseAuthModule: (...a: unknown[]) => getFirebaseAuthModule(...a),
  getLoadedFirebaseApp: (...a: unknown[]) => getLoadedFirebaseApp(...a),
}));

const APP = { name: 'app' };
const EVENTS = [{ eventKey: 'ORBITER_VIEWED', surface: 'orbiters' }];

async function loadModule() {
  vi.resetModules();
  return import('../../src/api/platformEventsClient');
}

beforeEach(() => {
  vi.clearAllMocks();
  window.API_BASE = 'https://api.test';
  window.API_VERSION = 'v1';
  getLoadedFirebaseApp.mockReturnValue(null);
  getFirebaseApp.mockResolvedValue(APP);
  global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
});

afterEach(() => {
  delete window.API_BASE;
  delete window.API_VERSION;
});

describe('postPlatformEvents', () => {
  it('sends nothing from the editor demo', async () => {
    const { postPlatformEvents } = await loadModule();
    const { enterDemoReadOnly, DEMO_WRITE_CODE } = await import('../../src/offline/offlineMode');
    enterDemoReadOnly();

    const response = await postPlatformEvents(EVENTS);

    expect(global.fetch).not.toHaveBeenCalled();
    expect((await response.json()).code).toBe(DEMO_WRITE_CODE);
  });

  it('never loads the Firebase SDK for an anonymous visitor', async () => {
    const { postPlatformEvents } = await loadModule();

    await postPlatformEvents(EVENTS);

    expect(getFirebaseApp).not.toHaveBeenCalled();
    expect(getFirebaseAuthModule).not.toHaveBeenCalled();
  });

  it('posts the batch unauthenticated when nobody is signed in', async () => {
    const { postPlatformEvents } = await loadModule();

    await postPlatformEvents(EVENTS);

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.test/v1/platform-events',
      expect.objectContaining({ method: 'POST' }),
    );
    const [, init] = vi.mocked(global.fetch).mock.calls[0];
    expect((init!.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('attaches a bearer token when the SDK is already loaded and a user is signed in', async () => {
    // Signing in is what loads the SDK, so by the time there is an identity the app is available.
    getLoadedFirebaseApp.mockReturnValue(APP);
    getFirebaseAuthModule.mockResolvedValue({
      getAuth: () => ({ currentUser: { getIdToken: async () => 'id-token-1' } }),
    });
    const { postPlatformEvents } = await loadModule();

    await postPlatformEvents(EVENTS);

    const [, init] = vi.mocked(global.fetch).mock.calls[0];
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer id-token-1');
    // Still never the loading variant, even on the signed-in path.
    expect(getFirebaseApp).not.toHaveBeenCalled();
  });

  it('posts unauthenticated when the app is loaded but no user is restored yet', async () => {
    getLoadedFirebaseApp.mockReturnValue(APP);
    getFirebaseAuthModule.mockResolvedValue({ getAuth: () => ({ currentUser: null }) });
    const { postPlatformEvents } = await loadModule();

    await postPlatformEvents(EVENTS);

    const [, init] = vi.mocked(global.fetch).mock.calls[0];
    expect((init!.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});
