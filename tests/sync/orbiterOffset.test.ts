// @vitest-environment jsdom
/**
 * Two offsets lead a synced voice: the device's NETWORK offset (moves every Orbiter here) and each
 * Orbiter's own ORBITER offset (moves only that one). They add up in one reading, and every lead path
 * — the aligned start, the modules' musical time — reads that sum. The Orbiter offset is saved with
 * the track's sync settings, like the meter.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/sync/SyncCoordinator', () => {
  const syncCoordinator = { isEnabled: true, getCurrentBeat: () => 0 };
  return { syncCoordinator };
});
vi.mock('../../src/api/trackUserSettingsService', () => ({
  saveTrackUserSettings: vi.fn(async (trackId: string, payload: unknown) => ({ trackId, payload, ok: true })),
}));

import {
  MAX_ABS_ORBITER_OFFSET_MS,
  clampOrbiterOffsetMs,
  outputLeadMsFor,
  resolveOrbiterOffsetFromTrackData,
} from '../../src/sync/orbiterOffset';
import { Deck } from '../../src/voice/Deck';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import { setManualAudioOffsetMs, __resetAudioOffsetCacheForTests } from '../../src/config/audioOffset';
import { saveTrackUserSettings } from '../../src/api/trackUserSettingsService';
import { queueTrackSyncSettingsSave } from '../../src/sync/trackUserSettingsPersistence';
import {
  attachPersonalTrackSync,
  foldPersonalSyncOverResolved,
  resetTrackUserSettingsProvenance,
} from '../../src/sync/personalTrackSync';
import { Constants } from '../../src/config/Constants';

const withSync = (sync: Record<string, unknown>) => ({
  track: { metadata: { trackBpm: 120, effectiveSettings: { sync } } },
});

afterEach(() => {
  setManualAudioOffsetMs(0, { persist: false });
  __resetAudioOffsetCacheForTests();
});

describe('the Orbiter offset value', () => {
  it('clamps to a small integer range and reads a non-number as unset', () => {
    expect(clampOrbiterOffsetMs(12.6)).toBe(13);
    expect(clampOrbiterOffsetMs(9999)).toBe(MAX_ABS_ORBITER_OFFSET_MS);
    expect(clampOrbiterOffsetMs(-9999)).toBe(-MAX_ABS_ORBITER_OFFSET_MS);
    expect(clampOrbiterOffsetMs(0)).toBe(0);
    expect(clampOrbiterOffsetMs(null)).toBeNull();
    expect(clampOrbiterOffsetMs('')).toBeNull();
    expect(clampOrbiterOffsetMs('abc')).toBeNull();
  });

  it('resolves from the track settings, and 0 is a saved value, not an absence', () => {
    expect(resolveOrbiterOffsetFromTrackData(withSync({ orbiterOffsetMs: 30 }))).toBe(30);
    expect(resolveOrbiterOffsetFromTrackData(withSync({ orbiterOffsetMs: 0 }))).toBe(0);
    expect(resolveOrbiterOffsetFromTrackData(withSync({}))).toBeNull();
    expect(resolveOrbiterOffsetFromTrackData(null)).toBeNull();
  });

  it('adds to the network offset: the network offset moves every Orbiter, the Orbiter offset one', () => {
    setManualAudioOffsetMs(40, { persist: false });
    expect(outputLeadMsFor({ orbiterOffsetMs: 15 })).toBe(55);
    expect(outputLeadMsFor({ orbiterOffsetMs: 0 })).toBe(40);
    expect(outputLeadMsFor(null)).toBe(40);
  });
});

describe('the deck owns the Orbiter offset', () => {
  it('seeds it from its own track, and a new track replaces it', () => {
    const deck = new Deck({ voiceId: null, collection: true, trackData: withSync({ orbiterOffsetMs: -20 }) });
    expect(deck.orbiterOffsetMs).toBe(-20);
    deck.seedFromTrackData(withSync({}));
    expect(deck.orbiterOffsetMs).toBe(0);
    expect(deck.savedOrbiterOffsetMs).toBeNull();
  });

  it('announces a change once, clamped', () => {
    const deck = new Deck({ voiceId: null, collection: true, trackData: withSync({}) });
    const reasons: string[] = [];
    deck.onChange((_snapshot: unknown, reason: string) => { reasons.push(reason); });
    expect(deck.setOrbiterOffsetMs(400)).toBe(MAX_ABS_ORBITER_OFFSET_MS);
    deck.setOrbiterOffsetMs(400);
    expect(reasons).toEqual(['orbiter-offset']);
    expect(deck.getSnapshot().orbiterOffsetMs).toBe(MAX_ABS_ORBITER_OFFSET_MS);
  });
});

describe('the engine leads by both offsets', () => {
  function makeAdapter({ orbiterOffsetMs = 0, joined = true, playing = true } = {}) {
    const a = Object.create(AudioEngineAdapter.prototype);
    const calls: { compute: Array<{ outputLeadMs?: number }>; setPosition: number[] } = { compute: [], setPosition: [] };
    a.deck = {
      orbiterOffsetMs,
      syncEnabled: true,
      tempo: 120,
      followRatio: 1,
      meter: '4/4',
      getStatusDetail: () => ({ enabled: true }),
      getSharedClockState: () => (joined ? { joined: true, beatNow: 8, tempoBpm: 120 } : null),
      getSnapshot: () => ({ trackBpm: 120, gridMarkerTimeSec: 0 }),
      clock: () => (joined ? { beatNow: 8, secondsPerBeat: 0.5 } : null),
      computeAlignedSourcePositionMs: (opts: { outputLeadMs?: number }) => {
        calls.compute.push(opts);
        return 2000 + (Number(opts.outputLeadMs) || 0);
      },
    };
    a.getDurationMs = () => 100_000;
    a.isPlaying = () => playing;
    a.isPlaybackReverse = () => false;
    a.getCurrentPositionMs = () => 4000;
    a.playback = {
      getDurationMs: () => 100_000,
      getCurrentPositionMs: () => 0,
      setPosition: (ms: number) => { calls.setPosition.push(ms); return Promise.resolve(); },
    };
    a.mediaSession = { syncPositionState: () => {} };
    return { a, calls };
  }

  it('the aligned start leads by the network offset plus this Orbiter\'s own', async () => {
    setManualAudioOffsetMs(40, { persist: false });
    const { a, calls } = makeAdapter({ orbiterOffsetMs: 15 });
    await a._alignWrapPlaybackPosition({ force: true });
    expect(calls.compute.at(-1)).toMatchObject({ outputLeadMs: 55 });
    expect(calls.setPosition.at(-1)).toBe(2055);
  });

  it('the modules\' musical time runs the same distance ahead of the shared beat', () => {
    setManualAudioOffsetMs(40, { persist: false });
    const { a } = makeAdapter({ orbiterOffsetMs: 60 });
    // 100 ms at 0.5 s per beat = 0.2 beats ahead.
    expect(a._musicalTimeReading().beats).toBeCloseTo(8.2, 10);
  });

  it('off the shared clock the modules read the playhead, which already carries its lead', () => {
    setManualAudioOffsetMs(40, { persist: false });
    const { a } = makeAdapter({ orbiterOffsetMs: 60, joined: false });
    // 4 s into a 120 BPM track with its downbeat at 0 = beat 8, no lead added.
    expect(a._musicalTimeReading().beats).toBeCloseTo(8, 10);
  });

  it('a committed offset re-aligns the playhead now, and only while playing on a shared clock', async () => {
    const playing = makeAdapter({ orbiterOffsetMs: 10 });
    playing.a.realignAfterOffsetChange();
    await Promise.resolve();
    expect(playing.calls.setPosition).toEqual([2010]);

    const paused = makeAdapter({ orbiterOffsetMs: 10, playing: false });
    paused.a.realignAfterOffsetChange();
    await Promise.resolve();
    expect(paused.calls.setPosition).toEqual([]);
  });
});

describe('the Orbiter offset is saved with the track, like the meter', () => {
  beforeEach(() => {
    vi.mocked(saveTrackUserSettings).mockClear();
    Constants.clearAllCaches();
    resetTrackUserSettingsProvenance();
  });

  function save(trackId: string, rest: Record<string, unknown>) {
    attachPersonalTrackSync({ track: { trackId } }, { outcome: 'network' }, trackId);
    return queueTrackSyncSettingsSave({ trackId, trackUserSettingsOutcome: 'network', immediate: true, ...rest });
  }

  it('writes it into sync, including 0, and omits it when nobody set one', async () => {
    await save('track-offset-1', { trackBpm: 120, orbiterOffsetMs: 0 });
    expect(vi.mocked(saveTrackUserSettings).mock.calls[0][1]).toMatchObject({ sync: { orbiterOffsetMs: 0 } });

    await save('track-offset-2', { trackBpm: 121 });
    expect((vi.mocked(saveTrackUserSettings).mock.calls[1][1] as { sync: object }).sync).not.toHaveProperty('orbiterOffsetMs');
  });

  it('a personal value outranks the owner\'s, and deleting it drops the personal value', () => {
    const resolved = { orbiterOffsetMs: 30, orbiterOffsetMsSource: 'owner' };
    const mine = foldPersonalSyncOverResolved(resolved, { orbiterOffsetMs: -5 });
    expect(mine).toMatchObject({ orbiterOffsetMs: -5, orbiterOffsetMsSource: 'user' });

    const deleted = foldPersonalSyncOverResolved(mine, {});
    expect(deleted).not.toHaveProperty('orbiterOffsetMs');
  });
});
