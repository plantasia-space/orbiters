// @vitest-environment jsdom
/**
 * Shared timecode at the adapter seam: the drift sampler, the correction ladder it drives, and the
 * room-routed seek that made a shared phase representable at all.
 *
 * The contracts worth pinning here are the ones a unit test of the pure math cannot see:
 *  - the rate has exactly ONE writer — the trim is COMPOSED into it, never written separately;
 *  - a voice whose rate belongs to someone else (reverse, a speed effect) is excluded outright, not
 *    merely denied the gentle rung;
 *  - a seek in a room publishes the ANCHOR and lands on the anchor's PROJECTION, not the literal
 *    number that went over the wire;
 *  - an internal position restore (engine swap) must never reach the room.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/sync/SyncCoordinator', () => {
  const syncCoordinator = {
    isEnabled: true,
    bpm: 120,
    peerCount: 0,
    getCurrentBeat() { return 0; },
  };
  return { syncCoordinator };
});

import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import { DRIFT_TRIM_RATIO, DRIFT_SAMPLE_WINDOW, DRIFT_SAMPLE_PARKED_INTERVAL_MS } from '../../src/sync/drift';
import { setDriftCorrectionDisabled } from '../../src/sync/debugSync';
import { setManualAudioOffsetMs, __resetAudioOffsetCacheForTests } from '../../src/config/audioOffset';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const DURATION_MS = 120_000;

/**
 * A real adapter (private-method brands need a real construction) with its playback, transport and
 * deck replaced by doubles. `expectedMs` is what the deck's projection returns — the test moves
 * `actualMs` away from it to manufacture drift.
 */
function makeAdapter({
  expectedMs = 10_000,
  actualMs = 10_000,
  loopRange = null,
  isLooping = false,
  following = true,
  joined = true,
  reverse = false,
}: { expectedMs?: number; actualMs?: number; loopRange?: Loose; isLooping?: boolean; following?: boolean; joined?: boolean; reverse?: boolean } = {}) {
  const adapter: Loose = new AudioEngineAdapter();
  const rates: Loose[] = [];
  const positions: Loose[] = [];
  // The loop the sink holds: a RANGE it keeps whether or not it is engaged, plus engagement — the
  // shape the real players have, and what lets a loop be held while the playhead is outside it.
  const loop = { range: loopRange, engaged: Boolean(isLooping && loopRange) };
  adapter.playback = {
    isPlaying: () => true,
    isLooping: () => loop.engaged,
    getLoopRange: () => loop.range,
    hasLoopRange: () => loop.range != null,
    getCurrentPositionMs: () => adapter.__actualMs,
    getDurationMs: () => DURATION_MS,
    getPlaybackRate: () => 1,
    setPlaybackRate: (rate: Loose) => rates.push(rate),
    setPosition: async (ms: number) => { positions.push(ms); adapter.__actualMs = ms; },
    isPlaybackReverse: () => reverse,
    clearLoop: vi.fn(() => { loop.range = null; loop.engaged = false; }),
    setLoopRange: vi.fn((startMs, endMs, { active = true }: { active?: boolean } = {}) => {
      loop.range = { start: startMs, end: endMs };
      loop.engaged = Boolean(active);
    }),
    setLoopEnabled: vi.fn((active) => { loop.engaged = Boolean(active); }),
    triggerStop: async () => {},
    dispose: () => {},
  };
  // The loop lives on the ADAPTER; `loop` above is the sink's mirror of it.
  adapter._loop = loopRange ? { start: loopRange.start, end: loopRange.end } : null;
  adapter._loopEnabled = Boolean(isLooping && loopRange);
  adapter.__loop = loop;
  adapter.transport = {
    isRunning: true,
    seek: vi.fn(async () => {}),
    clearLoop: vi.fn(),
    setLoopRange: vi.fn(),
    stop: async () => {},
  };
  adapter.deck = {
    voiceId: 'voice-a',
    following,
    followRatio: 1,
    projectionGeneration: 0,
    seekAnchor: null,
    getStatusDetail: () => ({ enabled: true }),
    getSharedClockState: () => (joined
      ? { joined: true, beatNow: 8, phaseNow: 0, tempoBpm: 120, quantum: 4 }
      : null),
    get launchGridQuarterBeats() { return 4; },
    getCurrentSyncBeat: () => (joined ? 8 + 1 : 1), // the 1-based read over the shared beatNow
    computeAlignedSourcePositionMs: () => adapter.__expectedMs,
    // WHICH regime the shared phase is in is the deck's answer (`Deck.phaseLoopRange`, tested against
    // the real deck in tests/voice/deck.test.js). Here it is injected, so these tests can state
    // "the phase is in the loop" / "the phase has left it" and check that the adapter uses that ONE
    // answer for the expectation, the fold period and the containment test alike. Default: the
    // logical loop it was handed — a voice whose loop is off gets null and folds against the track.
    phaseLoopRange: (loopRange: Loose) => (adapter.__phaseRegime === undefined ? loopRange : adapter.__phaseRegime),
    setSeekAnchor: vi.fn((beat, sourceMs) => { adapter.deck.seekAnchor = { beat, sourceMs }; }),
  };
  adapter.__expectedMs = expectedMs;
  adapter.__actualMs = actualMs;
  adapter.__rates = rates;
  adapter.__positions = positions;
  adapter._playbackState = 'playing';
  adapter.mediaSession = null;
  // Most tests here drive `_sampleDrift` directly, which does not consult sampler ELIGIBILITY (that
  // gates the timer). The few that check arming install a room bridge explicitly.
  return adapter;
}

/** Drive the sampler N times, advancing the playhead each tick so it never reads as stalled. */
function sample(adapter: Loose, times = DRIFT_SAMPLE_WINDOW, stepMs = 500) {
  for (let i = 0; i < times; i += 1) {
    adapter.__actualMs += stepMs;
    adapter.__expectedMs += stepMs;
    adapter._sampleDrift();
  }
}

beforeEach(() => {
  setDriftCorrectionDisabled(false);
});
afterEach(() => {
  setDriftCorrectionDisabled(false);
  vi.restoreAllMocks();
});

describe('drift measurement', () => {
  it('reports the signed error, and needs a full window before it will act', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 10_060 }); // 60 ms AHEAD
    adapter.__actualMs += 0; // keep the offset as constructed
    adapter._sampleDrift();
    expect(adapter.getDriftState().lastMs).toBeCloseTo(60, 6);
    expect(adapter.getDriftState().medianMs).toBeNull(); // one sample decides nothing
    expect(adapter.getDriftState().trim).toBe(0);

    sample(adapter, 2);
    expect(adapter.getDriftState().medianMs).toBeCloseTo(60, 6);
  });

  it('folds against the ENGAGED loop, and ignores markers of a loop that is switched off', () => {
    const range = { start: 0, end: 4000 };
    const engaged = makeAdapter({ loopRange: range, isLooping: true, expectedMs: 3990, actualMs: 10 });
    engaged._sampleDrift();
    // 10 vs 3990 across the loop boundary is 20 ms, not −3980.
    expect(engaged.getDriftState().lastMs).toBeCloseTo(20, 6);

    const off = makeAdapter({ loopRange: range, isLooping: false, expectedMs: 3990, actualMs: 10 });
    off._sampleDrift();
    // Loop off → the inert markers must not supply the period; it folds against the duration.
    expect(off.getDriftState().lastMs).toBeCloseTo(-3980, 6);
  });

  it('folds against the regime the SHARED PHASE is in, so the two sides cannot disagree', () => {
    // Expected is projected against the SAME regime the measurement folds through — the deck's, not
    // whichever loop this client's playhead happens to sit in. Two clients on opposite sides of a
    // loop edge used to project the same anchor through different periods and settle a whole
    // loop-length apart, each reading almost no drift because each was right in its own regime.
    const adapter = makeAdapter({
      loopRange: { start: 0, end: 4000 }, isLooping: true, expectedMs: 1000, actualMs: 9000,
    });
    adapter.__phaseRegime = null; // the room seeked out of the loop: the phase is on the track
    const projectedAgainst: Loose[] = [];
    adapter.deck.computeAlignedSourcePositionMs = ({ loopRange }: Loose) => {
      projectedAgainst.push(loopRange);
      return adapter.__expectedMs;
    };
    adapter._sampleDrift();
    expect(projectedAgainst).toEqual([null]);
    expect(adapter.getDriftState().lastMs).toBeCloseTo(8000, 6);
  });

  it('converges a playhead that has escaped a loop the room is still playing', () => {
    vi.useFakeTimers();
    try {
      // The phase is IN the loop and this playhead is past its end, so it can never arrive on its
      // own. Folding a position outside the loop into the loop's period would report some arbitrary
      // phase, so there is nothing honest to measure — it has to be brought back instead. Left as a
      // skipped sample, this was the state a client never escaped: measuring against the whole track
      // put its correction target outside the loop, which kept it out for good.
      const adapter = makeAdapter({
        loopRange: { start: 0, end: 4000 }, isLooping: true, expectedMs: 1000, actualMs: 9000,
      });
      adapter._sampleDrift();
      expect(adapter.getDriftState().lastMs).toBeNull(); // no bogus number recorded
      expect(adapter._pendingDriftRealign).not.toBeNull(); // brought back on the next bar
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not arm that convergence while correction is switched off', () => {
    vi.useFakeTimers();
    try {
      // The kill switch gates automatic movement. Arming anyway would re-arm on every sample: the
      // correction exits at fire time without recording a cooldown, so nothing would rate-limit it.
      setDriftCorrectionDisabled(true);
      const adapter = makeAdapter({
        loopRange: { start: 0, end: 4000 }, isLooping: true, expectedMs: 1000, actualMs: 9000,
      });
      adapter._sampleDrift();
      adapter._sampleDrift();
      expect(adapter._pendingDriftRealign).toBeNull();
      expect(adapter.__positions).toHaveLength(0);
    } finally {
      setDriftCorrectionDisabled(false);
      vi.useRealTimers();
    }
  });

  it('lets a playhead still travelling TOWARD the loop arrive on its own', () => {
    // A loop drawn ahead of the playhead plays into the range. Until it gets there the two sides are
    // on different laps, so the sample is skipped — but nothing is corrected, and no re-align fires.
    const adapter = makeAdapter({
      loopRange: { start: 6_000, end: 10_000 }, isLooping: true, expectedMs: 7_000, actualMs: 1_000,
    });
    adapter._sampleDrift();
    expect(adapter.getDriftState().lastMs).toBeNull();
    expect(adapter._pendingDriftRealign).toBeNull();
    expect(adapter.__positions).toHaveLength(0);
  });

  it('measures nothing while buffering, unjoined, un-following, or reversed', () => {
    const cases: Array<[string, () => Loose]> = [
      ['buffering', () => { const a = makeAdapter({ actualMs: 10_060 }); a._bufferingState = { isBuffering: true }; return a; }],
      ['unjoined', () => makeAdapter({ actualMs: 10_060, joined: false })],
      ['not following', () => makeAdapter({ actualMs: 10_060, following: false })],
      ['reversed', () => makeAdapter({ actualMs: 10_060, reverse: true })],
    ];
    for (const [label, build] of cases) {
      const adapter = build();
      adapter._sampleDrift();
      expect(adapter.getDriftState().lastMs, label).toBeNull();
    }
  });

  it('treats a playhead that has not moved as stalled, not as drift', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 10_060 });
    adapter._sampleDrift();
    expect(adapter.getDriftState().lastMs).toBeCloseTo(60, 6);
    // Same position on the next tick while "playing" → a stall. The window is dropped, not extended.
    adapter.__expectedMs += 500;
    adapter._sampleDrift();
    expect(adapter.getDriftState().medianMs).toBeNull();
  });
});

describe('the correction ladder', () => {
  it('composes the trim into the ONE rate writer rather than writing the rate itself', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 9_940 }); // 60 ms BEHIND
    sample(adapter);
    expect(adapter.getDriftState().trim).toBeCloseTo(DRIFT_TRIM_RATIO, 6); // behind → speed up
    // The rate that actually reached the sink is the deck's ratio WITH the trim folded in.
    expect(adapter.__rates.at(-1)).toBeCloseTo(1 * (1 + DRIFT_TRIM_RATIO), 6);
  });

  it('leaves the audio alone inside the tolerance', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 10_005 });
    sample(adapter);
    expect(adapter.getDriftState().trim).toBe(0);
    expect(adapter.__rates).toHaveLength(0);
  });

  it('arms a bar-aligned re-align past the trim ceiling — never a jump the moment it is noticed', () => {
    vi.useFakeTimers();
    try {
      const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 10_400 }); // 400 ms ahead
      sample(adapter);
      expect(adapter._pendingDriftRealign).toBeNull(); // one over-median is not enough
      sample(adapter, 1);
      expect(adapter._pendingDriftRealign).not.toBeNull();
      expect(adapter.__positions).toHaveLength(0); // still waiting for the bar
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a pending re-align when the projection it was armed against moves', async () => {
    vi.useFakeTimers();
    try {
      const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 10_400 });
      sample(adapter, DRIFT_SAMPLE_WINDOW + 1);
      const pending = adapter._pendingDriftRealign;
      expect(pending).not.toBeNull();
      adapter.deck.projectionGeneration += 1; // e.g. the track's native tempo was edited
      await adapter._fireDriftRealign(pending);
      expect(adapter.transport.seek).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('measures but never corrects while the kill switch is engaged, and leaves no trim behind', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 9_940 });
    sample(adapter);
    expect(adapter.getDriftState().trim).toBeCloseTo(DRIFT_TRIM_RATIO, 6);

    adapter.clearDriftCorrection(); // what the kill switch calls on every voice
    expect(adapter.getDriftState().trim).toBe(0);
    expect(adapter.__rates.at(-1)).toBeCloseTo(1, 6); // the baseline was restored, not left trimmed

    setDriftCorrectionDisabled(true);
    sample(adapter, DRIFT_SAMPLE_WINDOW);
    expect(adapter.getDriftState().medianMs).not.toBeNull(); // the number stays observable…
    expect(adapter.getDriftState().trim).toBe(0); // …but nothing touches the audio
  });

  it('stops the sampler with playback and never resumes on a stale trim', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 9_940 });
    adapter._startDriftSampler();
    sample(adapter);
    expect(adapter.getDriftState().trim).toBeCloseTo(DRIFT_TRIM_RATIO, 6);
    adapter._updatePlaybackState('paused', { source: 'test' });
    expect(adapter.getDriftState().sampling).toBe(false);
    expect(adapter.getDriftState().trim).toBe(0);
  });
});

describe('room-routed seek', () => {
  function withRoom(adapter: Loose, { canControl = true }: { canControl?: boolean } = {}) {
    const published: Loose[] = [];
    adapter.setRoomTransportBridge({
      canControl: () => canControl,
      publishStart: () => {},
      publishStop: () => {},
      publishSeek: (beat: Loose, ms: number) => published.push([beat, ms]),
    });
    return published;
  }

  it('publishes the anchor a holder seek establishes and schedules against that same beat', async () => {
    vi.useFakeTimers();
    try {
      const adapter = makeAdapter();
      const published = withRoom(adapter);
      await adapter.seekToMilliseconds(42_000);
      // beatNow 8 on a 4-beat grid → the next shared bar is 12; the RAW target rides along with it.
      expect(published).toEqual([[12, 42_000]]);
      expect(adapter._pendingQuantizedSeek).not.toBeNull(); // armed for that bar, not applied now
      expect(adapter.transport.seek).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('anchors a room seek on THIS DECK\'S launch grid, not a forced bar', async () => {
    // The grid must mean the same thing online as it does alone, or the instrument changes character
    // the moment someone else joins.
    vi.useFakeTimers();
    try {
      const adapter = makeAdapter(); // beatNow 8, grid 4 quarter-beats
      const published = withRoom(adapter);
      await adapter.seekToMilliseconds(42_000);
      expect(published).toEqual([[12, 42_000]]); // next 4-beat boundary

      // Grid 'none' takes the smallest shared boundary — a quarter note — not a whole bar.
      const free = makeAdapter();
      Object.defineProperty(free.deck, 'launchGridQuarterBeats', { get: () => 0 });
      const freePublished = withRoom(free);
      await free.seekToMilliseconds(42_000);
      expect(freePublished).toEqual([[9, 42_000]]); // beat 8 → next whole beat
    } finally {
      vi.useRealTimers();
    }
  });

  it('a seek OUTSIDE the loop leaves the loop instead of wrapping back into it', async () => {
    // Projecting the target through the loop folded it straight back inside, so the playhead just
    // kept looping and the seek looked ignored.
    const adapter = makeAdapter({ loopRange: { start: 0, end: 4000 }, isLooping: true });
    withRoom(adapter);
    // The anchor this seek adopts sits past the loop's end, so the deck reports the shared phase as
    // being on the TRACK — that is what "the room left this loop" looks like to every client.
    adapter.__phaseRegime = null;
    const project = vi.fn(({ loopRange }) => (loopRange ? 1_500 : 42_000));
    adapter.deck.computeAlignedSourcePositionMs = project;
    await adapter.seekToMilliseconds(42_000, { roomRemote: true, atSharedBeat: 4 });
    // Projected against the TRACK, not the loop — the loop must not fold the target back inside.
    expect(project).toHaveBeenCalledWith(expect.objectContaining({ loopRange: null }));
    expect(adapter.transport.seek).toHaveBeenCalledWith(42_000);
    // Released so the playhead can play on — but only DISENGAGED. The range is still there, still
    // drawn, and engages again by itself when the playhead comes back.
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.playback.clearLoop).not.toHaveBeenCalled();
    expect(adapter.getLoopRange()).toEqual({ start: 0, end: 4000 });

    // A target INSIDE the loop still projects through it, so a correction stays in phase.
    const inside = makeAdapter({ loopRange: { start: 0, end: 4000 }, isLooping: true });
    withRoom(inside);
    const projectInside = vi.fn(({ loopRange }) => (loopRange ? 1_500 : 42_000));
    inside.deck.computeAlignedSourcePositionMs = projectInside;
    await inside.seekToMilliseconds(2_000, { roomRemote: true, atSharedBeat: 4 });
    expect(projectInside).toHaveBeenCalledWith(
      expect.objectContaining({ loopRange: { start: 0, end: 4000 } }),
    );
  });

  it('reports the loop a seek has left as HELD, not as gone', async () => {
    // A snapshot taken while the playhead is outside the loop used to publish "no loop", which
    // deleted the loop on every OTHER client for good — the owner kept theirs because nobody applies
    // their own snapshot. What it publishes is the loop the user DREW, engaged or waiting.
    const adapter = makeAdapter({ loopRange: { start: 0, end: 4000 }, isLooping: true });
    expect(adapter.getSharedLoopState()).toEqual({ startMs: 0, endMs: 4000, enabled: true });

    await adapter._seekNow(20_000); // out of the loop: released, but still ours
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.getSharedLoopState()).toEqual({ startMs: 0, endMs: 4000, enabled: true });

    adapter.clearLoop();
    expect(adapter.getSharedLoopState()).toBeNull(); // genuinely no loop
  });

  it('a client that cannot control the deck still runs the loop, and never invents one', () => {
    // Every client renders every deck. Engagement is derived locally from the range the holder
    // published and this client's own playhead, so there is nothing for a non-holder to decide and
    // nothing to race: no local default, no publish, and no way for the two sides to disagree.
    const adapter = makeAdapter();
    adapter.setRoomLoopBridge({ canControl: () => false, publishRange: vi.fn() });

    adapter.setLoopRange(0, 4_000, { active: true }); // a local edit here is not this client's to make
    expect(adapter.playback.setLoopRange).not.toHaveBeenCalled();

    adapter.setLoopRange(0, 4_000, { active: true, roomRemote: true }); // the holder's loop arrives
    adapter.__actualMs = 1_000;
    adapter._resolveLoopEngagement();
    expect(adapter.playback.isLooping()).toBe(true);
    expect(adapter._roomLoop.publishRange).not.toHaveBeenCalled();
  });

  it('drops a non-holder seek — the same ownership rule transport uses', async () => {
    const adapter = makeAdapter();
    const published = withRoom(adapter, { canControl: false });
    await adapter.seekToMilliseconds(42_000);
    expect(published).toEqual([]);
    expect(adapter.transport.seek).not.toHaveBeenCalled();
  });

  it('publishes a NULL-beat seek when the deck is off the shared pulse', async () => {
    // SYNC off (or no joined clock) means nothing is beat-locked, so there is no boundary to wait
    // for — but every client still renders this deck, so the move must replicate or they hear
    // different music. "Now, everywhere": the same convention transport start/stop use.
    const adapter = makeAdapter({ joined: false });
    const published = withRoom(adapter);
    await adapter.seekToMilliseconds(42_000);
    expect(published).toEqual([[null, 42_000]]);
    expect(adapter.transport.seek).toHaveBeenCalledWith(42_000); // applied immediately, not deferred
  });

  it('applies a remote NULL-beat seek immediately instead of re-quantizing it locally', async () => {
    const adapter = makeAdapter({ joined: false });
    withRoom(adapter);
    await adapter.seekToMilliseconds(9_000, { roomRemote: true, atSharedBeat: null });
    expect(adapter.transport.seek).toHaveBeenCalledWith(9_000);
  });

  it('reports WHY it is not sampling, so a null reading is never ambiguous', () => {
    const adapter = makeAdapter({ joined: false });
    const state = adapter.getDriftState();
    expect(state).toMatchObject({ sampling: false, clockJoined: false, playing: true });
    expect(state.medianMs).toBeNull(); // "no reading", and the flags say which precondition failed
  });

  it('lands on the anchor PROJECTION, not the number that came over the wire', async () => {
    const adapter = makeAdapter();
    withRoom(adapter);
    adapter.__expectedMs = 55_555; // where the projection says beat-now actually is
    // A remote seek whose beat has already passed (late delivery) applies immediately.
    await adapter.seekToMilliseconds(42_000, { roomRemote: true, atSharedBeat: 4 });
    expect(adapter.deck.setSeekAnchor).toHaveBeenCalledWith(4, 42_000);
    expect(adapter.transport.seek).toHaveBeenCalledWith(55_555);
  });

  it('lands on the raw target when there is no live phase to project into', async () => {
    const adapter = makeAdapter();
    adapter.playback.isPlaying = () => false;
    withRoom(adapter);
    await adapter.seekToMilliseconds(42_000, { roomRemote: true, atSharedBeat: 4 });
    expect(adapter.transport.seek).toHaveBeenCalledWith(42_000);
  });

  it('a USER seek REPLACES the anchor, so the sampler cannot pull it back', async () => {
    // The failure this prevents: without a new anchor the projection still points at the grid
    // marker, so the very next samples read the user's own seek as drift and correct it away.
    const adapter = makeAdapter();
    await adapter.seekToMilliseconds(42_000); // no room bridge → the local quantized path
    const pending = adapter._pendingQuantizedSeek;
    expect(pending).not.toBeNull(); // armed for the bar; the anchor belongs to FIRE time, not now
    expect(adapter.deck.setSeekAnchor).not.toHaveBeenCalled();

    await adapter._firePendingQuantizedSeek(pending);
    expect(adapter.deck.setSeekAnchor).toHaveBeenCalledWith(8, 42_000);
  });

  it('a CORRECTION re-states the anchor rather than replacing it', async () => {
    const adapter = makeAdapter();
    adapter.deck.setSeekAnchor(8, 30_000);
    adapter.deck.setSeekAnchor.mockClear();
    await adapter.realignToSharedPhase();
    expect(adapter.deck.setSeekAnchor).not.toHaveBeenCalled();
    expect(adapter.transport.seek).toHaveBeenCalled();
  });

  it('a system restore neither re-anchors nor re-leads an already-led playhead', async () => {
    // The restore argument is READ FROM the playhead, so it is already on the current phase and
    // already carries this device's output lead. Treating it as a fresh raw target would let an
    // engine swap silently redefine the room's phase AND shift the playhead by the offset twice.
    const adapter = makeAdapter();
    adapter.playback.isPlaying = () => false;
    setManualAudioOffsetMs(150, { persist: false });
    try {
      await adapter.seekToMilliseconds(7_000, { system: true });
      expect(adapter.deck.setSeekAnchor).not.toHaveBeenCalled();
      expect(adapter.transport.seek).toHaveBeenCalledWith(7_000); // not 7_150
    } finally {
      setManualAudioOffsetMs(0, { persist: false });
      __resetAudioOffsetCacheForTests();
    }
  });

  it('keeps an internal position restore out of the room', async () => {
    // The engine-swap / buffered-reload restores run against a stopped engine and put THIS client's
    // playhead back where it already was — they are not a musical decision anyone else should hear.
    const adapter = makeAdapter();
    adapter.playback.isPlaying = () => false;
    const published = withRoom(adapter);
    await adapter.seekToMilliseconds(7_000, { system: true });
    expect(published).toEqual([]);
    expect(adapter.transport.seek).toHaveBeenCalledWith(7_000);
  });
});

describe('the position the user placed', () => {
  function stopped(adapter: Loose) {
    adapter.playback.isPlaying = () => false;
    return adapter;
  }

  it('starts EXACTLY where the playhead was put, with no launch snap and no count-in', async () => {
    // Setting a start position and pressing play moved the playhead onto the nearest launch-grid
    // boundary and counted out a bar first. "Start here" cannot mean "start a third of a second
    // earlier, in a bar's time".
    const adapter = stopped(makeAdapter({ joined: false, actualMs: 0 }));
    adapter.deck.snapToOwnGridMs = () => 4_938; // the grid would pull the start back to here
    await adapter._seekNow(5_300, { placed: true }); // the flag a seek a person asked for carries
    expect(adapter.__actualMs).toBe(5_300);
    expect(adapter._startPositionIsExplicit()).toBe(true);
    expect(adapter._shouldQuantizeStart()).toBe(false); // no count-in
    await adapter._snapStartPositionToOwnGrid();
    expect(adapter.__actualMs).toBe(5_300); // and not nudged onto the grid
  });

  it('opens the next start ON a cue set while playback was RUNNING', async () => {
    // The cue used to be applied after the start, so playback opened at the old spot and jumped. The
    // engine holds it instead and puts the playhead there before anything else in the start path.
    const adapter = makeAdapter({ joined: false, actualMs: 30_000 });
    adapter.setStartPositionMs(5_300);
    expect(adapter.__actualMs).toBe(30_000); // playing: nothing is interrupted
    expect(adapter._startPositionIsExplicit()).toBe(false);

    stopped(adapter);
    await adapter._applyPendingStartPosition(); // what the start path runs first
    expect(adapter.__actualMs).toBe(5_300);
    expect(adapter._startPositionIsExplicit()).toBe(true); // …so the grid stands down for this start
  });

  it('moves the playhead there straight away when nothing is playing', async () => {
    const adapter = stopped(makeAdapter({ joined: false, actualMs: 30_000 }));
    await adapter.setStartPositionMs(5_300);
    expect(adapter.__positions).toEqual([5_300]);
  });

  it('publishes a start position to the room, and lands it before the start can fire', async () => {
    // In a room the spot is shared like any other seek — with the null beat, since the start it
    // precedes carries the timing. Landed with an await: merely SCHEDULING it (which is all the
    // routed path does) would let the start open at the old position and jump afterwards.
    const adapter = stopped(makeAdapter({ joined: false, actualMs: 30_000 }));
    const published: Loose[] = [];
    adapter.setRoomTransportBridge({
      canControl: () => true,
      publishStart: () => {},
      publishStop: () => {},
      publishSeek: (beat: Loose, ms: number) => published.push([beat, ms]),
    });
    await adapter.setStartPositionMs(5_300);
    expect(published).toEqual([[null, 5_300]]);
    expect(adapter.__actualMs).toBe(5_300); // already there — not pending a bar
  });

  it('makes a chosen start position the PHASE, so the alignment lands on it', async () => {
    // In a room the start is scheduled on a shared beat and aligns to the phase as it fires. That
    // projection used to come from the phase the deck was carrying BEFORE, which moved every client
    // off the spot it had just been given. The spot becomes the anchor, so the same projection lands
    // on it — and a client that processed the start late still catches up to where the room is.
    const adapter = stopped(makeAdapter({ actualMs: 0, expectedMs: 42_000 }));
    adapter.deck.computeAlignedSourcePositionMs = () => (adapter.deck.seekAnchor
      ? adapter.deck.seekAnchor.sourceMs   // on time: the projection from the new anchor IS the spot
      : adapter.__expectedMs);
    await adapter._seekNow(5_300, { placed: true });
    await adapter._settleStartPosition();
    expect(adapter.deck.setSeekAnchor).toHaveBeenCalledWith(8, 5_300); // the spot is now the phase
    expect(adapter.__actualMs).toBe(5_300); // not the 42 000 the old phase wanted

    // Given the SHARED beat the start was scheduled on, that beat is what gets anchored — two browsers
    // whose timers fire milliseconds apart must not record different anchors for the same start.
    adapter.deck.setSeekAnchor.mockClear();
    await adapter._settleStartPosition({ atSharedBeat: 16 });
    expect(adapter.deck.setSeekAnchor).toHaveBeenCalledWith(16, 5_300);

    // With no chosen position it aligns exactly as before.
    const ordinary = stopped(makeAdapter({ actualMs: 0, expectedMs: 42_000 }));
    await ordinary._settleStartPosition();
    expect(ordinary.__actualMs).toBe(42_000);
    expect(ordinary.deck.setSeekAnchor).not.toHaveBeenCalled();
  });

  it('anchors the chosen spot in RAW source time, not the latency-led playhead', async () => {
    // The playhead is led by this device's output offset. Anchoring straight off it would let the next
    // projection apply that lead again, walking the playhead one offset further from the spot on every
    // correction.
    setManualAudioOffsetMs(100, { persist: false });
    try {
      const adapter = stopped(makeAdapter({ actualMs: 0 }));
      adapter.__actualMs = 5_400; // where a +100 ms led seek to 5 300 lands
      adapter._startPosition = { rawMs: 5_300, landedMs: 5_400 };
      await adapter._settleStartPosition();
      expect(adapter.deck.setSeekAnchor).toHaveBeenCalledWith(8, 5_300);
    } finally {
      setManualAudioOffsetMs(0, { persist: false });
      __resetAudioOffsetCacheForTests();
    }
  });

  it('an explicit seek while playing supersedes the cue', async () => {
    const adapter = makeAdapter({ joined: false, actualMs: 30_000 });
    adapter.setStartPositionMs(5_300);
    await adapter._seekNow(12_000, { placed: true }); // the user drags the playhead instead
    expect(adapter._startPosition).toBeNull();
  });

  it('a routed ROOM seek while stopped is a start position too', async () => {
    // Every client applying it must open its next play on that spot, or a room deck's start snaps
    // away from the position the room agreed on.
    const adapter = stopped(makeAdapter({ joined: false, actualMs: 0 }));
    await adapter._applyAnchoredSeek(null, 5_300);
    expect(adapter._startPositionIsExplicit()).toBe(true);
  });

  it('keeps the chosen position when the start THREW, and drops it once one succeeds', async () => {
    const adapter = stopped(makeAdapter({ joined: false, actualMs: 0 }));
    // A voice that plays its track: the start position is the track's (a notes-only Play keeps it).
    adapter._trackless = false;
    adapter._noTrack = false;
    await adapter._seekNow(5_300, { placed: true });
    adapter.transport.start = async () => { throw new Error('audio refused'); };
    await expect(adapter._startTransportAndPlayback()).rejects.toThrow('audio refused');
    expect(adapter._startPositionIsExplicit()).toBe(true); // pressing Play again still begins there

    adapter.transport.start = async () => {};
    adapter.playback.triggerPlay = async () => {};
    await adapter._startTransportAndPlayback();
    expect(adapter._startPosition).toBeNull(); // consumed; a later play is an ordinary launch
  });

  it('ignores a mark the playhead has since moved off', async () => {
    const adapter = stopped(makeAdapter({ joined: false, actualMs: 0 }));
    await adapter._seekNow(5_300, { placed: true });
    adapter.__actualMs = 12_000; // something else moved the playhead
    expect(adapter._startPositionIsExplicit()).toBe(false);
  });
});

describe('the loop and the moving playhead', () => {
  it('does not fold the seek target into a loop that ARRIVES mid-seek', () => {
    // The room can apply a loop while a seek is awaiting the transport. It engages from wherever the
    // playhead still is, and writing the target under it would let the sink fold the new position
    // straight into the range the seek is meant to land past.
    const adapter = makeAdapter({ actualMs: 1_000 });
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000);
    return Promise.resolve()
      .then(() => {
        adapter.setLoopRange(0, 4_000, { active: true }); // engages: the playhead at 1s is still in it
        expect(adapter.playback.isLooping()).toBe(true);
        releaseTransport();
        return inFlight;
      })
      .then(() => {
        expect(adapter.__positions).toEqual([20_000]); // landed where it was asked to
        expect(adapter.playback.isLooping()).toBe(false); // and past the loop, so the loop let go
        expect(adapter.getLoopRange()).toEqual({ start: 0, end: 4000 }); // still drawn, still ON
      });
  });

  it('re-decides the loop after an ALIGNMENT moves the playhead, not only before', () => {
    // Play resolves the loop, then the shared-clock alignment moves the playhead. Without a second
    // look, a start that lands inside a loop the playhead had passed plays straight through it.
    const adapter = makeAdapter({ actualMs: 9_000, loopRange: { start: 1_000, end: 3_000 }, isLooping: false });
    adapter._loopEnabled = true;
    adapter.__loop.engaged = false; // held: the playhead is past the range
    adapter.deck.computeAlignedSourcePositionMs = () => 2_000; // the beat says: inside the loop
    return adapter._alignWrapPlaybackPosition({ force: true }).then(() => {
      expect(adapter.__positions).toEqual([2_000]);
      expect(adapter.playback.isLooping()).toBe(true);
    });
  });

  it('asks the DECK which regime the phase is in, handing it the logical loop', () => {
    // The adapter does not decide this and must not read its own playhead to guess: the answer has to
    // come from inputs every client shares, so it comes from the deck (see `Deck.phaseLoopRange`).
    // What the adapter owes is the LOGICAL loop — the range the user drew and whether it is on.
    const range = { start: 20_000, end: 24_000 };
    const asked: Loose[] = [];
    const looping = makeAdapter({ actualMs: 21_000, loopRange: range, isLooping: true });
    looping.deck.phaseLoopRange = (loopRange: Loose) => { asked.push(loopRange); return loopRange; };
    expect(looping._phaseLoopRange()).toEqual(range);
    expect(asked).toEqual([range]);

    // A playhead nowhere near the range changes nothing here — only the deck's answer does. This is
    // the whole point: two clients whose playheads have drifted apart still project the same phase.
    const elsewhere = makeAdapter({ actualMs: 0, loopRange: range, isLooping: true });
    elsewhere.deck.phaseLoopRange = (loopRange: Loose) => loopRange;
    expect(elsewhere._phaseLoopRange()).toEqual(range);
  });

  it('never offers a loop that is switched off as the phase regime', () => {
    // Inert markers are not a loop. The deck is handed null, so the phase stays on the track.
    const range = { start: 10_000, end: 20_000 };
    const off = makeAdapter({ actualMs: 12_000, loopRange: range, isLooping: false });
    const asked: Loose[] = [];
    off.deck.phaseLoopRange = (loopRange: Loose) => { asked.push(loopRange); return loopRange; };
    expect(off._phaseLoopRange()).toBeNull();
    expect(asked).toEqual([null]);
  });

  it('a correction that has to LEAVE the loop is not aborted by its own release', () => {
    // The release flips engagement. If that moved the projection token, the seek would abort halfway
    // — transport moved, playhead not — and settle straight back into the loop it was leaving.
    const adapter = makeAdapter({ actualMs: 2_000, loopRange: { start: 1_000, end: 3_000 }, isLooping: true });
    const token = adapter._projectionToken();
    adapter._releaseLoopForSeek(20_000);
    expect(adapter.playback.isLooping()).toBe(false); // released
    expect(adapter._projectionToken()).toBe(token); // …without invalidating the seek doing it
  });

  it('a loop turned on or off invalidates a correction computed under the old topology', () => {
    // Enabling a loop the playhead has already passed flips nothing at the sink, so the engagement
    // change alone would not invalidate an in-flight correction whose target was computed without it.
    const adapter = makeAdapter({ actualMs: 9_000, loopRange: { start: 1_000, end: 3_000 } });
    const before = adapter._loopGeneration;
    adapter.setLoopEnabled(true);
    expect(adapter.playback.isLooping()).toBe(false); // still held — nothing moved at the sink
    expect(adapter._loopGeneration).not.toBe(before);
  });


});

describe('supersession and lifetime', () => {
  it('a seek already mid-flight is abandoned when something supersedes it', async () => {
    const adapter = makeAdapter();
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000);
    await Promise.resolve();
    // The user pauses (or seeks again) while the transport write is still awaiting.
    adapter._cancelPendingQuantizedSeek();
    releaseTransport();
    await inFlight;
    // Canceling an ARMED timer is not enough — the position write itself must be abandoned.
    expect(adapter.__positions).toHaveLength(0);
  });

  it('drops the sample window when the loop topology changes, not just the realign token', () => {
    const adapter = makeAdapter({ expectedMs: 10_000, actualMs: 10_060 });
    sample(adapter);
    expect(adapter.getDriftState().medianMs).not.toBeNull();
    // A median half over the whole track and half over a loop mixes two fold periods.
    adapter._bumpLoopGeneration();
    expect(adapter.getDriftState().medianMs).toBeNull();
  });

  it('never arms a timer where no shared clock can exist', () => {
    // A lone synced orbiter has nobody to lock with. Arming a timer to keep discovering that is the
    // continuous background work this app does not do — so eligibility mirrors the pulse's own
    // joined rule: a room, or ≥2 synced voices in this tab.
    const adapter = makeAdapter();
    adapter.deck.getStatusDetail = () => ({ enabled: false }); // sync off
    adapter._updatePlaybackState('playing', { force: true, source: 'test' });
    expect(adapter.getDriftState().sampling).toBe(false);

    adapter.deck.getStatusDetail = () => ({ enabled: true }); // synced, but still alone
    adapter._refreshDriftSampler();
    expect(adapter.getDriftState().sampling).toBe(false);

    adapter.setRoomTransportBridge({ canControl: () => true }); // a room: a shared clock can exist
    adapter._refreshDriftSampler();
    expect(adapter.getDriftState().sampling).toBe(true);
    adapter._stopDriftSampler();
  });

  it('restores the loop when an outside-loop seek is superseded mid-flight', async () => {
    // The seek releases the loop BEFORE awaiting. A superseded seek never moves the playhead, so
    // settling against where the playhead ACTUALLY is has to put the loop back — in every mode,
    // solo included.
    const adapter = makeAdapter({ loopRange: { start: 0, end: 4000 }, isLooping: true, actualMs: 1_000 });
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000); // outside the loop → released
    await Promise.resolve();
    adapter._cancelPendingQuantizedSeek(); // the user pauses
    releaseTransport();
    await inFlight;
    expect(adapter.playback.isLooping()).toBe(true);
    expect(adapter.getLoopRange()).toEqual({ start: 0, end: 4000 });
  });
});

describe('second-pass review findings', () => {
  it('a system restore skips the quantized branch too, not just the immediate one', async () => {
    // The `system` intent used to be dropped the moment the seek was eligible to quantize: the
    // deferred fire then re-anchored AND re-led a playhead position that was already both.
    const adapter = makeAdapter(); // playing + joined ⇒ _shouldQuantizeSeek() is true
    setManualAudioOffsetMs(150, { persist: false });
    try {
      await adapter.seekToMilliseconds(7_000, { system: true });
      expect(adapter._pendingQuantizedSeek).toBeNull(); // a restore does not wait for a bar
      expect(adapter.deck.setSeekAnchor).not.toHaveBeenCalled();
      expect(adapter.transport.seek).toHaveBeenCalledWith(7_000); // not 7_150
    } finally {
      setManualAudioOffsetMs(0, { persist: false });
      __resetAudioOffsetCacheForTests();
    }
  });

  it('an abandoned seek leaves NO anchor behind', async () => {
    // Committing the anchor up front meant a canceled seek still redefined the phase, and every
    // later projection ran from a position the playhead never reached.
    const adapter = makeAdapter();
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000, { anchor: true });
    await Promise.resolve();
    adapter._cancelPendingQuantizedSeek(); // the user pauses mid-seek
    releaseTransport();
    await inFlight;
    expect(adapter.__positions).toHaveLength(0);
    expect(adapter.deck.setSeekAnchor).not.toHaveBeenCalled();
  });

  it('commits the anchor once the position HAS landed', async () => {
    const adapter = makeAdapter();
    await adapter._seekNow(20_000, { anchor: true });
    expect(adapter.deck.setSeekAnchor).toHaveBeenCalledWith(8, 20_000);
  });

  it('a loop edit stops a CORRECTION whose timer already fired', async () => {
    // The armed-timer cancel cannot reach a re-align that is already mid-await; its target was
    // computed against the loop topology the edit just replaced.
    const adapter = makeAdapter();
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter.realignToSharedPhase();
    await Promise.resolve();
    adapter._bumpLoopGeneration(); // a loop edit arrives
    releaseTransport();
    await inFlight;
    expect(adapter.__positions).toHaveLength(0);
  });

  it('a correction is invalidated by a TEMPO edit mid-flight, not only a loop edit', async () => {
    // The target was computed from the deck's projection; native tempo, grid marker and the anchor
    // all change it just as surely as the loop does, and none of them cancel an armed timer.
    const adapter = makeAdapter();
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter.realignToSharedPhase();
    await Promise.resolve();
    adapter.deck.projectionGeneration += 1; // e.g. the track's native tempo was re-analyzed
    releaseTransport();
    await inFlight;
    expect(adapter.__positions).toHaveLength(0);
  });

  it('a loop edit landing mid-seek is the loop that stands — the seek holds no copy', async () => {
    // An outside-loop seek used to set the range ASIDE and put it back afterwards, which could
    // quietly overwrite a loop the room agreed on while it awaited. There is nothing to put back
    // now: the range never left, so the newest edit is simply the loop.
    const adapter = makeAdapter({ loopRange: { start: 0, end: 4000 }, isLooping: true });
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000);
    await Promise.resolve();
    adapter.setLoopRange(18_000, 22_000, { active: true }); // loop B, around where we are landing
    releaseTransport();
    await inFlight;
    expect(adapter.getLoopRange()).toEqual({ start: 18_000, end: 22_000 });
    expect(adapter.playback.isLooping()).toBe(true); // the playhead landed inside B
  });

  it('a loop turned off mid-seek stays off once the seek settles', async () => {
    const adapter = makeAdapter({ loopRange: { start: 0, end: 4000 }, isLooping: true, actualMs: 1_000 });
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000);
    await Promise.resolve();
    adapter.setLoopEnabled(false); // the user turned the loop off while we awaited
    releaseTransport();
    await inFlight;
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.isLoopActive()).toBe(false);
  });

  it('abandons an in-flight correction when the voice stops following the shared phase', async () => {
    // Sync going off (or the clock dropping) mid-flight clears the drift state but moves no epoch —
    // the correction would otherwise land a shared-phase position on a now-unsynced voice.
    const adapter = makeAdapter();
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter.realignToSharedPhase();
    await Promise.resolve();
    adapter.deck.getSharedClockState = () => null; // the shared clock dropped
    releaseTransport();
    await inFlight;
    expect(adapter.__positions).toHaveLength(0);
  });

  it('serializes overlapping seeks so the two clocks cannot disagree', async () => {
    // An epoch stops a superseded seek writing anything further, but it cannot recall a transport
    // write already dispatched. Without a queue, two seeks resolving out of order could leave the
    // transport on one position and the playback on another.
    const adapter = makeAdapter();
    const order: Loose[] = [];
    adapter.transport.seek = vi.fn(async (ms) => { order.push(`t:${ms}`); });
    adapter.playback.setPosition = vi.fn(async (ms) => { order.push(`p:${ms}`); adapter.__actualMs = ms; });
    const first = adapter._seekNow(10_000);
    const second = adapter._seekNow(20_000);
    await Promise.all([first, second]);
    // The first is superseded and exits at its first check; the second runs whole, uninterleaved.
    expect(order).toEqual(['t:20000', 'p:20000']);
  });

  it('an automatic re-align respects the correction kill switch, entry and in flight', async () => {
    const adapter = makeAdapter();
    setDriftCorrectionDisabled(true);
    await adapter.realignToSharedPhase();
    expect(adapter.__positions).toHaveLength(0); // refused at entry

    setDriftCorrectionDisabled(false);
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter.realignToSharedPhase();
    await Promise.resolve();
    setDriftCorrectionDisabled(true); // thrown while the position write is pending
    releaseTransport();
    await inFlight;
    expect(adapter.__positions).toHaveLength(0);
  });

  it('but the kill switch never blocks applying authoritative ROOM state', async () => {
    // Late-join convergence shares this method; gating it on a debug flag would leave a client
    // stranded on a phase the room has already moved off.
    const adapter = makeAdapter();
    setDriftCorrectionDisabled(true);
    await adapter.realignToSharedPhase({ correction: false });
    expect(adapter.__positions).toHaveLength(1);
  });

  it('a loop edit does NOT kill an ordinary seek in flight', async () => {
    // Corrections answer to loop topology; a routed room seek does not. Invalidating both from one
    // token meant a remote loop edit could silently swallow a seek the room had agreed on.
    const adapter = makeAdapter();
    let releaseTransport: Loose;
    adapter.transport.seek = vi.fn(() => new Promise((resolve) => { releaseTransport = resolve; }));
    const inFlight = adapter._seekNow(20_000);
    await Promise.resolve();
    adapter._bumpLoopGeneration();
    releaseTransport();
    await inFlight;
    expect(adapter.__positions).toEqual([20_000]);
  });

  it('does not commit the anchor when the seek is canceled during the position write', async () => {
    const adapter = makeAdapter();
    let releasePosition: Loose;
    adapter.playback.setPosition = vi.fn(() => new Promise((resolve) => { releasePosition = resolve; }));
    const inFlight = adapter._seekNow(20_000, { anchor: true });
    await Promise.resolve();
    await Promise.resolve();
    adapter._cancelPendingQuantizedSeek();
    releasePosition();
    await inFlight;
    expect(adapter.deck.setSeekAnchor).not.toHaveBeenCalled();
  });

  it('does not mistake a deliberate parked tick for a suspension gap', async () => {
    // The parked period is longer than the resume-gap threshold, so measuring elapsed time against
    // the FAST period made every un-park perform an audible hard seek on a voice with zero drift.
    const adapter = makeAdapter({ joined: false });
    adapter._driftScheduledDelayMs = DRIFT_SAMPLE_PARKED_INTERVAL_MS;
    adapter._driftLastSampleAt = adapter._monotonicNowMs() - DRIFT_SAMPLE_PARKED_INTERVAL_MS;
    const realign = vi.spyOn(adapter, 'realignToSharedPhase');
    adapter._sampleDrift(); // parked tick: ineligible, so it only resets
    // Now the clock joins; the next tick's elapsed is the parked period we ASKED for, not a gap.
    adapter.deck.getSharedClockState = () => ({ joined: true, beatNow: 8, tempoBpm: 120, quantum: 4 });
    adapter._driftScheduledDelayMs = DRIFT_SAMPLE_PARKED_INTERVAL_MS;
    adapter._driftLastSampleAt = adapter._monotonicNowMs() - (DRIFT_SAMPLE_PARKED_INTERVAL_MS - 50);
    adapter.__actualMs += 500;
    adapter._sampleDrift();
    expect(realign).not.toHaveBeenCalled();
  });

  it('parks the sampler on a voice that is eligible but has no joined clock', () => {
    vi.useFakeTimers();
    try {
      const adapter = makeAdapter({ joined: false });
      adapter.setRoomTransportBridge({ canControl: () => true }); // in a room: eligible to arm
      adapter._startDriftSampler();
      expect(adapter.getDriftState().parked).toBe(true);
      // The slow tick still runs, so a clock that joins later is picked up with no event needed.
      vi.advanceTimersByTime(DRIFT_SAMPLE_PARKED_INTERVAL_MS + 10);
      expect(adapter.getDriftState().sampling).toBe(true);
      adapter._stopDriftSampler();
    } finally {
      vi.useRealTimers();
    }
  });
});
