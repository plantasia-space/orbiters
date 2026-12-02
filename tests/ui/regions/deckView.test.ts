/**
 * What a deck's surfaces show: kept per voice and key, shared in a room through the keyed view
 * mirror, refused when the room will not take it, and a peer's junk never kept.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { defineDeckView, deckViewKey, deckViewOf, setDeckView } from '../../../src/ui/react/regions/deckView';
import { applyRemoteView, resetPanelBridge, setRoomPanelPublishers } from '../../../src/room/roomPanelBridge';

const TAB = defineDeckView('test-tab', (value) => value === 'a' || value === 'b');
const key = deckViewKey(TAB, 'main', 's1');

beforeEach(() => {
  resetPanelBridge();
  setDeckView(null, key, 'a');
});

describe('deck view', () => {
  it('keys a kind by the parts that tell two of it apart', () => {
    expect(key).toBe('test-tab:main:s1');
    expect(deckViewKey(TAB)).toBe('test-tab');
  });

  it('outside a room is the surface\'s own', () => {
    expect(setDeckView('v1', key, 'b')).toBe(true);
    expect(deckViewOf('v1', key)).toBe('b');
  });

  it('in a room publishes the switch, and refuses one the room will not take', () => {
    const view = vi.fn(() => 'sent');
    setRoomPanelPublishers({ view } as never);
    expect(setDeckView('v2', key, 'b')).toBe(true);
    expect(view).toHaveBeenCalledWith('v2', key, 'b');
    setRoomPanelPublishers({ view: () => 'refused' } as never);
    expect(setDeckView('v2', key, 'a')).toBe(false);
    expect(deckViewOf('v2', key)).toBe('b');
  });

  it('lands a peer\'s switch, and never a value its kind does not know', () => {
    applyRemoteView('v3', key, 'b');
    expect(deckViewOf('v3', key)).toBe('b');
    applyRemoteView('v3', key, 'zzz');
    expect(deckViewOf('v3', key)).toBe('b');
  });
});
