// @vitest-environment jsdom
/**
 * Room LOOP events at the adapter seam — pure-method tests on a bare instance. A user loop edit
 * (range / enable / clear) is applied locally AND published through the room loop bridge; a
 * non-owner edit is gated before it touches audio; a remote or internal (system) write applies
 * without gating or re-publishing. Without a bridge installed every path is untouched.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeLoopAdapter() {
  const a = Object.create(AudioEngineAdapter.prototype);
  let range: Loose = null;
  let looping = false;
  a.playback = {
    getLoopRange: () => range,
    isLooping: () => looping,
    hasLoopRange: () => Boolean(range),
    setLoopRange: (s: Loose, e: Loose, { active = true }: { active?: boolean } = {}) => { range = { start: s, end: e }; looping = Boolean(active); },
    setLoopEnabled: (v: Loose) => { looping = Boolean(v); },
    clearLoop: () => { range = null; looping = false; },
    // Engagement is derived from the playhead, so the double has to have one.
    isPlaying: () => false,
    getCurrentPositionMs: () => 0,
    getPlaybackRate: () => 1,
  };
  a.transport = {
    isLooping: false,
    loopStartSeconds: 0,
    loopEndSeconds: 0,
    setLoopRange: (s: Loose, e: Loose) => { a.transport.isLooping = true; a.transport.loopStartSeconds = s / 1000; a.transport.loopEndSeconds = e / 1000; },
    clearLoop: () => { a.transport.isLooping = false; },
  };
  a._roomLoop = null;
  a._loopEnabled = false;
  a._loopEntryTimer = null;
  return a;
}

function makeBridge({ canControl = true }: { canControl?: boolean } = {}) {
  return {
    canControl: () => canControl,
    publishRange: vi.fn(),
    publishEnable: vi.fn(),
    publishClear: vi.fn(),
  };
}

let a: Loose;
let bridge: Loose;
beforeEach(() => {
  a = makeLoopAdapter();
  bridge = makeBridge();
});

describe('room loop bridge — publish on an owner edit', () => {
  it('publishes the range (and applies it) on setLoopRange', () => {
    a.setRoomLoopBridge(bridge);
    a.setLoopRange(0, 1000, { active: true });
    expect(a.playback.getLoopRange()).toEqual({ start: 0, end: 1000 });
    expect(bridge.publishRange).toHaveBeenCalledWith(0, 1000, true);
  });

  it('publishes the range the SINK took, not the one asked for', () => {
    // Sinks clamp to the decoded buffer. Publishing the raw request would leave every listener on a
    // slightly different loop from the holder's.
    a.playback.setLoopRange = (startMs: Loose, endMs: Loose, { active = true }: { active?: boolean } = {}) => {
      a.playback._applied = { start: startMs, end: Math.min(endMs, 900) }; // clamped to the buffer
      a.playback.getLoopRange = () => a.playback._applied;
      a.playback.isLooping = () => Boolean(active);
    };
    a.setRoomLoopBridge(bridge);
    a.setLoopRange(0, 1000, { active: true });
    expect(bridge.publishRange).toHaveBeenCalledWith(0, 900, true);
  });

  it('publishes the enable/disable on setLoopEnabled', () => {
    a.playback.setLoopRange(0, 1000, { active: true }); // seed a live loop
    a.setRoomLoopBridge(bridge);
    a.setLoopEnabled(false);
    expect(a.playback.isLooping()).toBe(false);
    expect(bridge.publishEnable).toHaveBeenCalledWith(false);
  });

  it('publishes a clear on clearLoop', () => {
    a.playback.setLoopRange(0, 1000, { active: true });
    a.setRoomLoopBridge(bridge);
    a.clearLoop();
    expect(a.playback.getLoopRange()).toBeNull();
    expect(bridge.publishClear).toHaveBeenCalledTimes(1);
  });
});

describe('room loop bridge — a non-owner edit is gated', () => {
  it('drops setLoopRange when the bridge denies control (no audio touch, no publish)', () => {
    a.setRoomLoopBridge(makeBridge({ canControl: false }));
    const spy = vi.spyOn(a.playback, 'setLoopRange');
    a.setLoopRange(0, 1000, { active: true });
    expect(spy).not.toHaveBeenCalled();
    expect(a.playback.getLoopRange()).toBeNull();
  });

  it('drops setLoopEnabled / clearLoop when the bridge denies control', () => {
    a.playback.setLoopRange(0, 1000, { active: true });
    a.setRoomLoopBridge(makeBridge({ canControl: false }));
    a.setLoopEnabled(false);
    expect(a.playback.isLooping()).toBe(true); // unchanged — the edit was blocked
    a.clearLoop();
    expect(a.playback.getLoopRange()).not.toBeNull();
  });
});

describe('room loop bridge — remote + system writes bypass gate and publish', () => {
  it('applies a remote range without republishing (roomRemote)', () => {
    a.setRoomLoopBridge(bridge);
    a.setLoopRange(200, 800, { active: true, roomRemote: true });
    expect(a.playback.getLoopRange()).toEqual({ start: 200, end: 800 });
    expect(bridge.publishRange).not.toHaveBeenCalled();
  });

  it('applies a system write even when control is denied, and never publishes', () => {
    a.setRoomLoopBridge(makeBridge({ canControl: false }));
    a.setLoopRange(0, 500, { active: true, system: true });
    expect(a.playback.getLoopRange()).toEqual({ start: 0, end: 500 });
  });
});

describe('room loop bridge — inert without a bridge', () => {
  it('setLoopRange applies with no bridge and never throws', () => {
    a.setLoopRange(0, 1000, { active: true });
    expect(a.playback.getLoopRange()).toEqual({ start: 0, end: 1000 });
  });
});
