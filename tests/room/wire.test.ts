import { describe, it, expect } from 'vitest';
import {
  paramAddress,
  dimensionAddress,
  transportAddress,
  seekAddress,
  cameraAddress,
  viewAddress,
  loopSizeAddress,
  nativeTempoAddress,
  downbeatAddress,
  launchGridAddress,
  parseAddress,
  clipAddress,
  clipLaunchAddress,
  createEnvelopeStamper,
  createSeqTracker,
  nextBarBeat,
  nextBeat,
  delayMsToBeat,
  grantsFromWire,
  grantHolders,
} from '../../src/room/wire';

describe('room wire addresses', () => {
  it('builds and parses the routed address forms', () => {
    expect(parseAddress(paramAddress('0', 'x', 'EW::II'))).toEqual({
      kind: 'param',
      wireVoiceId: '0',
      axis: 'x',
      dimensionId: 'EW::II',
    });
    expect(parseAddress(dimensionAddress('1'))).toEqual({ kind: 'dimension', wireVoiceId: '1' });
    expect(parseAddress(transportAddress('1', 'start'))).toEqual({
      kind: 'transport-start',
      wireVoiceId: '1',
    });
    expect(parseAddress(transportAddress('0', 'stop'))).toEqual({
      kind: 'transport-stop',
      wireVoiceId: '0',
    });
    expect(parseAddress(seekAddress('2'))).toEqual({ kind: 'seek', wireVoiceId: '2' });
    expect(parseAddress(cameraAddress('1'))).toEqual({ kind: 'camera', wireVoiceId: '1' });
    expect(parseAddress(viewAddress('1'))).toEqual({ kind: 'view', wireVoiceId: '1' });
    expect(parseAddress('/session/tempo')).toEqual({ kind: 'session-tempo' });
  });

  it('builds and parses the shared-grid + loop-size forms', () => {
    // The two projection INPUTS — the divisor and the origin of beat -> playhead — plus the launch
    // grid and the loop-size selection.
    expect(parseAddress(nativeTempoAddress('0'))).toEqual({ kind: 'native-tempo', wireVoiceId: '0' });
    expect(parseAddress(downbeatAddress('1'))).toEqual({ kind: 'downbeat', wireVoiceId: '1' });
    expect(parseAddress(launchGridAddress('2'))).toEqual({ kind: 'launch-grid', wireVoiceId: '2' });
    expect(parseAddress(loopSizeAddress('3'))).toEqual({ kind: 'loop-size', wireVoiceId: '3' });
    // The size sits under `loop/` beside the range + enable it accompanies, and does not disturb them.
    expect(parseAddress('/voice/0/loop/range')).toEqual({ kind: 'loop-range', wireVoiceId: '0' });
    expect(parseAddress('/voice/0/loop/enable')).toEqual({ kind: 'loop-enable', wireVoiceId: '0' });
    expect(parseAddress('/voice/0/loop/nonsense')).toBeNull();
  });

  it('parses an older peer\'s device-sensor enable (read, never written)', () => {
    expect(parseAddress('/voice/0/sensor/x/enable')).toEqual({
      kind: 'sensor', wireVoiceId: '0', axis: 'x',
    });
    // `enable` is the only field there is, and an address that names another one routes to nothing
    // rather than being read as the enable.
    expect(parseAddress('/voice/0/sensor/x/calibrate')).toBeNull();
    expect(parseAddress('/voice/0/sensor/x')).toBeNull();
  });

  it('ignores unknown/malformed addresses (forward compatible)', () => {
    expect(parseAddress('/voice/0/unknown')).toBeNull();
    expect(parseAddress('/voice//param/x/EW::I')).toBeNull();
    // A seek is its OWN address, not a transport sub-kind — the old shape stays unroutable.
    expect(parseAddress('/voice/0/transport/seek')).toBeNull();
    expect(parseAddress('/player/param/x/EW::I')).toBeNull();
    expect(parseAddress(42)).toBeNull();
    expect(parseAddress(null)).toBeNull();
  });

  it('addresses a clip by place, and its launch', () => {
    expect(parseAddress(clipAddress('0', 'EW::I', 3))).toEqual({ kind: 'clip', wireVoiceId: '0', dimensionId: 'EW::I', place: 3 });
    expect(parseAddress(clipAddress('0', 'EW::I', 15))).toEqual({ kind: 'clip', wireVoiceId: '0', dimensionId: 'EW::I', place: 15 });
    expect(parseAddress(clipLaunchAddress('0', 'EW::I'))).toEqual({ kind: 'clip-launch', wireVoiceId: '0', dimensionId: 'EW::I' });
    // A dimension's one clip (the old shape) and a place that is no place stay unroutable.
    expect(parseAddress('/voice/0/clip/EW::I')).toBeNull();
    expect(parseAddress('/voice/0/clip/EW::I/03')).toBeNull();
    expect(parseAddress('/voice/0/clip/EW::I/x')).toBeNull();
  });
});

describe('envelope stamper', () => {
  it('stamps t, session-relative st, and a monotonic per-sender seq', () => {
    let t = 1_000;
    const stamp = createEnvelopeStamper({ now: () => t, getSessionEpoch: () => 400 });
    const a = stamp({ type: 'player:param' });
    t = 1_250;
    const b = stamp({ type: 'player:param' });
    expect(a).toMatchObject({ type: 'player:param', t: 1_000, st: 600, seq: 1 });
    expect(b).toMatchObject({ t: 1_250, st: 850, seq: 2 });
  });

  it('sends a null st before the session epoch is known', () => {
    const stamp = createEnvelopeStamper({ now: () => 5, getSessionEpoch: () => null });
    expect(stamp({}).st).toBeNull();
  });
});

describe('seq tracker', () => {
  it('detects in-order, gaps, and stale duplicates per sender independently', () => {
    const tracker = createSeqTracker();
    expect(tracker.track('a', 1, 10)).toBe('ok'); // first message: any seq is a valid stream head
    expect(tracker.track('a', 1, 11)).toBe('ok');
    expect(tracker.track('a', 1, 13)).toBe('gap'); // 12 missed
    expect(tracker.track('a', 1, 13)).toBe('stale'); // duplicate
    expect(tracker.track('a', 1, 12)).toBe('stale'); // late arrival of the missed one
    expect(tracker.track('a', 1, 14)).toBe('ok');
    expect(tracker.track('b', 1, 1)).toBe('ok'); // second sender: its own counter
  });

  it('a sender on a NEW connection starts counting again, and is heard', () => {
    // A client numbers its own messages from one on every connection. Read as one long series, a
    // returning member's restarted stream is thousands of duplicates and every write in it is
    // dropped — on the peers that were connected through the rebind, and not on the others.
    const tracker = createSeqTracker();
    expect(tracker.track('a', 1, 50)).toBe('ok');
    expect(tracker.track('a', 2, 1)).toBe('ok');
    expect(tracker.track('a', 2, 2)).toBe('ok');
    expect(tracker.track('a', 2, 2)).toBe('stale'); // …and the new stream is tracked normally
  });

  it('forgets a sender so a returning peer starts a fresh stream', () => {
    const tracker = createSeqTracker();
    tracker.track('a', 1, 50);
    tracker.forget('a');
    expect(tracker.track('a', 1, 1)).toBe('ok');
  });

  it('treats a message with no seq as ok without advancing', () => {
    const tracker = createSeqTracker();
    expect(tracker.track('a', 1, undefined as unknown as number)).toBe('ok');
    expect(tracker.track('a', 1, 5)).toBe('ok');
    expect(tracker.track('a', 1, 6)).toBe('ok');
  });
});

describe('shared-beat scheduling math', () => {
  it('lands on the next bar boundary', () => {
    // 120 bpm → 500ms per beat; at beat 5.5 in 4/4 the next bar is beat 8.
    expect(nextBarBeat({ beatNow: 5.5, beatsPerBar: 4, bpm: 120 })).toBe(8);
  });

  it('rolls a whole bar when the boundary is inside the slack window', () => {
    // Beat 7.99 at 120 bpm → 5ms to the bar: too tight, roll to beat 12.
    expect(nextBarBeat({ beatNow: 7.99, beatsPerBar: 4, bpm: 120 })).toBe(12);
  });

  it('quantizes stops to the next whole beat', () => {
    expect(nextBeat({ beatNow: 5.2, bpm: 120 })).toBe(6);
    expect(nextBeat({ beatNow: 5.995, bpm: 120 })).toBe(7); // slack roll
  });

  it('converts a target beat to wall-clock delay (negative when already passed)', () => {
    expect(delayMsToBeat({ beatNow: 6, targetBeat: 8, bpm: 120 })).toBe(1_000);
    expect(delayMsToBeat({ beatNow: 9, targetBeat: 8, bpm: 120 })).toBe(-500);
    expect(delayMsToBeat({ beatNow: 9, targetBeat: 8, bpm: 0 })).toBeNull();
  });

  it('returns null for unusable inputs', () => {
    expect(nextBarBeat({ beatNow: NaN, beatsPerBar: 4, bpm: 120 })).toBeNull();
    expect(nextBarBeat({ beatNow: 1, beatsPerBar: 0, bpm: 120 })).toBeNull();
    expect(nextBarBeat({ beatNow: 1, beatsPerBar: 4, bpm: -3 })).toBeNull();
  });
});

describe('grantsFromWire', () => {
  it('reads a multi-holder grant map', () => {
    expect(grantsFromWire({ grants: { 0: { a: {}, b: {} }, 1: { b: {} } } })).toEqual({
      0: { a: {}, b: {} },
      1: { b: {} },
    });
  });

  it('drops an unheld voice from the map rather than carrying it empty', () => {
    // Absent, never present-and-empty — every reader then asks one question, not two.
    expect(grantsFromWire({ grants: { 0: { a: {} }, 1: {} } })).toEqual({ 0: { a: {} } });
  });

  it('treats a `__proto__` client id as a real holder, like the relay does', () => {
    // The relay builds holders with a computed literal, which makes `__proto__` an own property and
    // so a genuine holder free to write. Assigning it onto an ordinary object here would instead run
    // the inherited setter and create no own property, leaving the two ends disagreeing about who is
    // driving. Nobody should ever have this id — but the two ends must not disagree if one does.
    const grants = grantsFromWire({ grants: { 0: JSON.parse('{"__proto__":{}}') } });
    expect(Object.prototype.hasOwnProperty.call(grants!['0'], '__proto__')).toBe(true);
    expect(Object.keys(grants!['0'])).toEqual(['__proto__']);
    expect([...grantHolders(grants)]).toEqual(['__proto__']);
  });

  it('says nothing (null) when the message states nothing about grants', () => {
    expect(grantsFromWire({})).toBeNull();
    expect(grantsFromWire({ grants: null })).toBeNull();
    expect(grantsFromWire(undefined as unknown as { grants?: unknown })).toBeNull();
  });

  it('distinguishes an empty map (nobody holds anything) from silence', () => {
    expect(grantsFromWire({ grants: {} })).toEqual({});
  });

  it('collects every holder across the map, without duplicates', () => {
    const grants = { 0: { a: {}, b: {} }, 1: { b: {} }, 2: {} };
    expect([...grantHolders(grants)].sort()).toEqual(['a', 'b']);
    expect(grantHolders(null).size).toBe(0);
  });
});
