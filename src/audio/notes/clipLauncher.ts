/**
 * Makes a dimension's waiting clip launch, for any kind of clip. A tap only names the clip and its beat
 * in the set (`next`, `at`: `pickClip`); this hears it, wherever it came from, and does the rest, as the
 * Step Sequencer's pattern launcher does:
 *
 * 1. it has the clip's player get the clip ready, then swap it in on that beat, on the sample (at once
 *    when stopped, or when the beat is already behind, as for a peer that hears the launch late);
 * 2. once the player says it is in force, it writes the set with that clip playing and nothing waiting.
 *    That write is no undo step of its own and never travels to a room: every peer makes it itself.
 *
 * A launch taken back, or another one named, takes the swap back first. Pure of React and of the
 * engine: the host says where the sets are, which player plays them, and how to write.
 */
import { clipAt, madeLaunch, queuedClip, withLaunch, withoutLaunch } from '../../rack/clipSet';
import type { ClipSet } from '../../rack/types';
import { launchPlan, type LaunchClock } from '../modules/midi-effects/stepSequencer/v1/launch';

/**
 * What the launcher sees of a kind of clip's player: notes compile at once; audio will fetch and decode.
 * `owner`: whose clip it is (a dimension for note clips).
 */
export interface ClipPlayerPort<C> {
  /** Get a clip ready before its beat. A promise: the swap is asked for once it settles. */
  prepare?(owner: string, clip: C): Promise<void> | void;
  /**
   * `clip` in force from beat `atBeat` on (null: a stop); `done` once it is, with the beat it plays from
   * when that is another (made on a transport loop's wrap), false when let go unmade (the player
   * rebuilt). False: nothing plays there.
   */
  swap(owner: string, clip: C | null, atBeat: number, done: (inForce?: boolean, fromBeat?: number) => void): boolean;
  /** The swap waiting, taken back. */
  cancel(owner: string): void;
}

export interface ClipLauncherHost<C> {
  /** Every owner's set now. */
  sets(): Readonly<Record<string, ClipSet<C>>>;
  player: ClipPlayerPort<C>;
  /** The set with the launch made, into where it lives (the rack it saves, or the running voice). */
  write(owner: string, set: ClipSet<C>): void;
}

export interface ClipLauncher {
  /** The sets changed: hear what waits now. */
  sync(): void;
  dispose(): void;
}

interface Waiting<C> {
  next: number | null;
  at: number;
  clip: C | null;
  /** In force and written: only the set's own word that nothing waits is left to hear. */
  made?: boolean;
}

export function createClipLauncher<C extends { start?: number; loopStart: number }>(host: ClipLauncherHost<C>): ClipLauncher {
  const waiting = new Map<string, Waiting<C>>();
  let disposed = false;

  /**
   * The clip is in force: the set says so. The entry stays, marked made, until the set itself says
   * nothing waits (a host may write it later), and none of what it hears meanwhile is a launch to make again.
   */
  const commit = (owner: string, entry: Waiting<C>, fromBeat?: number): void => {
    if (entry.made) return;
    const set = host.sets()[owner];
    if (waiting.get(owner) !== entry) {
      // Made after a newer launch took its place (the player's answer was on its way): it plays now,
      // and the newer one still waits.
      entry.made = true;
      const queued = set ? queuedClip(set) : null;
      if (!set || !queued) return;
      host.write(owner, { ...madeLaunch({ ...set, next: entry.next, at: entry.at }, fromBeat), next: queued.next, at: queued.at });
      return;
    }
    const still = set ? queuedClip(set) : null;
    if (!set || !still || still.next !== entry.next || still.at !== entry.at) {
      waiting.delete(owner);
      return;
    }
    entry.made = true;
    host.write(owner, madeLaunch(set, fromBeat));
  };

  /** The player let it go unmade (it was rebuilt): the launch still waits, so it is asked for again. */
  const dropped = (owner: string, entry: Waiting<C>): void => {
    if (waiting.get(owner) !== entry || entry.made) return;
    waiting.delete(owner);
    setTimeout(() => { if (!disposed) sync(); }, 0);
  };

  /** Its clip could not be readied (a file that will not load): the launch is taken back, not asked for again. */
  const failed = (owner: string, entry: Waiting<C>): void => {
    if (waiting.get(owner) !== entry || entry.made) return;
    waiting.delete(owner);
    const set = host.sets()[owner];
    const still = set ? queuedClip(set) : null;
    if (set && still && still.next === entry.next && still.at === entry.at) host.write(owner, withoutLaunch(set));
  };

  const launch = (owner: string, entry: Waiting<C>): void => {
    const done = (inForce = true, fromBeat?: number) => (inForce ? commit(owner, entry, fromBeat) : dropped(owner, entry));
    const swap = () => {
      if (disposed || waiting.get(owner) !== entry) return;
      // Nothing plays there: nothing to wait for.
      if (!host.player.swap(owner, entry.clip, entry.at, done)) done();
    };
    const ready = entry.clip && host.player.prepare ? host.player.prepare(owner, entry.clip) : undefined;
    if (ready) ready.then(swap, () => failed(owner, entry));
    else swap();
  };

  function sync(): void {
    const sets = host.sets();
    for (const [owner, set] of Object.entries(sets)) {
      const next = queuedClip(set);
      const was = waiting.get(owner);
      if (!next) {
        if (was) {
          waiting.delete(owner);
          if (!was.made) host.player.cancel(owner);
        }
        continue;
      }
      const clip = clipAt(set, next.next);
      // The same launch, its clip unchanged: nothing new. (An edit of the waiting clip is launched again.)
      if (was && was.next === next.next && was.at === next.at && (was.made || was.clip === clip)) continue;
      const entry: Waiting<C> = { next: next.next, at: next.at, clip };
      waiting.set(owner, entry);
      launch(owner, entry);
    }
    // An owner gone with its launch waiting: nothing is left to make it on.
    for (const owner of [...waiting.keys()]) if (!(owner in sets)) waiting.delete(owner);
  }

  return {
    sync,
    dispose() {
      disposed = true;
      waiting.clear();
    },
  };
}

/**
 * A tap on a place (null: the stop pad): the set with the launch it names. It waits for the launch
 * grid's next boundary (Shift flips the grid, as on the Step Sequencer's pads); with none, or stopped,
 * its beat is now. A tap on the clip already waiting takes it back; a stop with nothing playing or
 * waiting changes nothing.
 */
export function pickClip<C>(set: ClipSet<C>, place: number | null, clock: LaunchClock | null | undefined, shift = false): ClipSet<C> {
  const queued = queuedClip(set);
  if (queued && queued.next === place) return withoutLaunch(set);
  if (place === null && set.playing === null && !queued) return set;
  if (place !== null && !clipAt(set, place)) return set;
  const plan = launchPlan(clock, shift);
  return withLaunch(set, place, plan.at ?? Math.max(0, clock?.beats ?? 0));
}
