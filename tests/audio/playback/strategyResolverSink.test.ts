// @vitest-environment jsdom
/**
 * The resolver owns the WHOLE playback decision: the final sink
 * ('stretch' | 'prebuffer' | 'stream') and the speed lock — including the
 * ?stretchEngine URL flags, the sticky buffered override, the
 * instrument-requirement gate, and the mobile-stream lock rule. This is the
 * matrix the player used to finish inside AudioEngineAdapter (untestable
 * without constructing it); pure here, it's a table test.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const device = vi.hoisted((): Loose => ({ mobile: false }));
vi.mock('../../../src/config/Constants', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, isMobileDevice: () => device.mobile };
});

const { resolvePlaybackStrategy } = await import('../../../src/audio/playback/strategyResolver');

const SHORT = { durationMs: 3 * 60 * 1000 };   // under every threshold
const LONG = { durationMs: 20 * 60 * 1000 };   // over every threshold

const setUrl = (search: Loose) => window.history.replaceState({}, '', `/${search}`);

afterEach(() => {
  setUrl('');
  device.mobile = false;
});

describe('resolvePlaybackStrategy — final sink', () => {
  it('bufferable tracks run on the stretch engine (the default player)', () => {
    expect(resolvePlaybackStrategy({ trackData: SHORT }).sink).toBe('stretch');
  });

  it('?stretchEngine=0 falls back to the classic buffer-source sink', () => {
    setUrl('?stretchEngine=0');
    expect(resolvePlaybackStrategy({ trackData: SHORT }).sink).toBe('prebuffer');
  });

  it('long tracks stream', () => {
    expect(resolvePlaybackStrategy({ trackData: LONG }).sink).toBe('stream');
  });

  it('?stretchEngine=1 forces the engine even onto stream-resolved tracks', () => {
    setUrl('?stretchEngine=1');
    const resolution = resolvePlaybackStrategy({ trackData: LONG });
    expect(resolution.sink).toBe('stretch');
  });

  it('the sticky buffered override (explicit unlock) wins over the auto stream verdict', () => {
    const resolution = resolvePlaybackStrategy({ trackData: LONG, forceBuffered: true });
    expect(resolution.sink).toBe('stretch');
  });

  it('the requirement block clears exactly when an override changes the sink', () => {
    const blocked = resolvePlaybackStrategy({ trackData: LONG, instrumentRequirement: 'buffered' });
    expect(blocked.sink).toBe('stream');
    expect(blocked.requirementBlocked).toBe(true);

    const unblocked = resolvePlaybackStrategy({
      trackData: LONG, instrumentRequirement: 'buffered', forceBuffered: true,
    });
    expect(unblocked.sink).toBe('stretch');
    expect(unblocked.requirementBlocked).toBe(false);
  });
});

describe('resolvePlaybackStrategy — shared sessions', () => {
  it('buffers a track that would otherwise stream, on mobile too', () => {
    device.mobile = true;
    const resolution = resolvePlaybackStrategy({ trackData: LONG, multiplayer: true });
    expect(resolution.sink).toBe('stretch');
    expect(resolution.reason).toBe('multiplayer-forced-buffered');
  });

  it('still honours the classic-sink escape hatch', () => {
    setUrl('?stretchEngine=0');
    expect(resolvePlaybackStrategy({ trackData: LONG, multiplayer: true }).sink).toBe('prebuffer');
  });

  it('never streams, whatever the track length or device', () => {
    for (const mobile of [true, false]) {
      device.mobile = mobile;
      for (const trackData of [SHORT, LONG, {}]) {
        expect(resolvePlaybackStrategy({ trackData, multiplayer: true }).sink).not.toBe('stream');
      }
    }
  });

  it('leaves the solo verdict alone — the same track still streams outside a session', () => {
    device.mobile = true;
    const solo = resolvePlaybackStrategy({ trackData: LONG });
    expect(solo.sink).toBe('stream');
    expect(solo.shouldLockSpeed).toBe(true);
  });

  it('reports the auto verdict honestly even while overriding it', () => {
    // `strategy`/`bufferedFeasible` describe what the adaptive policy WOULD have picked; the
    // unlock-affordance UI reads them, so the session override must not rewrite the diagnosis.
    const resolution = resolvePlaybackStrategy({ trackData: LONG, multiplayer: true });
    expect(resolution.strategy).toBe('stream');
    expect(resolution.bufferedFeasible).toBe(false);
    expect(resolution.multiplayer).toBe(true);
  });
});

describe('resolvePlaybackStrategy — speed lock', () => {
  it('locks only mobile streaming voices', () => {
    device.mobile = true;
    const locked = resolvePlaybackStrategy({ trackData: LONG });
    expect(locked.shouldLockSpeed).toBe(true);
    expect(locked.speedLockReason).toBe('mobile-stream');

    const buffered = resolvePlaybackStrategy({ trackData: SHORT });
    expect(buffered.shouldLockSpeed).toBe(false);

    device.mobile = false;
    const desktopStream = resolvePlaybackStrategy({ trackData: LONG });
    expect(desktopStream.shouldLockSpeed).toBe(false);
    expect(desktopStream.speedLockReason).toBeNull();
  });

  it('the mobile lock lifts when an override moves the voice onto the engine', () => {
    device.mobile = true;
    const resolution = resolvePlaybackStrategy({ trackData: LONG, forceBuffered: true });
    expect(resolution.sink).toBe('stretch');
    expect(resolution.shouldLockSpeed).toBe(false);
  });

  it('never engages in a shared session — participants keep their tempo control', () => {
    // The whole point of buffering a session: a streamed voice on mobile loses speed control,
    // and a room where only some participants can hold tempo drifts apart.
    device.mobile = true;
    const resolution = resolvePlaybackStrategy({ trackData: LONG, multiplayer: true });
    expect(resolution.shouldLockSpeed).toBe(false);
    expect(resolution.speedLockReason).toBeNull();
  });

  it('?forceSpeedLock=1 locks unconditionally (the off-mobile test hatch)', () => {
    setUrl('?forceSpeedLock=1');
    const resolution = resolvePlaybackStrategy({ trackData: SHORT });
    expect(resolution.shouldLockSpeed).toBe(true);
    expect(resolution.speedLockReason).toBe('force-speed-lock-param');
  });
});

describe('resolvePlaybackStrategy — locally stored bytes', () => {
  // A downloaded track has to buffer. Streaming reads through a media element issuing range
  // requests, and a whole-response cache entry cannot answer a 206 until there is a service worker
  // to slice one — so the sink is not a preference here, it is the only path that works.
  it('forces the buffered sink on a long track whose bytes are already here', () => {
    const resolution = resolvePlaybackStrategy({ trackData: LONG, offlineAvailable: true });

    expect(resolution.sink).toBe('stretch');
    expect(resolution.reason).toBe('offline-bytes-forced-buffered');
  });

  it('leaves a long track streaming when the bytes are not here', () => {
    expect(resolvePlaybackStrategy({ trackData: LONG, offlineAvailable: false }).sink).toBe('stream');
  });

  it('is reported separately from the user\'s own buffered unlock', () => {
    // The two reach the same seam but mean different things — one is a choice someone made, the
    // other a fact about where the bytes are — and a diagnostic that conflated them could not
    // explain either.
    const downloaded = resolvePlaybackStrategy({ trackData: LONG, offlineAvailable: true });
    const unlocked = resolvePlaybackStrategy({ trackData: LONG, forceBuffered: true });

    expect(downloaded.offlineAvailable).toBe(true);
    expect(unlocked.offlineAvailable).toBe(false);
    expect(unlocked.reason).not.toBe('offline-bytes-forced-buffered');
  });

  it('does not lift the engine-requirement block by itself when the sink still streams', () => {
    // Nothing here weakens the requirement gate: a blocked requirement is about the SINK, and the
    // sink is buffered now, so the block clears for the right reason rather than by exception.
    const resolution = resolvePlaybackStrategy({ trackData: LONG, offlineAvailable: true });
    expect(resolution.requirementBlocked).toBe(false);
  });
});
