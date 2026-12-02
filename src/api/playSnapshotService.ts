/**
 * @file src/api/playSnapshotService.ts
 * @description A person's own snapshots of how they play an Orbiter, kept by slot on the platform.
 *
 * Built like the other per-person configurations (`collectionArrangementService.js`): every read
 * goes through `configurationMirror.readThrough`, so it answers with an outcome, is mirrored on this
 * browser and is served from the mirror while the platform cannot be reached; every accepted save
 * is mirrored too, so the slot just saved is there offline. Each operation is FOR the person it was
 * started for: a save made for somebody who has since left is never sent with whoever is here now.
 *
 * This module is the ONLY one allowed to name this endpoint — see
 * `tests/config/configurationEndpointOwnership.test.js`.
 */
import { resolveViewerAuth } from '../auth/viewerAuth';
import { fetchJsonFromApi } from './httpClient';
import { ensureLoginPrompt } from '../ui/loginPrompt';
import {
  CONFIGURATION_KINDS,
  READ_OUTCOME,
  beginConfigurationOperation,
  forgetResolvedConfiguration,
  isConfigurationEpochCurrent,
  mirrorAccepted,
  peekResolvedConfiguration,
  readThrough,
} from '../config/configurationMirror';
import { normalizeSnapshot, type PlaySnapshot } from '../input/playSnapshot';

const ENDPOINT = '/me/users/configurations/play-snapshots';
const KIND = CONFIGURATION_KINDS.PLAY_SNAPSHOTS;
/** An Orbiter the platform holds: a draft or a demo Orbiter has no row to keep snapshots under. */
const STORED_ID = /^[a-f0-9]{24}$/i;

export const isStoredOrbiterId = (orbiterId: string | null | undefined): orbiterId is string =>
  typeof orbiterId === 'string' && STORED_ID.test(orbiterId);

/** A slot as the platform keeps it: the snapshot, and the name the player gave it (null for none). */
export interface StoredSnapshot { slot: number; snapshot: PlaySnapshot; name: string | null }

/** What a read found: `authoritative` when the platform itself answered; `snapshots` null when there is nothing to show. */
export interface SnapshotsRead { authoritative: boolean; snapshots: StoredSnapshot[] | null }

/**
 * How a save ended: kept; refused because nobody was signed in (no sign-in was sent); refused
 * because the sign-in sent had run out; refused for good (the Orbiter is gone, or the save is not
 * one the platform takes); not reached; or given up because the person it was for left before it
 * was sent.
 */
export type SaveOutcome = 'saved' | 'unauthorized' | 'expired' | 'refused' | 'unavailable' | 'aborted';

/** Accepted saves by Orbiter, so a read that answered before one of them is not kept as the platform's word. */
const acceptedSaves = new Map<string, number>();

const urlFor = (orbiterId: string, slot?: number) =>
  `${ENDPOINT}/${encodeURIComponent(orbiterId)}${slot === undefined ? '' : `/${slot}`}`;

/** The longest name the platform keeps. */
export const MAX_SNAPSHOT_NAME_LENGTH = 60;

const rowOf = (row: unknown): StoredSnapshot | null => {
  const { slot, snapshot, name } = (row ?? {}) as { slot?: unknown; snapshot?: unknown; name?: unknown };
  const kept = normalizeSnapshot(snapshot);
  if (!kept || !Number.isInteger(slot)) return null;
  return { slot: slot as number, snapshot: kept, name: typeof name === 'string' && name.trim() ? name : null };
};
const rowsOf = (rows: unknown): StoredSnapshot[] =>
  Array.isArray(rows) ? rows.flatMap((row) => rowOf(row) ?? []) : [];

/** One GET in the terms `configurationMirror` reasons about. */
async function readResponse(response: Response): Promise<{ outcome: string; value: StoredSnapshot[] | null }> {
  // 404 is the Orbiter, not the snapshots: deleted, or no longer visible to this person. Snapshots
  // of an Orbiter they cannot open are not worth keeping on disk.
  if (response.status === 204 || response.status === 404) return { outcome: READ_OUTCOME.ABSENT, value: null };
  if (response.status === 401 || response.status === 403) {
    return { outcome: READ_OUTCOME.UNAUTHORIZED, value: null };
  }
  if (!response.ok) return { outcome: READ_OUTCOME.UNAVAILABLE, value: null };
  const body = await response.json().catch(() => undefined) as { snapshots?: unknown } | null | undefined;
  if (!body || !Array.isArray(body.snapshots)) return { outcome: READ_OUTCOME.INVALID_RESPONSE, value: null };
  // An empty list is the platform saying this person keeps nothing of the Orbiter: a real answer.
  return { outcome: READ_OUTCOME.NETWORK, value: rowsOf(body.snapshots) };
}

/** The snapshots this person keeps of an Orbiter. Never throws. */
export async function readPlaySnapshots(orbiterId: string): Promise<SnapshotsRead> {
  const savesBefore = acceptedSaves.get(orbiterId) ?? 0;
  const answer = await readThrough({
    kind: KIND,
    resourceKey: orbiterId,
    read: async () => {
      try {
        const { authToken } = await resolveViewerAuth();
        return await readResponse(await fetchJsonFromApi(urlFor(orbiterId), { method: 'GET', authToken }));
      } catch {
        return { outcome: READ_OUTCOME.UNAVAILABLE, value: null };
      }
    },
  });
  // A save was accepted while this read was out: the answer may be from before it. The slots that
  // asked keep their own saves over it; nobody later may be handed it from the page memo.
  if ((acceptedSaves.get(orbiterId) ?? 0) !== savesBefore) forgetResolvedConfiguration(KIND, orbiterId);
  const authoritative = answer.outcome === READ_OUTCOME.NETWORK || answer.outcome === READ_OUTCOME.ABSENT;
  // The mirror is served while the platform cannot be reached; it holds what the platform last said.
  const snapshots = answer.value == null ? (authoritative ? [] : null) : rowsOf(answer.value);
  return { authoritative, snapshots };
}

/**
 * Keep a snapshot in a slot of this person's, over what it held — for the person whose `epoch`
 * (`configurationMirror.configurationEpoch()`) the save was made under, and nobody else. With a
 * `name` (null clears it) the slot is called that from now on; left out, it keeps the one it had.
 */
export async function savePlaySnapshot(
  orbiterId: string, slot: number, snapshot: PlaySnapshot, epoch: number, name?: string | null,
): Promise<SaveOutcome> {
  // Settled before anything is issued: the bearer resolved below must be the saver's.
  const identity = await beginConfigurationOperation();
  if (identity.epoch !== epoch) return 'aborted';
  let response: Response;
  let signedIn = false;
  try {
    const { authToken } = await resolveViewerAuth();
    signedIn = Boolean(authToken);
    const payload = name === undefined ? { snapshot } : { snapshot, name };
    response = await fetchJsonFromApi(urlFor(orbiterId, slot), { method: 'PUT', authToken, body: payload });
  } catch {
    return 'unavailable';
  }
  // 401 is nobody signed in (or a sign-in that has run out). A 403 is somebody signed in whom the
  // platform will not let keep it (an account not active, a room that does not hold this Orbiter):
  // refused, and no prompt to sign in to somebody who is.
  if (response.status === 401) {
    // Nobody was signed in to take it. Said even when somebody has signed in since: that is who it
    // goes to next. Asked for only while it is still the person who saved.
    if (isConfigurationEpochCurrent(epoch)) {
      // A save nobody is signed in for is kept for the session: say so where the other saves do.
      ensureLoginPrompt();
    }
    return signedIn ? 'expired' : 'unauthorized';
  }
  if (!isConfigurationEpochCurrent(epoch)) return 'aborted';
  // A timeout or too many requests at once: the platform would take it a moment later.
  if (response.status === 408 || response.status === 429) return 'unavailable';
  if (response.status >= 400 && response.status < 500) return 'refused';
  if (!response.ok) return 'unavailable';
  acceptedSaves.set(orbiterId, (acceptedSaves.get(orbiterId) ?? 0) + 1);

  // The mirror holds the whole of this Orbiter's slots, as a read finds them, and is built only on
  // what this page has read from the platform: a save made before any read would otherwise file the
  // one slot it saved as everything the platform holds. The next read mirrors the whole.
  const held = peekResolvedConfiguration(KIND, orbiterId);
  if (!held) return 'saved';
  const body = await response.json().catch(() => null) as { snapshot?: unknown } | null;
  const heldRows = rowsOf(held.value);
  // A store that said nothing of the name kept the platform's: so does the mirror.
  const keptName = name === undefined ? heldRows.find((row) => row.slot === slot)?.name ?? null : name;
  const stored = rowOf(body?.snapshot) ?? { slot, snapshot, name: keptName };
  await mirrorAccepted({
    kind: KIND,
    resourceKey: orbiterId,
    value: [...heldRows.filter((row) => row.slot !== slot), stored].sort((a, b) => a.slot - b.slot),
    identity,
  }).catch(() => false);
  return 'saved';
}
