// @vitest-environment jsdom
/**
 * Space (togglePlayback) must behave identically to the transport button in a room: the control keeps
 * normal player behavior, but a local pause is unrouted and would desync only this client. So while a
 * voice is playing in a room, pressing Space performs the routed, beat-quantized STOP (the same synced
 * stop the Stop control publishes on both sides) instead of a local pause/toggle. Starting a stopped
 * voice still routes/quantizes through the normal toggle. Outside a room, behavior is unchanged.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
import { KeyboardController } from '../../src/input/KeyboardController';
import { roomStore } from '../../src/room/roomStore';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const makeTransport = (state: Loose, stop = vi.fn()) => ({ getState: () => state, toggle: vi.fn(), stop });

function registerActive(id: string, transportControl: Loose) {
  voiceRegistry.register(id, { id, transportControl });
  voiceRegistry.setActive(id);
}

/**
 * Join a room in which this client HOLDS the given decks. These cases are about how a press is
 * routed once it is allowed, so the grant has to be real — a room where this client holds nothing
 * refuses the key before any of that, which is what `keyboardRoomInputGate` covers.
 */
function joinRoomHolding(...voiceIds: Loose[]) {
  roomStore.setVoiceOrder(voiceIds); // wire id "0" is the first voice, and so on
  roomStore.update({
    roomId: 'r1',
    phase: 'playing',
    selfClientId: 'me',
    grants: Object.fromEntries(voiceIds.map((_, index) => [String(index), { me: {} }])),
  });
}

describe('KeyboardController — Space respects the room transport routing', () => {
  let kb: Loose;

  beforeEach(() => {
    voiceRegistry.clear();
    roomStore.reset();
    kb = KeyboardController.initialize({});
  });

  afterEach(() => {
    roomStore.reset();
    voiceRegistry.clear();
  });

  it('toggles normally outside a room (pause allowed, no stop routed)', () => {
    const t = makeTransport('playing');
    registerActive('A', t);
    kb.togglePlayback();
    expect(t.toggle).toHaveBeenCalledTimes(1);
    expect(t.stop).not.toHaveBeenCalled();
  });

  it('routes the quantized stop (never a local pause) while playing in a room', () => {
    const t = makeTransport('playing');
    registerActive('A', t);
    joinRoomHolding('A');
    kb.togglePlayback();
    expect(t.toggle).not.toHaveBeenCalled(); // no local pause
    expect(t.stop).toHaveBeenCalledTimes(1); // the synced stop the Stop control uses
  });

  it('play-press-while-playing publishes the quantized stop (routes through the stop path)', () => {
    // The transport control's stop() is the entry to the routed, beat-quantized stop (it flows
    // through the orbiter to the adapter's room transport bridge, which publishes the target beat).
    // Modeling that here: stop() calls the room publisher — a Space press while playing must reach it.
    const publishStop = vi.fn();
    const t = makeTransport('playing', vi.fn(() => publishStop(/* next shared beat */)));
    registerActive('A', t);
    joinRoomHolding('A');
    kb.togglePlayback();
    expect(publishStop).toHaveBeenCalledTimes(1);
  });

  it('still allows STARTING a stopped voice in a room (start routes/quantizes via toggle)', () => {
    const t = makeTransport('stopped');
    registerActive('A', t);
    joinRoomHolding('A');
    kb.togglePlayback();
    expect(t.toggle).toHaveBeenCalledTimes(1);
    expect(t.stop).not.toHaveBeenCalled();
  });

  it('a room transport handles the key itself — never falls through to the orbiter fallback', () => {
    const t = makeTransport('playing');
    registerActive('A', t);
    joinRoomHolding('A');
    const orbiter = { pause: vi.fn(), stop: vi.fn(), play: vi.fn() };
    kb.updateDependencies({ orbiter });
    kb.togglePlayback();
    expect(orbiter.pause).not.toHaveBeenCalled();
    expect(orbiter.stop).not.toHaveBeenCalled();
    expect(orbiter.play).not.toHaveBeenCalled();
  });
});
