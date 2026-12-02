/**
 * @file src/input/notes/noteMonitor.ts
 * @description What the MIDI Monitor module shows of the messages that came in: a bounded, read-only
 * record of notes, controllers, bend and pressure, each with where it came from. It changes nothing.
 *
 * - **Notes** come from the note router's changes (`change`): they already carry their source, so a
 *   device's note, the instrument's keys, a capability call and a room player's note are all there.
 * - **Controllers, bend and pressure** come from the MIDI input (`midi`), read before anything learns
 *   or drops them: the router never sees a controller nobody learned, nor pressure.
 * - **Costs nothing unless watched.** Nothing is kept until a Monitor attaches (`attach`); the last
 *   one to leave empties the record.
 * - **Bounded** (`CAPACITY`, newest first): a held session never grows it.
 *
 * Pure: the clock and the names come in as `deps`. `noteMonitor()` in `notePlayer.ts` wires it to the
 * realm.
 */
import type { NoteChange } from './noteRouter';
import { ROOM_SOURCE_PREFIX } from './noteChanges';

/** Messages kept: what the Log lists is the newest twelve, the rest is for matching a note to its key. */
export const CAPACITY = 32;
/**
 * A message of a note's key started it when it came this long before the note was seen to begin, or
 * a little after (the screens read the note a frame late), ms.
 */
export const MATCH_BEFORE_MS = 150;
export const MATCH_AFTER_MS = 60;

export type MessageKind = 'on' | 'off' | 'cc' | 'bend' | 'touch';

/**
 * Where a message came from: a MIDI device by name, the instrument's own keys, a capability call,
 * another player; or, for a note no message started, the module that made it, or the piano roll's clip.
 */
export interface MessageSource {
  kind: 'device' | 'keys' | 'capability' | 'room' | 'module' | 'clip';
  /** A device's, a room player's or the making module's name. */
  name?: string;
}

/** One message as the Monitor keeps it. `at` is the clock's time (ms). */
export interface MonitorMessage {
  at: number;
  kind: MessageKind;
  /** Key: on, off, and a key's own pressure. */
  k?: number;
  /** Velocity 1 … 127: on. */
  v?: number;
  /** Controller number: cc. */
  cc?: number;
  /** cc and pressure 0 … 127; bend −1 … 1. */
  value?: number;
  /** Channel 1 … 16. */
  ch?: number;
  src?: MessageSource;
}

/** The MIDI input a message came in on: its port id (this machine's) and its name. */
export interface MonitorDevice {
  id: string | null | undefined;
  name?: string | null;
}

export interface NoteMonitorDeps {
  /** Milliseconds, the clock the screens' notes are timed on. Defaults to `performance.now`. */
  clock?: () => number;
  /** A device's name by its note source (`midi:<port>`). */
  deviceName?: (source: string) => string | null;
  /** A room player's name by their client id. */
  peerName?: (clientId: string) => string | null;
}

export interface NoteMonitor {
  /** A Monitor is on screen: messages are kept until the returned function (once per attach) is called. */
  attach(): () => void;
  /** A note the router played or ended (`router.onChange`). */
  change(change: NoteChange): void;
  /** A raw MIDI message, before learn, mapping or any drop. */
  midi(status: number, data1: number, data2: number, device: MonitorDevice): void;
  /** Called after each message is kept. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** The messages kept, newest first. The same array until one is added. */
  recent(): readonly MonitorMessage[];
  /** Whether any message has come in since a Monitor attached: before that the screens show their example. */
  seen(): boolean;
  /** The source of the message that started a note on this key near this time, or undefined (a generated note). */
  sourceOf(key: number, at: number): MessageSource | undefined;
  /** A controller's last value (0 … 127), however many messages came after: a held pedal. */
  controller(cc: number): number | undefined;
}

const NONE: readonly MonitorMessage[] = Object.freeze([]);

/** What a note's source string, as the router holds it, says about where it came from. */
function sourceOfNote(raw: string, deps: NoteMonitorDeps): MessageSource | undefined {
  if (raw === 'keyboard' || raw === 'audition' || raw.startsWith('surface:')) return { kind: 'keys' };
  if (raw === 'capability') return { kind: 'capability' };
  if (raw.startsWith('midi:')) {
    const name = deps.deviceName?.(raw);
    return name ? { kind: 'device', name } : { kind: 'device' };
  }
  if (raw.startsWith(ROOM_SOURCE_PREFIX)) {
    const id = raw.slice(ROOM_SOURCE_PREFIX.length);
    return { kind: 'room', name: deps.peerName?.(id) ?? id.slice(0, 4) };
  }
  return undefined;
}

export function createNoteMonitor(deps: NoteMonitorDeps = {}): NoteMonitor {
  const clock = deps.clock ?? (() => (typeof performance === 'undefined' ? Date.now() : performance.now()));
  let watchers = 0;
  let messages: readonly MonitorMessage[] = NONE;
  // The note-ons apart, so a controller sweep never pushes out what a held note's source is read from.
  let starts: readonly MonitorMessage[] = NONE;
  let heard = false;
  const listeners = new Set<() => void>();
  // A note's key and source by id, so its off names the key (the router's off carries only the id).
  const sounding = new Map<string, { k: number; src?: MessageSource }>();
  // Each controller's last value apart from the kept messages, so a pedal held through a run of notes stays down.
  // Kept whether or not a Monitor is open; by controller number, as the Monitor's Last CC is (not per channel).
  const controllers = new Map<number, number>();

  const add = (message: MonitorMessage) => {
    heard = true;
    messages = [message, ...messages].slice(0, CAPACITY);
    if (message.kind === 'on') starts = [message, ...starts].slice(0, CAPACITY);
    listeners.forEach((listener) => listener());
  };

  return {
    attach() {
      watchers += 1;
      let attached = true;
      return () => {
        if (!attached) return;
        attached = false;
        watchers -= 1;
        if (watchers === 0) {
          messages = NONE;
          starts = NONE;
          heard = false;
          sounding.clear();
        }
      };
    },

    change(change) {
      if (watchers === 0) return;
      const at = clock();
      if (change.type === 'on') {
        const src = sourceOfNote(change.source, deps);
        sounding.set(change.id, { k: change.pitch, src });
        add({ at, kind: 'on', k: change.pitch, v: Math.max(1, Math.min(127, Math.round(change.velocity * 127))), ...(src && { src }) });
        return;
      }
      const held = sounding.get(change.id);
      if (!held) return;
      sounding.delete(change.id);
      add({ at, kind: 'off', k: held.k, ...(held.src && { src: held.src }) });
    },

    midi(status, data1, data2, device) {
      // Controllers are followed always (a pedal held before a Monitor opens is down when it does).
      if ((status & 0xf0) === 0xb0) controllers.set(data1 & 0x7f, data2 & 0x7f);
      if (watchers === 0) return;
      const type = status & 0xf0;
      const ch = (status & 0x0f) + 1;
      const name = device.name ?? deps.deviceName?.(`midi:${device.id ?? 'unknown'}`) ?? undefined;
      const src: MessageSource = name ? { kind: 'device', name } : { kind: 'device' };
      const at = clock();
      if (type === 0xb0) add({ at, kind: 'cc', cc: data1 & 0x7f, value: data2 & 0x7f, ch, src });
      else if (type === 0xe0) {
        // 14 bits, the top 8191 above the centre and the bottom 8192 below: both ends reach ±1.
        const offset = (((data2 & 0x7f) << 7) | (data1 & 0x7f)) - 8192;
        add({ at, kind: 'bend', value: offset >= 0 ? offset / 8191 : offset / 8192, ch, src });
      } else if (type === 0xa0) add({ at, kind: 'touch', k: data1 & 0x7f, value: data2 & 0x7f, ch, src });
      else if (type === 0xd0) add({ at, kind: 'touch', value: data1 & 0x7f, ch, src });
      // Notes are the router's (above), program change and system messages are out.
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    recent: () => messages,
    controller: (cc) => controllers.get(cc),
    seen: () => heard,

    sourceOf(key, at) {
      let best: MonitorMessage | undefined;
      for (const message of starts) {
        if (message.k !== key) continue;
        const gap = at - message.at;
        if (gap < -MATCH_AFTER_MS || gap > MATCH_BEFORE_MS) continue;
        if (!best || Math.abs(gap) < Math.abs(at - best.at)) best = message;
      }
      return best?.src;
    },
  };
}
