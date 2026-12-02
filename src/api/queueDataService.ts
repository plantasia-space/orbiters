/**
 * @file src/api/queueDataService.ts
 * @description Queue mode data source: the signed-in user's playable queue
 * (`GET /me/users/queue`, written by plantasia.space-root on handoff). Returns a
 * `collectionData`-shaped object so `createCollectionApp` can compose the same
 * multi-stage layout from a track list — a queue is NOT a collection (no entity,
 * no title, no permissions path), so nothing here touches the collection loader.
 */
import { fetchJsonFromApi } from './httpClient';
import { resolveViewerAuth } from '../auth/viewerAuth';
import { normalizeRosterEntry, type RosterEntry } from './collectionDataService';

// The realm boots stages lazily, but keep the roster bounded like the URL roster is.
const MAX_QUEUE_STAGES = 50;

/** A queued track: its id, and what the rail shows for it when known. */
export interface QueueTrackEntry {
  trackId: string;
  title?: string | null;
  artist?: string | null;
  imageUrl?: string | null;
}

/**
 * Build the collectionData-shaped object createCollectionApp expects. Accepts bare
 * track-id strings or { trackId, title?, artist?, imageUrl? } display snapshots
 * (the backend queue carries snapshots so cards render named).
 */
export function buildQueueData(trackEntries: readonly unknown[], { startTrackId = null }: { startTrackId?: string | null } = {}) {
  const seen = new Set<string>();
  const ordered: Required<QueueTrackEntry>[] = [];
  for (const raw of trackEntries) {
    const entry = (typeof raw === 'string' ? { trackId: raw } : raw) as QueueTrackEntry | null | undefined;
    const trackId = entry && typeof entry.trackId === 'string' ? entry.trackId : null;
    if (!trackId || seen.has(trackId)) continue;
    seen.add(trackId);
    ordered.push({ trackId, title: entry!.title || null, artist: entry!.artist || null, imageUrl: entry!.imageUrl || null });
  }
  // The starting track leads the roster so the first booted stage is what the user
  // was hearing when they handed off.
  if (startTrackId && seen.has(startTrackId)) {
    const i = ordered.findIndex((e) => e.trackId === startTrackId);
    ordered.unshift(ordered.splice(i, 1)[0]);
  }
  const roster = ordered.slice(0, MAX_QUEUE_STAGES).map((entry, index) => ({
    voiceId: `queue-${index}-${entry.trackId}`,
    trackId: entry.trackId,
    orbiterId: null,
    entangledWorldId: null,
    entityType: 'track',
    title: entry.title,
    subtitle: entry.artist,
    image: entry.imageUrl,
    isOfficial: false,
    hydrated: null,
  }));
  return {
    collectionId: null, // no collection: disables layout persistence, as intended
    roster,
    permissions: { canView: true, canEdit: false },
    // One visible stage by default — you listen one at a time; the count switcher
    // still lets the user open more.
    layout: { subtype: 1, focusedIndex: 0 },
    ownerAvatar: null,
    ownerName: null,
    // Tracks play once and auto-advance (loop off) — queue semantics, not orbiter looping.
    sequential: true,
  };
}

// The context + current track from the last fetch, so a reorder write-back keeps them.
let lastFetchedContext: unknown = null;
let lastFetchedCurrentTrackId: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Write the queue's new order back (studio drawer reorder — and removal — in queue mode). Replaces the
 * stored list wholesale: the flat studio order IS the queue now (up-next was already merged into it at
 * handoff). Fire-and-forget; failures only log.
 *
 * A REORDER is debounced (a drag is a stream of intermediate orders, and only the last one matters). A
 * REMOVAL asks for `immediate`: it is one discrete intention, the user has already been told it is
 * done, and the moment they are most likely to remove the last track is the moment they are leaving —
 * a debounced write would still be pending when the tab closes. `keepalive` lets that last write finish
 * after the document is gone.
 *
 * @param trackIds The queue's new order.
 */
export function persistQueueOrder(trackIds: string[], { allowEmpty = false, immediate = false, preferredCurrentTrackId = null }: { allowEmpty?: boolean; immediate?: boolean; preferredCurrentTrackId?: (string | null); } = {}) {
  // An empty list is normally a BOOT RACE, not an intention — writing it would wipe the user's queue.
  // The one caller that genuinely means it (removing the last card from the rail) says so explicitly.
  if (!Array.isArray(trackIds) || (trackIds.length === 0 && !allowEmpty)) return;
  if (persistTimer) clearTimeout(persistTimer);

  const write = async () => {
    try {
      // Sent even without a bearer — the session cookie authenticates it; signed out just 401s.
      const { authToken } = await resolveViewerAuth();
      await fetchJsonFromApi('/me/users/queue', {
        method: 'PUT',
        authToken,
        credentials: 'include',
        keepalive: immediate,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: lastFetchedContext,
          trackIds,
          // Keep playing what is playing when it survives the write. When it does NOT — the track that
          // was current is the one just removed — prefer the track that FOLLOWED it, which is where
          // this session will go next; the head of the list would send another device back to the
          // start. Explicit null once the queue is empty, never `undefined` (JSON drops that, leaving
          // the server holding a currentTrackId the queue no longer has).
          currentTrackId: trackIds.includes(lastFetchedCurrentTrackId as string)
            ? lastFetchedCurrentTrackId
            : (preferredCurrentTrackId && trackIds.includes(preferredCurrentTrackId)
              ? preferredCurrentTrackId
              : trackIds[0] ?? null),
          upNextTrackIds: [],
        }),
      });
    } catch (error) {
      console.warn('[queue] failed to persist order', error);
    }
  };

  if (immediate) {
    persistTimer = null;
    void write();
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void write();
  }, 1500);
}

/**
 * Fetches the user's queue and shapes it for the multi-stage layout.
 * Order: current track first, then up-next, then the rest of the sequence.
 * Throws { code: 'unauthorized' | 'empty' } for the boot branch to message on.
 */
export async function fetchQueueData({ startTrackId = null, signal }: { startTrackId?: string | null; signal?: AbortSignal } = {}) {
  const { authToken } = await resolveViewerAuth();
  const response = await fetchJsonFromApi('/me/users/queue?hydrate=1', {
    method: 'GET',
    signal,
    authToken,
    credentials: 'include',
  });
  if (!response || response.status === 401) {
    const error: Error & { code?: string } = new Error('queue requires a signed-in session');
    error.code = 'unauthorized';
    throw error;
  }
  if (!response.ok) throw new Error(`queue fetch failed: ${response.status}`);

  const payload = await response.json();
  const queue = payload && typeof payload.queue === 'object' ? payload.queue : {};
  lastFetchedContext = queue.context ?? null;
  lastFetchedCurrentTrackId = typeof queue.currentTrackId === 'string' ? queue.currentTrackId : null;
  const trackIds = Array.isArray(queue.trackIds) ? queue.trackIds : [];
  const upNext = Array.isArray(queue.upNextTrackIds) ? queue.upNextTrackIds : [];
  const current = typeof queue.currentTrackId === 'string' ? queue.currentTrackId : null;
  // ?hydrate=1 items are collection-item envelopes — parsed by the SAME
  // normalizer collection mode uses, keyed by entityId for ordering below.
  const hydratedById = new Map<unknown, RosterEntry>(
    (Array.isArray(queue.items) ? queue.items : [])
      .map((item: { entityId?: unknown } | null): [unknown, RosterEntry | null] => [item?.entityId, normalizeRosterEntry(item)])
      .filter(([id, entry]: [unknown, RosterEntry | null]) => id && entry)
  );

  // Current + up-next lead; the remaining sequence follows in stored order.
  const start = startTrackId || current;
  const orderedIds = [...(start ? [start] : []), ...upNext, ...trackIds];
  const orderedEntries = orderedIds.map((id) => {
    const hydrated = hydratedById.get(id);
    return hydrated
      ? { trackId: id, title: hydrated.title, artist: hydrated.subtitle, imageUrl: hydrated.image }
      : { trackId: id };
  });
  const data: ReturnType<typeof buildQueueData> & { persistQueueOrder?: typeof persistQueueOrder } = buildQueueData(orderedEntries, { startTrackId: start });
  // Write-back is ONLY for the real `?queue=me` session — an ad-hoc `?tracks=` list
  // must never overwrite the user's stored queue.
  data.persistQueueOrder = persistQueueOrder;
  if (data.roster.length === 0) {
    const error: Error & { code?: string } = new Error('queue is empty');
    error.code = 'empty';
    throw error;
  }
  return data;
}
