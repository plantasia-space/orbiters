/**
 * @file tests/offline/offlineTrackSyncSurvival.test.ts
 * @description What a track's sync settings resolve to when the settings endpoint cannot be reached.
 *
 * An offline boot hands the resolvers two things: the stored `hydrate=2` release payload, and
 * `trackUserSettings: null` — because `/me/users/configurations/track-settings/<id>` needs a server
 * and there is not one. It is tempting to read that null as "this person's settings are gone", and
 * it is wrong: mycelium folds the VIEWER's own sync into `metadata.effectiveSettings` when it builds
 * the release (`getViewerPersonalTrackSync` in `trackReleaseShared.js`), and the download keeps it —
 * filed under the person it belongs to, and folded back onto the payload when they read it. The
 * resolvers read `effectiveSettings` BEFORE `trackUserSettings`, so the answer survives the missing
 * endpoint.
 *
 * This test exists to keep it that way. Three separate changes would break it silently — reordering
 * the resolver precedence, dropping the personal layer on the way to or from disk, or dropping the
 * viewer's sync out of the release builder — and a downloaded collection would quietly come back at
 * its auto-detected tempo with warp back on. Nothing else in the suite would notice.
 *
 * It proves PRECEDENCE, on a combined composed by hand. That the layer reaches disk and comes back
 * to the RIGHT PERSON is `offlineConfigurationOwnership.test.js`.
 */
import { describe, it, expect } from 'vitest';
import {
  resolveTrackBpmFromTrackData,
  resolveWarpEnabledFromTrackData,
  resolveLoopEnabledFromTrackData,
  resolveLoopRangeSecFromTrackData,
  resolvePrimaryGridMarkerTimeSecFromTrackData,
} from 'entangled-worlds-orbiters-shared/clock/track-metadata';

/** The shape an offline boot actually composes: a stored release, and no reachable settings endpoint. */
const offlineCombined = {
  track: {
    trackId: 't1',
    metadata: {
      effectiveSettings: {
        sync: {
          trackBpm: 137,
          trackBpmSource: 'user',
          primaryGridMarkerTimeSec: 2.5,
          primaryGridMarkerTimeSecSource: 'user',
          // A deliberate false, which has to beat both an owner's true and the smart default.
          warpEnabled: false,
          warpEnabledSource: 'user',
          loopEnabled: true,
          loopEnabledSource: 'user',
          loopStartSec: 10,
          loopEndSec: 20,
          loopRangeSource: 'user',
        },
      },
      // The auto-detected tempo the stored answer has to outrank.
      audioAnalysis: { analysis: { tempo_bpm: 128 } },
    },
  },
  trackUserSettings: null,
};

describe('a downloaded track resolves its sync settings with no settings endpoint', () => {
  it('keeps the tempo the person set, not the detected one', () => {
    expect(resolveTrackBpmFromTrackData(offlineCombined)).toBe(137);
  });

  it('keeps the downbeat the person set', () => {
    expect(resolvePrimaryGridMarkerTimeSecFromTrackData(offlineCombined)).toBe(2.5);
  });

  it('keeps warp off when that is what the person chose', () => {
    expect(resolveWarpEnabledFromTrackData(offlineCombined)).toBe(false);
  });

  it('keeps the loop toggle', () => {
    expect(resolveLoopEnabledFromTrackData(offlineCombined)).toBe(true);
  });

  it('keeps the loop region', () => {
    expect(resolveLoopRangeSecFromTrackData(offlineCombined)).toEqual({ startSec: 10, endSec: 20 });
  });
});
