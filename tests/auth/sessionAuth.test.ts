// @vitest-environment jsdom
/**
 * The point of these tests is the NEGATIVE case: an anonymous visitor must not cause the Firebase
 * SDK to load at all. That load is a third-party CDN fetch plus two IndexedDB stores on the
 * visitor's device, and it used to happen on every boot before the code had any idea whether
 * anyone was signed in. It is only observable by asserting the loader was never called, which is
 * why it is asserted here rather than left to a manual devtools check.
 *
 * The signed-in paths are covered alongside it because they are the ones that break users if the
 * ordering is wrong, and they cannot be exercised locally without a real session.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const getFirebaseApp = vi.fn();
const getFirebaseAuthModule = vi.fn();
const getLoadedFirebaseApp = vi.fn();

vi.mock('../../src/auth/firebaseClient', () => ({
  getFirebaseApp: (...a: unknown[]) => getFirebaseApp(...a),
  getFirebaseAuthModule: (...a: unknown[]) => getFirebaseAuthModule(...a),
  getLoadedFirebaseApp: (...a: unknown[]) => getLoadedFirebaseApp(...a),
}));

vi.mock('../../src/ui/loginPrompt.ts', () => ({
  ensureLoginPrompt: vi.fn(),
  getLoginHref: () => '/login',
}));

const APP = { name: 'app' };
let signInWithCustomToken: Mock;

/** An auth module whose `currentUser` starts null and is set by a successful sign-in. */
function makeAuthModule({ currentUser = null, signInFails = false }: { currentUser?: { uid: string } | null; signInFails?: boolean } = {}) {
  const auth: { currentUser: { uid: string } | null } = { currentUser };
  signInWithCustomToken = vi.fn(async () => {
    if (signInFails) throw new Error('bad token');
    auth.currentUser = { uid: 'u1' };
    return { user: auth.currentUser };
  });
  return { getAuth: () => auth, signInWithCustomToken };
}

async function loadModule() {
  vi.resetModules();
  return import('../../src/auth/sessionAuth');
}

beforeEach(() => {
  vi.clearAllMocks();
  getLoadedFirebaseApp.mockReturnValue(null);
  getFirebaseApp.mockResolvedValue(APP);
  getFirebaseAuthModule.mockResolvedValue(makeAuthModule());
  window.API_BASE = 'https://api.test';
  window.API_VERSION = 'v1';
  global.fetch = vi.fn();
});

afterEach(() => {
  delete window.API_BASE;
  delete window.API_VERSION;
});

describe('ensureFirebaseAuthFromSession', () => {
  it('never loads the Firebase SDK for an anonymous visitor', async () => {
    // The session endpoint rejects: nobody is signed in.
    (global.fetch as unknown as Mock).mockResolvedValue({ status: 401, ok: false });
    const { ensureFirebaseAuthFromSession } = await loadModule();

    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();

    expect(getFirebaseApp).not.toHaveBeenCalled();
    expect(getFirebaseAuthModule).not.toHaveBeenCalled();
  });

  it('never loads the Firebase SDK when the api base is unknown', async () => {
    delete window.API_BASE;
    const { ensureFirebaseAuthFromSession } = await loadModule();

    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();

    expect(getFirebaseApp).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('signs in when the session endpoint returns a custom token', async () => {
    (global.fetch as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ customToken: 'tok-123' }),
    });
    const { ensureFirebaseAuthFromSession } = await loadModule();

    const user = await ensureFirebaseAuthFromSession();

    expect(getFirebaseApp).toHaveBeenCalled();
    expect(signInWithCustomToken).toHaveBeenCalledWith(expect.anything(), 'tok-123');
    expect(user).toEqual({ uid: 'u1' });
  });

  it('never signs in a framed page: an embed plays as anyone, and takes no token from its host', async () => {
    (global.fetch as unknown as Mock).mockResolvedValue({ status: 200, ok: true, json: async () => ({ customToken: 'tok-123' }) });
    vi.stubGlobal('self', {}); // framed: `self` is no longer `top`
    try {
      const { ensureFirebaseAuthFromSession } = await loadModule();
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'provide-auth', customToken: 'host-tok' }, source: window.parent }));
      await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getFirebaseApp).not.toHaveBeenCalled();
    expect(signInWithCustomToken).not.toHaveBeenCalled();
  });

  it('reuses an already-signed-in user without re-running the handshake', async () => {
    getLoadedFirebaseApp.mockReturnValue(APP);
    getFirebaseAuthModule.mockResolvedValue(makeAuthModule({ currentUser: { uid: 'existing' } }));
    const { ensureFirebaseAuthFromSession } = await loadModule();

    const user = await ensureFirebaseAuthFromSession();

    expect(user).toEqual({ uid: 'existing' });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getFirebaseApp).not.toHaveBeenCalled();
  });

  it('latches a definitive signed-out answer: one handshake per page, not one per API call', async () => {
    (global.fetch as unknown as Mock).mockResolvedValue({ status: 401, ok: false });
    const { ensureFirebaseAuthFromSession } = await loadModule();

    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();
    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();
    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('does NOT latch a server failure — a broken token mint must stay retryable', async () => {
    (global.fetch as unknown as Mock).mockResolvedValue({ status: 500, ok: false });
    const { ensureFirebaseAuthFromSession } = await loadModule();

    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();
    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('returns null when sign-in itself fails', async () => {
    (global.fetch as unknown as Mock).mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ customToken: 'tok-123' }),
    });
    getFirebaseAuthModule.mockResolvedValue(makeAuthModule({ signInFails: true }));
    const { ensureFirebaseAuthFromSession } = await loadModule();

    await expect(ensureFirebaseAuthFromSession()).resolves.toBeNull();
  });
});
