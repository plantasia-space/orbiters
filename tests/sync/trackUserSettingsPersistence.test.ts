// @vitest-environment jsdom
/**
 * trackUserSettingsPersistence per-voice behavior.
 *
 * The save path no longer reads the removed Constants.TRACK_ID/TRACK_DATA single-current globals:
 * the caller passes the active voice's trackId explicitly, and the post-save cache refresh resolves
 * the combined config from the keyed snapshot cache via Constants.getConfigByTrackId. These tests pin
 * that contract (with the network service mocked).
 */
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';

vi.mock('../../src/api/trackUserSettingsService', () => ({
  saveTrackUserSettings: vi.fn(async (trackId, payload) => ({ trackId, payload, ok: true })),
}));

vi.mock('../../src/i18n/index', () => ({
  getT: () => (key: string) => key,
}));

vi.mock('../../src/core/AppNotifications', () => ({
  default: { showToast: vi.fn() },
}));

import notifications from '../../src/core/AppNotifications';
import { saveTrackUserSettings } from '../../src/api/trackUserSettingsService';
import { queueTrackSyncSettingsSave } from '../../src/sync/trackUserSettingsPersistence';
import { attachPersonalTrackSync, resetTrackUserSettingsProvenance } from '../../src/sync/personalTrackSync';
import { resetConfigurationMirror } from '../../src/config/configurationMirror';
import { Constants } from '../../src/config/Constants';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cached configs, read back field by field
type Loose = Record<string, any>;

/**
 * Queue a save the way the app reaches this seam: AFTER the boot read this track's settings.
 *
 * The wholesale guard authorises from the read ledger, because the ledger is what a change of
 * identity clears — a `trackUserSettingsOutcome` sitting on a cached config is not, and on its own
 * it let the arriving account save on the departed one's read. So a test that skips the read is
 * asserting a hole rather than a payload.
 */
function save({ trackId = null, trackUserSettingsOutcome = null, ...rest }: NonNullable<Parameters<typeof queueTrackSyncSettingsSave>[0]> = {}) {
  if (trackId && trackUserSettingsOutcome) {
    attachPersonalTrackSync({ track: { trackId } }, { outcome: trackUserSettingsOutcome }, trackId);
  }
  return queueTrackSyncSettingsSave({ trackId, trackUserSettingsOutcome, ...rest });
}

// NOTE: the module keeps module-level debounce state incl. a `lastSavedFingerprint` dedup. Each test
// below uses a DISTINCT { trackId, payload } so no test's save is deduped by a prior test's fingerprint.
//
// Every call states `trackUserSettingsOutcome`, because the save path refuses to build a wholesale
// write on a personal layer nobody read — which is the whole point of the guard, and would otherwise
// make each of these tests a test of the guard instead of the payload.
beforeEach(() => {
  (saveTrackUserSettings as unknown as Mock).mockClear();
  (notifications.showToast as unknown as Mock).mockClear();
  Constants.clearAllCaches();
  resetTrackUserSettingsProvenance();
});

describe('queueTrackSyncSettingsSave — no single-current global fallback', () => {
  it('resolves null and does NOT save when no trackId is passed (the TRACK_ID fallback is gone)', async () => {
    const result = await save({ trackUserSettingsOutcome: 'network', trackBpm: 121, immediate: true });
    expect(result).toBeNull();
    expect(saveTrackUserSettings).not.toHaveBeenCalled();
  });

  it('saves under the trackId the caller passes', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'track-save', trackBpm: 128, immediate: true });
    expect(saveTrackUserSettings).toHaveBeenCalledTimes(1);
    const [trackId, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(trackId).toBe('track-save');
    expect(payload.sync.trackBpm).toBe(128);
  });
});

describe('post-save cache refresh — resolves the combined via getConfigByTrackId', () => {
  it('mutates the keyed snapshot for the saved track (no Constants.TRACK_DATA read)', async () => {
    // Seed the keyed snapshot cache the way DataManager would, under a non-default config key.
    const combined = {
      track: { trackId: 'track-cache' },
      orbiter: { orbiterId: 'orb-1' },
      entangledWorld: { worldId: 'world-1' },
      trackUserSettings: { sync: { trackBpm: 90 } },
    };
    Constants.setTrackData('track-cache', combined); // keyed under 'track-cache|orb-1|world-1'

    await save({ trackUserSettingsOutcome: 'network', trackId: 'track-cache', trackBpm: 140, immediate: true });

    // The cached combined's sync settings were refreshed in place (found via the trackId prefix scan).
    const cached = Constants.getConfigByTrackId('track-cache') as Loose | null;
    expect(cached!.trackUserSettings.sync.trackBpm).toBe(140);
    expect(cached!.trackUserSettings.trackId).toBe('track-cache');
  });

  it('leaves the cache untouched when no snapshot exists for the track', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'ghost-track', trackBpm: 100, immediate: true });
    expect(saveTrackUserSettings).toHaveBeenCalledTimes(1); // the save still happens
    expect(Constants.getConfigByTrackId('ghost-track')).toBeNull(); // nothing cached to refresh
  });
});

describe('meter rides the same per-track sync payload as tempo', () => {
  it('writes a valid meter into sync.meter', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'track-meter-1', meter: '3/4', immediate: true });
    const [trackId, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(trackId).toBe('track-meter-1');
    expect(payload.sync.meter).toBe('3/4');
  });

  it('saves meter ALONGSIDE tempo in one payload', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'track-meter-2', trackBpm: 132, meter: '6/8', immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.trackBpm).toBe(132);
    expect(payload.sync.meter).toBe('6/8');
  });

  it('writes arbitrary valid meters', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'track-meter-3', trackBpm: 120, meter: '7/16', immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.meter).toBe('7/16');
    expect(payload.sync.trackBpm).toBe(120);
  });

  it('omits an invalid meter (never clobbers with junk)', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'track-meter-4', trackBpm: 120, meter: '7/15', immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.meter).toBeUndefined();
    expect(payload.sync.trackBpm).toBe(120);
  });
});

// ── warp in the payload ────────────────────────────────────────────────────────
describe('queueTrackSyncSettingsSave — warp is a boolean, not a truthy value', () => {
  it('writes an explicit warp-off instead of dropping it as falsy', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'warp-off', warpEnabled: false, immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.warpEnabled).toBe(false);
  });

  it('a warp-off alone is enough to make a save happen at all', async () => {
    // The builder returns null for an empty payload and the save is skipped entirely — so a `false`
    // treated as "nothing to write" would look exactly like the toggle silently not persisting.
    const result = await save({ trackUserSettingsOutcome: 'network', trackId: 'warp-only', warpEnabled: false, immediate: true });
    expect(result).not.toBeNull();
    expect(saveTrackUserSettings).toHaveBeenCalledTimes(1);
  });

  it('writes warp-on too', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'warp-on', warpEnabled: true, immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.warpEnabled).toBe(true);
  });

  it('null means "no opinion" and leaves the field out of the payload', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'warp-none', trackBpm: 111, warpEnabled: null, immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect('warpEnabled' in payload.sync).toBe(false);
  });

  it('travels alongside tempo and grid in one payload', async () => {
    await save({
      trackUserSettingsOutcome: 'network',
      trackId: 'warp-combined', trackBpm: 124, gridMarkerTimeSec: 0.5, warpEnabled: false, immediate: true,
    });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.trackBpm).toBe(124);
    expect(payload.sync.gridMarkers[0].sourceTimeSec).toBe(0.5);
    expect(payload.sync.warpEnabled).toBe(false);
  });
});

// ── the loop in the payload ────────────────────────────────────────────────────
describe('queueTrackSyncSettingsSave — the loop', () => {
  it('writes the region as a pair', async () => {
    await save({
      trackUserSettingsOutcome: 'network',
      trackId: 'loop-pair', loopEnabled: true, loopStartSec: 12.5, loopEndSec: 28, immediate: true,
    });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect(payload.sync.loopEnabled).toBe(true);
    expect(payload.sync.loopStartSec).toBe(12.5);
    expect(payload.sync.loopEndSec).toBe(28);
  });

  it('writes neither edge when only one is given', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'loop-half', loopEnabled: true, loopStartSec: 5, immediate: true });
    const [, payload] = (saveTrackUserSettings as unknown as Mock).mock.calls[0];
    expect('loopStartSec' in payload.sync).toBe(false);
    expect('loopEndSec' in payload.sync).toBe(false);
  });

  it('rejects an inverted or empty region', async () => {
    await save({
      trackUserSettingsOutcome: 'network',
      trackId: 'loop-bad', loopEnabled: true, loopStartSec: 9, loopEndSec: 2, immediate: true,
    });
    expect('loopStartSec' in (saveTrackUserSettings as unknown as Mock).mock.calls[0][1].sync).toBe(false);
  });

  it('keeps a region that starts at 0', async () => {
    await save({
      trackUserSettingsOutcome: 'network',
      trackId: 'loop-zero', loopEnabled: true, loopStartSec: 0, loopEndSec: 4, immediate: true,
    });
    expect((saveTrackUserSettings as unknown as Mock).mock.calls[0][1].sync.loopStartSec).toBe(0);
  });

  it('an explicit loop-off is written, not dropped as falsy', async () => {
    await save({ trackUserSettingsOutcome: 'network', trackId: 'loop-off', loopEnabled: false, immediate: true });
    expect((saveTrackUserSettings as unknown as Mock).mock.calls[0][1].sync.loopEnabled).toBe(false);
  });
});

// ── the guard on a wholesale write ────────────────────────────────────────────
describe('a save the settings read could not support', () => {
  it('is refused when the caller states a read that was never answered', async () => {
    const result = await save({
      trackUserSettingsOutcome: 'unavailable', trackId: 'guard-unavailable', trackBpm: 128, immediate: true,
    });

    expect(result).toBeNull();
    expect(saveTrackUserSettings).not.toHaveBeenCalled();
  });

  it('is refused when nobody states anything and nothing has read this track', async () => {
    // The commit seam takes its track id from an engine whose config went through the boot attach,
    // so "no provenance at all" means a save that got ahead of the read — which used to be waved
    // through and is exactly how the guard was bypassed.
    const result = await save({
      trackId: 'guard-unknown', trackBpm: 129, immediate: true,
    });

    expect(result).toBeNull();
    expect(saveTrackUserSettings).not.toHaveBeenCalled();
  });

  it('says so once per track, not on every refused save', async () => {
    const refuse = (trackId: string, trackBpm: number) =>
      save({ trackUserSettingsOutcome: 'unavailable', trackId, trackBpm, immediate: true });

    await refuse('toast-a', 101);
    await refuse('toast-a', 102);
    expect(notifications.showToast).toHaveBeenCalledTimes(1);
    expect(notifications.showToast).toHaveBeenCalledWith('sync.saveRefused', 'warning', 6000);

    await refuse('toast-b', 103);
    expect(notifications.showToast).toHaveBeenCalledTimes(2);
  });

  it('says so again to a person who arrives after the first was told', async () => {
    await save({ trackUserSettingsOutcome: 'unavailable', trackId: 'toast-identity', trackBpm: 104, immediate: true });
    resetConfigurationMirror(); // somebody else signed in
    await save({ trackUserSettingsOutcome: 'unavailable', trackId: 'toast-identity', trackBpm: 105, immediate: true });

    expect(notifications.showToast).toHaveBeenCalledTimes(2);
  });

  it('says nothing to a signed-out visitor, whom a reload cannot help', async () => {
    await save({ trackUserSettingsOutcome: 'unauthorized', trackId: 'toast-anon', trackBpm: 106, immediate: true });

    expect(saveTrackUserSettings).not.toHaveBeenCalled();
    expect(notifications.showToast).not.toHaveBeenCalled();
  });

  it('says nothing about a save that got ahead of the read', async () => {
    await save({ trackId: 'toast-early', trackBpm: 107, immediate: true });

    expect(saveTrackUserSettings).not.toHaveBeenCalled();
    expect(notifications.showToast).not.toHaveBeenCalled();
  });
});

// ── the resolved block after a save ───────────────────────────────────────────
describe('the cached resolved block is patched by the SAME fold the boot path uses', () => {
  function cacheCombined(trackId: string, sync: Loose) {
    Constants.setTrackData(trackId, {
      track: { trackId, metadata: { effectiveSettings: { sync } } },
      trackUserSettings: { trackId, sync: {} },
    });
    return () => (Constants.getConfigByTrackId(trackId) as Loose).track.metadata.effectiveSettings.sync;
  }

  it('translates the grid-marker record into the key the resolvers read', async () => {
    // The raw merge that used to sit here copied `gridMarkers` onto the resolved block verbatim and
    // left the stale `primaryGridMarkerTimeSec` beside it — so the downbeat the user had just moved
    // was still the old one on the next re-seed.
    const resolved = cacheCombined('fold-marker', { primaryGridMarkerTimeSec: 1, primaryGridMarkerTimeSecSource: 'user' });

    await save({
      trackUserSettingsOutcome: 'network', trackId: 'fold-marker', gridMarkerTimeSec: 4.25, immediate: true,
    });

    expect(resolved().primaryGridMarkerTimeSec).toBe(4.25);
    expect(resolved().gridMarkers).toBeUndefined();
    expect(resolved().primaryGridMarkerTimeSecSource).toBe('user');
  });

  it('drops the region a loop-off with no pair just cleared', async () => {
    const resolved = cacheCombined('fold-loop-clear', {
      loopEnabled: true,
      loopEnabledSource: 'user',
      loopStartSec: 10,
      loopEndSec: 20,
      loopRangeSource: 'user',
    });

    await save({
      trackUserSettingsOutcome: 'network', trackId: 'fold-loop-clear', loopEnabled: false, immediate: true,
    });

    expect(resolved().loopEnabled).toBe(false);
    expect('loopStartSec' in resolved()).toBe(false);
    expect('loopEndSec' in resolved()).toBe(false);
    expect('loopRangeSource' in resolved()).toBe(false);
  });

  it('replaces the cached personal layer rather than laying the save over it', async () => {
    // The backend replaces the stored sync wholesale, so a field this save omitted is gone. Merging
    // kept it locally, and the next commit re-sent it.
    Constants.setTrackData('fold-personal', {
      track: { trackId: 'fold-personal' },
      trackUserSettings: { trackId: 'fold-personal', sync: { loopStartSec: 10, loopEndSec: 20 } },
    });

    await save({
      trackUserSettingsOutcome: 'network', trackId: 'fold-personal', loopEnabled: false, immediate: true,
    });

    const cached = Constants.getConfigByTrackId('fold-personal') as Loose | null;
    expect(cached!.trackUserSettings.sync.loopEnabled).toBe(false);
    expect('loopStartSec' in cached!.trackUserSettings.sync).toBe(false);
    expect('loopEndSec' in cached!.trackUserSettings.sync).toBe(false);
  });
});

// ── a save that outlives the person who made it ───────────────────────────────
describe('a queued save cannot be sent as the wrong person', () => {
  // The guard is answered when a save is QUEUED; the identity the request is made as is resolved a
  // third of a second later, when the debounce fires. A shared browser signing somebody else in, or
  // an embed swapping host tokens, lands squarely inside that window — and the payload replaces a
  // track's WHOLE stored block, so sending it as the arriving person destroys their real settings
  // rather than merely adding a stray one.
  afterEach(() => {
    vi.useRealTimers();
    resetConfigurationMirror();
  });

  it('drops the payload when somebody else arrived before the timer fired', async () => {
    vi.useFakeTimers();
    const pending = save({ trackUserSettingsOutcome: 'network', trackId: 'switch-track', trackBpm: 133 });

    resetConfigurationMirror(); // the host swapped tokens mid-debounce
    await vi.advanceTimersByTimeAsync(400);

    expect(await pending).toBeNull();
    expect(saveTrackUserSettings).not.toHaveBeenCalled();
  });

  it('sends a save the same person is still there for', async () => {
    vi.useFakeTimers();
    const pending = save({ trackUserSettingsOutcome: 'network', trackId: 'stay-track', trackBpm: 134 });

    await vi.advanceTimersByTimeAsync(400);

    expect(await pending).not.toBeNull();
    expect(saveTrackUserSettings).toHaveBeenCalledTimes(1);
  });

  it('does not dedup the arriving person\'s save against the departed one\'s', async () => {
    // The per-track fingerprint is one account's memory of what it last sent. Kept across the
    // switch, it swallows the arriving person's first save of the same values entirely — no
    // request, no error, and their account keeps whatever it had.
    await save({ trackUserSettingsOutcome: 'network', trackId: 'dedup-track', trackBpm: 128, immediate: true });
    expect(saveTrackUserSettings).toHaveBeenCalledTimes(1);

    resetConfigurationMirror();
    resetTrackUserSettingsProvenance(); // both ledgers are cleared at an identity edge
    await save({ trackUserSettingsOutcome: 'network', trackId: 'dedup-track', trackBpm: 128, immediate: true });

    expect(saveTrackUserSettings).toHaveBeenCalledTimes(2);
  });
});

describe('the same track held by two voices', () => {
  /** One cached config, keyed the way the snapshot map keys it: track, orbiter, world. */
  function seed(trackId: string, orbiterId: string, sync: Loose) {
    const config: Loose = {
      track: { trackId, metadata: { effectiveSettings: { sync: { ...sync } } } },
      orbiter: { orbiterId },
      trackUserSettings: null,
    };
    Constants.setCurrentConfig(
      Constants.buildConfigKey({ trackId, orbiterId, entangledWorldId: 'w1' }),
      config,
    );
    return config;
  }

  it('has both copies brought in line by a save, not whichever was cached first', async () => {
    // A collection can show one track on two stages under different orbiters. The person's own
    // layer belongs to THEM and the TRACK, so both cached copies of it are superseded together —
    // and the one that happens to be first in the snapshot map is not the one that saved.
    const first = seed('t-shared', 'orb-1', { trackBpm: 120, trackBpmSource: 'user' });
    const second = seed('t-shared', 'orb-2', { trackBpm: 120, trackBpmSource: 'user' });

    await save({
      trackId: 't-shared',
      trackUserSettingsOutcome: 'network',
      trackBpm: 141,
      immediate: true,
    });

    expect(first.track.metadata.effectiveSettings.sync.trackBpm).toBe(141);
    expect(second.track.metadata.effectiveSettings.sync.trackBpm).toBe(141);
    expect(first.trackUserSettings!.sync.trackBpm).toBe(141);
    expect(second.trackUserSettings!.sync.trackBpm).toBe(141);
  });

  it('has a setting the save DELETED removed from both, so neither reverts to it', async () => {
    // The fold can now delete, which is what makes reaching every holder matter: a voice left
    // holding a value the save removed hands it back on the next re-seed.
    const first = seed('t-loop', 'orb-1', {
      trackBpm: 128,
      trackBpmSource: 'user',
      loopEnabled: true,
      loopStartSec: 10,
      loopEndSec: 20,
      loopRangeSource: 'user',
    });
    const second = seed('t-loop', 'orb-2', {
      trackBpm: 128,
      trackBpmSource: 'user',
      loopEnabled: true,
      loopStartSec: 10,
      loopEndSec: 20,
      loopRangeSource: 'user',
    });

    // A loop turned off, with no region — which is how a cleared loop is expressed.
    await save({
      trackId: 't-loop',
      trackUserSettingsOutcome: 'network',
      trackBpm: 128,
      loopEnabled: false,
      immediate: true,
    });

    for (const held of [first, second]) {
      const sync = held.track.metadata.effectiveSettings.sync;
      expect(sync.loopEnabled).toBe(false);
      expect(sync.loopStartSec).toBeUndefined();
      expect(sync.loopEndSec).toBeUndefined();
    }
  });
});
