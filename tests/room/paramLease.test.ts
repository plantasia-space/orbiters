import { describe, it, expect } from 'vitest';
import { createLeaseLedger, leaseKey, HOLD_MS } from '../../src/room/paramLease';

const KEY = leaseKey('0', 'x', 'dim-1');

type LeaseLedger = ReturnType<typeof createLeaseLedger>;
type LeaseEvent = Parameters<LeaseLedger['apply']>[0];

/** Fold a live write from `clientId` at relay time `rt`. */
const live = (ledger: LeaseLedger, clientId: string, rt: number, key = KEY) =>
  ledger.apply({ key, clientId, intent: 'live', rt });
const commit = (ledger: LeaseLedger, clientId: string, rt: number, key = KEY) =>
  ledger.apply({ key, clientId, intent: 'commit', rt });

describe('leaseKey', () => {
  it('separates the same axis in different dimensions', () => {
    // Two people on axis x in different dimensions are not reaching for the same control.
    expect(leaseKey('0', 'x', 'dim-1')).not.toBe(leaseKey('0', 'x', 'dim-2'));
    expect(leaseKey('0', 'x', 'dim-1')).not.toBe(leaseKey('1', 'x', 'dim-1'));
    expect(leaseKey('0', 'x', 'dim-1')).toBe(leaseKey('0', 'x', 'dim-1'));
  });
});

describe('param leases — one hand at a time', () => {
  it('the first live write takes the control and the second hand is refused', () => {
    const ledger = createLeaseLedger();
    expect(live(ledger, 'ana', 1000)).toBe(true);
    expect(live(ledger, 'ben', 1010)).toBe(false);
    expect(ledger.holderOf(KEY, 1010)).toBe('ana');
  });

  it('the holder keeps writing while the other hand stays refused', () => {
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    expect(live(ledger, 'ana', 1100)).toBe(true);
    expect(live(ledger, 'ben', 1150)).toBe(false);
    expect(live(ledger, 'ana', 1200)).toBe(true);
  });

  it('a commit hands the control straight to the waiting hand', () => {
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    expect(commit(ledger, 'ana', 1100)).toBe(true);
    expect(ledger.holderOf(KEY, 1100)).toBeNull();
    expect(live(ledger, 'ben', 1101)).toBe(true);
    expect(ledger.holderOf(KEY, 1101)).toBe('ben');
  });

  it("a non-holder's commit neither writes nor releases the hold", () => {
    // Otherwise letting go of a control you never had would take it away from whoever does.
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    expect(commit(ledger, 'ben', 1010)).toBe(false);
    expect(ledger.holderOf(KEY, 1010)).toBe('ana');
  });

  it('holds are per control, not per turntable', () => {
    const ledger = createLeaseLedger();
    const other = leaseKey('0', 'y', 'dim-1');
    live(ledger, 'ana', 1000);
    expect(live(ledger, 'ben', 1000, other)).toBe(true);
    expect(ledger.holderOf(KEY, 1000)).toBe('ana');
    expect(ledger.holderOf(other, 1000)).toBe('ben');
  });
});

describe('param leases — expiry is read, never fired', () => {
  it('a hold outlives a gap shorter than the window and dies after it', () => {
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    expect(ledger.holderOf(KEY, 1000 + HOLD_MS - 1)).toBe('ana');
    expect(ledger.holderOf(KEY, 1000 + HOLD_MS)).toBeNull();
  });

  it('a live write extends the window from ITS time, not the first one', () => {
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    live(ledger, 'ana', 1400);
    // Would already have expired had the window still run from 1000.
    expect(ledger.holderOf(KEY, 1700)).toBe('ana');
    expect(ledger.holderOf(KEY, 2000)).toBeNull();
  });

  it('the same instant reads the same however long the reader looked away', () => {
    // The property a background tab depends on: nothing ticks, so nothing is missed. A client that
    // stops asking for ten seconds and one that asks every frame agree about every instant.
    const ticking = createLeaseLedger();
    const dozing = createLeaseLedger();
    live(ticking, 'ana', 1000);
    live(dozing, 'ana', 1000);
    for (let rt = 1000; rt <= 3000; rt += 16) ticking.holderOf(KEY, rt);
    for (const rt of [1200, 1599, 1600, 3000]) {
      expect(dozing.holderOf(KEY, rt)).toBe(ticking.holderOf(KEY, rt));
    }
    expect(dozing.holderOf(KEY, 3000)).toBeNull();
  });

  it('a hand that vanished mid-gesture frees the control by the window alone', () => {
    // No commit ever arrives — the tab closed. Nobody announces the release.
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    expect(live(ledger, 'ben', 1400)).toBe(false);
    expect(live(ledger, 'ben', 1700)).toBe(true);
    expect(ledger.holderOf(KEY, 1700)).toBe('ben');
  });

  it('reports when the soonest hold expires, and nothing once they all have', () => {
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    live(ledger, 'ben', 1200, leaseKey('1', 'x', 'dim-1'));
    expect(ledger.nextExpiryRt(1200)).toBe(1000 + HOLD_MS);
    expect(ledger.nextExpiryRt(1700)).toBe(1200 + HOLD_MS);
    expect(ledger.nextExpiryRt(3000)).toBeNull();
  });
});

describe('param leases — writes that are not gestures', () => {
  it('a lone commit passes on a free control and locks nothing', () => {
    // A keypad entry is one commit with no gesture around it; it must not leave a knob looking held.
    const ledger = createLeaseLedger();
    expect(commit(ledger, 'ana', 1000)).toBe(true);
    expect(ledger.holderOf(KEY, 1000)).toBeNull();
    expect(live(ledger, 'ben', 1001)).toBe(true);
  });

  it('a lone commit is refused while another hand is on the control', () => {
    // Otherwise a typed value jumps the knob out from under the hand that is dragging it.
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    expect(commit(ledger, 'ben', 1010)).toBe(false);
    expect(ledger.holderOf(KEY, 1010)).toBe('ana');
  });
});

describe('param leases — every client folds the same stream', () => {
  it('two clients folding the same order agree, including on their own writes', () => {
    // The whole point of the relay echoing a write back to its sender: a client that skipped its
    // own messages would fold a different stream and be the one that disagreed.
    const stream: LeaseEvent[] = [
      { key: KEY, clientId: 'ana', intent: 'live', rt: 1000 },
      { key: KEY, clientId: 'ben', intent: 'live', rt: 1005 },
      { key: KEY, clientId: 'ana', intent: 'live', rt: 1100 },
      { key: KEY, clientId: 'ana', intent: 'commit', rt: 1200 },
      { key: KEY, clientId: 'ben', intent: 'live', rt: 1210 },
    ];
    const anas = createLeaseLedger();
    const bens = createLeaseLedger();
    const anaVerdicts = stream.map((e) => anas.apply(e));
    const benVerdicts = stream.map((e) => bens.apply(e));
    expect(anaVerdicts).toEqual(benVerdicts);
    expect(anaVerdicts).toEqual([true, false, true, true, true]);
    expect(anas.holderOf(KEY, 1210)).toBe('ben');
    expect(bens.holderOf(KEY, 1210)).toBe('ben');
  });

  it('canWrite answers for the asker: free, mine, or someone else’s', () => {
    const ledger = createLeaseLedger();
    expect(ledger.canWrite(KEY, 'ana', 1000)).toBe(true);
    live(ledger, 'ana', 1000);
    expect(ledger.canWrite(KEY, 'ana', 1010)).toBe(true);
    expect(ledger.canWrite(KEY, 'ben', 1010)).toBe(false);
    expect(ledger.canWrite(KEY, 'ben', 1600)).toBe(true);
  });
});

describe('param leases — a member who left', () => {
  it('drops their holds instead of leaving them to time out', () => {
    const ledger = createLeaseLedger();
    live(ledger, 'ana', 1000);
    live(ledger, 'ana', 1000, leaseKey('0', 'y', 'dim-1'));
    live(ledger, 'ben', 1000, leaseKey('1', 'x', 'dim-1'));
    ledger.forget('ana');
    expect(ledger.holderOf(KEY, 1000)).toBeNull();
    expect(ledger.holderOf(leaseKey('0', 'y', 'dim-1'), 1000)).toBeNull();
    expect(ledger.holderOf(leaseKey('1', 'x', 'dim-1'), 1000)).toBe('ben');
  });
});

describe('param leases — junk in the stream', () => {
  it('refuses an event with no sender or no relay time rather than opening a hold', () => {
    const ledger = createLeaseLedger();
    expect(ledger.apply({ key: KEY, clientId: '', intent: 'live', rt: 1000 })).toBe(false);
    expect(ledger.apply({ key: KEY, clientId: 'ana', intent: 'live', rt: undefined as unknown as number })).toBe(false);
    expect(ledger.holderOf(KEY, 1000)).toBeNull();
  });
});
