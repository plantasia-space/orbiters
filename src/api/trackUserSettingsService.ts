/**
 * @file src/api/trackUserSettingsService.ts
 * @description REST helpers for private per-user track settings.
 */
import { isLocalEntryId } from '../local/localAudioIds';
import { fetchJsonFromApi } from './httpClient';
import { raiseWriteFailure } from './apiErrors';
import { resolveViewerAuth, viewerCacheKey } from '../auth/viewerAuth';
import { ensureLoginPrompt, getLoginHref } from '../ui/loginPrompt';
import {
  READ_OUTCOME,
  configurationEpoch,
  isConfigurationEpochCurrent,
} from '../config/configurationMirror';
import { tabBag } from '../config/deviceStorage';

/** Who is asking, as `resolveViewerAuth` answers. */
type ViewerAuth = Awaited<ReturnType<typeof resolveViewerAuth>>;

/** A settings document from the API, before it is read: every field is checked where it is used. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted input; each field is checked before use
type Loose = Record<string, any>;

/** A read's answer: what came back, and how it went. */
export interface TrackSettingsRead {
  outcome: string;
  value: Loose | null;
}

const BASE_ENDPOINT = '/me/users/configurations/track-settings';
const MISSING_TRACK_SETTINGS_PREFIX = 'orbiters:missing-track-user-settings:';

/**
 * Reads this page has made, per viewer and track, so a track is asked about once however many
 * stages play it — including two stages booting it at the same moment, which share one request.
 *
 * Only an answer the server STATED is kept (a value, or an absence); a failure is a fact about that
 * moment, and the next read asks again. Handed only to a read made as the same viewer and within the
 * same configuration identity epoch — so neither an answer nor a request still out is ever handed to
 * somebody else. A save drops its track's entry.
 */
const reads: Map<string, { epoch: number; promise: Promise<TrackSettingsRead>; }> = new Map();

/** Keyed by the viewer the request is made AS — see `viewerCacheKey`. */
function readKey(auth: ViewerAuth | undefined, trackId: string): string {
  return `${viewerCacheKey(auth)}:${trackId}`;
}

/**
 * WHOSE nothing this is.
 *
 * The latch below remembers "this track has no settings row" so a collection of tracks nobody has
 * touched does not 404 once per track on every screen. It is per-ACCOUNT knowledge and it used to be
 * stored without saying so: one account's 404 for a track short-circuited the NEXT account's read of
 * the same track into an authoritative "you have nothing saved" — which is exactly the answer the
 * wholesale-write guard treats as safe to overwrite. The second person's real settings were then
 * replaced by defaults without a single request being made.
 *
 * A uid when the session can name one; otherwise the single bucket anonymous viewers share, which
 * {@link resetMissingTrackUserSettings} clears outright.
 */
function viewerLatchKey(userId: string | null): string {
  return userId ? `uid:${userId}` : 'anon';
}

function getMissingSettingsStorageKey(viewerKey: string, trackId: string): string {
  return `${MISSING_TRACK_SETTINGS_PREFIX}${viewerKey}:${trackId}`;
}

function isKnownMissingTrackSettings(viewerKey: string, trackId: string): boolean {
  if (!trackId) return false;
  return tabBag.getItem(getMissingSettingsStorageKey(viewerKey, trackId)) === '1';
}

function markMissingTrackSettings(viewerKey: string, trackId: string): void {
  if (!trackId) return;
  tabBag.setItem(getMissingSettingsStorageKey(viewerKey, trackId), '1');
}

function clearMissingTrackSettings(viewerKey: string, trackId: string): void {
  if (!trackId) return;
  tabBag.removeItem(getMissingSettingsStorageKey(viewerKey, trackId));
}

/**
 * Drop every remembered absence, whoever it belonged to.
 *
 * Owner-scoped keys already stop one account reading another's answer, but only while the page can
 * still name both. A sign-in the session could not attribute lands in the shared anonymous bucket —
 * so this clears the lot rather than reason about which entries are still meant for the person now
 * here.
 */
export function resetMissingTrackUserSettings() {
  for (const key of tabBag.keys()) {
    if (key.startsWith(MISSING_TRACK_SETTINGS_PREFIX)) tabBag.removeItem(key);
  }
}

/** The blocks a track-settings body is allowed to carry. A response naming none of them is not a
 *  track-settings response, whatever its status line said. */
const SETTINGS_SECTIONS = ['sync', 'ui', 'playback', 'custom'];

/**
 * Normalizes backend track-settings responses into the frontend-owned shape.
 *
 * Backend storage currently lives inside a broader mixed user settings schema,
 * and the per-track payload may arrive wrapped like:
 *
 * ```json
 * {
 *   "trackSettings": {
 *     "trackId": "...",
 *     "settings": {
 *       "sync": { ... }
 *     }
 *   }
 * }
 * ```
 *
 * On the frontend we intentionally own a flatter runtime contract:
 *
 * ```js
 * {
 *   trackId,
 *   sync,
 *   ui,
 *   playback,
 *   custom
 * }
 * ```
 *
 * This normalization boundary is important:
 *
 * - the frontend runtime, hydration, and persistence code depend on this shape
 * - backend schema/storage details must not leak through the app
 * - changing the response shape here without an explicit migration will create
 *   backward-compatibility risks for saved track settings hydration
 *
 * If the backend schema evolves, update this function deliberately and keep the
 * normalized frontend contract stable unless there is a coordinated migration.
 *
 */
function normalizeTrackSettingsPayload(payload: Loose | null, trackId: string | null = null): Loose | null {
  const directCandidate: Loose =
    payload?.trackUserSettings
    ?? payload?.trackSettings
    ?? payload?.settings
    // The GET track-settings response wraps the sync/ui/playback blocks in ownerSettings /
    // effectiveSettings envelopes; unwrap them here too (they were only taught to the nestedSettings
    // list below) so the flat contract doesn't leak envelope keys and the nested trackId is honored.
    ?? payload?.ownerSettings
    ?? payload?.effectiveSettings
    ?? payload?.data?.trackUserSettings
    ?? payload?.data?.trackSettings
    ?? payload?.data?.settings
    ?? payload?.data?.ownerSettings
    ?? payload?.data?.effectiveSettings
    ?? payload?.data
    ?? payload;

  if (!directCandidate || typeof directCandidate !== 'object' || Array.isArray(directCandidate)) {
    return null;
  }

  const resolvedTrackId =
    typeof directCandidate.trackId === 'string' && directCandidate.trackId.trim().length
      ? directCandidate.trackId.trim()
      : trackId;

  const nestedSettings = [
    directCandidate.settings,
    directCandidate.trackUserSettings?.settings,
    directCandidate.trackSettings?.settings,
    directCandidate.ownerSettings?.settings,
    directCandidate.effectiveSettings?.settings,
  ].find((candidate) => candidate && typeof candidate === 'object' && !Array.isArray(candidate)) ?? null;

  const normalizedSections = nestedSettings || directCandidate;

  const normalized: Loose = {
    ...directCandidate,
    ...normalizedSections,
    trackId: resolvedTrackId || null,
  };

  // A body that names not one settings block is not this endpoint's answer — a proxy's stub, a
  // backend on a different schema, an error page served as JSON. It used to normalize to a bare
  // `{ trackId }`, which read as a perfectly good settings payload: the read was called successful,
  // the provenance authoritative, and the next commit replaced the person's real stored sync with
  // whatever defaults and detected values happened to be in memory. Nothing recognisable, no read.
  const hasSection = SETTINGS_SECTIONS.some(
    (section) => normalized[section] && typeof normalized[section] === 'object',
  );
  return hasSection ? normalized : null;
}

/**
 * The SAVE path's reading of a response. A failed write is an error the caller must see — unlike a
 * failed read, which is a fact about what could be known and is reported in outcome terms by
 * {@link readTrackUserSettings}.
 */
async function handleSaveResponse(response: Response, authErrorMessage: string, { trackId = null, promptOnAuthError = true }: { trackId?: string | null; promptOnAuthError?: boolean } = {}): Promise<Loose | null> {
  if (response.status === 204) {
    return null;
  }

  if (!response.ok) {
    await raiseWriteFailure(response, authErrorMessage, { promptOnAuthError });
  }

  try {
    const data = await response.json();
    return normalizeTrackSettingsPayload(data, trackId);
  } catch {
    return null;
  }
}

function buildTrackEndpoint(trackId: unknown): string {
  if (!trackId || typeof trackId !== 'string') {
    throw new Error('trackId is required for track user settings requests.');
  }
  return `${BASE_ENDPOINT}/${encodeURIComponent(trackId)}`;
}

/**
 * Read one track's private per-user settings, and say what happened.
 *
 * `null` used to be the whole answer for a 204, a 404, a 401, a timeout and an unreachable server.
 * It is also what somebody who never set anything looks like — so a failed read silently became
 * "no settings", the engine auto-detected, and the next commit wrote those detected values over
 * what was really saved. The outcome is what tells those apart; see `sync/personalTrackSync.ts`
 * for what is done with it.
 *
 * Anonymous users answer `unauthorized` without surfacing a login prompt.
 *
 */
export async function readTrackUserSettings(trackId: string, { promptOnAuthError = false }: { promptOnAuthError?: boolean; } = {}): Promise<TrackSettingsRead> {
  // Who is asking is settled BEFORE the remembered-absence check, because that memory belongs to an
  // account: reading it first is how one person's 404 became another person's authoritative "you
  // have nothing saved". The handshake is resolved once per session, so this costs nothing after the
  // first read — and the request is sent even without a bearer, since the session cookie
  // authenticates it on its own and an anonymous visitor is answered with a 401, prompt-free.
  let auth;
  try {
    auth = await resolveViewerAuth();
  } catch {
    // Auth that will not resolve is not a fact about the settings — the request still goes, on the
    // session cookie alone, and the server answers.
  }
  const viewerKey = viewerLatchKey(auth?.userId ?? null);

  // Already proven absent for THIS account this session — an authoritative nothing, not a failure.
  if (isKnownMissingTrackSettings(viewerKey, trackId)) {
    return { outcome: READ_OUTCOME.ABSENT, value: null };
  }

  const key = readKey(auth, trackId);
  const held = reads.get(key);
  if (held && isConfigurationEpochCurrent(held.epoch)) return held.promise;

  const entry = {
    epoch: configurationEpoch(),
    promise: requestTrackUserSettings(trackId, auth, viewerKey, promptOnAuthError),
  };
  reads.set(key, entry);
  // Only if it is still OURS — a save or a change of person may have replaced it meanwhile.
  const forget = () => {
    if (reads.get(key) === entry) reads.delete(key);
  };
  entry.promise.then(({ outcome }) => {
    if (outcome !== READ_OUTCOME.NETWORK && outcome !== READ_OUTCOME.ABSENT) forget();
  }, forget);
  return entry.promise;
}

async function requestTrackUserSettings(trackId: string, auth: ViewerAuth | undefined, viewerKey: string, promptOnAuthError: boolean): Promise<TrackSettingsRead> {
  let response;
  try {
    response = await fetchJsonFromApi(buildTrackEndpoint(trackId), {
      method: 'GET',
      authToken: auth?.authToken ?? null,
    });
  } catch (error) {
    const outcome = (error as Error | null)?.name === 'AbortError' ? READ_OUTCOME.ABORTED : READ_OUTCOME.UNAVAILABLE;
    return { outcome, value: null };
  }

  if (response.status === 204) return { outcome: READ_OUTCOME.ABSENT, value: null };

  if (!response.ok) {
    if (response.status === 404) {
      markMissingTrackSettings(viewerKey, trackId);
      return { outcome: READ_OUTCOME.ABSENT, value: null };
    }
    if (response.status === 401 || response.status === 403) {
      if (promptOnAuthError) ensureLoginPrompt({ href: getLoginHref(), text: 'Log in' });
      return { outcome: READ_OUTCOME.UNAUTHORIZED, value: null };
    }
    return { outcome: READ_OUTCOME.UNAVAILABLE, value: null };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return { outcome: READ_OUTCOME.INVALID_RESPONSE, value: null };
  }

  const normalized = normalizeTrackSettingsPayload(data, trackId);
  // A 200 carrying nothing this endpoint could have meant is a broken answer, not an empty one —
  // the endpoint says "nothing saved" with a 404 or a 204. Calling it absent would hand the commit
  // path a licence to overwrite.
  if (!normalized) return { outcome: READ_OUTCOME.INVALID_RESPONSE, value: null };
  clearMissingTrackSettings(viewerKey, trackId);
  return { outcome: READ_OUTCOME.NETWORK, value: normalized };
}

/**
 * Persists private per-user settings for one track.
 *
 */
export async function saveTrackUserSettings(trackId: string, payload: object, { promptOnAuthError = true }: { promptOnAuthError?: boolean; } = {}): Promise<Loose | null> {
  // A file on this machine has no settings row on the platform. Its BPM, loop and warp edits stay
  // in the session; sending them would put the entry's id on the wire and create a row for nothing.
  if (isLocalEntryId(trackId)) return null;
  if (!payload || typeof payload !== 'object') {
    throw new Error('saveTrackUserSettings requires a payload object.');
  }

  const auth = await resolveViewerAuth();
  const { authToken, userId } = auth;
  let saved;
  try {
    const response = await fetchJsonFromApi(buildTrackEndpoint(trackId), {
      method: 'PUT',
      authToken,
      body: payload,
    });
    saved = await handleSaveResponse(response, 'Authentication required to save track settings', {
      trackId,
      promptOnAuthError,
    });
  } finally {
    // Once the write is DONE, and whether or not it landed — a read issued while it was out can
    // come back with what was stored before it, and a failure on the way back may still have been
    // applied. The next read asks.
    reads.delete(readKey(auth, trackId));
  }

  // There is a row now, so the remembered absence is wrong for this account from here on.
  clearMissingTrackSettings(viewerLatchKey(userId ?? null), trackId);
  return saved;
}
