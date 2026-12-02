/**
 * @file src/auth/firebaseClient.ts
 * @description Lazy-loads Firebase app/auth modules from the CDN and exposes helpers to
 * reuse a single instance across the Orbiters runtime.
 *
 * ## The SDK is off-origin, and an offline boot must not reach for it
 *
 * Both modules below are imported from `www.gstatic.com` at runtime — they are not in the build, so
 * precaching the build does not make them available. That is left as it is on purpose: an offline
 * session cannot sign anyone in whether or not the SDK loads, because signing in is a conversation
 * with a server. Caching megabytes of an SDK to reach a screen that cannot work is worse than not
 * having it.
 *
 * What the guard buys is the difference between degrading and hanging. An unguarded dynamic import
 * with no network does not fail quickly — it fails after the browser's own connection timeout,
 * having first shown a red network error, and every caller awaiting it waits that long. Refusing up
 * front turns that into an immediate `null`, which is the same answer every caller here already
 * handles for a missing config.
 */
import { isOfflineReadOnly } from '../offline/offlineMode';

const FIREBASE_VERSION = '11.9.1';

// The parts of the Firebase SDK this app uses. The SDK loads from the CDN at runtime, so its
// package, and with it its types, is not installed.
export interface FirebaseApp { readonly name: string }
export interface FirebaseUser { readonly uid: string; getIdToken(forceRefresh?: boolean): Promise<string> }
export interface FirebaseAuth { readonly currentUser: FirebaseUser | null }
export interface FirebaseAuthModule {
  getAuth(app?: FirebaseApp): FirebaseAuth;
  signInWithCustomToken(auth: FirebaseAuth, token: string): Promise<unknown>;
  signOut(auth: FirebaseAuth): Promise<void>;
}
interface FirebaseAppModule {
  initializeApp(config: object): FirebaseApp;
  getApps(): FirebaseApp[];
}

let firebaseAppInstance: FirebaseApp | null = null;
let appInitPromise: Promise<FirebaseApp> | null = null;
let authModulePromise: Promise<FirebaseAuthModule> | null = null;

/**
 * Reads config values from Vite env or window globals (whichever is available).
 */
function readEnv(key: string): string | null {
  const fromImportMeta = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env[key] : undefined;
  const fromWindow = typeof window !== 'undefined' ? (window as unknown as Record<string, string | undefined>)[key] : undefined;
  return fromImportMeta || fromWindow || null;
}

/**
 * Builds the minimal Firebase config needed for initialiseApp. Returns null if
 * required keys are missing so callers can short-circuit.
 */
function getFirebaseConfig(): { apiKey: string; authDomain: string; projectId: string; } | null {
  const apiKey = readEnv('VITE_PUBLIC_FIREBASE_API_KEY');
  const authDomain = readEnv('VITE_PUBLIC_FIREBASE_AUTH_DOMAIN');
  const projectId = readEnv('VITE_PUBLIC_FIREBASE_PROJECT_ID');

  if (!apiKey || !authDomain || !projectId) {
    console.warn('[Auth] Firebase config incomplete; skipping client init.', {
      hasApiKey: Boolean(apiKey),
      hasAuthDomain: Boolean(authDomain),
      hasProjectId: Boolean(projectId),
    });
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
  };
}

/**
 * Resolves (and caches) the singleton Firebase app instance, loading the SDK dynamically.
 */
export async function getFirebaseApp(): Promise<FirebaseApp | null> {
  if (firebaseAppInstance) return firebaseAppInstance;
  if (appInitPromise) return appInitPromise;

  // An already-loaded SDK is still usable; a fresh fetch of one is not. See the file header.
  if (isOfflineReadOnly()) return null;

  const config = getFirebaseConfig();
  if (!config) {
    return null;
  }

  appInitPromise = (async () => {
    const { initializeApp, getApps }: FirebaseAppModule = await import(
      /* @vite-ignore */ /* webpackIgnore: true */ `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`
    );
    const apps = getApps();
    firebaseAppInstance = apps && apps.length ? apps[0] : initializeApp(config);
    return firebaseAppInstance;
  })();

  try {
    return await appInitPromise;
  } finally {
    appInitPromise = null;
  }
}

/**
 * Returns the already-initialized Firebase app, or null — never triggers SDK loading.
 * Lets callers act on an existing auth session (e.g. sign-out) without booting Firebase.
 */
export function getLoadedFirebaseApp(): FirebaseApp | null {
  return firebaseAppInstance;
}

/**
 * Loads the Firebase auth module from the CDN and caches the promise.
 */
export async function getFirebaseAuthModule(): Promise<FirebaseAuthModule | null> {
  if (authModulePromise) {
    return authModulePromise;
  }

  // Null rather than a hung import. Callers already treat a missing module as "no Firebase auth
  // here", which is the truth of an offline session.
  if (isOfflineReadOnly()) return null;

  authModulePromise = import(
    /* @vite-ignore */ /* webpackIgnore: true */ `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`
  );
  try {
    return await authModulePromise;
  } finally {
    authModulePromise = null;
  }
}
