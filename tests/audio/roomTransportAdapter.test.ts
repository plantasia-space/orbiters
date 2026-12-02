// @vitest-environment jsdom
/**
 * Room transport events at the adapter seam — pure-method tests on a bare instance (the same
 * harness the quantized-start slice uses): the shared-beat scheduling math, the ownership gate on
 * local presses, and the beat-scheduled stop with its cancel semantics. All of it only activates
 * when a room transport bridge is installed; without one every path is untouched.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/sync/SyncCoordinator', () => {
  const syncCoordinator = {
    isEnabled: false,
    bpm: 0,
    peerCount: 0,
    _beat: 0,
    getCurrentBeat() { return this._beat; },
  };
  return { syncCoordinator };
});

vi.mock('../../src/audio/SilentAudioUnlock', () => ({ ensureSilentAudioUnlock: async () => {} }));

import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

let sharedClockState: Loose = null;

function makeAdapter({ beatsPerBar = 4, isPlaying = false }: { beatsPerBar?: number; isPlaying?: boolean } = {}) {
  const a = Object.create(AudioEngineAdapter.prototype);
  a.deck = {
    getStatusDetail: () => ({ enabled: true }),
    getSharedClockState: () => sharedClockState,
    get launchGridQuarterBeats() { return beatsPerBar; },
  };
  a._pendingQuantizedStart = null;
  a._pendingQuantizedSeek = null;
  a._pendingRoomStop = null;
  a._roomTransport = null;
  a._countInState = { active: false };
  a._playbackState = isPlaying ? 'playing' : 'stopped';
  a._pendingDecodeStrategy = null;
  a.playback = {
    isPlaying: () => isPlaying,
    triggerStop: vi.fn(async () => {}),
  };
  a.transport = {
    isRunning: isPlaying,
    stop: vi.fn(async () => {}),
  };
  a._updatePlaybackState = vi.fn();
  return a;
}

beforeEach(() => {
  vi.useFakeTimers();
  sharedClockState = { joined: true, beatNow: 5.5, phaseNow: 0, tempoBpm: 120, quantum: 4 };
});
afterEach(() => {
  vi.useRealTimers();
  sharedClockState = null;
});

describe('shared-beat scheduling math', () => {
  it('_nextSharedBarBeat lands on the next bar of the shared grid (slack rolls a bar)', () => {
    const a = makeAdapter();
    expect(a._nextSharedBarBeat()).toBe(8); // beat 5.5, 4/4 → next bar at 8
    sharedClockState.beatNow = 7.99; // ~5ms out at 120bpm — inside the slack window
    expect(a._nextSharedBarBeat()).toBe(12);
  });

  it('_nextSharedBarBeat falls back to ONE beat when the launch grid is "none"', () => {
    // The grid must mean the same thing in a room as it does alone, so a shared event never invents
    // a bar the user did not select. Grid 'none' still needs SOME boundary every client can name —
    // it takes the smallest honest one instead.
    const a = makeAdapter({ beatsPerBar: 0 });
    expect(a._nextSharedBarBeat()).toBe(6); // beat 5.5 → the next whole beat
  });

  it('_nextSharedBeat is the stop quantum (next whole beat)', () => {
    const a = makeAdapter();
    expect(a._nextSharedBeat()).toBe(6);
    sharedClockState.beatNow = 5.995;
    expect(a._nextSharedBeat()).toBe(7); // slack roll
  });

  it('_delayMsToSharedBeat converts a target beat to wall-clock ms', () => {
    const a = makeAdapter();
    expect(a._delayMsToSharedBeat(8)).toBeCloseTo(1_250, 6); // 2.5 beats at 500ms/beat
    expect(a._delayMsToSharedBeat(4)).toBeLessThan(0); // already passed
  });

  it('all return null without a joined shared clock', () => {
    sharedClockState = null;
    const a = makeAdapter();
    expect(a._nextSharedBarBeat()).toBeNull();
    expect(a._nextSharedBeat()).toBeNull();
    expect(a._delayMsToSharedBeat(8)).toBeNull();
  });
});

describe('ownership gate on local transport presses', () => {
  it('play() from a non-controlling client is a no-op (nothing published, nothing started)', async () => {
    const a = makeAdapter();
    const publishStart = vi.fn();
    a.setRoomTransportBridge({ canControl: () => false, publishStart });
    await a.play();
    expect(publishStart).not.toHaveBeenCalled();
  });

  it('stop() from a non-controlling client is a no-op', async () => {
    const a = makeAdapter({ isPlaying: true });
    const publishStop = vi.fn();
    a.setRoomTransportBridge({ canControl: () => false, publishStop });
    await a.stop();
    expect(publishStop).not.toHaveBeenCalled();
    expect(a.playback.triggerStop).not.toHaveBeenCalled();
  });
});

describe('beat-scheduled room stop', () => {
  it('a local stop publishes the next shared beat and stops THERE, not immediately', async () => {
    const a = makeAdapter({ isPlaying: true });
    const publishStop = vi.fn();
    a.setRoomTransportBridge({ canControl: () => true, publishStop });

    await a.stop(); // beat 5.5 → target beat 6, 250ms away
    expect(publishStop).toHaveBeenCalledWith(6);
    expect(a.playback.triggerStop).not.toHaveBeenCalled(); // armed, not fired
    expect(a._pendingRoomStop).not.toBeNull();

    await vi.advanceTimersByTimeAsync(300);
    expect(a.playback.triggerStop).toHaveBeenCalledTimes(1); // fired on the beat
    expect(a._pendingRoomStop).toBeNull();
  });

  it('a remote stop event schedules against the carried beat; a late beat stops immediately', async () => {
    const a = makeAdapter({ isPlaying: true });
    a.setRoomTransportBridge({ canControl: () => true, publishStop: vi.fn() });

    await a.stop({ roomRemote: true, atSharedBeat: 8 }); // 2.5 beats → 1250ms
    expect(a.playback.triggerStop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_300);
    expect(a.playback.triggerStop).toHaveBeenCalledTimes(1);

    const b = makeAdapter({ isPlaying: true });
    b.setRoomTransportBridge({ canControl: () => true, publishStop: vi.fn() });
    await b.stop({ roomRemote: true, atSharedBeat: 4 }); // already passed → immediate
    expect(b.playback.triggerStop).toHaveBeenCalledTimes(1);
  });

  it('a fresh play cancels a pending room stop', async () => {
    const a = makeAdapter({ isPlaying: true });
    a.setRoomTransportBridge({ canControl: () => true, publishStop: vi.fn() });
    await a.stop({ roomRemote: true, atSharedBeat: 8 });
    expect(a._pendingRoomStop).not.toBeNull();

    a._cancelPendingRoomStop(); // what play()/pause()/dispose() invoke
    await vi.advanceTimersByTimeAsync(2_000);
    expect(a.playback.triggerStop).not.toHaveBeenCalled(); // the armed stop never fires
  });

  it('clearing the bridge disarms a pending room stop (room teardown)', async () => {
    const a = makeAdapter({ isPlaying: true });
    a.setRoomTransportBridge({ canControl: () => true, publishStop: vi.fn() });
    await a.stop({ roomRemote: true, atSharedBeat: 8 });
    a.setRoomTransportBridge(null);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(a.playback.triggerStop).not.toHaveBeenCalled();
  });

  it('without a bridge, stop() is byte-identical (immediate)', async () => {
    const a = makeAdapter({ isPlaying: true });
    await a.stop();
    expect(a.playback.triggerStop).toHaveBeenCalledTimes(1);
    expect(a._pendingRoomStop).toBeNull();
  });
});

describe('notes-only voice: play is a shared room event too', () => {
  // A voice with no track runs only its transport, and its generators step on it. In a room the
  // press must still reach every peer, and every peer (the sender too) starts on the same bar.
  function makeNotesAdapter() {
    const a = makeAdapter();
    a._trackless = true;
    a.transport.start = vi.fn(async () => { a.transport.isRunning = true; });
    a.playback.triggerPlay = vi.fn(async () => {});
    a._eventBus = null;
    return a;
  }

  it('a local press publishes the next shared bar and starts the transport THERE', async () => {
    const a = makeNotesAdapter();
    const publishStart = vi.fn();
    a.setRoomTransportBridge({ canControl: () => true, publishStart });

    await a.play(); // beat 5.5, 4/4 → bar at 8, 1250ms away
    expect(publishStart).toHaveBeenCalledWith(8);
    expect(a.transport.start).not.toHaveBeenCalled(); // armed, not fired

    await vi.advanceTimersByTimeAsync(1_300);
    expect(a.transport.start).toHaveBeenCalledTimes(1);
    expect(a.playback.triggerPlay).not.toHaveBeenCalled(); // no track to start
    expect(a._updatePlaybackState).toHaveBeenCalledWith('playing', expect.anything());
  });

  it('a remote start waits for the carried bar and publishes nothing', async () => {
    const a = makeNotesAdapter();
    const publishStart = vi.fn();
    a.setRoomTransportBridge({ canControl: () => true, publishStart });

    await a.play({ roomRemote: true, atSharedBeat: 8 });
    expect(publishStart).not.toHaveBeenCalled();
    expect(a.transport.start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_300);
    expect(a.transport.start).toHaveBeenCalledTimes(1);
  });

  it('without a bridge it starts at once, as before', async () => {
    const a = makeNotesAdapter();
    await a.play();
    expect(a.transport.start).toHaveBeenCalledTimes(1);
  });
});
