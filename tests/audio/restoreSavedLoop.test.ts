// @vitest-environment jsdom
/**
 * Restoring a saved loop on load.
 *
 * `AudioEngineAdapter.restoreSavedLoop` is exercised directly on a bare object rather than through a
 * constructed adapter: the method only touches `trackData`, the duration read, and `setLoopRange`, so
 * a real engine would add a Tone graph and audio hardware without adding coverage.
 *
 * What matters here is the three refusals — never invent a loop, never write as the user, never trust
 * a stored region against audio that may have changed length.
 */
import { describe, it, expect, vi } from 'vitest';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const restore = AudioEngineAdapter.prototype.restoreSavedLoop;

/** The slice of an adapter `restoreSavedLoop` actually reads. */
function makeHost(trackData: Loose, { durationMs = 60_000, multiplayer = false }: { durationMs?: number; multiplayer?: boolean } = {}) {
  return {
    trackData,
    _multiplayer: multiplayer,
    getDurationMs: () => durationMs,
    setLoopRange: vi.fn(),
  };
}

/** trackData carrying a server-resolved loop, the way a real payload does. */
function withLoop(sync: Loose) {
  return { track: { metadata: { effectiveSettings: { sync } } } };
}

describe('AudioEngineAdapter.restoreSavedLoop', () => {
  it('restores the saved region, converting seconds back to milliseconds', () => {
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 12.5, loopEndSec: 28 }));
    restore.call(host);

    expect(host.setLoopRange).toHaveBeenCalledTimes(1);
    const [startMs, endMs, opts] = host.setLoopRange.mock.calls[0];
    expect(startMs).toBe(12500);
    expect(endMs).toBe(28000);
    expect(opts.active).toBe(true);
  });

  it('writes as the SYSTEM, so the room neither gates nor hears it', () => {
    // Restoring your own saved loop must not retune everyone else's, and must not be refused on a
    // deck this client does not hold.
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 1, loopEndSec: 2 }));
    restore.call(host);
    expect(host.setLoopRange.mock.calls[0][2].system).toBe(true);
  });

  it('restores an armed-but-off loop without starting to loop', () => {
    const host = makeHost(withLoop({ loopEnabled: false, loopStartSec: 1, loopEndSec: 2 }));
    restore.call(host);
    expect(host.setLoopRange.mock.calls[0][2].active).toBe(false);
  });

  it('a region saved with no on/off comes back armed but off', () => {
    const host = makeHost(withLoop({ loopStartSec: 1, loopEndSec: 2 }));
    restore.call(host);
    expect(host.setLoopRange.mock.calls[0][2].active).toBe(false);
  });

  it('NEVER manufactures a loop from a bare "on"', () => {
    // A loop nobody drew silently appearing is the behaviour that was deliberately removed from
    // play(); a saved flag with no saved region must not bring it back.
    const host = makeHost(withLoop({ loopEnabled: true }));
    restore.call(host);
    expect(host.setLoopRange).not.toHaveBeenCalled();
  });

  it('does nothing when nothing was saved', () => {
    const host = makeHost({ track: { metadata: {} } });
    restore.call(host);
    expect(host.setLoopRange).not.toHaveBeenCalled();
  });

  it('clamps a region that outlived the audio it was drawn on', () => {
    // The track was re-released shorter: the stored end is past the file.
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 5, loopEndSec: 90 }), { durationMs: 30_000 });
    restore.call(host);

    const [startMs, endMs] = host.setLoopRange.mock.calls[0];
    expect(startMs).toBe(5000);
    expect(endMs).toBeLessThanOrEqual(30_000);
    expect(endMs).toBeGreaterThan(startMs);
  });

  it('still restores when the duration is not known yet', () => {
    // No duration to clamp against is not a reason to drop the user's loop.
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 1, loopEndSec: 3 }), { durationMs: 0 });
    restore.call(host);
    expect(host.setLoopRange).toHaveBeenCalledTimes(1);
  });

  it('reads the per-user layer when the server resolved nothing', () => {
    const host = makeHost({ trackUserSettings: { sync: { loopEnabled: true, loopStartSec: 2, loopEndSec: 6 } } });
    restore.call(host);
    expect(host.setLoopRange.mock.calls[0][0]).toBe(2000);
  });
});

describe('AudioEngineAdapter.restoreSavedLoop — room and stale-region guards', () => {
  it('does not restore a personal loop in a room', () => {
    // There the loop is the deck holder's shared state and the joiner adopts it from the room
    // snapshot; applying a personal one on top leaves this client looping alone, and the restore
    // lands at preload() which can be after the snapshot already converged.
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 1, loopEndSec: 2 }), { multiplayer: true });
    restore.call(host);
    expect(host.setLoopRange).not.toHaveBeenCalled();
  });

  it('drops a region that starts past the end of shorter audio', () => {
    // The clamp helper bounds the END against the duration but not the START, so a loop drawn at
    // 4:00 on a five-minute track, re-released at two minutes, would come back unreachable.
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 240, loopEndSec: 270 }), { durationMs: 120_000 });
    restore.call(host);
    expect(host.setLoopRange).not.toHaveBeenCalled();
  });

  it('still restores a region that merely ENDS past the end', () => {
    const host = makeHost(withLoop({ loopEnabled: true, loopStartSec: 10, loopEndSec: 270 }), { durationMs: 120_000 });
    restore.call(host);

    const [startMs, endMs] = host.setLoopRange.mock.calls[0];
    expect(startMs).toBe(10_000);
    expect(endMs).toBeLessThanOrEqual(120_000);
  });
});
