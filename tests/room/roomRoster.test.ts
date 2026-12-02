/**
 * The room seam a collection room boot publishes for the sync boot to arm the room client with. In the
 * DECK model it carries the fixed deck count (the room shape) plus the LIVE positional stage→voice map
 * (index i = wire slot i). Decks start empty, so the map can be empty while the seam is still armed.
 * It also carries the pool's display identity, which the waiting room shows while the room fills.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { setRoomRoster, setRoomVoiceOrder, getRoomRoster, clearRoomRoster } from '../../src/room/roomRoster';

beforeEach(() => clearRoomRoster());

describe('roomRoster seam', () => {
  it('starts empty', () => {
    expect(getRoomRoster()).toBeNull();
  });

  it('arms with the fixed deck count and an (empty) initial order', () => {
    setRoomRoster({ deckCount: 2, voiceOrder: [] });
    expect(getRoomRoster()).toEqual({ deckCount: 2, players: null, voiceOrder: [], collection: null, joinCode: null });
  });

  it('carries an optional resolved score without changing scoreless roster snapshots', () => {
    const score = { sections: [{ durationMs: 1000, grants: { 0: [0] } }] };
    setRoomRoster({ deckCount: 2, voiceOrder: [], score });
    expect(getRoomRoster()?.score).toBe(score);
  });

  it('an armed seam carries the fixed deck count even before any deck loads', () => {
    setRoomRoster({ deckCount: 4 });
    expect(getRoomRoster()!.deckCount).toBe(4);
    expect(getRoomRoster()!.voiceOrder).toEqual([]);
  });

  it('republishes the live stage→voice map, preserving index (empty deck = null slot)', () => {
    setRoomRoster({ deckCount: 3, voiceOrder: [] });
    setRoomVoiceOrder(['a::1', null, 'c::2']);
    expect(getRoomRoster()).toEqual({
      deckCount: 3,
      players: null,
      voiceOrder: ['a::1', null, 'c::2'],
      collection: null,
      joinCode: null,
    });
  });

  it('normalizes blank / non-string slots to null WITHOUT shifting index', () => {
    setRoomRoster({ deckCount: 4, voiceOrder: ['a::1', '', 42, 'd::2'] });
    expect(getRoomRoster()!.voiceOrder).toEqual(['a::1', null, null, 'd::2']);
  });

  it('a missing / invalid deck count clears the seam (never a room)', () => {
    setRoomRoster({ deckCount: 2 });
    setRoomRoster({ deckCount: 0 });
    expect(getRoomRoster()).toBeNull();
    setRoomRoster({ deckCount: 2 });
    setRoomRoster(null);
    expect(getRoomRoster()).toBeNull();
  });

  it('carries the seat count, which the creator needs to mint the room', () => {
    // It rides here rather than on the link: the relay refuses a room whose shape has no seat
    // count, and the link no longer carries one. A room minted before that is the null case, and
    // the boot falls back to `?players=` for it.
    setRoomRoster({ deckCount: 4, players: 2 });
    expect(getRoomRoster()!.players).toBe(2);

    setRoomRoster({ deckCount: 4 });
    expect(getRoomRoster()!.players).toBeNull();

    setRoomRoster({ deckCount: 4, players: 0 });
    expect(getRoomRoster()!.players).toBeNull();
  });

  it('keeps the seat count when only the voice order is republished', () => {
    setRoomRoster({ deckCount: 4, players: 2 });
    setRoomVoiceOrder(['a::1']);
    expect(getRoomRoster()!.players).toBe(2);
  });

  it('carries the pool name + cover for the waiting room, trimmed', () => {
    setRoomRoster({ deckCount: 2, collection: { name: '  Rombo  ', image: ' https://x/c.jpg ' } });
    expect(getRoomRoster()!.collection).toEqual({ name: 'Rombo', image: 'https://x/c.jpg' });
  });

  it('a collection with neither a name nor a cover is null, not an empty shell', () => {
    setRoomRoster({ deckCount: 2, collection: { name: '   ', image: null } });
    expect(getRoomRoster()!.collection).toBeNull();
  });

  it('keeps the pool identity across a voice-order republish', () => {
    setRoomRoster({ deckCount: 2, collection: { name: 'Rombo', image: null } });
    setRoomVoiceOrder(['a::1', null]);
    expect(getRoomRoster()!.collection).toEqual({ name: 'Rombo', image: null });
  });

  it('setRoomVoiceOrder is a no-op when the seam is not armed', () => {
    setRoomVoiceOrder(['a::1']);
    expect(getRoomRoster()).toBeNull();
  });

  it('carries the card draw and the pinned pool through to the mint', () => {
    // Both reach room:create only through here — a joiner sends neither, and nothing derives them
    // from the link.
    const pinned = [{ id: 't1', kind: 'track' }];
    setRoomRoster({ deckCount: 2, draw: { enabled: true, composition: { track: 2 } }, pinned });
    expect(getRoomRoster()!.draw).toEqual({ enabled: true, composition: { track: 2 } });
    expect(getRoomRoster()!.pinned).toEqual(pinned);
    setRoomVoiceOrder(['a::1', null]);
    expect(getRoomRoster()!.pinned).toEqual(pinned);
  });

  it('omits a draw the room does not have rather than inventing an empty one', () => {
    setRoomRoster({ deckCount: 2, pinned: [] });
    expect(getRoomRoster()!.draw).toBeUndefined();
    expect(getRoomRoster()!.pinned).toBeUndefined();
  });

  it('clearRoomRoster forgets an armed seam', () => {
    setRoomRoster({ deckCount: 2 });
    clearRoomRoster();
    expect(getRoomRoster()).toBeNull();
  });
});
