// @vitest-environment jsdom
/**
 * The full block→unlock round trip: a long streamed track whose head instrument wants the whole
 * track (grains, a pitch, reverse) is blocked; a SUCCESSFUL buffered reload ("Load full track") must
 * clear the block — the whole point of loading the buffer is that the controls come back.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import { PlayerPlayback } from '../../src/audio/playback/player';

const LONG_TRACK = { durationMs: 20 * 60 * 1000 };

function fakeStreamingPlayback() {
  return {
    getDecodeStrategy: () => 'stream',
    isPlaying: () => false,
    triggerStop: vi.fn(async () => {}),
    dispose: vi.fn(),
    getLoopRange: () => null,
    isLooping: () => false,
    setSpeedControlLocked: vi.fn(),
    setPerformanceProfile: vi.fn(),
  };
}

/** A voice streaming a long track, with a head instrument that wants it buffered. */
function blockedVoice() {
  const adapter = new AudioEngineAdapter({ trackData: { track: LONG_TRACK } });
  Object.assign(adapter, {
    playback: fakeStreamingPlayback(),
    getCurrentPositionMs: () => 0,
    seekToMilliseconds: vi.fn(async () => {}),
  });
  adapter._instruments.set('EW::I', { values: {}, host: { requirement: () => 'buffered' } });
  adapter._updateInstrumentRequirement();
  return adapter;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buffered reload — the instrument block', () => {
  it('a successful load clears the block', async () => {
    const adapter = blockedVoice();
    expect(adapter.getPlaybackStrategyInfo().engineFeaturesBlocked).toBe(true);

    vi.spyOn(PlayerPlayback.prototype, 'load').mockResolvedValue(undefined);
    const ok = await adapter.requestBufferedReload();

    expect(ok).toBe(true);
    expect(adapter.getPlaybackStrategyInfo().engineFeaturesBlocked).toBe(false);
  });
});
