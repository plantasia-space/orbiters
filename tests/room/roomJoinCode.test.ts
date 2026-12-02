/**
 * The room's sayable code, as the waiting room gets it.
 *
 * The load-bearing property is WHERE it comes from. The code arrives with the room GRANT, on the
 * collection read, and lives on the room roster seam — never read off the boot URL. A link is
 * something anyone can hand you with any code written on it, and the waiting room prints this string
 * under a label saying it is this room's code; if a crafted link could set it, the code someone read
 * out would send the next person somewhere else entirely.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  setRoomRoster,
  setRoomVoiceOrder,
  getRoomRoster,
  clearRoomRoster,
} from '../../src/room/roomRoster';

afterEach(() => clearRoomRoster());

describe('the room code on the roster seam', () => {
  it('carries the code the grant reported', () => {
    setRoomRoster({ deckCount: 2, collection: { name: 'Pool' }, joinCode: 'bee-orchid-4821' });
    expect(getRoomRoster()!.joinCode).toBe('bee-orchid-4821');
  });

  it('is null for a room with no code, rather than undefined', () => {
    // Rooms minted before codes existed, and rooms whose mint could not draw one, are joined by
    // link alone. The waiting room branches on this, so it must be a firm null.
    setRoomRoster({ deckCount: 2, collection: { name: 'Pool' } });
    expect(getRoomRoster()!.joinCode).toBeNull();
  });

  it('ignores a blank or non-string code', () => {
    setRoomRoster({ deckCount: 2, joinCode: '   ' });
    expect(getRoomRoster()!.joinCode).toBeNull();
    setRoomRoster({ deckCount: 2, joinCode: 4821 });
    expect(getRoomRoster()!.joinCode).toBeNull();
  });

  it('survives a voice-order republish', () => {
    // The collection app republishes the positional deck→voice map every time a card is loaded or
    // cleared. The room does not lose its name because somebody dealt a card.
    setRoomRoster({ deckCount: 2, collection: { name: 'Pool' }, joinCode: 'arctic-fox-1093' });
    setRoomVoiceOrder(['voice-a', null]);
    expect(getRoomRoster()!.joinCode).toBe('arctic-fox-1093');
    expect(getRoomRoster()!.voiceOrder).toEqual(['voice-a', null]);
  });

  it('goes with the room when the seam is cleared', () => {
    setRoomRoster({ deckCount: 2, joinCode: 'bee-orchid-4821' });
    clearRoomRoster();
    expect(getRoomRoster()).toBeNull();
  });
});
