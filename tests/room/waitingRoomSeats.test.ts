// @vitest-environment jsdom
/**
 * Who the waiting room lists as holding a seat.
 *
 * The rules that matter: you come first (you are the one reading it), you appear exactly once even
 * if the relay includes you in its own peer list, and a listener holds no seat — which is precisely
 * what makes them a listener rather than a player who is late.
 */
import { describe, it, expect } from 'vitest';
import { buildSeats } from '../../src/room/mountWaitingRoom';

const YOU = 'you';

describe('waiting room seats', () => {
  it('lists you first, as the host, when you created the room', () => {
    const seats = buildSeats([{ clientId: 'b', displayName: 'Maar', role: 'player' }], 'a', 'Bruna', 'creator', YOU);
    expect(seats.map((s) => s.name)).toEqual(['Bruna', 'Maar']);
    expect(seats[0]).toMatchObject({ isYou: true, isHost: true });
    expect(seats[1]).toMatchObject({ isYou: false, isHost: false });
  });

  it('marks the creator as host when the creator is someone else', () => {
    const seats = buildSeats([{ clientId: 'a', displayName: 'Bruna', role: 'creator' }], 'b', 'Maar', 'player', YOU);
    expect(seats.find((s) => s.isHost)?.name).toBe('Bruna');
    expect(seats.find((s) => s.isYou)?.name).toBe('Maar');
  });

  it('never shows you twice, even if the relay includes you among the peers', () => {
    const peers = [
      { clientId: 'a', displayName: 'Bruna', role: 'creator' },
      { clientId: 'b', displayName: 'Maar', role: 'player' },
    ];
    const seats = buildSeats(peers as unknown as Parameters<typeof buildSeats>[0], 'a', 'Bruna', 'creator', YOU);
    expect(seats).toHaveLength(2);
    expect(seats.filter((s) => s.name === 'Bruna')).toHaveLength(1);
  });

  it('leaves listeners out — they hold no seat', () => {
    const peers = [
      { clientId: 'b', displayName: 'Maar', role: 'player' },
      { clientId: 'c', displayName: 'Someone', role: 'spectator' },
    ];
    const seats = buildSeats(peers, 'a', 'Bruna', 'creator', YOU);
    expect(seats.map((s) => s.name)).toEqual(['Bruna', 'Maar']);
  });

  it('a listener viewing the room does not put THEMSELVES in a seat', () => {
    const seats = buildSeats([{ clientId: 'a', displayName: 'Bruna', role: 'creator' }], 'c', 'Someone', 'spectator', YOU);
    expect(seats.map((s) => s.name)).toEqual(['Bruna']);
    expect(seats.some((s) => s.isYou)).toBe(false);
  });

  it('falls back to a label rather than rendering a blank row for a nameless viewer', () => {
    const seats = buildSeats([], 'a', '', 'creator', YOU);
    expect(seats[0].name).toBe(YOU);
  });

  it('ignores malformed peers instead of rendering an empty row', () => {
    const peers = [null, {}, { displayName: 'No id', role: 'player' }, { clientId: 'b', role: 'player' }];
    const seats = buildSeats(peers as unknown as Parameters<typeof buildSeats>[0], 'a', 'Bruna', 'creator', YOU);
    expect(seats.map((s) => s.key)).toEqual(['a', 'b']);
  });

  // A seat carries the account id so the row can be looked up against the public user card. A
  // guest has none, and the difference has to survive to the row: `null` is what tells the UI to
  // stay on the letter fallback instead of waiting for a card that is never coming.
  it('carries each seatholder account id, and null for a guest', () => {
    const peers = [
      { clientId: 'b', displayName: 'Maar', userId: 'user-maar', role: 'player' },
      { clientId: 'c', displayName: 'Guest', role: 'player' },
    ];
    const seats = buildSeats(peers, 'a', 'Bruna', 'creator', YOU, 'user-bruna');
    expect(seats.map((s) => s.userId)).toEqual(['user-bruna', 'user-maar', null]);
  });

  it('leaves your own seat guest-shaped when you are not signed in', () => {
    const seats = buildSeats([], 'a', 'Bruna', 'creator', YOU);
    expect(seats[0].userId).toBeNull();
  });
});
