// @vitest-environment jsdom
/**
 * The manual audio offset is applied as a PLAYHEAD LEAD, not a fire-delay.
 *
 * The offset leads the aligned source read-head so this device's audio comes out earlier
 * (output-latency compensation). It lives in the one owner of the beat→playhead mapping
 * (`Deck.computeAlignedSourcePositionMs`), so it survives the re-alignment at quantized-start
 * fire time and every periodic re-align — the reason a fire-delay shift would have been a no-op.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Deck's tempo seeding reads the real syncCoordinator singleton; the align gate itself reads the
// deck's joined-shared-clock state (stubbed per adapter below).
vi.mock('../../src/sync/SyncCoordinator', () => {
  const syncCoordinator = { isEnabled: true, getCurrentBeat: () => 0 };
  return { syncCoordinator };
});

import { Deck } from '../../src/voice/Deck';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import { syncCoordinator } from '../../src/sync/SyncCoordinator';
import {
  setManualAudioOffsetMs,
  __resetAudioOffsetCacheForTests,
} from '../../src/config/audioOffset';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

// A deck with a known beat→source mapping. beat 5 at native 120bpm, grid start 0:
//   sourceTimeSec = 0 + (5-1) * (60/120) = 2.0s → 2000ms
// baseRate 2 = the deck's transport at 240 over native 120 (followRatio 2).
function makeGrid({ baseRate = 1 }: { baseRate?: number } = {}) {
  const deck = new Deck({
    voiceId: null,
    collection: true,
    trackData: { track: { metadata: { trackBpm: 120 } } },
  });
  if (baseRate !== 1) deck.setTempo(120 * baseRate);
  deck.getCurrentSyncBeat = () => 5;
  return deck;
}

afterEach(() => {
  setManualAudioOffsetMs(0, { persist: false });
  __resetAudioOffsetCacheForTests();
});

describe('Deck.computeAlignedSourcePositionMs — outputLeadMs (playhead lead)', () => {
  it('offset 0 (default) leaves the aligned position untouched', () => {
    expect(makeGrid().computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(2000, 6);
    expect(makeGrid().computeAlignedSourcePositionMs({ durationMs: 100_000, outputLeadMs: 0 })).toBeCloseTo(2000, 6);
  });

  it('a positive lead advances the read-head (plays ahead → earlier acoustically)', () => {
    // +150 ms of WALL lead at rate 1 → +150 ms of source → 2150
    expect(makeGrid().computeAlignedSourcePositionMs({ durationMs: 100_000, outputLeadMs: 150 })).toBeCloseTo(2150, 6);
  });

  it('a negative lead retards the read-head (plays behind → later acoustically)', () => {
    expect(makeGrid().computeAlignedSourcePositionMs({ durationMs: 100_000, outputLeadMs: -100 })).toBeCloseTo(1900, 6);
  });

  it('scales wall-ms → source by the sync playback rate (baseRate)', () => {
    // rate 2: 150 ms of wall time is 300 ms of source → 2300
    expect(makeGrid({ baseRate: 2 }).computeAlignedSourcePositionMs({ durationMs: 100_000, outputLeadMs: 150 })).toBeCloseTo(2300, 6);
  });

  it('wraps the led position within the loop range', () => {
    // loop [0,2000): base 2000 wraps to 0; +150 lead → 150
    const led = makeGrid().computeAlignedSourcePositionMs({
      durationMs: 100_000,
      loopRange: { start: 0, end: 2000 },
      outputLeadMs: 150,
    });
    expect(led).toBeCloseTo(150, 6);
  });
});

describe('Deck.leadSourcePositionMs (shared by start + seek)', () => {
  it('is a pure no-op for a zero lead — returns the raw ms unchanged (not even re-wrapped)', () => {
    const w = makeGrid();
    expect(w.leadSourcePositionMs(123456, { durationMs: 1000, outputLeadMs: 0 })).toBe(123456);
  });

  it('advances by outputLeadMs × rate and wraps within the track', () => {
    expect(makeGrid().leadSourcePositionMs(1000, { durationMs: 100_000, outputLeadMs: 150 })).toBeCloseTo(1150, 6);
    expect(makeGrid({ baseRate: 2 }).leadSourcePositionMs(1000, { durationMs: 100_000, outputLeadMs: 150 })).toBeCloseTo(1300, 6);
  });

  // Playback stopping at the track end after a rewind. The wrap is modular, so a NEGATIVE lead applied at or near the track start used to come
  // back round at the END — a track opened on its last frames plays for an instant and stops. Both
  // readers of this method hit it: the seek path, and the beat→playhead alignment that re-applies the
  // lead at every start (which is what undid a rewind the seek had already got right).
  it('answers with the START, not the end, when a negative lead carries the position past zero', () => {
    expect(makeGrid().leadSourcePositionMs(0, { durationMs: 100_000, outputLeadMs: -56 })).toBe(0);
    expect(makeGrid().leadSourcePositionMs(20, { durationMs: 100_000, outputLeadMs: -56 })).toBe(0);
    // rate 2 doubles the wall→source lead, so -56 ms of wall is -112 ms of source.
    expect(makeGrid({ baseRate: 2 }).leadSourcePositionMs(100, { durationMs: 100_000, outputLeadMs: -56 })).toBe(0);
  });

  it('still leads normally when a negative lead stays inside the track', () => {
    expect(makeGrid().leadSourcePositionMs(5000, { durationMs: 100_000, outputLeadMs: -56 })).toBeCloseTo(4944, 6);
  });

  it('leaves the wrap alone inside a loop, where cycling is what the range means', () => {
    // loop [1000,3000): 1020 led by -56 wraps to 2964, still inside the loop — not clamped to 0.
    expect(makeGrid().leadSourcePositionMs(1020, {
      durationMs: 100_000,
      loopRange: { start: 1000, end: 3000 },
      outputLeadMs: -56,
    })).toBeCloseTo(2964, 6);
  });
});

describe('the aligned start position gets the same protection as a seek', () => {
  // The regression that kept the stop-at-the-end bug alive after the seek path was fixed: `_settleStartPosition`
  // re-aligns at every start, and the alignment applies the lead again. A voice anchored at the top
  // was therefore carried to the end by the same negative offset the seek had just been saved from.
  it('an aligned position at the top is not flung to the end by a negative offset', () => {
    const deck = makeGrid();
    deck.getCurrentSyncBeat = () => 1; // beat 1 → sourceTimeSec 0 → the very top of the track
    const aligned = deck.computeAlignedSourcePositionMs({ durationMs: 100_000, outputLeadMs: -56 });
    expect(aligned).toBe(0);
  });
});

describe('_alignWrapPlaybackPosition threads the manual offset', () => {
  function makeAdapter({ joined = true }: { joined?: boolean } = {}) {
    const a = Object.create(AudioEngineAdapter.prototype);
    const calls: Record<string, Loose[]> = { compute: [], setPosition: [] };
    a.deck = {
      // The align is gated on a JOINED shared clock: the position it computes comes from the session
      // beat, and with nothing joined that beat is a free-running local count worth aligning to.
      getStatusDetail: () => ({ enabled: true }),
      getSharedClockState: () => (joined ? { joined: true, beatNow: 5, tempoBpm: 120 } : null),
      computeAlignedSourcePositionMs: (opts: Loose) => {
        calls.compute.push(opts);
        // echo a deterministic position that reflects the lead so we can assert setPosition too
        return 2000 + (Number(opts.outputLeadMs) || 0);
      },
    };
    a.getDurationMs = () => 100_000;
    a.playback = {
      getDurationMs: () => 100_000,
      getLoopRange: () => null,
      getCurrentPositionMs: () => 0,
      setPosition: (ms: number) => { calls.setPosition.push(ms); return Promise.resolve(); },
    };
    a.mediaSession = { syncPositionState: () => {} };
    return { a, calls };
  }

  beforeEach(() => {
    (syncCoordinator as Loose).isEnabled = true;
  });

  it('passes the current offset as outputLeadMs and seeks to the led position', async () => {
    setManualAudioOffsetMs(150, { persist: false });
    const { a, calls } = makeAdapter();
    await a._alignWrapPlaybackPosition({ force: true });
    expect(calls.compute.at(-1)).toMatchObject({ outputLeadMs: 150 });
    expect(calls.setPosition.at(-1)).toBe(2150);
  });

  it('offset 0 → outputLeadMs 0 (unchanged alignment)', async () => {
    setManualAudioOffsetMs(0, { persist: false });
    const { a, calls } = makeAdapter();
    await a._alignWrapPlaybackPosition({ force: true });
    expect(calls.compute.at(-1)).toMatchObject({ outputLeadMs: 0 });
    expect(calls.setPosition.at(-1)).toBe(2000);
  });

  it('does nothing when no shared clock is JOINED, even with sync enabled', async () => {
    // The regression this guards: sync on but alone. The session beat is then a free-running local
    // count, so aligning to it would fling the playhead somewhere nobody shares. The own-grid snap
    // owns that case instead.
    (syncCoordinator as Loose).isEnabled = true;
    setManualAudioOffsetMs(150, { persist: false });
    const { a, calls } = makeAdapter({ joined: false });
    await a._alignWrapPlaybackPosition({ force: true });
    expect(calls.compute).toHaveLength(0);
    expect(calls.setPosition).toHaveLength(0);
  });
});

describe('_seekNow carries the manual offset (keeps output-latency compensation across seeks)', () => {
  function makeSeekAdapter({ baseRate = 1, joined = true }: { baseRate?: number; joined?: boolean } = {}) {
    const a = Object.create(AudioEngineAdapter.prototype);
    a.deck = makeGrid({ baseRate });
    // The lead is gated on a JOINED shared clock — with nothing joined there is no session to be
    // early against, and a lead would push the seek off its own-grid boundary.
    a.deck.getStatusDetail = () => ({ enabled: true }); // this voice's sync is on either way
    a.deck.setSharedClockSource(() => (joined ? { joined: true, beatNow: 5, tempoBpm: 120 } : null));
    a.getDurationMs = () => 100_000;
    const seeks: Loose[] = [];
    const positions: Loose[] = [];
    a.transport = { seek: (ms: number) => { seeks.push(ms); return Promise.resolve(); }, clearLoop: () => {} };
    a.playback = {
      getLoopRange: () => null,
      isLooping: () => false,
      getDurationMs: () => 100_000,
      setPosition: (ms: number) => { positions.push(ms); return Promise.resolve(); },
      clearLoop: () => {},
    };
    a.mediaSession = { syncPositionState: () => {} };
    return { a, seeks, positions };
  }

  beforeEach(() => { (syncCoordinator as Loose).isEnabled = true; });

  it('a seek during synced playback lands at target + lead (keeps compensation)', async () => {
    setManualAudioOffsetMs(150, { persist: false });
    const { a, seeks, positions } = makeSeekAdapter();
    await a._seekNow(5000);
    expect(seeks.at(-1)).toBeCloseTo(5150, 6);
    expect(positions.at(-1)).toBeCloseTo(5150, 6);
  });

  it('offset 0 → byte-identical raw seek', async () => {
    setManualAudioOffsetMs(0, { persist: false });
    const { a, seeks, positions } = makeSeekAdapter();
    await a._seekNow(5000);
    expect(seeks.at(-1)).toBe(5000);
    expect(positions.at(-1)).toBe(5000);
  });

  it('nothing joined → raw seek, even with sync enabled', async () => {
    // Sync on but alone: an own-grid seek has just been snapped ONTO a bar boundary, so leading it
    // by the device offset here would knock it straight back off.
    (syncCoordinator as Loose).isEnabled = true;
    setManualAudioOffsetMs(150, { persist: false });
    const { a, seeks, positions } = makeSeekAdapter({ joined: false });
    await a._seekNow(5000);
    expect(seeks.at(-1)).toBe(5000);
    expect(positions.at(-1)).toBe(5000);
  });

  // Playback stopping at the track end after a rewind. A NEGATIVE offset leads backwards, and the deck's wrap is modular — so a rewind to the
  // top came back round at the END of the track and stopped on the spot, a track opened at its last
  // few ms being a track that is over. Reported from a real device sitting on -56.
  it('a rewind to zero under a NEGATIVE offset lands at zero, not at the end of the track', async () => {
    setManualAudioOffsetMs(-56, { persist: false });
    const { a, seeks, positions } = makeSeekAdapter();
    await a._seekNow(0);
    expect(seeks.at(-1)).toBe(0);
    expect(positions.at(-1)).toBe(0);
  });

  it('the same clamp holds once the rate scales the lead past the start', async () => {
    // followRatio 2 doubles the wall→source lead, so -56 ms of wall is -112 ms of source: a seek to
    // 100 ms is still carried before the start and must not wrap either.
    setManualAudioOffsetMs(-56, { persist: false });
    const { a, positions } = makeSeekAdapter({ baseRate: 2 });
    await a._seekNow(100);
    expect(positions.at(-1)).toBe(0);
  });

  it('still leads a negative offset normally when the target stays inside the track', async () => {
    // The clamp is only for targets carried BEFORE the start — ordinary compensation is untouched.
    setManualAudioOffsetMs(-56, { persist: false });
    const { a, positions } = makeSeekAdapter();
    await a._seekNow(5000);
    expect(positions.at(-1)).toBeCloseTo(4944, 6);
  });
});
