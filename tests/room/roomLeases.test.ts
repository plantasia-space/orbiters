import { describe, it, expect, vi } from 'vitest';
import { RoomLeases } from '../../src/room/roomLeases';

const VOICE = 'voice-a';   // the runtime voice a mounted control knows itself by
const WIRE = '0';          // the deck index the wire addresses name

/** One captured look-again tick. */
type FakeTimer = { fn: () => void; at: number; cancelled?: boolean; fired?: boolean };

/** A seam on a clock we drive, with the look-again tick captured rather than scheduled. */
function rig() {
  let localMs = 0;
  const timers: FakeTimer[] = [];
  const leases = new RoomLeases({
    now: () => localMs,
    setTimer: (fn, ms) => timers.push({ fn, at: localMs + ms }) - 1,
    clearTimer: (id) => { if (timers[id as number]) timers[id as number].cancelled = true; },
    resolveWireId: (voiceId) => (voiceId === VOICE ? WIRE : null),
  });
  return {
    leases,
    timers,
    advance(ms: number) {
      localMs += ms;
      // Fire whatever came due, the way a real timer would.
      for (const timer of [...timers]) {
        if (!timer.cancelled && !timer.fired && timer.at <= localMs) {
          timer.fired = true;
          timer.fn();
        }
      }
    },
    fold: (clientId: string, intent: 'live' | 'commit', rt: number, paramName = 'x', dimensionId = 'main') =>
      leases.fold({ wireVoiceId: WIRE, paramName, dimensionId, clientId, intent, rt }),
  };
}

describe('roomLeases — carrying the relay clock', () => {
  it('answers nothing until a stamped message has arrived', () => {
    // Before the first stamp this tab has never been told what time it is over there.
    const { leases } = rig();
    expect(leases.relayNow()).toBeNull();
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
  });

  it('advances the relay clock by local elapsed between messages', () => {
    const { leases, advance } = rig();
    leases.noteRelayClock(5000);
    expect(leases.relayNow()).toBe(5000);
    advance(250);
    expect(leases.relayNow()).toBe(5250);
    leases.noteRelayClock(5400); // a fresher stamp re-anchors it
    expect(leases.relayNow()).toBe(5400);
  });

  it('a message that sat on the wire does not rewind the estimate', () => {
    // The stamp is perfectly legal and HIGHER than the last one — it just spent 50 ms in flight, so
    // the offset it implies is smaller. Taking it would age every open hold backwards and hand a
    // control back to someone who had already let go.
    const { leases, advance } = rig();
    leases.noteRelayClock(5000); // arrived promptly: offset 5000
    advance(100);
    leases.noteRelayClock(5050); // 50 ms late: implies offset 4950
    expect(leases.relayNow()).toBe(5100);
  });
});

describe('roomLeases — a ledger that missed part of the stream', () => {
  it('grants nothing until it has heard a full hold window', () => {
    // An empty ledger is not the same as a stream saying nothing is held: it is a ledger with no
    // opinion. Answering anyway hands its own user a control someone else is visibly driving, and
    // because both hands then keep extending, the two sides never come back together.
    const { leases, advance } = rig();
    leases.reset({ warm: true });
    expect(leases.warming()).toBe(true);
    expect(leases.canWrite(VOICE, 'x', 'main', 'me')).toBe(false);
    leases.noteRelayClock(1000); // the window starts from the first thing it actually hears
    advance(599);
    expect(leases.canWrite(VOICE, 'x', 'main', 'me')).toBe(false);
    advance(2);
    expect(leases.warming()).toBe(false);
    expect(leases.canWrite(VOICE, 'x', 'main', 'me')).toBe(true);
  });

  it('adopts a hold it hears during the window, and refuses that control after it', () => {
    const { leases, fold, advance } = rig();
    leases.reset({ warm: true });
    fold('peer', 'live', 1000);
    advance(400);
    fold('peer', 'live', 1400);
    advance(300); // the window from the first stamp (1000) has passed; the hold is still live
    expect(leases.warming()).toBe(false);
    expect(leases.canWrite(VOICE, 'x', 'main', 'me')).toBe(false);
    expect(leases.holderOf(VOICE, 'x', 'main')).toBe('peer');
  });

  it('announces when the window ends, with no message to cause it', () => {
    const { leases, advance } = rig();
    leases.reset({ warm: true });
    leases.noteRelayClock(1000);
    const seen = vi.fn();
    leases.subscribe(seen);
    advance(601);
    expect(seen).toHaveBeenCalled();
    expect(leases.warming()).toBe(false);
  });

  it('joining a room that has not started yet has nothing to catch up on', () => {
    const { leases } = rig();
    leases.reset();
    expect(leases.warming()).toBe(false);
    expect(leases.canWrite(VOICE, 'x', 'main', 'me')).toBe(true);
  });
});

describe('roomLeases — the deck lookup', () => {
  it('a late teardown cannot unbind the room that replaced it', () => {
    // Two clients briefly overlap when a tab hops rooms. The older one letting go must not blank
    // the live room's lookup, or every control in it reads "free" while the relay refuses writes.
    const { leases, fold } = rig();
    const unbindOld = leases.bindVoiceLookup(() => null);
    leases.bindVoiceLookup((voiceId) => (voiceId === VOICE ? WIRE : null));
    unbindOld();
    fold('peer', 'live', 1000);
    expect(leases.holderOf(VOICE, 'x', 'main')).toBe('peer');
  });

  it('unbinding the current lookup leaves every control free', () => {
    const { leases, fold } = rig();
    const unbind = leases.bindVoiceLookup((voiceId) => (voiceId === VOICE ? WIRE : null));
    fold('peer', 'live', 1000);
    unbind();
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
  });

  it('says the answer changed when a deck materializes under a mounted control', () => {
    // The ledger did not change — holds are keyed by deck — but what a control reads did.
    const { leases, fold } = rig();
    const seen = vi.fn();
    fold('peer', 'live', 1000);
    leases.subscribe(seen);
    leases.voiceLookupChanged();
    expect(seen).toHaveBeenCalled();
  });
});

describe('roomLeases — what a control asks', () => {
  it('is held by another only when someone ELSE has the hand', () => {
    const { leases, fold } = rig();
    fold('peer', 'live', 1000);
    expect(leases.heldByOther(VOICE, 'x', 'main', 'me')).toBe(true);
    expect(leases.heldByOther(VOICE, 'x', 'main', 'peer')).toBe(false);
    expect(leases.canWrite(VOICE, 'x', 'main', 'me')).toBe(false);
    expect(leases.canWrite(VOICE, 'x', 'main', 'peer')).toBe(true);
  });

  it('lets a write with nothing to arbitrate through untouched', () => {
    // No relay stamp, or no sender: refusing here would drop real edits over missing bookkeeping.
    const { leases } = rig();
    expect(leases.fold({ wireVoiceId: WIRE, paramName: 'x', dimensionId: 'main', clientId: 'peer', intent: 'live', rt: NaN })).toBe(true);
    expect(leases.fold({ wireVoiceId: WIRE, paramName: 'x', dimensionId: 'main', clientId: null, intent: 'live', rt: 1000 })).toBe(true);
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
  });
});

describe('roomLeases — telling the UI when nothing happened', () => {
  it('announces a control changing hands, not every move of the hand', () => {
    // Live writes arrive many times a second and almost all leave the holder exactly as it was;
    // re-rendering every control on each one would make a drag cost far more than it should.
    const { leases, fold } = rig();
    const seen = vi.fn();
    leases.subscribe(seen);
    fold('peer', 'live', 1000);
    expect(seen).toHaveBeenCalledTimes(1);
    fold('peer', 'live', 1050);
    fold('peer', 'live', 1100);
    expect(seen).toHaveBeenCalledTimes(1);
    fold('peer', 'commit', 1150);
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('looks again by itself when a hold runs out with no message to announce it', () => {
    const { leases, fold, advance } = rig();
    const seen = vi.fn();
    leases.subscribe(seen);
    fold('peer', 'live', 1000);
    seen.mockClear();
    advance(599);
    expect(seen).not.toHaveBeenCalled();
    advance(2);
    expect(seen).toHaveBeenCalled();
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
  });

  it('re-arms behind the hold that just ended, for the one still running', () => {
    const { leases, fold, advance } = rig();
    fold('peer', 'live', 1000, 'x');
    advance(300);
    fold('other', 'live', 1300, 'y');
    advance(301); // x expires at 1600
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
    expect(leases.holderOf(VOICE, 'y', 'main')).toBe('other');
    const seen = vi.fn();
    leases.subscribe(seen);
    advance(300); // y expires at 1900
    expect(leases.holderOf(VOICE, 'y', 'main')).toBeNull();
    expect(seen).toHaveBeenCalled();
  });

  it('a tick that fires early re-arms instead of releasing a hold that was extended', () => {
    // The tick is not rescheduled while one is pending — re-arming a timer thirty times a second
    // during a drag is churn for an answer nothing is waiting on. So it can fire while the hold is
    // still live, and must simply look again.
    const { leases, fold, advance } = rig();
    fold('peer', 'live', 1000);
    advance(300);
    fold('peer', 'live', 1300); // extends to 1900; the pending tick is still set for 1600
    advance(301); // 1601 — the early tick fires here
    expect(leases.holderOf(VOICE, 'x', 'main')).toBe('peer');
    advance(300); // 1901 — the re-armed tick
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
  });

  it('the answer for an instant is the same whether the tick fired or not', () => {
    // The property a throttled background tab depends on: a missed tick costs a stale padlock, not
    // a different verdict about who is driving.
    const ticking = rig();
    const dozing = rig();
    dozing.leases.subscribe(() => {}); // same shape, but we never let its timers run
    ticking.fold('peer', 'live', 1000);
    dozing.fold('peer', 'live', 1000);
    ticking.advance(1000);
    dozing.timers.forEach((timer) => { timer.cancelled = true; });
    dozing.advance(1000);
    expect(dozing.leases.holderOf(VOICE, 'x', 'main')).toBe(ticking.leases.holderOf(VOICE, 'x', 'main'));
    expect(dozing.leases.holderOf(VOICE, 'x', 'main')).toBeNull();
  });

  it('a member who left lets go, and the room is told', () => {
    const { leases, fold } = rig();
    const seen = vi.fn();
    fold('peer', 'live', 1000);
    leases.subscribe(seen);
    leases.forget('peer');
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
    expect(seen).toHaveBeenCalled();
  });

  it('reset forgets the holds AND the clock', () => {
    const { leases, fold } = rig();
    fold('peer', 'live', 1000);
    leases.reset();
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
    expect(leases.relayNow()).toBeNull();
  });

  it('unsubscribing stops the announcements', () => {
    const { leases, fold } = rig();
    const seen = vi.fn();
    const off = leases.subscribe(seen);
    off();
    fold('peer', 'live', 1000);
    expect(seen).not.toHaveBeenCalled();
  });

  it('one listener throwing does not stop the others', () => {
    const { leases, fold } = rig();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = vi.fn();
    leases.subscribe(() => { throw new Error('a control blew up mid-render'); });
    leases.subscribe(good);
    fold('peer', 'live', 1000);
    expect(good).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('roomLeases — a generator stream is not a hand', () => {
  const foldGen = (leases: RoomLeases, clientId: string, rt: number, paramName = 'x') =>
    leases.foldGenerator({ wireVoiceId: WIRE, paramName, dimensionId: 'main', clientId, rt });

  it('neither opens a hold nor ends one', () => {
    const { leases, fold } = rig();
    // An oscillator sweeping a free control: every sample applies, nothing looks held.
    expect(foldGen(leases, 'me', 1000)).toBe(true);
    expect(leases.holderOf(VOICE, 'x', 'main')).toBeNull();
    // A hand opens a hold on the same control; the oscillator's next sample — a commit when folded
    // the ordinary way — must not close that hold under the hand that opened it.
    fold('me', 'live', 1100);
    expect(foldGen(leases, 'me', 1150)).toBe(true); // the holder's own generator still applies
    expect(leases.holderOf(VOICE, 'x', 'main')).toBe('me');
  });

  it('still yields to another hand, and frees with it', () => {
    const { leases, fold } = rig();
    fold('peer', 'live', 1000);
    expect(foldGen(leases, 'me', 1050)).toBe(false); // their hand is on it — every client refuses
    fold('peer', 'commit', 1100); // the hand lets go
    expect(foldGen(leases, 'me', 1150)).toBe(true);
  });

  it('notes the relay clock like any stamped message', () => {
    const { leases } = rig();
    foldGen(leases, 'me', 7000);
    expect(leases.relayNow()).toBe(7000);
  });
});
