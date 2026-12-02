// @vitest-environment node
/**
 * A head instrument that consumes the decoded track (grains, true reverse, a pitch) pulls it onto
 * the buffered path — but only when downloading + decoding the whole track is feasible here. On an
 * infeasible track (too long, or predicted too slow) the voice stays streaming and the resolution
 * flags `requirementBlocked`, which the player surfaces as locked controls with an explicit unlock,
 * instead of attempting a hopeless full prebuffer.
 */
import { describe, it, expect } from 'vitest';
import { resolvePlaybackStrategy } from '../../../src/audio/playback/strategyResolver';

// 20 minutes: over every duration threshold, so buffering is infeasible.
const LONG_TRACK = { durationMs: 20 * 60 * 1000 };
// 3 minutes: under every duration threshold, so buffering is feasible.
const SHORT_TRACK = { durationMs: 3 * 60 * 1000 };

describe('resolvePlaybackStrategy — the instrument requirement', () => {
  it('long tracks stream when the instrument needs nothing of the buffer', () => {
    const resolution = resolvePlaybackStrategy({ trackData: LONG_TRACK });
    expect(resolution.strategy).toBe('stream');
    expect(resolution.requirementBlocked).toBe(false);
  });

  it('a buffered requirement resolves buffered on a feasible track', () => {
    const resolution = resolvePlaybackStrategy({ trackData: SHORT_TRACK, instrumentRequirement: 'buffered' });
    expect(resolution.strategy).toBe('prebuffer');
    expect(resolution.reason).toBe('instrument-requires-prebuffer');
    expect(resolution.bufferedFeasible).toBe(true);
    expect(resolution.requirementBlocked).toBe(false);
  });

  it('a buffered requirement on an infeasible track streams, blocked', () => {
    const resolution = resolvePlaybackStrategy({ trackData: LONG_TRACK, instrumentRequirement: 'buffered' });
    expect(resolution.strategy).toBe('stream');
    expect(resolution.bufferedFeasible).toBe(false);
    expect(resolution.requirementBlocked).toBe(true);
    expect(resolution.reason).toBe('engine-requirement-blocked-stream');
  });

  it('unknown duration streams + blocks automatically (the explicit unlock is never gated)', () => {
    const resolution = resolvePlaybackStrategy({ trackData: {}, instrumentRequirement: 'buffered' });
    expect(resolution.strategy).toBe('stream');
    expect(resolution.requirementBlocked).toBe(true);
  });

  it('a shared session never blocks — the buffer is always there', () => {
    // Infeasible by the adaptive policy, and with no duration to judge by at all: neither can
    // block, because a session resolves onto a buffered sink regardless.
    for (const trackData of [LONG_TRACK, {}]) {
      const resolution = resolvePlaybackStrategy({ trackData, instrumentRequirement: 'buffered', multiplayer: true });
      expect(resolution.requirementBlocked).toBe(false);
      expect(resolution.sink).not.toBe('stream');
    }
  });
});
