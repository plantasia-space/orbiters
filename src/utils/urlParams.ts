import { sanitizeId } from '../session/sessionDescriptor';
import { parseModuleQuery } from '../modules/query';

/** The three hydrated sessions a `directPayload` carries, as the host sent them. */
export interface DirectPayload {
  trackSession: unknown;
  orbiterSession: unknown;
  entangledWorldSession: unknown;
}

/** One voice of an inline roster. */
export interface RosterVoice {
  voiceId: string;
  trackId: string | null;
  orbiterId: string | null;
  entangledWorldId: string | null;
  sessionId: string | null;
  directPayload: object | null;
}

export type BootTargetKind = 'queue' | 'collection' | 'multi' | 'single';

/** Which app this URL boots, and the data each kind needs. */
export interface BootTarget {
  kind: BootTargetKind;
  queueMode: 'me' | null;
  queueTracks: string[] | null;
  collectionId: string | null;
  roster: RosterVoice[] | null;
}

/** A hydrated session read loosely: the ids may sit on it or on its release. */
interface LooseSession {
  [key: string]: unknown;
  release?: { [key: string]: unknown; metadata?: Record<string, unknown> };
}

/** A URLSearchParams from the argument, or from the current location. Shared by every flag reader. */
export function ensureParams(params?: URLSearchParams | null): URLSearchParams {
  if (params instanceof URLSearchParams) {
    return params;
  }
  return new URLSearchParams(window.location?.search ?? '');
}

function normalizeBase64(input: string | null | undefined): string {
  const normalized = (input || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const paddingNeeded = normalized.length % 4;
  if (paddingNeeded === 0) return normalized;
  return normalized + '='.repeat(4 - paddingNeeded);
}

function decodeBase64String(encoded: string): string | null {
  if (!encoded) return null;
  const normalized = normalizeBase64(encoded);
  if (typeof atob === 'function') {
    return atob(normalized);
  }
  // Fallback for non-browser environments (Node's global, which the browser types do not name)
  const { Buffer } = globalThis as unknown as {
    Buffer: { from(text: string, encoding: string): { toString(encoding: string): string } };
  };
  return Buffer.from(normalized, 'base64').toString('utf8');
}

/**
 * Returns "play" | "edit" based on the mode query parameter.
 * Defaults to "play".
 *
 * Edit mode is a SINGLE-orbiter surface (it edits one orbiter), so a URL that boots the
 * multi-stage app (collection / queue / inline roster) is always "play" — asking for both at once
 * used to mount the collection shell and the studio together, leaving a half-collection,
 * half-studio bar. The multi-stage boot is the one owner of that call: no surface guards itself.
 *
 * It edits one STORED Orbiter, so it needs that Orbiter's id: `?mode=edit` without `orbiterId` is
 * play. Only a named Orbiter can be checked for edit access before anything loads (the boot asks
 * the API about it first), and only a named Orbiter has anywhere to be saved. The one exception is
 * the demo (`isDemoEditorFromUrl`), which edits nothing stored.
 */
export function getWorldInteractionModeFromUrl(params?: URLSearchParams | null): 'play' | 'edit' {
  const search = ensureParams(params);
  if (isMultiStageBootFromUrl(search)) return 'play';
  const value = (search.get('mode') || '').trim().toLowerCase();
  if (value !== 'edit') return 'play';
  if (isDemoEditorFromUrl(search)) return 'edit';
  return sanitizeId(search.get('orbiterId')) ? 'edit' : 'play';
}

/**
 * `?mode=edit&demo=1`: the editor on the fixed default Orbiter, free to change and never saved (the
 * boot declares it read-only). Asked for explicitly, never inferred, and it names no Orbiter: an
 * `orbiterId`, track or world on the same URL is ignored, so a demo can never open someone's own.
 */
export function isDemoEditorFromUrl(params?: URLSearchParams | null): boolean {
  const search = ensureParams(params);
  if (isMultiStageBootFromUrl(search)) return false;
  if ((search.get('mode') || '').trim().toLowerCase() !== 'edit') return false;
  const flag = (search.get('demo') || '').trim().toLowerCase();
  return flag === '1' || flag === 'true';
}

/**
 * `embed.html?embed=module&module=<id>[&set=key:value,…][&source=<id>]`: one module, alone, for a page
 * that frames it (the docs' "Try it"). Like the demo it names no Orbiter and saves nothing: only these
 * three flags are read, so an `orbiterId`, track or world on the same URL changes nothing. `module` is
 * the module's id (`ps.oneReverb`) or its last part (`oneReverb`); `set` is the values it opens at, as
 * text (the embed checks them against the module); `source` the sound it offers first. Null when the
 * URL asks for no module embed. (`lang` is read by i18n, as everywhere.)
 */
export function getModuleEmbedFromUrl(params?: URLSearchParams | null): { moduleId: string; set: Record<string, string>; source: string | null } | null {
  const parsed = parseModuleQuery(ensureParams(params));
  if (!parsed) return null;
  // Preserve the single-module caller's shape at this one compatibility boundary.
  return { moduleId: parsed.moduleIds[0], set: parsed.set, source: parsed.source };
}

/**
 * Which app this URL boots, resolved ONCE from the flags — the composition root dispatches on it and
 * edit mode is suppressed by it, so the two can never disagree:
 *   - `queue`      → the user's queue (`?queue=me`) or an inline `?tracks=` list
 *   - `collection` → `?collection=<id>`
 *   - `multi`      → `?multi=1` with a valid inline roster
 *   - `single`     → the single-orbiter default. A flag with no usable data (`?multi=1` with no
 *                    valid roster, an empty id) falls through to here, exactly as the branches do.
 * The first three all mount the multi-stage app (several orbiters on one page).
 *
 * Memoized on the query string: every voice's UI re-reads the mode on render, and the roster branch
 * costs a base64 decode + JSON parse — the URL doesn't change under a boot, so parse it once.
 */
let bootTargetCache: { key: string; target: BootTarget } | null = null;
export function resolveBootTargetFromUrl(params?: URLSearchParams | null): BootTarget {
  const search = ensureParams(params);
  const key = search.toString();
  if (bootTargetCache?.key === key) return bootTargetCache.target;

  const queueTracks = getQueueModeFromUrl(search) ? null : getQueueTracksFromUrl(search);
  const roster = getMultiOrbiterModeFromUrl(search) === 'multi' ? getRosterFromUrl(search) : null;
  const target: BootTarget = {
    kind: getQueueModeFromUrl(search) || queueTracks
      ? 'queue'
      : getCollectionIdFromUrl(search)
        ? 'collection'
        : roster
          ? 'multi'
          : 'single',
    queueMode: getQueueModeFromUrl(search),
    queueTracks,
    collectionId: getCollectionIdFromUrl(search),
    roster,
  };
  bootTargetCache = { key, target };
  return target;
}

/** True when this URL boots the multi-stage app (collection / queue / inline roster). */
export function isMultiStageBootFromUrl(params?: URLSearchParams | null): boolean {
  return resolveBootTargetFromUrl(params).kind !== 'single';
}

/**
 * Returns whether login prompts should be suppressed from URL configuration.
 * Contract:
 * - default is prompt allowed
 * - ?login=hide hides the login prompt
 * - ?login=false hides the login prompt
 * - ?login=true keeps the login prompt enabled
 * - only the `login` query param is supported
 */
export function getLoginPromptHiddenFromUrl(params?: URLSearchParams | null): boolean {
  const search = ensureParams(params);
  const loginValue = (search.get('login') || '').trim().toLowerCase();

  if (loginValue === 'hide') return true;
  if (loginValue === 'false') return true;
  if (loginValue === 'true') return false;
  return false;
}

export function getFpsOverlayEnabledFromUrl(params?: URLSearchParams | null): boolean {
  const search = ensureParams(params);
  const value = (search.get('fps') || '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

/**
 * Returns true iff ?sharedClock=1|true.
 *
 * Off-by-default flag that opts a session into the shared musical clock
 * (BeatTimeline + ConnectRelay riding the existing Connect socket). This first
 * slice is additive + LOG-ONLY: it does not drive audio/UI, so the default path
 * stays byte-identical. Only meaningful alongside ?room=<name> (the shared clock
 * rides the WebSocketSyncAdapter's Connect socket; there is no socket without a room).
 */
export function getSharedClockEnabledFromUrl(params?: URLSearchParams | null): boolean {
  const search = ensureParams(params);
  const value = (search.get('sharedClock') || '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

/**
 * Returns the launch-quantize grid in beats from ?launchGrid=<n>, or null when absent/invalid.
 * Live-style launch quantization grid the bar-quantized START snaps to: 8=2 bars, 4=1 bar, 2=1/2,
 * 1=1/4, 0.5=1/8 (4/4), 0=none (no snap — launch immediately). Lets a session pin the grid; default
 * (1 bar) applies when absent. Negatives / non-finite are invalid → null (default applies).
 */
export function getLaunchGridFromUrl(params?: URLSearchParams | null): number | null {
  const search = ensureParams(params);
  const raw = (search.get('launchGrid') || '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function getSessionIdFromUrl(params?: URLSearchParams | null): string | null {
  const search = ensureParams(params);
  return sanitizeId(search.get('sessionId'));
}

export function getDirectPayloadFromURL(params?: URLSearchParams | null): DirectPayload | null {
  const search = ensureParams(params);
  const encoded = (search.get('directPayload') || '').trim();
  if (!encoded) return null;

  let decoded: string | null = null;
  try {
    decoded = decodeBase64String(encoded);
  } catch (error) {
    console.warn('[URLParams] Failed to Base64 decode directPayload', error);
    return null;
  }

  if (!decoded) {
    console.warn('[URLParams] directPayload was empty after decoding');
    return null;
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(decoded) as Record<string, unknown> | null;
  } catch (error) {
    console.warn('[URLParams] directPayload is not valid JSON', error);
    return null;
  }

  if (!parsed || typeof parsed !== 'object') {
    console.warn('[URLParams] directPayload did not decode to an object');
    return null;
  }

  const requiredKeys = ['trackSession', 'orbiterSession', 'entangledWorldSession'];
  const payload = parsed;
  const missing = requiredKeys.filter((key) => !payload[key]);
  if (missing.length) {
    console.warn(
      `[URLParams] directPayload missing required keys: ${missing.join(', ')}`,
    );
    return null;
  }

  return {
    trackSession: parsed.trackSession,
    orbiterSession: parsed.orbiterSession,
    entangledWorldSession: parsed.entangledWorldSession,
  };
}

/**
 * Returns the collection id from `?collection=<id>`, or null when absent/invalid.
 *
 * Collection mode boots the SAME multi-orbiter realm as `?multi=1`, but instead of carrying the roster
 * inline in the URL it carries only the collection id: the app fetches that collection itself with the
 * session token (roster + permissions + saved layout — see the collection-data client) and
 * composes it into the native resizable slot layout (decisions/0004). The host opens this full-screen.
 * A stray/empty value falls through to the single-orbiter path (Main.ts), exactly like a
 * `?multi=1` with no roster — a bad flag can never strand the realm with nothing to show.
 */
/**
 * Queue mode: `?queue=me` boots the multi-stage layout from the signed-in
 * user's playable queue (fetched from the backend), NOT from a collection.
 */
export function getQueueModeFromUrl(params?: URLSearchParams | null): 'me' | null {
  const search = ensureParams(params);
  return search.get('queue') === 'me' ? 'me' : null;
}

/**
 * Dev/guest shortcut for queue mode: `?tracks=<id,id,…>` — an inline track-id list
 * (bounded; ids sanitized). Returns null when absent/empty.
 */
export function getQueueTracksFromUrl(params?: URLSearchParams | null): string[] | null {
  const search = ensureParams(params);
  const raw = search.get('tracks');
  if (!raw) return null;
  const ids = raw
    .split(',')
    .map((id) => sanitizeId(id.trim()))
    .filter((id): id is string => Boolean(id))
    .slice(0, 50);
  return ids.length > 0 ? ids : null;
}

/** The track the queue should start on (`?start=<trackId>`), else null. */
export function getQueueStartFromUrl(params?: URLSearchParams | null): string | null {
  const search = ensureParams(params);
  return sanitizeId(search.get('start'));
}

export function getCollectionIdFromUrl(params?: URLSearchParams | null): string | null {
  const search = ensureParams(params);
  return sanitizeId(search.get('collection'));
}

/**
 * Returns 'multi' when the URL opts the realm into the multi-orbiter boot, else null.
 *
 * Multi-orbiter mode mounts N orbiter "voices" in ONE iframe/realm sharing one AudioContext +
 * one master limiter (`MultiOrbiterAudioHost`). It is a parallel boot branch — the single-orbiter
 * default path is untouched unless this returns 'multi' AND a valid roster is present
 * (`getRosterFromUrl`). The flag alone, with no roster, intentionally falls back to single-orbiter
 * so a stray `?multi=1` can never strand the realm with zero voices.
 */
export function getMultiOrbiterModeFromUrl(params?: URLSearchParams | null): 'multi' | null {
  const search = ensureParams(params);
  const value = (search.get('multi') || '').trim().toLowerCase();
  return value === '1' || value === 'true' ? 'multi' : null;
}

/**
 * Parse the multi-orbiter roster carried over the URL — the ordered list of voices the
 * realm should boot. The host will carry the same shape over the postMessage bridge; the URL
 * form lets this be driven + verified locally without the host change.
 *
 * Wire format mirrors `directPayload`: `?roster=<base64-url JSON>` where the JSON is either an
 * ordered array of voice descriptors or `{ maxVoices?, voices: [...] }`. Each descriptor:
 *   { voiceId?, trackId?, orbiterId?, entangledWorldId?, sessionId?, directPayload? }
 * A voice names a track (an audio through its Orbiter) or, with none, an Orbiter (played on its own).
 * `voiceId` is the
 * stable registry key; when absent it falls back to `orbiterId`, then `trackId` (so two voices on
 * the same track stay distinguishable only if they carry explicit voiceIds — the host always will).
 *
 * `maxVoices` is the realm cap — sourced from the host's backend iframe limit, NOT hardwired here;
 * when present it truncates the roster (a defensive bound, never a product policy baked into the FE).
 *
 * @returns the validated, ordered roster, or null when absent/empty/invalid.
 */
export function getRosterFromUrl(params?: URLSearchParams | null): RosterVoice[] | null {
  const search = ensureParams(params);
  const encoded = (search.get('roster') || '').trim();
  if (!encoded) return null;

  let decoded: string | null = null;
  try {
    decoded = decodeBase64String(encoded);
  } catch (error) {
    console.warn('[URLParams] Failed to Base64 decode roster', error);
    return null;
  }
  if (!decoded) {
    console.warn('[URLParams] roster was empty after decoding');
    return null;
  }

  let parsed: { voices?: unknown; maxVoices?: unknown } | unknown[] | null = null;
  try {
    parsed = JSON.parse(decoded) as { voices?: unknown; maxVoices?: unknown } | unknown[] | null;
  } catch (error) {
    console.warn('[URLParams] roster is not valid JSON', error);
    return null;
  }

  const wrapper = (Array.isArray(parsed) ? null : parsed) as { voices?: unknown; maxVoices?: unknown } | null;
  const rawVoices: unknown[] | null = Array.isArray(parsed)
    ? parsed
    : Array.isArray(wrapper?.voices)
      ? wrapper.voices
      : null;
  if (!rawVoices) {
    console.warn('[URLParams] roster did not decode to an array of voices');
    return null;
  }

  const rawMax = (parsed as { maxVoices?: unknown } | null)?.maxVoices;
  const maxVoices = typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax > 0
    ? Math.floor(rawMax)
    : null;

  const voices: RosterVoice[] = [];
  for (let i = 0; i < rawVoices.length; i++) {
    const item = rawVoices[i];
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;

    const trackId = sanitizeId(entry.trackId || entry.track_id || null);
    const orbiterId = sanitizeId(entry.orbiterId || entry.orbiter_id || entry.engineId || null);
    // An audio through its Orbiter, or an Orbiter on its own; a voice naming neither plays nothing.
    if (!trackId && !orbiterId) {
      console.warn(`[URLParams] roster voice ${i} dropped: it names no track and no Orbiter`);
      continue;
    }

    const entangledWorldId = sanitizeId(
      entry.entangledWorldId || entry.entangled_world_id || entry.worldId || null,
    );
    // A string: a voice that names neither a track nor an Orbiter was dropped above.
    const voiceId = (sanitizeId(entry.voiceId || entry.voice_id || null) || orbiterId || trackId) as string;
    const sessionId = sanitizeId(entry.sessionId || entry.session_id || null);
    const directPayload =
      entry.directPayload && typeof entry.directPayload === 'object' ? (entry.directPayload as object) : null;

    voices.push({ voiceId, trackId, orbiterId, entangledWorldId, sessionId, directPayload });
  }

  if (!voices.length) return null;
  return maxVoices ? voices.slice(0, maxVoices) : voices;
}

/**
 * The room id this URL joins or mints (`?room=<id>`), or null when absent. The id is server-minted and
 * opaque, so it is passed through verbatim (trimmed only); a blank value reads as "no room". One owner
 * for reading the flag — both the sync boot (arms the room client) and the collection boot (auto-loads
 * the shared session) resolve the room the same way.
 */
export function getRoomIdFromUrl(params?: URLSearchParams | null): string | null {
  const search = ensureParams(params);
  const value = (search.get('room') || '').trim();
  return value || null;
}

let bootRoomResolved = false;
let bootRoomId: string | null = null;

/**
 * Whether THIS page load is a shared session, resolved once and frozen.
 *
 * Entering a room is always a fresh navigation carrying `?room=`, so this is a boot fact, not live
 * state — which is exactly why playback policy reads it here rather than from the room store: a
 * voice on the inline-roster path builds its audio engine (and preloads) before the room client
 * exists, so live state would answer "no" and stay wrong for the rest of that voice's life.
 * Memoized so a later URL rewrite (the language switch rewrites the query string) can't change the
 * answer mid-session and leave two voices on different playback paths.
 */
export function isMultiplayerBoot(): boolean {
  if (!bootRoomResolved) {
    bootRoomResolved = true;
    bootRoomId = getRoomIdFromUrl();
  }
  return bootRoomId !== null;
}

/**
 * True when this boot should MINT the room before joining (`?create=1`). The root app sets this on
 * the creator's tab only; share links are the same URL without it, so joiners never mint. A stray
 * value other than `1`/`true` reads as "join only".
 */
export function getRoomCreateFromUrl(params?: URLSearchParams | null): boolean {
  const search = ensureParams(params);
  const value = (search.get('create') || '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

/**
 * The player count REQUESTED by the boot url (`?players=<n>`), or null when absent/invalid.
 * Bounded locally to 1–4 (the room shape caps players at 4); a value outside that range is
 * invalid → null, so we never mint a shape the relay would reject.
 *
 * A request, never a statement. A link is editable, and two people reading their own copies would
 * otherwise disagree about the same room — so the room's actual shape comes from the grant at boot
 * and from the relay once joined. This is the fallback for a room that recorded neither.
 */
export function getRoomPlayersFromUrl(params?: URLSearchParams | null): number | null {
  const search = ensureParams(params);
  const n = Number.parseInt((search.get('players') || '').trim(), 10);
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n : null;
}

/**
 * The DECK count REQUESTED by the boot url (`?decks=<n>`), defaulting to 2. This is the room SHAPE
 * — the number of turntables (voices) — chosen at creation and NEVER derived from the collection's
 * track count (the collection is the shared card pool, any size). Bounded 1–4 (the room shape caps
 * voices at 4); an absent/invalid value falls back to the v1 default of 2 so a creator link always
 * mints a valid shape.
 *
 * As with the player count above: a request, not a statement. The room's real shape is recorded on
 * its grant and stated by the relay on join, and both outrank this.
 */
export function getRoomDecksFromUrl(params?: URLSearchParams | null): number {
  const search = ensureParams(params);
  const n = Number.parseInt((search.get('decks') || '').trim(), 10);
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n : 2;
}


export function deriveDescriptorFromHydratedPayload(payload: Partial<DirectPayload> | null | undefined) {
  const trackSession = (payload?.trackSession ?? {}) as LooseSession;
  const orbiterSession = (payload?.orbiterSession ?? {}) as LooseSession;
  const worldSession = (payload?.entangledWorldSession ?? {}) as LooseSession;

  const trackId = sanitizeId(
      trackSession.trackId ||
      trackSession.id ||
      trackSession?.release?.trackId ||
      trackSession?.release?.metadata?.trackId ||
      null,
  );

  return {
    trackId,
    trackVersion: sanitizeId(trackSession?.release?.version || trackSession?.version || null),
    orbiterId: sanitizeId(
      orbiterSession.orbiterId ||
      orbiterSession.id ||
      orbiterSession?.release?.orbiterId ||
      orbiterSession?.release?.metadata?.orbiterId ||
      orbiterSession?.release?.metadata?.id ||
      null,
    ),
    orbiterVersion: sanitizeId(
      orbiterSession?.release?.version || orbiterSession?.version || null,
    ),
    entangledWorldId: sanitizeId(
      worldSession.worldId ||
      worldSession.id ||
      worldSession?.release?.worldId ||
      worldSession?.release?.metadata?.worldId ||
      worldSession?.release?.metadata?.id ||
      null,
    ),
    entangledWorldVersion: sanitizeId(
      worldSession?.release?.version || worldSession?.version || null,
    ),
  };
}
