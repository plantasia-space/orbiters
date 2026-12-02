/**
 * @file src/auth/viewerAuth.ts
 * @description The auth-TRANSPORT seam: how a request proves who the viewer is. This is the one
 * resolver in the app — every API caller that wants a bearer goes through here, so the transport
 * chain (session cookie → Firebase) exists exactly once. One deliberate exception: the boot sequence
 * warms `ensureFirebaseAuthFromSession` directly so the handshake happens once, before data loads.
 *
 * Authorization is not decided here or anywhere else in the frontend: the backend's own middleware
 * and route guards decide what the viewer may do. And a missing bearer is NOT "not signed in" —
 * `fetchJsonFromApi` sends `credentials: 'include'`, and the API accepts the session cookie on its
 * own, so callers send the request either way and let the server answer. A framed page never
 * signs in: an embed sends no bearer and plays what is public or unlisted.
 */

import { ensureFirebaseAuthFromSession } from './sessionAuth';
import { getLoadedFirebaseApp, getFirebaseAuthModule } from './firebaseClient';

/** Who is asking: a bearer when there is one, and the signed-in user's id when known. */
export interface ViewerAuth {
  authToken: string | null;
  userId: string | null;
}

/**
 * Resolve the viewer's auth for a mycelium call through the session-cookie → Firebase flow the rest
 * of the app uses. Returns `{ authToken, userId }`; both null when logged out.
 */
export async function resolveViewerAuth({
  ensureFirebaseUser = ensureFirebaseAuthFromSession,
}: {
  ensureFirebaseUser?: () => Promise<{ getIdToken?: () => Promise<string>; uid?: string | null } | null | undefined>;
} = {}): Promise<ViewerAuth> {
  try {
    const user = await ensureFirebaseUser();
    if (user && typeof user.getIdToken === 'function') {
      return { authToken: await user.getIdToken!(), userId: user.uid ?? null };
    }
  } catch {
    /* auth unavailable — treat as logged out */
  }
  return { authToken: null, userId: null };
}

/**
 * Who a request made with this auth is FOR, as a key a page-level cache can keep its answer under:
 * a remembered answer may only be handed to a request made as the same viewer. No credential
 * becomes a map key, only the uid it belongs to.
 * @param auth what `resolveViewerAuth` returned
 */
export function viewerCacheKey(auth: { authToken?: string | null; userId?: string | null; } | null | undefined): string {
  return auth?.userId ? `uid:${auth.userId}` : 'anon';
}

/**
 * The PASSIVE variant: the current Firebase ID token, or null when nobody is signed in. Unlike
 * `resolveViewerAuth` this never runs the session handshake and never loads the SDK.
 *
 * Reads an ALREADY-LOADED app via `getLoadedFirebaseApp()` and never `getFirebaseApp()`. The
 * difference is the whole point: `getFirebaseApp()` would fetch the SDK from a third-party CDN and
 * open IndexedDB stores on the device just to discover that an anonymous visitor has no token to
 * attach. Usage events are emitted for every visitor from the first page view, so that path made
 * the player contact `www.gstatic.com` on load — including for embedded players on someone else's
 * site — which is exactly what `sessionAuth.ts` was reordered to stop doing.
 *
 * A signed-in user still gets a token: signing in is what loads the SDK, so by the time there is an
 * identity to authenticate with, the app is loaded and this finds it. An anonymous visitor's events
 * post unauthenticated, which the collector already accepts.
 */
export async function getCurrentAuthToken(): Promise<string | null> {
  try {
    const app = getLoadedFirebaseApp();
    if (!app) {
      return null;
    }

    const authModule = await getFirebaseAuthModule();
    if (!authModule) return null;
    const auth = authModule.getAuth(app);
    const user = auth.currentUser;
    if (!user || typeof user.getIdToken !== 'function') {
      return null;
    }

    return await user.getIdToken();
  } catch {
    return null;
  }
}
