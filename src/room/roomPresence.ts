/**
 * @file src/room/roomPresence.ts
 * @description Saying that somebody arrived or left — once, in one place, in sound and in words.
 *
 * Until this existed a peer who left simply VANISHED from the roster: no line in the waiting room,
 * no word during a session, just an avatar that stopped being there. That is the gap this closes,
 * and the sound is only half of it. Every cue here has a visible twin, so someone with sound off,
 * or who is deaf, misses nothing.
 *
 * ONE OWNER. The diff lives here and nowhere else. The waiting room could trivially compare peer
 * lists itself — it already re-renders on every store change — but then two places would decide
 * what counts as an arrival, and they would drift. Surfaces subscribe; they do not re-derive.
 *
 * WHAT IT SAYS, AND WHERE:
 *
 *   arrival        waiting room   a cue; the roster already shows the new avatar
 *                  session        a toast, and no sound — "is back" for someone who had left
 *   departure      waiting room   a cue, and a line under the roster
 *                  session        a toast, and no sound
 *   session begins on the boundary  a cue — the only one that is not about a person
 *
 * The silence during a session is deliberate, and it is the constraint this whole layer is built
 * around: interface sounds must never play over somebody's music. A departure mid-session is
 * already audible anyway — their part of the music stops.
 *
 * The start cue is the exception that proves it. It lands ON the boundary, before the first sound
 * of the collection, and it exists because the room previously never said out loud that it had
 * begun: you answer ready, the other person still reads as waiting, and then it simply starts.
 *
 * NEUTRAL WORDING. The relay sends one "peer left" with no reason, so we cannot honestly tell a
 * closed tab from a dropped connection. Saying "disconnected" would be a guess, and a wrong guess
 * is worse than saying less.
 */
import notifications from '../core/AppNotifications';
import { getT } from '../i18n/index';
import { roomStore, type RoomPeer, type RoomPhase } from './roomStore';
import { playRoomCue, refreshCuePreference, setRoomCuesArmed } from './roomCues';

/** clientId → display name, as of the last store change. */
let known = new Map<string, string>();
/**
 * Who has left THIS room and not yet come back — the difference between "is back" and "joined".
 *
 * Kept here rather than derived from the roster because the roster is exactly what no longer holds
 * them. Cleared per room alongside `known`, since a clientId means nothing across rooms.
 */
let departedHere = new Set<string>();
/**
 * False until the first snapshot has been taken.
 *
 * Walking into a room that already has three people in it is not three arrivals — it is one
 * arrival, ours. Without this the first store change would announce every peer already seated,
 * which is both wrong and, with a cue each, genuinely unpleasant.
 */
let seeded = false;
let waitingRoomOpen = false;
let unsubscribe: (() => unknown) | null = null;
/** The phase as of the last change, so `gathering -> playing` can be spotted exactly once. */
let lastPhase: RoomPhase | null = null;
/** The room we are describing. A different one is a different set of people. */
let lastRoomId: string | null = null;

/** Surfaces that want to say a departure in words. */
const departureListeners = new Set<(departure: { clientId: string; displayName: string }) => void>();
/** Surfaces that must forget what they were saying, because it was about another room. */
const resetListeners = new Set<() => void>();

/**
 * Be told when the room changed and anything already on screen about people is now stale.
 * @returns unsubscribe
 */
export function subscribeToRoomReset(listener: () => void): () => void {
  resetListeners.add(listener);
  return () => resetListeners.delete(listener);
}

/**
 * Subscribe to departures.
 *
 * The callback receives the clientId as well as the name, so a surface can tell that the person it
 * is still talking about has come back — a drop inside the relay's grace window reconnects under
 * the SAME clientId, and a line reading "Ana left" above a roster showing Ana is worse than no line.
 *
 * @returns unsubscribe
 */
export function subscribeToDepartures(listener: (departure: { clientId: string; displayName: string; }) => void): () => void {
  departureListeners.add(listener);
  return () => departureListeners.delete(listener);
}

/**
 * Whether we are still waiting, derived from the room itself.
 *
 * DERIVED, not told. The waiting room used to announce this on mount and unmount, and it was
 * wrong in the one case that mattered: that component does not unmount when the session starts,
 * it returns null. Its effect cleanup therefore never ran, the flag stayed true for the whole
 * session, and every mid-session departure took the waiting-room branch — a cue over somebody's
 * music, and no toast, which is precisely backwards.
 *
 * `gathering` IS the waiting room; there is no state where one is true and the other is not. Read
 * from the store, the two cannot drift, and no screen has to remember to say anything.
 */
function syncWaiting(phase: RoomPhase | null) {
  const waiting = phase === 'gathering';
  if (waiting === waitingRoomOpen) return;
  waitingRoomOpen = waiting;
  setRoomCuesArmed(waiting);
  // Ask again whether they still want sounds, at the moment the layer could start making them.
  if (waiting) void refreshCuePreference();
}

function nameOf(peer: RoomPeer | null | undefined) {
  const name = typeof peer?.displayName === 'string' ? peer.displayName.trim() : '';
  return name || getT()('room.presence.someone');
}

function handleChange() {
  /*
    A different room — or no room — is not a set of departures.

    Tearing a room down resets the store: `peers` empties and `phase` goes back to `idle`. Read as
    an ordinary change that is "everyone left at once", and it would announce a toast per person at
    the exact moment YOU are the one leaving. The same reset is what makes the NEXT room in this tab
    look like a crowd arriving all at once, which is what the seed guard exists to prevent.

    So a change of `roomId` re-seeds instead of announcing: take the new room as we find it, exactly
    as we did the first one, and say nothing about how it differs from a room we are no longer in.
  */
  const roomId = roomStore.state.roomId ?? null;
  if (roomId !== lastRoomId) {
    lastRoomId = roomId;
    known = new Map<string, string>();
    departedHere = new Set<string>();
    seeded = false;
    lastPhase = roomStore.state.phase;
    syncWaiting(lastPhase);
    for (const listener of resetListeners) {
      try {
        listener();
      } catch {
        // A surface that throws must not stop the others being told.
      }
    }
  }

  // The moment the waiting is over.
  //
  // `gathering -> playing` is the only transition that means "it has begun", and it is the one
  // thing the room previously never said out loud: you answer ready, the other person still reads
  // as waiting, and then the session simply starts. Announced from here rather than from the
  // waiting room because the waiting room is being torn down at exactly this instant.
  const phase = roomStore.state.phase;
  if (phase !== lastPhase) {
    if (lastPhase === 'gathering' && phase === 'playing') playRoomCue('session-starting');
    lastPhase = phase;
  }
  // AFTER the start cue, never before: this is what silences the layer, and the start cue is the
  // one sound that belongs to the instant it is silenced at.
  syncWaiting(phase);

  const peers = roomStore.state.peers ?? [];
  const next = new Map(peers.map((peer) => [peer.clientId, nameOf(peer)]));

  if (!seeded) {
    known = next;
    seeded = true;
    return;
  }

  // An arrival is a clientId we have not seen, never a changed name: a late account resolution
  // replaces a generated handle with the real one under a STABLE clientId, and announcing that as
  // someone walking in would be both wrong and, with a cue attached, startling. Reassigning
  // `known` at the end is what keeps a later departure announced under the name that was on screen.
  for (const clientId of next.keys()) {
    if (known.has(clientId)) continue;
    if (waitingRoomOpen) {
      playRoomCue('someone-joined');
      continue;
    }
    // Mid-session: words only, exactly as a departure is — same reason (no sound over anyone's
    // music) and same shape (a toast, no `kind`, so a stray swipe cannot mute every future one).
    //
    // The session used to say nothing at all here, and that made the departure toast a dead end:
    // you were told somebody dropped and then never told they came back, so the last thing the room
    // said about them stayed wrong for the rest of the session. A refresh is the ordinary way this
    // happens, and it is the case where saying nothing reads as "they are still gone".
    //
    // Return and arrival are told apart rather than sharing one line: a drop inside the relay's
    // grace window reconnects under the SAME clientId, so we genuinely know which this is, and
    // "is back" about a newcomer — or "joined" about someone who never left — is a small lie the
    // room does not need to tell.
    const name = next.get(clientId);
    const returning = departedHere.delete(clientId);
    notifications.showToast(
      getT()(returning ? 'room.presence.back' : 'room.presence.joined', { name }),
      'success',
      5000,
    );
  }

  for (const [clientId, name] of known) {
    if (next.has(clientId)) continue;
    for (const listener of departureListeners) {
      try {
        listener({ clientId, displayName: name });
      } catch {
        // A surface that throws must not stop the others from being told.
      }
    }
    if (waitingRoomOpen) {
      playRoomCue('someone-left');
    } else {
      // Mid-session: words only. A toast, never a modal — nothing may interrupt playing.
      // No `kind`. That argument is the teaching-toast mute channel: closing one deliberately
      // suppresses every future toast of that kind, forever, in every room. A departure is an
      // event, not a lesson — and mid-session it is the ONLY visible sign, since there is no cue
      // and no waiting-room line, so one stray swipe would silently void the promise that nobody
      // misses anything.
      notifications.showToast(getT()('room.presence.left', { name }), 'info', 5000);
    }
    // Remembered on BOTH branches, not just the toast one: someone can drop while the room is still
    // gathering and rejoin after it has begun, and that is still a return.
    departedHere.add(clientId);
  }

  known = next;
}

/** Start watching. Idempotent — a second call is a no-op rather than a second subscription. */
export function startRoomPresence() {
  if (unsubscribe) return;
  known = new Map();
  departedHere = new Set();
  seeded = false;
  lastRoomId = roomStore.state.roomId ?? null;
  lastPhase = roomStore.state.phase;
  syncWaiting(lastPhase);
  unsubscribe = roomStore.subscribe(handleChange);
}

/** Stop watching and forget everyone. */
export function stopRoomPresence() {
  unsubscribe?.();
  unsubscribe = null;
  known = new Map();
  departedHere = new Set();
  seeded = false;
  lastPhase = null;
  lastRoomId = null;
  waitingRoomOpen = false;
  setRoomCuesArmed(false);
}
