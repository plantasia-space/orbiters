import { describe, it, expect } from 'vitest';
import { RoomStore } from '../../src/room/roomStore';

function storeInRoom() {
  const store = new RoomStore();
  store.setVoiceOrder(['voice-a', 'voice-b']);
  store.update({ roomId: 'r1', selfClientId: 'ana' });
  return store;
}

describe('RoomStore — wire id mapping', () => {
  it('maps runtime voice ids to positional wire ids in roster order (both ways)', () => {
    const store = storeInRoom();
    expect(store.wireIdForVoice('voice-a')).toBe('0');
    expect(store.wireIdForVoice('voice-b')).toBe('1');
    expect(store.voiceIdForWire('0')).toBe('voice-a');
    expect(store.voiceIdForWire(1)).toBe('voice-b'); // tolerant of a numeric wire id
    expect(store.voiceIdForWire('9')).toBeNull();
    expect(store.wireIdForVoice('ghost')).toBeNull();
  });
});

describe('RoomStore — ownership gating', () => {
  it('gates nothing outside a room', () => {
    const store = new RoomStore();
    expect(store.canEditVoice('anything', 'me')).toBe(true);
  });

  it('locks everything during gathering (the lobby)', () => {
    const store = storeInRoom();
    store.update({ phase: 'gathering' });
    expect(store.canEditVoice('voice-a', 'me')).toBe(false);
  });

  it('playing: only a holder edits; spectators hold nothing', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { me: {} }, 1: { them: {} } } });
    expect(store.canEditVoice('voice-a', 'me')).toBe(true);
    expect(store.canEditVoice('voice-b', 'me')).toBe(false);
    expect(store.canEditVoice('voice-a', 'spectator')).toBe(false);
    expect(store.ownedVoiceIds('me')).toEqual(['voice-a']);
    expect(store.ownedVoiceIds('spectator')).toEqual([]);
  });

  it('a handover grant update moves ownership', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { me: {} }, 1: { them: {} } } });
    store.update({ grants: { 0: { me: {} }, 1: { me: {} } } });
    expect(store.ownedVoiceIds('me')).toEqual(['voice-a', 'voice-b']);
  });

  it('two clients can hold the SAME voice at once', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { me: {}, them: {} }, 1: {} } });
    expect(store.canEditVoice('voice-a', 'me')).toBe(true);
    expect(store.canEditVoice('voice-a', 'them')).toBe(true);
    expect(store.ownedVoiceIds('me')).toEqual(['voice-a']);
    expect(store.ownedVoiceIds('them')).toEqual(['voice-a']);
    // An ungranted voice is held by nobody — not by everybody.
    expect(store.canEditVoice('voice-b', 'me')).toBe(false);
  });

  it('an inherited property name is not a grant', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { me: {} } } });
    expect(store.canEditVoice('voice-a', 'constructor')).toBe(false);
    expect(store.ownsWire('0', 'toString')).toBe(false);
  });

  it('ownsWire gates a deck with no runtime voice yet', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 7: { me: {} } } });
    expect(store.ownsWire('7', 'me')).toBe(true);
    expect(store.ownsWire(7, 'me')).toBe(true); // tolerant of a numeric wire id
    expect(store.ownsWire('7', 'them')).toBe(false);
  });

  it('peer upsert/remove keeps one entry per clientId', () => {
    const store = storeInRoom();
    store.upsertPeer({ clientId: 'p1', displayName: 'One' });
    store.upsertPeer({ clientId: 'p1', displayName: 'One!' });
    store.upsertPeer({ clientId: 'p2', displayName: 'Two' });
    expect(store.state.peers.map((p) => p.displayName).sort()).toEqual(['One!', 'Two']);
    store.removePeer('p1');
    expect(store.state.peers.map((p) => p.clientId)).toEqual(['p2']);
  });

  it('reset returns to the inert state', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { me: {} } } });
    store.reset();
    expect(store.isActive).toBe(false);
    expect(store.canEditVoice('voice-a', 'me')).toBe(true);
    expect(store.voiceIdForWire('0')).toBeNull();
  });
});

describe('RoomStore — who speaks for a voice', () => {
  it('picks the same single speaker on every client, spread across voices', () => {
    const store = storeInRoom();
    // Both clients hold both voices — the everyday case now. Ana is us; Ben is a connected peer.
    store.update({
      phase: 'playing',
      peers: [{ clientId: 'ben' }],
      grants: { 0: { ana: {}, ben: {} }, 1: { ana: {}, ben: {} } },
    });
    // Holders sorted, indexed by voice: voice 0 -> ana, voice 1 -> ben. Every client computes this
    // from the grant map it already has, so there is nothing to elect and nothing to send.
    expect(store.speakerForWire('0')).toBe('ana');
    expect(store.speakerForWire('1')).toBe('ben');
    expect(store.speaksForWire('0', 'ana')).toBe(true);
    expect(store.speaksForWire('0', 'ben')).toBe(false);
    // Exactly one speaker per voice — the property the snapshot path depends on.
    for (const wireId of ['0', '1']) {
      const speakers = ['ana', 'ben'].filter((id) => store.speaksForWire(wireId, id));
      expect(speakers).toHaveLength(1);
    }
  });

  it('the sole holder always speaks', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', peers: [{ clientId: 'ben' }], grants: { 0: { ana: {} }, 1: { ben: {} } } });
    expect(store.speakerForWire('0')).toBe('ana');
    expect(store.speakerForWire('1')).toBe('ben');
  });

  it('a holder who has dropped does not speak — their grants outlive their connection', () => {
    const store = storeInRoom();
    // Ben holds both voices and would speak for voice 1, but he has detached: the relay keeps his
    // seat through the grace window, and `peers` no longer lists him.
    store.update({ phase: 'playing', peers: [], grants: { 0: { ana: {}, ben: {} }, 1: { ana: {}, ben: {} } } });
    expect(store.speakerForWire('1')).toBe('ana');
    expect(store.speaksForWire('1', 'ana')).toBe(true);
    // He comes back; the voice goes back to him, with nothing sent and nobody deciding.
    store.update({ peers: [{ clientId: 'ben' }] });
    expect(store.speakerForWire('1')).toBe('ben');
  });

  it('re-derives when a holder leaves, with no message and no election', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', peers: [{ clientId: 'ben' }], grants: { 0: { ana: {}, ben: {} }, 1: { ana: {}, ben: {} } } });
    expect(store.speakerForWire('1')).toBe('ben');
    store.update({ grants: { 0: { ana: {} }, 1: { ana: {} } }, peers: [] }); // ben left
    expect(store.speakerForWire('1')).toBe('ana');
  });

  it('nobody speaks for a voice nobody holds', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { ana: {} } } });
    expect(store.speakerForWire('9')).toBeNull();
    expect(store.speaksForWire('9', 'ana')).toBe(false);
  });
});

describe('RoomStore — who is actually here', () => {
  it('counts a peer the relay reports as disconnected as absent, seat or no seat', () => {
    const store = storeInRoom();
    store.update({
      phase: 'playing',
      peers: [{ clientId: 'ben', connected: false }, { clientId: 'cyn', connected: true }],
      grants: { 0: { ana: {}, ben: {} }, 1: { ana: {}, ben: {} } },
    });
    expect([...store.connectedClientIds()].sort()).toEqual(['ana', 'cyn']);
    // Ben would speak for voice 1 on holder order alone; he is not here, so Ana does.
    expect(store.speakerForWire('1')).toBe('ana');
  });

  it('treats a peer with no connected field as present (an older relay says nothing)', () => {
    const store = storeInRoom();
    store.update({ peers: [{ clientId: 'ben' }] });
    expect([...store.connectedClientIds()].sort()).toEqual(['ana', 'ben']);
  });
});

describe('RoomStore — who may drive a deck', () => {
  it('answers per deck, in the room\'s own order, with this client first', () => {
    const store = storeInRoom();
    store.update({
      phase: 'playing',
      peers: [{ clientId: 'ben' }, { clientId: 'cyn' }],
      grants: { 0: { cyn: {}, ana: {} }, 1: { ben: {} } },
    });
    // Deck 0's table lists Cyn first; the room's order puts this client first, then the peers as
    // the relay lists them — so the faces under one deck cannot reshuffle against another's.
    expect(store.holdersOfWire('0')).toEqual(['ana', 'cyn']);
    expect(store.holdersOfWire(1)).toEqual(['ben']);
  });

  it('a deck nobody holds is absent from the table, which is a real answer', () => {
    const store = storeInRoom();
    store.update({ phase: 'playing', grants: { 0: { ana: {} } } });
    expect(store.holdersOfWire('1')).toEqual([]);
  });

  it('nobody drives anything before the room is playing', () => {
    const store = storeInRoom();
    store.update({ phase: 'gathering', grants: { 0: { ana: {} } } });
    expect(store.holdersOfWire('0')).toEqual([]);
  });
});

describe('RoomStore — re-seeding which deck a voice is on', () => {
  it('announces a changed mapping, and stays quiet when the same order is re-seeded', () => {
    const store = storeInRoom();
    let announced = 0;
    store.subscribe(() => { announced += 1; });
    expect(store.setVoiceOrder(['voice-a', 'voice-b'])).toBe(false);
    expect(announced).toBe(0);
    // A deck load or clear re-seeds the roster; only a real move is news.
    expect(store.setVoiceOrder(['voice-b', 'voice-a'])).toBe(true);
    expect(announced).toBe(1);
  });

  it('a voice that moved deck is answered for its NEW deck', () => {
    const store = storeInRoom();
    store.update({
      phase: 'playing',
      peers: [{ clientId: 'ben' }],
      grants: { 0: { ana: {} }, 1: { ben: {} } },
    });
    expect(store.holdersOfWire(store.wireIdForVoice('voice-a')!)).toEqual(['ana']);
    store.setVoiceOrder(['voice-b', 'voice-a']);
    // Ana still holds deck 0; voice-a is now on deck 1, which is Ben's.
    expect(store.holdersOfWire(store.wireIdForVoice('voice-a')!)).toEqual(['ben']);
    expect(store.holdersOfWire(store.wireIdForVoice('voice-b')!)).toEqual(['ana']);
  });
});
