/**
 * @file src/room/roomCues.ts
 * @description Interface sound effects for the room — a wayfinding layer, not decoration.
 *
 * The twin of `src/lib/cues.ts` in plantasia.space-root. The two are deliberately separate copies:
 * the SOUNDS are one set because there is one copy of each file on the CDN, and this file is only
 * "fetch a buffer, play it" — small enough that packaging it would cost more than it saved. What
 * must never diverge is the audio, and the audio is not here.
 *
 * The palette: rising means arrival, falling means departure, and `match-found` (the website's) and
 * `someone-left` (ours) are literally the same two notes in opposite directions. Nothing to learn.
 *
 * GROUPS. Every cue belongs to a named group, and the group is a real path segment on the CDN
 * (`/cues/<group>/<id>.mp3`), not a label. Today one switch governs the whole layer; the grouping
 * exists so that "let me keep the room cues but silence matchmaking" is later a settings change and
 * a new branch in `groupEnabled()`, rather than a re-layout of the files and both players. It costs
 * nothing now and is the difference between preparing for that and rebuilding for it.
 *
 * TWO RULES THIS FILE EXISTS TO KEEP.
 *
 * 1. NEVER OVER THE SESSION. Once the collection is playing, this layer is silent — cues belong to
 *    waiting and arriving. Enforced at the call site by `setRoomCuesArmed(false)`, not here, because
 *    "is the session playing" is not a question this file should be asking.
 *
 * 2. AUDIO STARTS LOCKED HERE. Orbiters is a different origin from the website, arrived at without a
 *    click, so the browser carries no user activation across and refuses audio until the person
 *    presses something. `primeRoomCues()` is therefore called from the waiting room's first press,
 *    not on mount. Anything fired before that is silently dropped — designed for, not assumed away.
 */
import { fetchUserSettings } from '../api/settingsApi';
import { getHerbariumBase } from '../utils/cdnAssets';

/**
 * The cues this app owns, by group.
 *
 * `matchmaking` (search-started, match-found) is the website's and is never played from here —
 * searching happens there. Listed nowhere in this file for that reason; the shape below is only
 * what the room can make a sound about.
 */
export const ROOM_CUE_GROUP = 'room';

const ROOM_CUES = Object.freeze({
  'someone-joined': ROOM_CUE_GROUP,
  'session-starting': ROOM_CUE_GROUP,
  'someone-left': ROOM_CUE_GROUP,
});

/**
 * The one cue that is allowed to sound while the layer is not armed.
 *
 * It marks the instant the session begins, which is precisely when the waiting room goes away and
 * everything else falls silent — so requiring it to be armed would mean it could only ever fire in
 * a race with its own disarming.
 *
 * This does not weaken the rule. "Never over the session" is about not laying interface sounds on
 * top of music that is already playing; this lands on the boundary, before the first sound of the
 * collection, and it is the only moment that tells you the waiting is over. Without it you answer
 * ready, the other person still reads as waiting, and then it simply starts with nothing saying so.
 */
const IGNORES_ARMED = 'session-starting';

/** A cue the room plays. */
export type RoomCueId = keyof typeof ROOM_CUES;

/**
 * Where a cue lives.
 *
 * Deliberately NOT under a version folder: a redesigned sound replaces the object at the same key
 * and is live as its cache entry expires — no deploy, no code change, which was the whole reason
 * for choosing files over synthesis. That only holds if the objects are uploaded with a short
 * `Cache-Control` max-age.
 *
 * Built from the base directly, NOT through `resolveHerbariumAsset` — that helper puts everything
 * under `assets/`, which is right for the artwork it was written for and wrong here. Routed
 * through it, every cue asked for `/assets/cues/…`, got a 403, and the layer went silent with no
 * error anywhere to find it by, because a cue that cannot load is supposed to cost nothing. The
 * website builds the same URL from its own base, and the two must agree on one location.
 */
export function cueUrl(id: string) {
  const group = ROOM_CUES[id as RoomCueId];
  const base = getHerbariumBase();
  return group && base ? `${String(base).replace(/\/$/, '')}/cues/${group}/${id}.mp3` : '';
}

/**
 * The audio context, captured while priming.
 *
 * The audio modules are loaded LAZILY, inside `primeRoomCues`, and never imported at module scope:
 * importing the boot module builds the context, and this module is reachable from the room client's
 * boot, including tests that have no audio in them at all.
 *
 * Holding the context here rather than looking it up at play time is what lets `playRoomCue` stay
 * synchronous. It is the app's one context, the way
 * the metronome next door takes it: playing to `ctx.destination` puts a cue on the SPEAKERS and
 * outside the capture chain, so a cue can never be baked into a recording of someone's session.
 */
let audioContext: BaseAudioContext | null = null;

const decoded = new Map<string, AudioBuffer>();
let priming: Promise<void> | null = null;
let armed = false;
/** Null until the account read lands. Treated as "allowed" — see `groupEnabled()`. */
let layerEnabled: boolean | null = null;

/**
 * Whether one group may sound right now.
 *
 * Today every group answers to the single layer switch, and the `group` argument is unused on
 * purpose — this is the one seam a per-group preference would be added at, and having the callers
 * already pass their group is what makes that a one-function change.
 *
 * Unknown counts as ALLOWED, and that is the point: a guest has no account to read, and a signed-in
 * person's settings call may not have landed yet. Defaulting the other way would make the layer
 * silent for exactly the people who never chose silence.
 *
 */
function groupEnabled(_group: string) {
  return layerEnabled !== false;
}

/**
 * Arm or silence the layer.
 *
 * Armed while the room is still gathering; disarmed the moment the session starts. This is rule 1,
 * and it is a switch rather than a query so the answer cannot drift: one place derives it from the
 * room, and it says so.
 */
export function setRoomCuesArmed(value: boolean) {
  armed = value === true;
}

/**
 * Re-read whether the person wants interface sounds.
 *
 * Deliberately re-readable rather than fetched once at prime time. The website's half of this
 * layer reads the preference at PLAY time, so a value snapshotted here would let the two disagree:
 * turn the sounds off in settings in another tab and orbiters would go on chiming for the rest of
 * the room, having never asked again. Called on arming and when the tab is brought back to the
 * front, which are the two moments the answer can have changed without us — so those ask the
 * server. Priming only needs AN answer, and takes the page's if it has one.
 */
export async function refreshCuePreference({ fresh = true }: { fresh?: boolean; } = {}) {
  try {
    const settings = await fetchUserSettings({ fresh });
    const value = (settings as { usage?: { interfaceSoundsEnabled?: unknown } } | null)?.usage?.interfaceSoundsEnabled;
    layerEnabled = typeof value === 'boolean' ? value : null;
  } catch {
    // Keep whatever we had. A failed read is not a mute — see `groupEnabled`.
  }
}

let watchingVisibility = false;

/** Ask again when the tab comes back, in case the answer changed in another one. */
function watchVisibility() {
  if (watchingVisibility || typeof document === 'undefined') return;
  watchingVisibility = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshCuePreference();
  });
}

/**
 * Unlock audio, learn whether the person wants cues, and fetch this app's files.
 *
 * MUST be called from inside a user gesture. Preloading matters as much as unlocking: a file
 * fetched at the moment someone leaves arrives after the moment it was for, and these are a few
 * tens of kilobytes together.
 *
 * Every failure is swallowed. A cue that cannot load must cost nothing — each one has a visible
 * twin that carries the meaning on its own, which is also why someone with sound off, or who is
 * deaf, misses nothing.
 */
export function primeRoomCues() {
  if (priming) return priming;
  priming = (async () => {
    // Not awaited against the fetches: a slow settings call must not delay the sounds, and until
    // it lands `groupEnabled()` answers "allowed", which is the correct default.
    void refreshCuePreference({ fresh: false });
    watchVisibility();

    let ctx: BaseAudioContext | null = null;
    try {
      // One import, then the resume: the gesture must not be two awaits away (iOS).
      const { AUDIO_PORT } = await import('../audio/nativeAudio');
      ctx = AUDIO_PORT.context;
      await AUDIO_PORT.start();
    } catch {
      // Not a gesture after all, or the context refused.
    }
    if (!ctx || ctx.state !== 'running') {
      // Audio is still locked. NOTHING has been fetched at this point — decoding needs a context,
      // so there is no warm cache to leave behind, and the next attempt starts from scratch. Drop
      // the memo so a later press can be that attempt; keeping it would let one early failure
      // silence the room for the rest of the page's life.
      priming = null;
      return;
    }

    await Promise.all(
      Object.keys(ROOM_CUES).map(async (id) => {
        const url = cueUrl(id);
        if (!url) return;
        try {
          const response = await fetch(url);
          if (!response.ok) return;
          decoded.set(id, await ctx!.decodeAudioData(await response.arrayBuffer()));
        } catch {
          // Offline, blocked, or a 403 because the object was only ever uploaded to one bucket.
        }
      })
    );
    // Nothing came back — a dead CDN, or offline at exactly this moment. Same reasoning as the
    // locked-audio case: let a later press try again rather than deciding once, forever.
    audioContext = ctx;
    if (decoded.size === 0) priming = null;
  })();
  return priming;
}

/**
 * Play one room cue, if the layer is armed, unlocked, loaded and not muted.
 * @returns whether anything will actually sound
 */
export function playRoomCue(id: RoomCueId): boolean {
  const group = ROOM_CUES[id];
  if (!group || !groupEnabled(group)) return false;
  if (!armed && id !== IGNORES_ARMED) return false;
  const ctx = audioContext;
  const buffer = decoded.get(id);
  if (!ctx || !buffer || ctx.state !== 'running') return false;
  try {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
    return true;
  } catch {
    return false;
  }
}
