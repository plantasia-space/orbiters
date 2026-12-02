/**
 * @file src/api/roomAvailabilityApi.ts
 * @description Whether the matchmaker may offer this room to a stranger.
 *
 * The SAME flag the room creation page sets at mint — one state, two controls, not
 * two preferences. It is a discovery control and nothing more: turning it off
 * stops new offers, and the invite link and join code keep working either way.
 *
 * Deliberately an authenticated WEB call rather than a socket message. The relay
 * has no authentication and its `userId` is self-asserted at `sync:register`, so
 * a socket-side toggle could be flipped by anyone claiming to be anyone. The
 * consequence is that this can fail while the socket is perfectly healthy, and it
 * lands a little slower than a socket round trip would — the waiting room shows
 * both of those honestly rather than pretending the change is instant.
 *
 * The relay never learns this flag exists. Putting it there too would be two
 * homes for one piece of state.
 */
import { fetchJsonFromApi } from './httpClient';
import { resolveViewerAuth } from '../auth/viewerAuth';

/**
 * Read whether this room is currently offered to searchers, and keep it offered.
 *
 * One call does both, because a room is only on the matchmaker's board while
 * somebody is demonstrably still in it. A quick-play searcher proves that by
 * polling for candidates; someone sitting in a waiting room has no such errand,
 * so this is theirs — asking IS the proof. Stop asking (close the tab, lose the
 * network) and the room leaves the board on its own, with no leave call to send
 * and nothing to clean up.
 *
 * Returns null when unauthenticated or unavailable, which callers read as "we do
 * not know" and leave the switch as it was rather than flipping it under someone.
 *
 */
export async function refreshRoomAvailability(grantId: string, { signal }: { signal?: AbortSignal; } = {}): Promise<{ visibility: string; availableUntil: string | null; } | null> {
  if (!grantId) return null;
  try {
    const { authToken } = await resolveViewerAuth();
    const response = await fetchJsonFromApi(
      `/rooms/match?holding=${encodeURIComponent(grantId)}`,
      { method: 'GET', signal, authToken, credentials: 'include' }
    );
    if (!response || !response.ok) return null;
    const payload = await response.json();
    // `self` is null when this room is not on the board — switched off, expired,
    // or never offered. That is an answer, not a failure.
    const self = payload?.self ?? null;
    return {
      visibility: self ? 'public' : 'private',
      availableUntil: self?.availableUntil ?? null
    };
  } catch {
    return null;
  }
}

/**
 * Turn "available for matchmaking" on or off.
 *
 * Only the room's creator may move it — mycelium enforces that, because it is the
 * one identity here that was actually authenticated. Anyone else who joined by
 * link sees the switch read-only.
 *
 * The only refusal left is a transport one — the backend does not inspect what
 * is in the room. Reported as `{ok: false}` so the switch can go back where it
 * was and say the change did not land: a silent revert would look like the press
 * never happened.
 *
 */
export async function setRoomAvailability(grantId: string, available: boolean, { signal }: { signal?: AbortSignal; } = {}): Promise<{ ok: true; visibility: string; availableUntil: string | null; } | { ok: false; }> {
  // Never null, unlike the read above: the caller acts on `.ok` directly, so a
  // bare null would be a crash inside the press handler rather than a refusal.
  if (!grantId) return { ok: false };
  try {
    const { authToken } = await resolveViewerAuth();
    const response = await fetchJsonFromApi(`/rooms/${encodeURIComponent(grantId)}/visibility`, {
      method: 'PATCH',
      signal,
      authToken,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: available ? 'public' : 'private' })
    });
    if (!response || !response.ok) return { ok: false };
    const payload = await response.json().catch(() => null);
    return {
      ok: true,
      visibility: payload?.visibility === 'public' ? 'public' : 'private',
      availableUntil: payload?.availableUntil ?? null
    };
  } catch {
    return { ok: false };
  }
}
