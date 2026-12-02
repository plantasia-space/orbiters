/**
 * The room tonality: two clients' pulses over one fake relay server. A change on one reaches the
 * other; a client joining an occupied room adopts the room's value; the latest write wins. The
 * tonality travels while a deck in the tab has key or scale sync on, whatever tempo sync says (the pulses
 * stay disabled for tempo here).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initSharedClockPulse } from '../../src/sync/sharedClock';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';

type Msg = Record<string, unknown>;

/** A relay server: whatever one client sends as `sync:beat` reaches every other client. */
function fakeRoom() {
  const clients: { handlers: Set<(m: Msg) => void>; peerCount: number }[] = [];
  const client = () => {
    const self = {
      handlers: new Set<(m: Msg) => void>(),
      peerCount: 0,
      emit: (m: Msg) => self.handlers.forEach((h) => h(m)),
      onRawMessage: (cb: (m: Msg) => void) => { self.handlers.add(cb); return () => self.handlers.delete(cb); },
      sendRaw: (m: Msg) => {
        if (m.type !== 'sync:beat') return;
        clients.filter((c) => c !== self).forEach((c) => c.handlers.forEach((h) => h(m)));
      },
      recordPeerVoiceCount: () => {},
      selfPeerId: `p${clients.length}`,
    };
    clients.push(self);
    return self;
  };
  return { client };
}

const join = (adapter: { emit: (m: Msg) => void }) => adapter.emit({ type: 'sync:joined', sessionEpochMs: 0, serverNowMs: Date.now() });

/** One deck in this (test) tab, following the tonality or not. */
const keyDeck = (followsTonality: boolean) => voiceRegistry.register('v', { id: 'v', deck: { followsTonality } } as never);

describe('the room tonality (shared pulse)', () => {
  afterEach(() => {
    vi.useRealTimers();
    voiceRegistry.clear();
  });

  it('a change on one client reaches the other; the latest write wins', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const room = fakeRoom();
    const a = room.client();
    const b = room.client();
    const pa = initSharedClockPulse(a as never, { sessionId: 'r' });
    const pb = initSharedClockPulse(b as never, { sessionId: 'r' });
    keyDeck(true);
    join(a);
    join(b);
    await Promise.resolve();
    const heard: unknown[] = [];
    pb.onTonalityChange((t: unknown) => heard.push(t));
    pa.setTonality({ root: 7, scale: 'major' });
    expect(heard).toEqual([{ root: 7, scale: 'major' }]);

    // A later write from b wins at a, and a's own older value never comes back.
    const atA: unknown[] = [];
    pa.onTonalityChange((t: unknown) => atA.push(t));
    vi.advanceTimersByTime(5);
    pb.setTonality({ root: 2, scale: null });
    expect(atA).toEqual([{ root: 2, scale: null }]);
    vi.advanceTimersByTime(1000); // heartbeat: both re-announce; nothing older is adopted
    expect(atA).toEqual([{ root: 2, scale: null }]);
    pa.dispose();
    pb.dispose();
  });

  it('a client joining an occupied room adopts the room\'s tonality over its own', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const room = fakeRoom();
    const a = room.client();
    const pa = initSharedClockPulse(a as never, { sessionId: 'r' });
    keyDeck(true);
    join(a);
    await Promise.resolve();
    pa.setTonality({ root: 9, scale: 'minor' });

    const b = room.client();
    b.peerCount = 1;
    const pb = initSharedClockPulse(b as never, { sessionId: 'r' });
    vi.advanceTimersByTime(10);
    pb.setTonality({ root: 0, scale: 'major' }); // held before the join: must not win
    const heard: unknown[] = [];
    pb.onTonalityChange((t: unknown) => heard.push(t));
    join(b);
    await Promise.resolve(); // the joiner relinquishes its claim
    a.emit({ type: 'sync:peer-joined' }); // the room re-announces to the newcomer
    expect(heard).toEqual([{ root: 9, scale: 'minor' }]);
    pa.dispose();
    pb.dispose();
  });

  it('the room keeps its tonality after the client that set it leaves', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const room = fakeRoom();
    keyDeck(true);
    const a = room.client();
    const pa = initSharedClockPulse(a as never, { sessionId: 'r' });
    join(a);
    await Promise.resolve();
    pa.setTonality({ root: 5, scale: 'dorian' });

    const b = room.client();
    b.peerCount = 1;
    const pb = initSharedClockPulse(b as never, { sessionId: 'r' });
    join(b);
    await Promise.resolve();
    a.emit({ type: 'sync:peer-joined' }); // b adopts a's value, with a's stamp
    pa.dispose(); // a leaves

    const c = room.client();
    c.peerCount = 1;
    const pc = initSharedClockPulse(c as never, { sessionId: 'r' });
    const heard: unknown[] = [];
    pc.onTonalityChange((t: unknown) => heard.push(t));
    join(c);
    await Promise.resolve();
    b.emit({ type: 'sync:peer-joined' }); // b, not the one that set it, re-announces to c
    expect(heard).toEqual([{ root: 5, scale: 'dorian' }]);
    pb.dispose();
    pc.dispose();
  });

  it('nothing travels while no deck in the tab has key or scale sync on', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const room = fakeRoom();
    const a = room.client();
    const b = room.client();
    const pa = initSharedClockPulse(a as never, { sessionId: 'r' });
    const pb = initSharedClockPulse(b as never, { sessionId: 'r' });
    keyDeck(false);
    join(a);
    join(b);
    await Promise.resolve();
    const heard: unknown[] = [];
    pb.onTonalityChange((t: unknown) => heard.push(t));
    pa.setTonality({ root: 4, scale: 'lydian' });
    expect(heard).toEqual([]);
    pa.dispose();
    pb.dispose();
  });
});
