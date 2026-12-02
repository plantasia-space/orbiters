/**
 * @file src/auth/sessionAuth.ts
 * @description Signs the page into Firebase from the site's session cookie, and surfaces the login
 * prompt when the cookie is not accepted. A framed page never signs in: an embed plays as anyone.
 */
import { getFirebaseApp, getFirebaseAuthModule, getLoadedFirebaseApp, type FirebaseUser } from './firebaseClient';
import { ensureLoginPrompt, getLoginHref } from '../ui/loginPrompt';

let authSyncPromise: Promise<FirebaseUser | null> | null = null;
// Latched once the session endpoint definitively answers "nobody is signed in" (401/403), so a
// signed-out visitor pays for ONE handshake per page instead of one per API call — every caller
// funnels through here now, and without the latch each of their requests would re-fire a
// guaranteed-401 POST (and re-surface the login prompt from its 401 branch). Kept for the
// page's life. Never set on a 5xx/network
// failure: a broken token mint for a signed-in user must stay retryable.
let knownSignedOut = false;
const QUIET_REMOTE_ERRORS =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SILENT_REMOTE_ERRORS !== 'false') ??
  true;

function logRemoteError(type: 'error' | 'warn', ...args: unknown[]) {
  if (QUIET_REMOTE_ERRORS) {
    return;
  }
  const logger = type === 'error' ? console.error : console.warn;
  logger?.(...args);
}

const IS_IFRAME = typeof window !== 'undefined' && window.self !== window.top;

/**
 * Resolves the API base (including version suffix) from global/window configuration.
 */
function getApiBase(): string | null {
  if (typeof window === 'undefined') return null;

  const rawBase =
    window.API_BASE ||
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE);

    if (!rawBase || typeof rawBase !== 'string') {
      logRemoteError('warn', '[Auth] API base URL unavailable; cannot request custom token.');
      return null;
    }

  const rawVersion =
    window.API_VERSION ||
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_VERSION);

  const base = rawBase.replace(/\/$/, '');
  if (!rawVersion) return base;

  const version = String(rawVersion).replace(/^\/|\/$/g, '');
  return base.endsWith(`/${version}`) ? base : `${base}/${version}`;
}

/**
 * Posts to the host `/auth/custom-token` endpoint to retrieve a Firebase custom token.
 * Handles auth errors by surfacing the login prompt.
 */
async function requestCustomToken(apiBase: string): Promise<string | null> {
  try {
    const response = await fetch(`${apiBase}/auth/custom-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      credentials: 'include',
    });

    if (response.status === 401 || response.status === 403) {
      logRemoteError('warn', '[Auth] Session cookie not accepted when requesting custom token.');
      knownSignedOut = true;
      ensureLoginPrompt({ href: getLoginHref(), text: 'Login' });
      return null;
    }

    if (!response.ok) {
      logRemoteError('error', '[Auth] Failed to retrieve custom token:', response.status, response.statusText);
      return null;
    }

    const payload = await response.json().catch(() => null);
    const token = payload?.customToken || payload?.token || null;
    if (!token) {
    logRemoteError('warn', '[Auth] Custom token endpoint returned unexpected payload.', payload);
      return null;
    }
    return token;
  } catch (error) {
    logRemoteError('error', '[Auth] Error requesting custom token:', error);
    return null;
  }
}

/**
 * Ensures Firebase Auth is initialised through the session cookie → custom token flow. Returns the
 * signed-in user or null.
 */
export async function ensureFirebaseAuthFromSession(): Promise<FirebaseUser | null> {
  if (authSyncPromise) {
    return authSyncPromise;
  }

  if (typeof window === 'undefined') {
    return null;
  }

  authSyncPromise = (async () => {
    // Decide WHETHER we can sign in before loading any of Firebase. Loading the SDK is neither
    // free nor private: it fetches from a third-party CDN and opens IndexedDB stores on the
    // device. Both used to happen on every boot — including for an anonymous visitor who was
    // never going to sign in, and for every embedded player on someone else's site, where the
    // code then returned null a few lines later without ever using what it had loaded.
    //
    // A session established earlier in this page's life is the one case where the SDK is known to
    // be loaded already; reuse it rather than re-running the handshake.
    const loadedApp = getLoadedFirebaseApp();
    if (loadedApp) {
      // Null when the SDK cannot be fetched — an offline session. There is no current user to
      // find in that case, so fall through to the token path, which refuses on its own.
      const authModule = await getFirebaseAuthModule();
      const current = authModule ? authModule.getAuth(loadedApp).currentUser : null;
      if (current) {
        return current;
      }
    }

    // A framed page plays what is public or unlisted, as anyone would. It never signs in.
    if (IS_IFRAME) return null;

    // The endpoint already said "signed out" this page — don't ask again on every API call.
    if (knownSignedOut) return null;

    const apiBase = getApiBase();
    if (!apiBase) return null;

    // One request to our OWN api, which an anonymous visitor answers with a 401 — cheaper, and
    // first-party, compared with loading the SDK only to learn the same thing.
    const token = await requestCustomToken(apiBase);
    if (!token) return null;

    const app = await getFirebaseApp();
    if (!app) return null;

    const authModule = await getFirebaseAuthModule();
    if (!authModule) return null;
    const auth = authModule.getAuth(app);

    try {
      await authModule.signInWithCustomToken(auth, token);
      return auth.currentUser;
    } catch (error) {
      logRemoteError('error', '[Auth] Failed to sign in with custom token:', error);
      return null;
    }
  })();

  try {
    return await authSyncPromise;
  } finally {
    authSyncPromise = null;
  }
}

/**
 * Whether the identity of the person here was actually ESTABLISHED, rather than merely absent.
 *
 * `ensureFirebaseAuthFromSession` returns null for two situations that look identical to a caller
 * and are not remotely the same fact: the server said "nobody is signed in", and the server could
 * not be reached to ask. Anything that DELETES data on a change of identity has to tell them apart
 * — an offline boot cannot ask, and treating that silence as "a different person is here" would
 * empty the library of the person who downloaded it, on the first boot where it mattered.
 *
 * `knownSignedOut` is the exact signal, because it is latched ONLY on a 401/403 — an answer — and
 * deliberately never on a network or 5xx failure.
 *
 * @param viewer the result of `ensureFirebaseAuthFromSession`
 * @returns true when the answer is trustworthy either way.
 */
export function isIdentityEstablished(viewer: { uid?: string; } | null): boolean {
  return Boolean(viewer?.uid) || knownSignedOut;
}
