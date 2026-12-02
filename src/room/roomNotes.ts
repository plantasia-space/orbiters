/**
 * Notes in a room: live notes travel stamped with the beat they were played at, and every peer plays
 * them into the same deck and dimension.
 *
 * - **Who may play:** a player holding the deck's grant. A note on a deck this player doesn't hold is
 *   refused here and never sent, and the relay refuses the same (it grant-checks every `/voice/<id>/`
 *   write). Notes take no lease: many hands may play one deck.
 * - **Only live input is sent** (the keys, MIDI, a capability). What a generator makes of it is made
 *   on every peer from the same held notes on the same transport. Sending generated notes would still
 *   arrive late, with more traffic and a second way into the instrument. A pattern is the module's
 *   values: they travel as a rack slot's edit (`roomSlots.ts`).
 * - **The stamp** is the voice's beat on its own grid, the one its generators step on. The player
 *   hears a note at once; a peer that hears it late plays it at once too, and a generator that follows
 *   the rule (a step is a function of the step and the held set) matches from its next step. An off
 *   with a known length lands as far ahead as the sender scheduled it.
 * - **Every deck's snapshot** carries the notes held on it, with their stamps: a late joiner strikes
 *   them, and a repair ends the ones whose off was lost (well older than the snapshot, since its
 *   publisher may not have heard the newest), never striking one this peer already heard end.
 * - **Expression** (pitch bend, the mod wheel, pressure) travels like an axis: at most 30 a second per
 *   deck and dimension, the last value always, gated like a note. A peer plays it as that player's own
 *   wheel on the same deck and dimension.
 * - **A player who leaves, loses the deck, or whose room drops** takes their notes with them, and their
 *   wheels go back to the centre.
 */
import { ROOM_SOURCE_PREFIX } from '../input/notes/noteChanges';
import { beatAt, type ExpressionChange, type NoteChange, type NoteDestination, type NoteRouter, type VoiceBeat } from '../input/notes/noteRouter';
import { expressionAddress, noteAddress, parseAddress } from './wire';
import { MAX_TUNE } from '../rack/drumPattern';

/**
 * Hand a relayed write to the room's notes if it is a note. True when it was one (taken or refused),
 * false for any other address. The room client's one way in.
 */
export function receiveNoteAddress(notes: RoomNotes | null, fromClientId: string | null, address: unknown, args: unknown): boolean {
  const parsed = parseAddress(address);
  if (parsed?.kind === 'note-expression') {
    if (fromClientId) notes?.receiveExpression(fromClientId, String(parsed.wireVoiceId), args);
    return true;
  }
  if (parsed?.kind !== 'note-on' && parsed?.kind !== 'note-off') return false;
  if (fromClientId) notes?.receive(fromClientId, String(parsed.wireVoiceId), parsed.kind === 'note-on' ? 'on' : 'off', args);
  return true;
}

/** The source of a remote player's notes: `room:<clientId>`. */
export { ROOM_SOURCE_PREFIX };

export type { VoiceBeat };

export interface RoomNotesDeps {
  selfId(): string | null;
  /** The room is playing: notes are on the wire. */
  live(): boolean;
  /** May this player play this voice (the store's input-device gate)? */
  canSelfDrive(voice: string | null): boolean;
  /** Does `clientId` hold this deck? */
  holds(wireId: string, clientId: string): boolean;
  /** Is `clientId` connected now? A dropped socket keeps its seat a while, but not its notes. */
  present(clientId: string): boolean;
  wireIdForVoice(voice: string | null): string | null;
  voiceForWire(wireId: string): string | null;
  beat(voice: string | null): VoiceBeat | null;
  send(address: string, args: unknown[]): void;
  router: Pick<NoteRouter, 'noteOn' | 'noteOff' | 'held' | 'expression' | 'releaseSource'>;
  /** Monotonic ms, for thinning expression (defaults to performance.now()). */
  now?(): number;
}

/** One held note in a deck's snapshot: `[clientId, id, dimension, pitch, velocity, beat]`, then its tune when it has one. */
export type HeldEntry = [string, string, string, number, number, number, number?];

/** A deck's held notes, and the beat the snapshot was taken at. */
export interface NotesSnapshot {
  at: number;
  held: HeldEntry[];
}

export interface RoomNotes {
  /** The router's gate: may a note from `source` sound there? */
  allow(destination: NoteDestination, source: string): boolean;
  /** Every note the router plays: this player's live notes go on the wire. */
  onChange(change: NoteChange): void;
  /** A note from the wire (`/voice/<wireId>/note/<kind>`). */
  receive(clientId: string, wireId: string, kind: 'on' | 'off', args: unknown): void;
  /** Every expression the router plays: this player's go on the wire, thinned. */
  onExpression(change: ExpressionChange): void;
  /** An expression from the wire (`/voice/<wireId>/note/expression`). */
  receiveExpression(clientId: string, wireId: string, args: unknown): void;
  snapshot(wireId: string): NotesSnapshot;
  /** A deck's snapshot arrived (a join, a refresh, a repair). */
  reconcile(wireId: string, snapshot: unknown): void;
  /** Strike what couldn't sound yet (its deck or its note head wasn't there). */
  retry(): void;
  /** The grants, the connections or the room's phase changed: end the notes nobody may play any more. */
  releaseUngranted(): void;
  releaseClient(clientId: string): void;
  releaseAll(): void;
}

interface Sent {
  wireId: string;
  id: string;
  dimension: string;
  pitch: number;
  velocity: number;
  beat: number;
  /** Semitones away from the key's own pitch (a Tunings pad); 0 for none. */
  tune: number;
}

interface Heard extends Sent {
  clientId: string;
  /** It reached a note port (false: its deck or note head isn't there yet). */
  sounding: boolean;
}

/** How many ended notes are remembered against a stale snapshot. */
const ENDED_KEPT = 512;
/**
 * How far behind a snapshot a note must be before the snapshot may end it as lost. A snapshot is
 * built from what its publisher had heard; a note younger than this may simply not have reached it.
 */
const SNAPSHOT_MARGIN_BEATS = 4;

const isName = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
/** A tune off the wire: whole semitones within a hit's reach, else none. */
const wireTune = (value: unknown): number => (Number.isInteger(value) && Math.abs(value as number) <= MAX_TUNE ? value as number : 0);
const isPitch = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 127;
/** An expression reading off the wire, in its range, or undefined for "unchanged". */
const reading = (value: unknown, min: number): number | undefined =>
  (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(min, value)) : undefined);
/** Expression: at most one message every this many ms per deck and dimension (30 a second), the last always. */
const EXPRESSION_INTERVAL_MS = 33;

interface Wheel {
  lastSent: number;
  pending: { bend?: number; mod?: number; pressure?: number } | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export function createRoomNotes(deps: RoomNotesDeps): RoomNotes {
  /** This player's notes on the wire, by `${wireId}|${dimension}|${id}`. */
  const sent = new Map<string, Sent>();
  /** Other players' notes, by `${clientId}|${wireId}|${dimension}|${id}`. */
  const heard = new Map<string, Heard>();

  /** This player's expression on the wire, by deck and dimension. */
  const wheels = new Map<string, Wheel>();
  /** Other players' wheels this peer plays: router source → whose, on which deck. */
  const remoteWheels = new Map<string, { clientId: string; wireId: string }>();
  const clock = deps.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

  const sendWheel = (wireId: string, dimension: string, wheel: Wheel) => {
    const value = wheel.pending;
    wheel.pending = null;
    wheel.lastSent = clock();
    if (value) deps.send(expressionAddress(wireId), [dimension, value.bend ?? null, value.mod ?? null, value.pressure ?? null]);
  };

  /** Notes this peer heard end, most recent last: a snapshot older than the off never strikes them again. */
  const ended = new Set<string>();
  const remember = (key: string) => {
    ended.delete(key);
    ended.add(key);
    if (ended.size > ENDED_KEPT) ended.delete(ended.values().next().value!);
  };

  const sentKey = (wireId: string, dimension: string, id: string) => `${wireId}\u0000${dimension}\u0000${id}`;
  const heardKey = (clientId: string, wireId: string, dimension: string, id: string) => `${clientId}\u0000${sentKey(wireId, dimension, id)}`;
  const routerId = (note: Heard) => `${ROOM_SOURCE_PREFIX}${note.clientId}:${note.wireId}:${note.dimension}:${note.id}`;
  const isRemote = (source: string) => source.startsWith(ROOM_SOURCE_PREFIX);

  /** The beat a moment is at on the voice's grid: now, or an audio time ahead of now. */
  function stampOf(voice: string | null, timeSec = 0): number {
    const reading = deps.beat(voice);
    return reading ? beatAt(reading, timeSec) : 0;
  }


  function strike(note: Heard): void {
    const voice = deps.voiceForWire(note.wireId);
    if (voice === null) {
      note.sounding = false;
      return;
    }
    const destinations = deps.router.noteOn(
      { type: 'on', id: routerId(note), pitch: note.pitch, velocity: note.velocity, time: 0, beat: note.beat, source: `${ROOM_SOURCE_PREFIX}${note.clientId}`, ...(note.tune ? { tune: note.tune } : null) },
      { kind: 'direct', voice, dimension: note.dimension },
    );
    note.sounding = destinations.length > 0;
  }

  function end(key: string, note: Heard, time = 0): void {
    heard.delete(key);
    remember(key);
    if (note.sounding) deps.router.noteOff({ id: routerId(note), time });
  }

  function hear(note: Omit<Heard, 'sounding'>): void {
    const key = heardKey(note.clientId, note.wireId, note.dimension, note.id);
    const previous = heard.get(key);
    if (previous) end(key, previous);
    ended.delete(key);
    const next: Heard = { ...note, sounding: false };
    heard.set(key, next);
    strike(next);
  }

  function releaseWhere(test: (note: Heard) => boolean): void {
    [...heard].forEach(([key, note]) => { if (test(note)) end(key, note); });
  }

  function centreWhere(test: (whose: { clientId: string; wireId: string }) => boolean): void {
    [...remoteWheels].forEach(([source, whose]) => {
      if (!test(whose)) return;
      remoteWheels.delete(source);
      deps.router.releaseSource(source);
    });
  }

  function releaseAll(): void {
    releaseWhere(() => true);
    sent.clear();
    centreWhere(() => true);
    wheels.forEach((wheel) => { if (wheel.timer) clearTimeout(wheel.timer); });
    wheels.clear();
  }

  return {
    allow(destination, source) {
      return isRemote(source) || deps.canSelfDrive(destination.voice);
    },

    onChange(change) {
      if (isRemote(change.source) || !deps.live()) return;
      const self = deps.selfId();
      if (!self) return;
      change.destinations.forEach(({ voice, dimension }, index) => {
        const wireId = deps.wireIdForVoice(voice);
        if (wireId === null) return;
        const key = sentKey(wireId, dimension, change.id);
        if (change.type === 'on') {
          if (!deps.holds(wireId, self)) return;
          const note: Sent = { wireId, id: change.id, dimension, pitch: change.pitch, velocity: change.velocity, beat: change.beats[index] ?? stampOf(voice), tune: wireTune(change.tune) };
          sent.set(key, note);
          // The tune rides last, only when there is one: a plain note's message stays as it was.
          deps.send(noteAddress(wireId, 'on'), [note.id, dimension, note.pitch, note.velocity, note.beat, ...(note.tune ? [note.tune] : [])]);
          return;
        }
        // Only an off for a note the room heard start; after the deck was lost, the peers ended it.
        if (!sent.delete(key) || !deps.holds(wireId, self)) return;
        const inSec = Math.max(0, change.time - (deps.beat(voice)?.nowSec ?? change.time));
        deps.send(noteAddress(wireId, 'off'), [change.id, dimension, stampOf(voice, change.time), inSec]);
      });
    },

    receive(clientId, wireId, kind, args) {
      if (!Array.isArray(args) || !isName(clientId) || clientId === deps.selfId()) return;
      if (kind === 'on') {
        const [id, dimension, pitch, velocity, beat, tune] = args;
        if (!isName(id) || !isName(dimension) || !isPitch(pitch) || !Number.isFinite(velocity) || !Number.isFinite(beat)) return;
        hear({ clientId, wireId, id, dimension, pitch, velocity: Math.min(1, Math.max(0, velocity as number)), beat: beat as number, tune: wireTune(tune) });
        return;
      }
      const [id, dimension, , inSec] = args;
      if (!isName(id) || !isName(dimension)) return;
      const key = heardKey(clientId, wireId, dimension, id);
      remember(key);
      const note = heard.get(key);
      if (!note) return;
      // Seconds ahead as the sender scheduled it, on this machine's clock: never read off two beats
      // that may disagree (a stopped deck, a loop that wrapped, a deck still loading).
      const ahead = Number.isFinite(inSec) && (inSec as number) > 0 ? (inSec as number) : 0;
      const now = deps.beat(deps.voiceForWire(wireId))?.nowSec;
      end(key, note, ahead > 0 && now !== undefined ? now + ahead : 0);
    },

    onExpression(change) {
      if (isRemote(change.source) || !deps.live()) return;
      const self = deps.selfId();
      if (!self) return;
      change.destinations.forEach(({ voice, dimension }) => {
        const wireId = deps.wireIdForVoice(voice);
        if (wireId === null || !deps.holds(wireId, self)) return;
        const key = `${wireId}\u0000${dimension}`;
        const wheel = wheels.get(key) ?? { lastSent: -Infinity, pending: null, timer: null };
        wheels.set(key, wheel);
        wheel.pending = {
          ...wheel.pending,
          ...(change.bend !== undefined ? { bend: change.bend } : {}),
          ...(change.mod !== undefined ? { mod: change.mod } : {}),
          ...(change.pressure !== undefined ? { pressure: change.pressure } : {}),
        };
        const wait = wheel.lastSent + EXPRESSION_INTERVAL_MS - clock();
        if (wait <= 0) sendWheel(wireId, dimension, wheel);
        else if (!wheel.timer) {
          wheel.timer = setTimeout(() => {
            wheel.timer = null;
            if (wheels.get(key) === wheel && deps.live()) sendWheel(wireId, dimension, wheel);
          }, wait);
        }
      });
    },

    receiveExpression(clientId, wireId, args) {
      if (!Array.isArray(args) || !isName(clientId) || clientId === deps.selfId()) return;
      const [dimension, bend, mod, pressure] = args;
      if (!isName(dimension)) return;
      const voice = deps.voiceForWire(wireId);
      if (voice === null) return;
      const change = { bend: reading(bend, -1), mod: reading(mod, 0), pressure: reading(pressure, 0) };
      if (change.bend === undefined && change.mod === undefined && change.pressure === undefined) return;
      // One source per player, deck and dimension: a wheel on one dimension never centres another's.
      const source = `${ROOM_SOURCE_PREFIX}${clientId}:${wireId}:${dimension}`;
      remoteWheels.set(source, { clientId, wireId });
      deps.router.expression({ ...change, source }, { kind: 'direct', voice, dimension });
    },

    snapshot(wireId) {
      const self = deps.selfId() ?? '';
      const entry = (clientId: string, note: Sent): HeldEntry => (note.tune
        ? [clientId, note.id, note.dimension, note.pitch, note.velocity, note.beat, note.tune]
        : [clientId, note.id, note.dimension, note.pitch, note.velocity, note.beat]);
      return {
        at: stampOf(deps.voiceForWire(wireId)),
        held: [
          ...[...sent.values()].filter((note) => note.wireId === wireId).map((note) => entry(self, note)),
          ...[...heard.values()].filter((note) => note.wireId === wireId).map((note) => entry(note.clientId, note)),
        ],
      };
    },

    reconcile(wireId, snapshot) {
      const snap = snapshot as Partial<NotesSnapshot> | null | undefined;
      if (!snap || !Number.isFinite(snap.at) || !Array.isArray(snap.held)) return;
      const self = deps.selfId();
      const listed = new Set<string>();
      for (const entry of snap.held) {
        if (!Array.isArray(entry)) continue;
        const [clientId, id, dimension, pitch, velocity, beat, tune] = entry;
        // Our own notes are ours to know; a player no longer holding the deck has nothing to strike.
        if (!isName(clientId) || clientId === self || !deps.holds(wireId, clientId) || !deps.present(clientId)) continue;
        if (!isName(id) || !isName(dimension) || !isPitch(pitch) || !Number.isFinite(velocity) || !Number.isFinite(beat)) continue;
        const key = heardKey(clientId, wireId, dimension, id);
        listed.add(key);
        if (!heard.has(key) && !ended.has(key)) hear({ clientId, wireId, id, dimension, pitch, velocity, beat, tune: wireTune(tune) });
      }
      // Held here, not in the snapshot, and well older than it: its off was lost.
      [...heard].forEach(([key, note]) => {
        if (note.wireId === wireId && !listed.has(key) && note.beat <= (snap.at as number) - SNAPSHOT_MARGIN_BEATS) end(key, note);
      });
    },

    retry() {
      heard.forEach((note) => { if (!note.sounding) strike(note); });
    },

    releaseUngranted() {
      if (!deps.live()) {
        releaseAll();
        return;
      }
      releaseWhere((note) => !deps.holds(note.wireId, note.clientId) || !deps.present(note.clientId));
      centreWhere(({ clientId, wireId }) => !deps.holds(wireId, clientId) || !deps.present(clientId));
      const self = deps.selfId();
      if (!self) return;
      [...sent].forEach(([key, note]) => { if (!deps.holds(note.wireId, self)) sent.delete(key); });
      // This player's own notes on a deck it lost end here too, as they did on every other peer.
      deps.router.held().forEach((note) => {
        if (isRemote(note.source)) return;
        const lost = note.destinations.some(({ voice }) => {
          const wireId = deps.wireIdForVoice(voice);
          return wireId !== null && !deps.holds(wireId, self);
        });
        if (lost) deps.router.noteOff({ id: note.id, time: 0 });
      });
    },

    releaseClient(clientId) {
      releaseWhere((note) => note.clientId === clientId);
      centreWhere((whose) => whose.clientId === clientId);
    },

    releaseAll,
  };
}
