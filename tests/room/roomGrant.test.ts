// @vitest-environment jsdom
/**
 * The room grant read from the boot URL and the one header helper the fetch layer presents it with.
 * No grant param → empty header bag → loads stay byte-identical. Junk values never inject a header.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { getRoomGrantHeaders, getRoomGrantId, resetRoomGrantCache } from '../../src/room/roomGrant';

function setSearch(url: string) {
  window.history.replaceState({}, '', url);
  resetRoomGrantCache();
}

beforeEach(() => setSearch('/'));

describe('roomGrant', () => {
  it('returns an empty header bag (and null id) with no grant param', () => {
    setSearch('/?room=r1&multi=1');
    expect(getRoomGrantId()).toBe(null);
    expect(getRoomGrantHeaders()).toEqual({});
  });

  it('presents x-room-grant when the boot URL carries a grant', () => {
    setSearch('/?room=r1&grant=Gr4nt_id-9.~');
    expect(getRoomGrantId()).toBe('Gr4nt_id-9.~');
    expect(getRoomGrantHeaders()).toEqual({ 'x-room-grant': 'Gr4nt_id-9.~' });
  });

  it('rejects a junk / unsafe grant value so it can never inject a header', () => {
    setSearch('/?grant=' + encodeURIComponent('bad value\r\nX-Evil: 1'));
    expect(getRoomGrantHeaders()).toEqual({});
    expect(getRoomGrantId()).toBe(null);
  });

  it('re-reads when the query string changes', () => {
    setSearch('/?grant=first');
    expect(getRoomGrantId()).toBe('first');
    setSearch('/?grant=second');
    expect(getRoomGrantId()).toBe('second');
  });
});
