// @vitest-environment node
/**
 * The loop model at the adapter seam. A loop is `(range, enabled)` and is only ever drawn by a user;
 * whether it is ENGAGED is derived, never stored. It runs from wherever the playhead can still reach
 * it — the sink wraps only at the range's far edge, so a loop drawn ahead of the playhead starts
 * exactly there — and a playhead already PAST the range leaves it HELD: still stored, still drawn,
 * still on, running again as soon as a seek brings the playhead back.
 *
 * The bugs this pins: applying a loop while the playhead was past it used to engage unconditionally,
 * so the sink folded the playhead into a range it had just left — which is what yanked every listener
 * back into a loop the holder had seeked out of; and a released loop used to be stored as "no loop",
 * so its markers vanished and it read as deleted.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeAdapter({ positionMs = 0, playing = false }: { positionMs?: number; playing?: boolean } = {}) {
  const adapter = Object.create(AudioEngineAdapter.prototype);
  adapter.playback = {
    _range: null,
    _looping: false,
    _position: positionMs,
    getLoopRange() { return this._range; },
    isLooping() { return this._looping; },
    hasLoopRange() { return this._range != null; },
    isPlaying() { return playing; },
    getCurrentPositionMs() { return this._position; },
    setLoopRange(startMs: Loose, endMs: Loose, { active }: { active?: Loose } = {}) {
      this._range = { start: startMs, end: endMs };
      this._looping = Boolean(active);
    },
    setLoopEnabled(active: boolean) { this._looping = Boolean(active); },
    clearLoop() { this._range = null; this._looping = false; },
    getDurationMs() { return 10000; },
    getPlaybackRate() { return 1; },
  };
  adapter.transport = { isLooping: false, setLoopRange: vi.fn(), clearLoop: vi.fn() };
  adapter._loop = null;
  adapter._loopEnabled = false;
  adapter._loopGeneration = 0;
  adapter._resetDriftWindow = () => {};
  adapter._cancelPendingDriftRealign = () => {};
  return adapter;
}

describe('AudioEngineAdapter — loop engagement is derived, never an input', () => {
  let adapter: Loose;
  beforeEach(() => { adapter = makeAdapter(); });

  it('engages a loop drawn around the playhead', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(true);
    expect(adapter.transport.setLoopRange).toHaveBeenCalledWith(1000, 3000);
  });

  it('HOLDS a loop the playhead has already passed instead of wrapping it back in', () => {
    // This is the bug: a listener applying the holder's loop, or a snapshot restore, used to engage
    // unconditionally and the sink folded the playhead into a range it had just left.
    adapter.playback._position = 8000; // past the range
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.playback._position).toBe(8000); // the playhead stays put
    expect(adapter.transport.setLoopRange).not.toHaveBeenCalled();
  });

  it('keeps a held loop VISIBLE and ON — a waiting loop is not a deleted one', () => {
    adapter.playback._position = 8000;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.getLoopRange()).toEqual({ start: 1000, end: 3000 }); // markers still drawn
    expect(adapter.isLoopActive()).toBe(true); // the loop button still reads ON
    expect(adapter.getSharedLoopState()).toEqual({ startMs: 1000, endMs: 3000, enabled: true });
  });

  it('runs a loop drawn AHEAD of the playhead without moving the playhead', () => {
    // The sink wraps only when the playhead reaches the far edge, so arming it early is how the loop
    // starts exactly at its own boundary — no timer to be late, and nothing pulls the playhead.
    adapter.playback._position = 500;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback._position).toBe(500); // the playhead stays where the user left it
    expect(adapter.playback.isLooping()).toBe(true);
  });

  it('lets go once the playhead is PAST the range, without losing it', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    adapter.playback._position = 5000; // seeked out beyond the loop
    adapter._resolveLoopEngagement();
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.getLoopRange()).toEqual({ start: 1000, end: 3000 });
    expect(adapter.isLoopActive()).toBe(true); // still ON, just waiting
    expect(adapter.transport.clearLoop).toHaveBeenCalled();
  });

  it('runs again when a seek brings the playhead back within reach', () => {
    adapter.playback._position = 5000;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(false);
    adapter.playback._position = 200;
    adapter._resolveLoopEngagement();
    expect(adapter.playback.isLooping()).toBe(true);
  });

  it('reverse playback approaches from the other side', () => {
    adapter.playback.isPlaybackReverse = () => true;
    adapter.playback._position = 5000; // above the range, travelling down into it
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(true);

    adapter.playback._position = 200; // below it now — nothing left to reach
    adapter._resolveLoopEngagement();
    expect(adapter.playback.isLooping()).toBe(false);
  });

  it('a loop switched OFF stays off wherever the playhead is', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: false });
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.isLoopActive()).toBe(false);
    expect(adapter.getSharedLoopState()).toEqual({ startMs: 1000, endMs: 3000, enabled: false });
  });

  it('turns a running loop off even when the playhead cannot be read', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    adapter.playback.getCurrentPositionMs = () => NaN;
    adapter.setLoopEnabled(false);
    expect(adapter.playback.isLooping()).toBe(false);
  });

  it('never leaves the sink or the transport on a range the loop no longer has', () => {
    // A loop edit can land while the position is unreadable (a load, a backend rebuild). Both mirrors
    // have to follow the new range, or the voice keeps wrapping through the old one.
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    adapter.transport.isLooping = true;
    adapter.playback.getCurrentPositionMs = () => NaN;
    adapter.setLoopRange(6000, 8000, { active: true });
    expect(adapter.getLoopRange()).toEqual({ start: 6000, end: 8000 });
    expect(adapter.playback.getLoopRange()).toEqual({ start: 6000, end: 8000 });
    // Engaged for nobody: the new range cannot be judged without a playhead, so the transport is
    // released rather than left wrapping the loop that was just replaced.
    expect(adapter.transport.clearLoop).toHaveBeenCalled();
  });

  it('re-decides when the playhead changes DIRECTION', () => {
    // Which edge the playhead is travelling toward is half the rule: a loop it has passed going
    // forward is reachable again in reverse.
    adapter.playback._position = 5000;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(false);

    adapter.playback.isPlaybackReverse = () => true;
    adapter.playback.setPlaybackReverse = async () => {};
    // The instrument's direction write (the one writer of reverse).
    return adapter._writeReverse(true).then(() => {
      expect(adapter.playback.isLooping()).toBe(true);
    });
  });

  it('re-enabling picks the range back up, engaging only if the playhead is in it', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: false });
    adapter.setLoopEnabled(true);
    expect(adapter.playback.isLooping()).toBe(true);

    adapter.setLoopEnabled(false);
    adapter.playback._position = 9000;
    adapter.setLoopEnabled(true);
    expect(adapter.playback.isLooping()).toBe(false); // enabled, but waiting
    expect(adapter.isLoopActive()).toBe(true);
  });

  it('a playhead exactly ON the loop end is still in the loop, not past it', () => {
    // The wrap's own containment is half-open, but a playhead sitting on the end is in phase with
    // the start — reading it as "past" would strand the loop on a boundary it can never cross back.
    adapter.playback._position = 3000;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(true);
  });

  it('clearing drops the range and the loop', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    adapter.clearLoop();
    expect(adapter.getLoopRange()).toBeNull();
    expect(adapter.isLoopActive()).toBe(false);
    expect(adapter.getSharedLoopState()).toBeNull();
    expect(adapter.playback.isLooping()).toBe(false);
  });

  it('survives a backend swap, because the loop never lived in the sink', () => {
    // Disposing a sink drops ITS range. The loop is the adapter's, so a swap can neither lose it nor
    // resurrect a cleared one — and a snapshot taken mid-swap still publishes the real loop instead
    // of telling every other client to delete it.
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });

    adapter.playback.clearLoop(); // the old sink is disposed; the new one is not up yet
    expect(adapter.getLoopRange()).toEqual({ start: 1000, end: 3000 }); // markers stay drawn
    expect(adapter.getSharedLoopState()).toEqual({ startMs: 1000, endMs: 3000, enabled: true });

    adapter._resolveLoopEngagement(); // the fresh sink is handed the loop
    expect(adapter.playback.getLoopRange()).toEqual({ start: 1000, end: 3000 });
    expect(adapter.playback.isLooping()).toBe(true);
  });

  it('judges engagement against the range the SINK actually took', () => {
    // Sinks round and clamp (a minimum loop length, the end of the decoded buffer). A range widened
    // until it reaches the playhead has to engage, so the range goes in before engagement is decided.
    adapter.playback._position = 1005;
    adapter.playback.setLoopRange = function (startMs: Loose, endMs: Loose, { active }: { active?: Loose } = {}) {
      const end = Math.max(endMs, startMs + 10); // this sink has a 10 ms minimum
      this._range = { start: startMs, end };
      this._looping = Boolean(active);
    };
    adapter.setLoopRange(1000, 1001, { active: true });
    expect(adapter.getLoopRange()).toEqual({ start: 1000, end: 1010 }); // the sink's range is canonical
    expect(adapter.playback.isLooping()).toBe(true); // and the playhead at 1005 is inside it
  });

  it('follows the transport onto a TIGHTENED loop instead of leaving it long', () => {
    // Accepting any end at or beyond the one asked for (the concession a short loop needs) would let
    // the transport keep looping the old, longer range after the loop was shortened.
    adapter.transport.setLoopRange = vi.fn((startMs, endMs) => {
      adapter.transport.isLooping = true;
      adapter.transport.loopStartSeconds = startMs / 1000;
      adapter.transport.loopEndSeconds = endMs / 1000;
    });
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 5000, { active: true });
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.transport.setLoopRange).toHaveBeenLastCalledWith(1000, 3000);
  });

  it('stops rewriting the transport over a loop shorter than its own floor', () => {
    // The transport lengthens a very short loop to its minimum, so it never reads back exactly as
    // asked. Demanding an exact match would rewrite it on every seek, play and position write.
    adapter.transport.setLoopRange = vi.fn((startMs, endMs) => {
      adapter.transport.isLooping = true;
      adapter.transport.loopStartSeconds = startMs / 1000;
      adapter.transport.loopEndSeconds = Math.max(startMs + 20, endMs) / 1000; // its 20 ms floor
    });
    adapter.playback._position = 1005;
    adapter.setLoopRange(1000, 1012, { active: true });
    expect(adapter.transport.setLoopRange).toHaveBeenCalledTimes(1);
    adapter._resolveLoopEngagement();
    adapter._resolveLoopEngagement();
    expect(adapter.transport.setLoopRange).toHaveBeenCalledTimes(1); // settled, not churning
  });

  it('a loop that ARRIVES while the playhead is unreadable waits instead of guessing', () => {
    // Carrying the previous engagement onto a DIFFERENT range would engage a loop the playhead may
    // be well past — with no way to check. It stays visible and on, and runs at the next resolve.
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(adapter.playback.isLooping()).toBe(true);

    adapter.playback.getCurrentPositionMs = () => NaN;
    adapter.setLoopRange(6000, 8000, { active: true }); // a remote loop lands mid-load
    expect(adapter.playback.isLooping()).toBe(false);
    expect(adapter.isLoopActive()).toBe(true);
    expect(adapter.getLoopRange()).toEqual({ start: 6000, end: 8000 });

    adapter.playback.getCurrentPositionMs = () => 7000; // the playhead can be read again
    adapter._resolveLoopEngagement();
    expect(adapter.playback.isLooping()).toBe(true);
  });

  it('a zero-width or backwards range clears the loop rather than keeping the old one', () => {
    // Leaving the previous loop standing would put two clients applying the same edit in different
    // places — and the survivor would then be republished as if it were the agreed loop.
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    adapter.setLoopRange(5000, 5000, { active: true });
    expect(adapter.getLoopRange()).toBeNull();
    expect(adapter.isLoopActive()).toBe(false);
    expect(adapter.getSharedLoopState()).toBeNull();
    expect(adapter.playback.isLooping()).toBe(false);
  });

  it('a sub-millisecond nudge moves nothing at all', () => {
    // Adopting a change while still calling it "the same range" would shift the wrap period without
    // invalidating a drift correction armed against the old one.
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    const generation = adapter._loopGeneration;
    adapter.setLoopRange(1000, 3000.4, { active: true });
    expect(adapter.getLoopRange()).toEqual({ start: 1000, end: 3000 });
    expect(adapter._loopGeneration).toBe(generation);
  });

  it('re-applying the identical loop leaves the sink alone (a room republishes constantly)', () => {
    adapter.playback._position = 2000;
    adapter.setLoopRange(1000, 3000, { active: true });
    const generation = adapter._loopGeneration;
    const rewrite = vi.spyOn(adapter.playback, 'setLoopRange');
    adapter.setLoopRange(1000, 3000, { active: true });
    expect(rewrite).not.toHaveBeenCalled();
    expect(adapter._loopGeneration).toBe(generation); // and the drift window survives
  });
});
