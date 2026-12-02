// @vitest-environment jsdom
/**
 * The one room-mode lockdown signal tile/deck chrome reads: false outside a room, true while a room
 * is active (any phase), reactive to the room store. Outside a room every gated control behaves
 * exactly as before.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { roomStore } from '../../src/room/roomStore';
import { useRoomLockdown } from '../../src/room/useRoomLockdown';

let root: Root;
let host: HTMLDivElement;
let seen: boolean;

function Probe() {
  seen = useRoomLockdown();
  return null;
}

beforeEach(() => {
  roomStore.reset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  roomStore.reset();
});

describe('useRoomLockdown', () => {
  it('is false outside a room', () => {
    act(() => root.render(createElement(Probe)));
    expect(seen).toBe(false);
  });

  it('flips true when a room becomes active, and back to false on teardown', () => {
    act(() => root.render(createElement(Probe)));
    expect(seen).toBe(false);
    act(() => { roomStore.update({ roomId: 'r1' }); });
    expect(seen).toBe(true);
    act(() => { roomStore.reset(); });
    expect(seen).toBe(false);
  });

  it('stays locked across both room phases (gathering and playing)', () => {
    act(() => root.render(createElement(Probe)));
    act(() => { roomStore.update({ roomId: 'r1', phase: 'gathering' }); });
    expect(seen).toBe(true);
    act(() => { roomStore.update({ phase: 'playing' }); });
    expect(seen).toBe(true);
  });
});
