import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

import { StreamingPlayer } from '../../../src/audio/playback/streamingPlayer';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/**
 * A streaming sink plays through an HTMLMediaElement, and an element only accepts a bounded playback
 * rate — assigning outside it THROWS rather than clamping.
 *
 * The effect modules express "stopped" as a rate approaching zero (a speed-and-reverse knob has a
 * true stop where its rate crosses 0). Passed straight through, that rate was rejected by the
 * element, and because the rejection happened while an effect slot was applying its INITIAL value it
 * took the whole slot's configuration down with it — surfacing only as a swallowed
 * "[EffectsRack] Failed to apply initial value" on every boot.
 *
 * So: hold at the slowest rate the element can play, never throw, and report the rate actually being
 * played rather than the one that was asked for.
 */
describe('StreamingPlayer playback-rate range', () => {
  let player: Loose;
  let warn: Loose;

  /** A media element that rejects out-of-range rates the way a real one does. */
  function strictMediaElement() {
    let rate = 1;
    return {
      get playbackRate() {
        return rate;
      },
      set playbackRate(next) {
        if (next < 0.0625 || next > 16) {
          throw new DOMException(`The provided playback rate (${next}) is not in the supported playback range.`, 'NotSupportedError');
        }
        rate = next;
      },
    };
  }

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    player = new StreamingPlayer({ trackData: null });
    player.audio = strictMediaElement();
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('does not throw when a module asks for a stop, which is what broke slot initialisation', () => {
    expect(() => player.setPlaybackRate(0, { immediate: true })).not.toThrow();
    expect(() => player.setPlaybackRate(0.01, { immediate: true })).not.toThrow();
  });

  it('holds at the slowest rate the element can actually play', () => {
    player.setPlaybackRate(0.01, { immediate: true });
    expect(player.audio.playbackRate).toBeCloseTo(0.0625);
  });

  it('reports the rate it is playing, not the unplayable one it was handed', () => {
    player.setPlaybackRate(0.01, { immediate: true });
    // Position maths read this — reporting 0.01 while the audio ran at 0.0625 was the same class
    // of lie as a readout disagreeing with what you hear.
    expect(player.getPlaybackRate()).toBeCloseTo(0.0625);
  });

  it('caps a rate above what the element supports', () => {
    player.setPlaybackRate(64, { immediate: true });
    expect(player.audio.playbackRate).toBeCloseTo(16);
    expect(player.getPlaybackRate()).toBeCloseTo(16);
  });

  it('leaves ordinary rates untouched', () => {
    player.setPlaybackRate(1.5, { immediate: true });
    expect(player.audio.playbackRate).toBeCloseTo(1.5);
    expect(warn).not.toHaveBeenCalled();
  });

  it('survives a browser whose bounds are stricter than ours, and says so once', () => {
    // A stricter element than the clamp assumes — the write must still not reach the caller.
    player.audio = {
      set playbackRate(_next) {
        throw new DOMException('nope', 'NotSupportedError');
      },
      get playbackRate() {
        return 1;
      },
    };
    expect(() => player.setPlaybackRate(0.5, { immediate: true })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
