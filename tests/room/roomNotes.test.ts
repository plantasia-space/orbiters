/**
 * Live notes in a room: two (or three) peers, each with the real note router, joined by a relay that
 * grant-checks the way the real one does (the `/voice/<id>/` prefix) and delivers when told to.
 */
import { describe, it, expect } from 'vitest';
import { createNoteRouter, DEFAULT_NOTE_INPUT, type NoteDestination } from '../../src/input/notes/noteRouter';
import { createRoomNotes, type RoomNotes } from '../../src/room/roomNotes';
import { expressionAddress, parseAddress, noteAddress, type ParsedAddress } from '../../src/room/wire';

type Op = { op: 'on' | 'off' | 'allOff' | 'expression'; id?: string; pitch?: number; time?: number; tune?: number; bend?: number; mod?: number };

interface Room {
  grants: Map<string, Set<string>>;
  present: Set<string>;
  queue: Array<{ from: string; address: string; args: unknown[] }>;
  peers: Map<string, Peer>;
}

interface Peer {
  id: string;
  notes: RoomNotes;
  router: ReturnType<typeof createNoteRouter>;
  /** What the peer's note port at deck `v0`, dimension I, was told. */
  ops: Op[];
  voices: Map<string, string>;
  beat: { beats: number; beatsPerSec: number; nowSec: number };
}

const DECK = '0';
const VOICE = 'v0';

function room(): Room {
  return { grants: new Map([[DECK, new Set(['a'])]]), present: new Set(), queue: [], peers: new Map() };
}

/** A peer whose one voice (`v0`, dimension I, deck 0) plays notes, mapped unless `mapped` is false. */
function join(r: Room, id: string, { mapped = true } = {}): Peer {
  const ops: Op[] = [];
  const port = {
    noteOn: (note: { id: string; pitch: number; tune?: number }) => ops.push({ op: 'on', id: note.id, pitch: note.pitch, ...(note.tune ? { tune: note.tune } : null) }),
    noteOff: (note: { id: string; time?: number }) => ops.push({ op: 'off', id: note.id, time: note.time }),
    allNotesOff: () => ops.push({ op: 'allOff' }),
    setExpression: (value: { bend: number; mod: number }) => ops.push({ op: 'expression', bend: value.bend, mod: value.mod }),
  };
  const voices = new Map<string, string>(mapped ? [[DECK, VOICE]] : []);
  const peer = { id, ops, voices, beat: { beats: 8, beatsPerSec: 2, nowSec: 100 } } as Peer;
  let notes: RoomNotes | null = null;
  peer.router = createNoteRouter({
    focus: () => ({ voice: VOICE, dimension: 'I' }),
    voices: () => [VOICE],
    headDimensions: () => ['I'],
    activeDimension: () => 'I',
    noteInput: () => DEFAULT_NOTE_INPUT,
    target: (d: NoteDestination) => (d.voice === VOICE && [...voices.values()].includes(VOICE) ? port : null),
    allTargets: () => [port],
    now: () => peer.beat.nowSec,
    allow: (d, source) => notes?.allow(d, source) ?? true,
    onChange: (change) => notes?.onChange(change),
    onExpression: (change) => notes?.onExpression(change),
  });
  const holds = (wireId: string, clientId: string) => r.grants.get(wireId)?.has(clientId) ?? false;
  notes = createRoomNotes({
    selfId: () => id,
    live: () => true,
    canSelfDrive: (voice) => holds(DECK, id) || voice !== VOICE,
    holds,
    present: (clientId) => r.present.has(clientId),
    wireIdForVoice: (voice) => (voice === VOICE ? DECK : null),
    voiceForWire: (wireId) => voices.get(wireId) ?? null,
    beat: () => ({ ...peer.beat }),
    // The relay: a non-holder's write never goes out.
    send: (address, args) => {
      const parsed = parseAddress(address);
      if (parsed && holds((parsed as { wireVoiceId: string }).wireVoiceId, id)) r.queue.push({ from: id, address, args });
    },
    router: peer.router,
  });
  peer.notes = notes;
  r.present.add(id);
  r.peers.set(id, peer);
  return peer;
}

/** Deliver everything queued to everyone else, in order. */
function deliver(r: Room): void {
  const queued = r.queue.splice(0);
  for (const { from, address, args } of queued) {
    const parsed = parseAddress(address) as Extract<ParsedAddress, { kind: 'note-on' | 'note-off' | 'note-expression' }>;
    r.peers.forEach((peer) => {
      if (peer.id === from) return;
      if (parsed.kind === 'note-expression') peer.notes.receiveExpression(from, parsed.wireVoiceId, args);
      else peer.notes.receive(from, parsed.wireVoiceId, parsed.kind === 'note-on' ? 'on' : 'off', args);
    });
  }
}

const play = (peer: Peer, id: string, pitch: number) => peer.router.noteOn(
  { type: 'on', id, pitch, velocity: 0.5, time: 0, source: 'keys' },
  { kind: 'keyboard', voice: VOICE },
);
const pitches = (peer: Peer) => peer.ops.filter((op) => op.op === 'on').map((op) => op.pitch);
const offs = (peer: Peer) => peer.ops.filter((op) => op.op === 'off');

describe('live notes in a room', () => {
  it('put a note on the wire with its dimension and beat, and play it on every peer', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    expect(pitches(a)).toEqual([60]);
    expect(r.queue).toEqual([{ from: 'a', address: noteAddress(DECK, 'on'), args: ['k1', 'I', 60, 0.5, 8] }]);
    deliver(r);
    expect(pitches(b)).toEqual([60]);
    a.router.noteOff({ id: 'k1', time: 0 });
    deliver(r);
    expect(offs(b)).toHaveLength(1);
    // Nothing is sent back: a remote note never goes out again.
    expect(r.queue).toEqual([]);
  });

  it('carry a note\'s tune apart from its key, to every peer and into a late joiner\'s snapshot', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    a.router.noteOn({ type: 'on', id: 'pad', pitch: 38, velocity: 0.5, time: 0, source: 'keys', tune: 7 }, { kind: 'keyboard', voice: VOICE });
    expect(r.queue).toEqual([{ from: 'a', address: noteAddress(DECK, 'on'), args: ['pad', 'I', 38, 0.5, 8, 7] }]);
    deliver(r);
    const heard = b.ops.filter((op) => op.op === 'on');
    expect(heard.map((op) => [op.pitch, op.tune])).toEqual([[38, 7]]);
    const snapshot = a.notes.snapshot(DECK);
    expect(snapshot.held).toEqual([['a', 'pad', 'I', 38, 0.5, 8, 7]]);
    const c = join(r, 'c');
    c.notes.reconcile(DECK, JSON.parse(JSON.stringify(snapshot)));
    expect(c.ops.filter((op) => op.op === 'on').map((op) => [op.pitch, op.tune])).toEqual([[38, 7]]);
    // A tune that is no whole number of semitones within reach is read as none.
    b.notes.receive('a', DECK, 'on', ['odd', 'I', 40, 0.5, 8, 'up']);
    expect(b.ops.filter((op) => op.op === 'on').map((op) => [op.pitch, op.tune])).toEqual([[38, 7], [40, undefined]]);
  });

  it('refuse a note on a deck this player doesn\'t hold, and send nothing', () => {
    const r = room();
    join(r, 'a');
    const b = join(r, 'b');
    expect(play(b, 'k1', 60)).toEqual([]);
    expect(pitches(b)).toEqual([]);
    expect(r.queue).toEqual([]);
  });

  it('let many hands play one deck: no lease', () => {
    const r = room();
    r.grants.set(DECK, new Set(['a', 'b']));
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    play(b, 'k1', 64);
    deliver(r);
    expect(pitches(a)).toEqual([60, 64]);
    expect(pitches(b)).toEqual([64, 60]);
  });

  it('land an off with a known length as far ahead as the sender scheduled it, on the peer\'s own clock', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    // Half a second ahead: one beat ahead at 2 beats a second (beat 9).
    a.router.noteOff({ id: 'k1', time: 100.5 });
    expect(r.queue[1].args).toEqual(['k1', 'I', 9, 0.5]);
    // The peer's beat disagrees (its deck is stopped far behind): the off still lands half a second on.
    b.beat = { beats: 0, beatsPerSec: 2, nowSec: 40 };
    deliver(r);
    expect(offs(b)[0].time).toBeCloseTo(40.5, 9);
  });

  it('hold a note for a deck still loading, and strike it once the deck can sound it', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b', { mapped: false });
    play(a, 'k1', 60);
    deliver(r);
    expect(pitches(b)).toEqual([]);
    b.voices.set(DECK, VOICE);
    b.notes.retry();
    expect(pitches(b)).toEqual([60]);
  });
});

describe('a late joiner and the deck snapshot', () => {
  it('strike the held notes a snapshot carries, every player\'s, once', () => {
    const r = room();
    r.grants.set(DECK, new Set(['a', 'b']));
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    play(b, 'k2', 67);
    deliver(r);
    const snapshot = a.notes.snapshot(DECK);
    expect(snapshot.held.map(([client, id, , pitch]) => [client, id, pitch])).toEqual([['a', 'k1', 60], ['b', 'k2', 67]]);
    const c = join(r, 'c');
    c.notes.reconcile(DECK, JSON.parse(JSON.stringify(snapshot)));
    c.notes.reconcile(DECK, snapshot);
    expect(pitches(c)).toEqual([60, 67]);
  });

  it('end a note the snapshot no longer lists (its off was lost), but not one played after it', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    deliver(r);
    const before = a.notes.snapshot(DECK);
    a.beat = { beats: 12, beatsPerSec: 2, nowSec: 102 };
    play(a, 'k2', 64);
    deliver(r);
    // k1's off is lost on the way to b.
    a.router.noteOff({ id: 'k1', time: 0 });
    r.queue.splice(0);
    // A snapshot that doesn't know k2 yet (its publisher hadn't heard it) ends k1 only: k2 is too young.
    b.notes.reconcile(DECK, { at: 13, held: [] });
    expect(offs(b).map((op) => op.id)).toEqual(['room:a:0:I:k1']);
    expect(before.held).toHaveLength(1);
  });

  it('never strike again a note this peer heard end, whatever an older snapshot says', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    deliver(r);
    const stale = a.notes.snapshot(DECK);
    a.router.noteOff({ id: 'k1', time: 0 });
    deliver(r);
    b.notes.reconcile(DECK, stale);
    expect(pitches(b)).toEqual([60]);
    expect(b.router.held()).toEqual([]);
  });

  it('never strike a note from a player who is gone or no longer holds the deck, nor our own', () => {
    const r = room();
    join(r, 'a');
    const c = join(r, 'c');
    const held = (client: string) => [client, 'k', 'I', 60, 1, 8];
    r.present.delete('a');
    c.notes.reconcile(DECK, { at: 9, held: [held('a'), held('b'), held('c')] });
    expect(pitches(c)).toEqual([]);
  });
});

describe('nothing stuck after a player goes', () => {
  it('end a player\'s notes when they leave', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    play(a, 'k2', 64);
    deliver(r);
    b.notes.releaseClient('a');
    expect(offs(b)).toHaveLength(2);
    expect(b.router.held()).toEqual([]);
  });

  it('end their notes when their socket drops, and when they lose the deck: ours too, on a deck we lost', () => {
    const r = room();
    r.grants.set(DECK, new Set(['a', 'b']));
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    play(b, 'k2', 64);
    deliver(r);
    r.present.delete('a');
    b.notes.releaseUngranted();
    expect(offs(b).map((op) => op.id)).toEqual(['room:a:0:I:k1']);
    r.grants.set(DECK, new Set(['a']));
    b.notes.releaseUngranted();
    expect(b.router.held()).toEqual([]);
    // Its own off doesn't go out: the deck is no longer b's to write.
    expect(r.queue).toEqual([]);
  });

  it('end every remote note when the room goes, and stop sending', () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    play(a, 'k1', 60);
    deliver(r);
    b.notes.releaseAll();
    expect(b.router.held()).toEqual([]);
    expect(offs(b)).toHaveLength(1);
  });
});

describe('expression in a room', () => {
  const bend = (peer: Peer, value: number) => peer.router.expression({ bend: value, source: 'wheel' }, { kind: 'keyboard', voice: VOICE });
  const bends = (peer: Peer) => peer.ops.filter((op) => op.op === 'expression').map((op) => op.bend);

  it("a bend on one peer moves the other's instrument, thinned with the last value always", async () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    bend(a, 0.5);
    bend(a, 0.75);
    bend(a, 1);
    // The first goes at once; the rest wait for the next slot and go as the last.
    expect(r.queue).toEqual([{ from: 'a', address: expressionAddress(DECK), args: ['I', 0.5, null, null] }]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(r.queue.map((m) => m.args)).toEqual([['I', 0.5, null, null], ['I', 1, null, null]]);
    deliver(r);
    expect(bends(b)).toEqual(bends(a).filter((_, i) => i === 0 || i === bends(a).length - 1));
  });

  it("a non-holder's wheel is never sent, and a player who leaves centres theirs", () => {
    const r = room();
    const a = join(r, 'a');
    const b = join(r, 'b');
    bend(b, 0.5);
    expect(r.queue).toEqual([]);
    bend(a, 0.5);
    deliver(r);
    expect(bends(b).at(-1)).not.toBe(0);
    b.notes.releaseClient('a');
    expect(bends(b).at(-1)).toBe(0);
  });
});

