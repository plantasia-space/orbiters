/**
 * @file src/input/snapshotSlots.ts
 * @description The slots a player keeps snapshots in, and the glide time a recall from them
 * travels over.
 *
 * The slots are the player's snapshots OF AN ORBITER: every voice playing that Orbiter shows the
 * same ones, and they are the signed-in person's — a change of person is another set of slots. A
 * voice's view follows the Orbiter it has loaded; it is read from the platform the first time the
 * player asks for it (and again on each load after that), and each save is written there in the
 * order the saves were made. Without a stored Orbiter the slots are the session's and work the same.
 *
 * A save the platform did not reach stays in its slot and is sent again the next time the slots
 * are asked for. One refused because nobody was signed in is sent for whoever signs in next: it was
 * never on anybody's account, and the person signing in is the one the login prompt just asked.
 * One the platform refuses for good (the Orbiter gone) stays the session's.
 */
import { MAX_GLIDE_MS, SNAPSHOT_SLOT_COUNT, type PlaySnapshot } from './playSnapshot';
import {
  MAX_SNAPSHOT_NAME_LENGTH,
  isStoredOrbiterId,
  readPlaySnapshots,
  savePlaySnapshot,
  type SaveOutcome,
  type SnapshotsRead,
  type StoredSnapshot,
} from '../api/playSnapshotService';
import { configurationEpoch, onConfigurationIdentityChange } from '../config/configurationMirror';
import { getCurrentAuthToken } from '../auth/viewerAuth';

const MAX_GLIDE_SEC = MAX_GLIDE_MS / 1000;

/** What a slot holds: a snapshot, and the name the player gave it (null for none). */
export interface SnapshotSlot { readonly snapshot: PlaySnapshot; readonly name: string | null }

/** A voice's view of the slots of the Orbiter it plays. */
export interface SnapshotSlots {
  /** Every slot, empty ones as null. A new array whenever one changes. */
  list(): ReadonlyArray<SnapshotSlot | null>;
  /** Keep a snapshot in a slot, here and on the platform. The slot keeps its name. */
  set(slot: number, snapshot: PlaySnapshot): void;
  /** Call a slot that holds a snapshot by a name (blank for none), here and on the platform. */
  rename(slot: number, name: string): void;
  /** The player wants the slots: read what the platform holds (once) and send what it has not taken. Resolves when the read has settled. */
  load(): Promise<void>;
  glideSec(): number;
  setGlideSec(seconds: number): void;
  /** The voice has loaded an Orbiter (null for one the platform does not hold): the slots are its. */
  follow(orbiterId: string | null): void;
  subscribe(listener: () => void): () => void;
  /** The voice is gone. */
  close(): void;
}

/** Where slots are kept beyond the session, for the person of an identity epoch. */
export interface SnapshotStorage {
  read(orbiterId: string): Promise<SnapshotsRead>;
  /** `name` left out keeps the slot's name on the platform; null clears it. */
  save(orbiterId: string, slot: number, snapshot: PlaySnapshot, epoch: number, name?: string | null): Promise<SaveOutcome>;
  /** Which sign-in a request would carry now (a token), so a save refused for want of one is asked again only once it changed. */
  authKey?(): Promise<string | null>;
}

const PLATFORM: SnapshotStorage = {
  read: readPlaySnapshots,
  save: savePlaySnapshot,
  authKey: async () => ((await getCurrentAuthToken().catch(() => null)) as string | null) ?? null,
};
type Slots = ReadonlyArray<SnapshotSlot | null>;
const empty = (): Slots => Array.from({ length: SNAPSHOT_SLOT_COUNT }, () => null);
const inRange = (slot: number): boolean => Number.isInteger(slot) && slot >= 0 && slot < SNAPSHOT_SLOT_COUNT;
const withSlot = (slots: Slots, slot: number, entry: SnapshotSlot | null) => slots.map((kept, i) => (i === slot ? entry : kept));
/** A name as the platform keeps it: trimmed, cut between characters to its length (UTF-16 units, as it counts), null when blank. */
function nameOf(name: string): string | null {
  let kept = '';
  for (const character of name.trim()) {
    if (kept.length + character.length > MAX_SNAPSHOT_NAME_LENGTH) break;
    kept += character;
  }
  return kept.trim() || null;
}

/** Why a slot's last save did not land. */
type Miss = { why: 'unavailable' } | { why: 'unauthorized' | 'expired'; authKey: Promise<string | null> };

/** One person's slots of one Orbiter (or a voice's own, for the session), shared by every view of it. */
interface Shelf {
  /** Null for a voice's own session slots, which go nowhere. */
  readonly orbiterId: string | null;
  /** Whose: the identity epoch the shelf was opened under. */
  readonly epoch: number;
  slots: Slots;
  /** Whether the platform has said what it holds: idle until asked, and again after a read it did not answer. */
  read: 'idle' | 'reading' | 'done';
  /** The read under way, or the last one, settled. */
  reading: Promise<void>;
  /** Slots saved here since the shelf opened: the platform's answer to a read never replaces their snapshot. */
  saved: Set<number>;
  /** Slots named here since the shelf opened: the platform's answer never replaces their name, and only theirs is sent. */
  named: Set<number>;
  /** Slots whose last save did not reach the platform, or waits for somebody to sign in (and with which sign-in it was refused). */
  unsent: Map<number, Miss>;
  /** The saves on their way, one after the other, and how many. */
  sending: Promise<void>;
  pending: number;
  watchers: Set<() => void>;
}

const newShelf = (orbiterId: string | null, epoch: number): Shelf => ({
  orbiterId, epoch, slots: empty(), read: 'idle', reading: Promise.resolve(), saved: new Set(), named: new Set(), unsent: new Map(), sending: Promise.resolve(), pending: 0, watchers: new Set(),
});

/** The slots of every Orbiter this page plays, over one storage. */
export function createSnapshotShelves(storage: SnapshotStorage = PLATFORM) {
  const shelves = new Map<string, Shelf>();
  /** Each open view's way back to its Orbiter, for when the person changes. */
  const views = new Set<() => void>();
  // How long a recall glides is the player's, whichever Orbiter they play.
  let glide = 0;
  const glideWatchers = new Set<() => void>();

  const keyOf = (epoch: number, orbiterId: string) => `${epoch}:${orbiterId}`;
  const changed = (shelf: Shelf) => shelf.watchers.forEach((watcher) => watcher());
  const shelfAt = (epoch: number, orbiterId: string): Shelf => {
    const key = keyOf(epoch, orbiterId);
    let shelf = shelves.get(key);
    if (!shelf) shelves.set(key, (shelf = newShelf(orbiterId, epoch)));
    return shelf;
  };
  /** Forget a shelf nobody shows and nothing is left to do for: a later view reads it again (the read is memoized). */
  const prune = (shelf: Shelf) => {
    if (shelf.orbiterId === null || shelf.watchers.size || shelf.pending) return;
    if (shelf.unsent.size && shelf.epoch === configurationEpoch()) return;
    const key = keyOf(shelf.epoch, shelf.orbiterId);
    if (shelves.get(key) === shelf) shelves.delete(key);
  };

  /** Send what a slot holds; with its name when `naming` (a store leaves the platform's name as it is). */
  const send = (shelf: Shelf, slot: number, entry: SnapshotSlot, naming: boolean) => {
    const orbiterId = shelf.orbiterId;
    if (orbiterId === null) return;
    shelf.pending += 1;
    shelf.sending = shelf.sending
      .then(() => storage.save(orbiterId, slot, entry.snapshot, shelf.epoch, naming ? entry.name : undefined).catch((): SaveOutcome => 'unavailable'))
      .then((outcome) => {
        // A later save of the slot is behind this one and will say how it ended.
        if (shelf.slots[slot] !== entry) return;
        if (outcome === 'unavailable') shelf.unsent.set(slot, { why: outcome });
        else if (outcome === 'unauthorized' || outcome === 'expired') {
          shelf.unsent.set(slot, { why: outcome, authKey: storage.authKey?.() ?? Promise.resolve(null) });
        }
        else shelf.unsent.delete(slot);
        // Refused for want of a sign-in, and somebody has signed in while it was on its way.
        if (outcome === 'unauthorized' && shelf.epoch !== configurationEpoch()) carry(shelf);
      })
      .finally(() => {
        shelf.pending -= 1;
        prune(shelf);
      });
  };

  /**
   * Send again what did not reach the platform, unless saves are still on their way (they say how
   * they end). What waits for a sign-in only once the sign-in has changed: with the same one it
   * would only be refused again.
   */
  const resend = (shelf: Shelf) => {
    if (shelf.pending) return;
    for (const [slot, miss] of shelf.unsent) {
      const entry = shelf.slots[slot];
      if (!entry) continue;
      // The name only when it was given here: one never read would clear the platform's.
      const naming = shelf.named.has(slot);
      if (miss.why === 'unavailable') {
        send(shelf, slot, entry, naming);
        continue;
      }
      if (!storage.authKey) continue;
      void Promise.all([miss.authKey, storage.authKey()]).then(([refusedWith, now]) => {
        if (now === refusedWith || shelf.unsent.get(slot) !== miss || shelf.slots[slot] !== entry) return;
        send(shelf, slot, entry, naming);
      }).catch(() => {});
    }
  };

  /**
   * What nobody was signed in to save on an earlier person's shelf, sent for the person here now.
   * Only what was refused with no sign-in at all: a save refused because a sign-in had run out was
   * somebody's, and never goes to whoever comes next.
   */
  function carry(shelf: Shelf) {
    const orbiterId = shelf.orbiterId;
    if (orbiterId === null) return;
    const refused = [...shelf.unsent].filter(([, miss]) => miss.why === 'unauthorized').map(([slot]) => slot);
    shelf.unsent.clear();
    if (!refused.length) return;
    const next = shelfAt(configurationEpoch(), orbiterId);
    for (const slot of refused) {
      const entry = shelf.slots[slot];
      if (!entry) continue;
      next.slots = withSlot(next.slots, slot, entry);
      next.saved.add(slot);
      if (shelf.named.has(slot)) next.named.add(slot);
      send(next, slot, entry, shelf.named.has(slot));
    }
    changed(next);
  }

  const read = (shelf: Shelf) => {
    const orbiterId = shelf.orbiterId;
    if (orbiterId === null || shelf.read !== 'idle') return;
    shelf.read = 'reading';
    shelf.reading = storage.read(orbiterId).catch((): SnapshotsRead => ({ authoritative: false, snapshots: null })).then(({ authoritative, snapshots }) => {
      shelf.read = authoritative ? 'done' : 'idle';
      // A slot saved here keeps its snapshot, and takes the platform's name unless it was named here too.
      const bySlot = new Map((snapshots ?? []).filter(({ slot }) => inRange(slot)).map((row): [number, StoredSnapshot] => [row.slot, row]));
      if (bySlot.size) {
        shelf.slots = shelf.slots.map((kept, i) => {
          const row = bySlot.get(i);
          if (!row) return kept;
          if (!shelf.saved.has(i)) return { snapshot: row.snapshot, name: row.name };
          if (!kept || shelf.named.has(i) || kept.name === row.name) return kept;
          return { snapshot: kept.snapshot, name: row.name };
        });
        changed(shelf);
      }
      if (authoritative) resend(shelf);
    });
  };

  // A change of person is another set of slots. What nobody was signed in to save goes with the
  // person who signs in; then every view moves to its Orbiter's slots of the person here now.
  onConfigurationIdentityChange(() => {
    const epoch = configurationEpoch();
    for (const shelf of [...shelves.values()]) if (shelf.epoch !== epoch) carry(shelf);
    views.forEach((refollow) => refollow());
    for (const shelf of [...shelves.values()]) prune(shelf);
  });

  /** A voice's view. */
  function open(): SnapshotSlots {
    let orbiterId: string | null = null;
    /** Whether the player has asked for the slots: until then nothing is read for this voice. */
    let wanted = false;
    // A voice playing no stored Orbiter keeps slots of its own, for the session.
    const own = newShelf(null, -1);
    let shelf = own;
    const listeners = new Set<() => void>();
    const notify = () => listeners.forEach((listener) => listener());
    shelf.watchers.add(notify);

    /** Show the slots of the Orbiter, of the person here now. */
    const point = () => {
      const next = isStoredOrbiterId(orbiterId) ? shelfAt(configurationEpoch(), orbiterId) : own;
      if (next !== shelf) {
        shelf.watchers.delete(notify);
        prune(shelf);
        shelf = next;
        shelf.watchers.add(notify);
      }
      if (wanted) read(shelf);
      notify();
    };
    views.add(point);

    return {
      list: () => shelf.slots,
      set: (slot, snapshot) => {
        if (!inRange(slot)) return;
        const entry: SnapshotSlot = { snapshot, name: shelf.slots[slot]?.name ?? null };
        shelf.slots = withSlot(shelf.slots, slot, entry);
        shelf.saved.add(slot);
        send(shelf, slot, entry, false);
        changed(shelf);
      },
      rename: (slot, name) => {
        const kept = inRange(slot) ? shelf.slots[slot] : null;
        if (!kept) return;
        const entry: SnapshotSlot = { snapshot: kept.snapshot, name: nameOf(name) };
        if (entry.name === kept.name) return;
        shelf.slots = withSlot(shelf.slots, slot, entry);
        shelf.saved.add(slot);
        shelf.named.add(slot);
        send(shelf, slot, entry, true);
        changed(shelf);
      },
      load: () => {
        wanted = true;
        read(shelf);
        if (shelf.read === 'done') resend(shelf);
        return shelf.reading;
      },
      glideSec: () => glide,
      setGlideSec: (seconds) => {
        const next = Number.isFinite(seconds) ? Math.min(MAX_GLIDE_SEC, Math.max(0, seconds)) : glide;
        if (next === glide) return;
        glide = next;
        glideWatchers.forEach((watcher) => watcher());
      },
      follow: (next) => {
        orbiterId = next;
        // Every load starts the session's own slots again: they were the Orbiter's before, even when
        // neither is one the platform holds.
        own.slots = empty();
        own.saved.clear();
        own.named.clear();
        point();
      },
      subscribe: (listener) => {
        listeners.add(listener);
        glideWatchers.add(listener);
        return () => {
          listeners.delete(listener);
          glideWatchers.delete(listener);
        };
      },
      close: () => {
        views.delete(point);
        shelf.watchers.delete(notify);
        prune(shelf);
        listeners.forEach((listener) => glideWatchers.delete(listener));
        listeners.clear();
      },
    };
  }

  return { open };
}

let platformShelves: ReturnType<typeof createSnapshotShelves> | null = null;

/** A voice's view of the slots kept on the platform. */
export const openSnapshotSlots = (): SnapshotSlots => (platformShelves ??= createSnapshotShelves()).open();
