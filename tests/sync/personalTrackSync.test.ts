/**
 * A track's settings are written WHOLESALE — the backend replaces a track's stored `sync` rather
 * than merging it, which is why every commit re-sends tempo, meter, warp and the loop. That only
 * works when the values being re-sent are the person's own. Two situations meant they were not, and
 * both ended in real settings being deleted by an edit to something else entirely.
 *
 * These pin both, plus the rule that keeps a save honest when the settings could not be read.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// The store and the mirror are the two things the fold WRITES to. Real key-building and real
// outcome/kind names are kept — only the two calls that touch a browser are stood in for.
vi.mock('../../src/offline/offlineLibraryStore', async (importOriginal) => ({
  ...(await importOriginal()),
  readStoredRelease: vi.fn(async () => null),
}));
vi.mock('../../src/config/configurationMirror', async (importOriginal) => ({
  ...(await importOriginal()),
  mirrorAccepted: vi.fn(async () => true),
}));

import { readStoredRelease } from '../../src/offline/offlineLibraryStore';
import { mirrorAccepted } from '../../src/config/configurationMirror';
import {
  attachPersonalTrackSync,
  mayCommitWholesaleSync,
  resetTrackUserSettingsProvenance,
} from '../../src/sync/personalTrackSync';

type Sync = Record<string, unknown>;
/** A mirrored entry's value: the personal layer's `sync`. */
type MirroredValue = { sync: Sync };
type Combined = {
  track: { trackId: string; version?: number; metadata: { effectiveSettings: { sync: Sync } } };
  trackUserSettings: { trackId: string; sync: Sync } | null;
};

/** What a downloaded collection hands the resolvers: a release resolved at DOWNLOAD time. */
function storedCombined(): Combined {
  return {
    track: {
      trackId: 't1',
      version: 3,
      metadata: {
        effectiveSettings: {
          sync: {
            trackBpm: 137,
            trackBpmSource: 'user',
            warpEnabled: false,
            warpEnabledSource: 'user',
            loopEnabled: true,
            loopEnabledSource: 'user',
            loopStartSec: 10,
            loopEndSec: 20,
            loopRangeSource: 'user',
            meter: '4/4',
            meterSource: 'owner',
          },
        },
      },
    },
    trackUserSettings: null,
  };
}

const syncOf = (combined: Record<string, unknown> | null): Sync => (combined as Combined).track.metadata.effectiveSettings.sync;

describe('a personal layer read from the server', () => {
  it('outranks the answer frozen into a downloaded release', () => {
    // The loop was moved on another device after this collection was downloaded. The stored answer
    // still says 10–20; the fresh personal layer says 30–40, and it is the newer of the two.
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { loopStartSec: 30, loopEndSec: 40, loopEnabled: true } },
    });

    expect(syncOf(folded).loopStartSec).toBe(30);
    expect(syncOf(folded).loopEndSec).toBe(40);
    // Without this the commit path would re-send the frozen region on the next unrelated edit and
    // destroy the change made elsewhere.
  });

  it('leaves the OWNER\'s fields alone — this person never overrode them', () => {
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { trackBpm: 90 } },
    });

    expect(syncOf(folded).trackBpm).toBe(90);
    expect(syncOf(folded).meter).toBe('4/4');
    expect(syncOf(folded).meterSource).toBe('owner');
  });

  it('drops the fields it once claimed and no longer does, because those were deleted', () => {
    // The frozen release still carries this person's warp and loop. Their layer, read fresh, states
    // only a tempo — so warp and the loop were deleted, on this device or another. Left standing they
    // keep running, and the next unrelated wholesale save writes them back.
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { trackBpm: 90 } },
    });

    expect('warpEnabled' in syncOf(folded)).toBe(false);
    expect('warpEnabledSource' in syncOf(folded)).toBe(false);
    expect('loopStartSec' in syncOf(folded)).toBe(false);
    expect('loopRangeSource' in syncOf(folded)).toBe(false);
  });

  it('moves the source markers with the values, so nothing is marked as somebody else\'s', () => {
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { meter: '6/8', loopStartSec: 30, loopEndSec: 40 } },
    });

    expect(syncOf(folded).meterSource).toBe('user');
    expect(syncOf(folded).loopRangeSource).toBe('user');
  });

  it('keeps an explicit off, which is a choice and not an absence', () => {
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { loopEnabled: false, warpEnabled: false } },
    });

    expect(syncOf(folded).loopEnabled).toBe(false);
    expect(syncOf(folded).warpEnabled).toBe(false);
  });

  it('reads the downbeat out of the grid-marker record the personal layer stores it in', () => {
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: {
        trackId: 't1',
        sync: { gridMarkers: [{ id: 'primary', sourceTimeSec: 2.5 }] },
      },
    });

    expect(syncOf(folded).primaryGridMarkerTimeSec).toBe(2.5);
  });

  it('takes half a loop region as no region at all', () => {
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { loopStartSec: 30 } },
    });

    // A start from one device beside an end from another is a broken loop, not most of one — so this
    // layer states no region, and the region the frozen release credits to this person is gone.
    expect('loopStartSec' in syncOf(folded)).toBe(false);
    expect('loopEndSec' in syncOf(folded)).toBe(false);
  });

  it('clears the region a loop stated without a pair has deleted', () => {
    // A cleared loop is expressed by OMITTING the pair while still stating the flag. Flipping the
    // flag and leaving the region behind is how a deleted loop came back: the next save re-sent it.
    const folded = attachPersonalTrackSync(storedCombined(), {
      outcome: 'network',
      value: { trackId: 't1', sync: { loopEnabled: false } },
    });

    expect(syncOf(folded).loopEnabled).toBe(false);
    expect('loopStartSec' in syncOf(folded)).toBe(false);
    expect('loopEndSec' in syncOf(folded)).toBe(false);
    expect('loopRangeSource' in syncOf(folded)).toBe(false);
  });
});

describe('a personal layer the server says does not exist', () => {
  it('takes everything this person had, because they deleted it', () => {
    // Deleted on another device. This browser boots a downloaded release still carrying the old
    // user-sourced tempo and loop, the GET answers 404, and doing nothing with that leaves settings
    // running that no longer exist anywhere.
    const folded = attachPersonalTrackSync(storedCombined(), { outcome: 'absent', value: null });

    expect('trackBpm' in syncOf(folded)).toBe(false);
    expect('warpEnabled' in syncOf(folded)).toBe(false);
    expect('loopEnabled' in syncOf(folded)).toBe(false);
    expect('loopStartSec' in syncOf(folded)).toBe(false);
    // The owner's value survives — this person never had one to delete.
    expect(syncOf(folded).meter).toBe('4/4');
  });

  it('stops handing back the layer frozen into the release', () => {
    const combined = storedCombined();
    combined.trackUserSettings = { trackId: 't1', sync: { trackBpm: 137 } };

    expect(attachPersonalTrackSync(combined, { outcome: 'absent', value: null })!.trackUserSettings)
      .toBeNull();
  });
});

describe('a personal layer that could not be read', () => {
  it('leaves the resolved answer exactly as it was', () => {
    const folded = attachPersonalTrackSync(storedCombined(), { outcome: 'unavailable', value: null });

    expect(syncOf(folded).trackBpm).toBe(137);
    expect(syncOf(folded).loopStartSec).toBe(10);
    expect(folded!.trackUserSettings).toBeNull();
  });

  it('is marked as such, because a null cannot say which kind of nothing it is', () => {
    expect(attachPersonalTrackSync(storedCombined(), { outcome: 'unavailable' })!.trackUserSettingsOutcome)
      .toBe('unavailable');
    expect(attachPersonalTrackSync(storedCombined(), { outcome: 'absent' })!.trackUserSettingsOutcome)
      .toBe('absent');
  });
});

describe('the fold is written back to the copy an offline boot reads', () => {
  const identity = { epoch: 0, ownerKey: 'uid:her' };

  beforeEach(() => {
    vi.mocked(mirrorAccepted).mockClear();
    vi.mocked(readStoredRelease).mockReset();
    vi.mocked(readStoredRelease).mockResolvedValue({ release: { version: 3 } });
  });

  /** The mirror is deliberately not awaited by the fold, so let its microtasks run. */
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

  it('files the folded block under the release key the downloaded collection boots from', async () => {
    // The per-owner row is otherwise written only by a download. A collection downloaded before the
    // personal layer was split out has none — the migration cannot attribute a block two accounts
    // shared — so this person's tempo and loop are missing from the local copy until they download
    // the whole thing again. One online boot puts it back.
    attachPersonalTrackSync(
      storedCombined(),
      { outcome: 'network', value: { trackId: 't1', sync: { loopStartSec: 30, loopEndSec: 40 } } },
      't1',
      identity,
    );
    await settle();

    expect(mirrorAccepted).toHaveBeenCalledTimes(1);
    const entry = vi.mocked(mirrorAccepted).mock.calls[0][0];
    expect(entry.kind).toBe('effective-settings');
    expect(entry.resourceKey).toBe('track:t1:version:3'); // the same shape the release store uses
    expect((entry.value as MirroredValue).sync.loopStartSec).toBe(30);
    expect(entry.identity).toBe(identity);
  });

  it('mirrors a server-stated absence too, so a deletion elsewhere reaches the offline copy', async () => {
    attachPersonalTrackSync(storedCombined(), { outcome: 'absent', value: null }, 't1', identity);
    await settle();

    expect(mirrorAccepted).toHaveBeenCalledTimes(1);
    expect('trackBpm' in (vi.mocked(mirrorAccepted).mock.calls[0][0].value as MirroredValue).sync).toBe(false);
  });

  it('writes nothing for a track that was merely played', async () => {
    // No stored release under this key, so no offline boot will ever read a row for it — filing one
    // would mean a row per track anybody ever opened.
    vi.mocked(readStoredRelease).mockResolvedValue(null);
    attachPersonalTrackSync(storedCombined(), { outcome: 'network', value: null }, 't1', identity);
    await settle();

    expect(mirrorAccepted).not.toHaveBeenCalled();
  });

  it('files an unpinned release under the live key its stored release is already under', async () => {
    const combined = storedCombined();
    delete combined.track.version;
    attachPersonalTrackSync(combined, { outcome: 'network', value: null }, 't1', identity);
    await settle();

    expect(vi.mocked(mirrorAccepted).mock.calls[0][0].resourceKey).toBe('track:t1:version:live');
  });

  it('writes nothing for a read the server did not answer', async () => {
    // An unreachable server has said nothing about this person's settings, so there is nothing
    // newer than the copy already on disk to write over it with.
    attachPersonalTrackSync(storedCombined(), { outcome: 'unavailable', value: null }, 't1', identity);
    await settle();

    expect(mirrorAccepted).not.toHaveBeenCalled();
  });

  it('writes nothing for a file on this machine, which has no row anywhere', async () => {
    const combined = storedCombined();
    combined.track.trackId = 'local:abc123';
    attachPersonalTrackSync(combined, { outcome: 'network', value: null }, 'local:abc123', identity);
    await settle();

    expect(mirrorAccepted).not.toHaveBeenCalled();
  });

  it('hands the boot its folded answer even when the mirror cannot be written', async () => {
    vi.mocked(readStoredRelease).mockRejectedValue(new Error('the store would not open'));
    const folded = attachPersonalTrackSync(
      storedCombined(),
      { outcome: 'network', value: { trackId: 't1', sync: { trackBpm: 90 } } },
      't1',
      identity,
    );
    await settle();

    expect(syncOf(folded).trackBpm).toBe(90);
  });

  it('writes nothing when the caller did not settle who the read was for', async () => {
    // Without an identity captured before the read there is nobody to file it under, and filing it
    // under whoever is here now is how one account's tempo lands in another's rows.
    attachPersonalTrackSync(storedCombined(), { outcome: 'network', value: null }, 't1');
    await settle();

    expect(mirrorAccepted).not.toHaveBeenCalled();
  });
});

describe('whether a wholesale write may be derived', () => {
  beforeEach(() => {
    resetTrackUserSettingsProvenance();
  });

  /** Resolve one voice's config for track `t1`, as the boot path does. */
  function resolve(outcome: string, orbiterId: string | null = null) {
    attachPersonalTrackSync(
      { ...storedCombined(), orbiter: orbiterId ? { orbiterId } : null },
      { outcome, value: null },
      't1',
    );
  }

  it('is refused after a read that could not be answered', () => {
    // The values in memory are defaults and auto-detected numbers standing in for an answer nobody
    // could get. Sending them replaces the person's real saved settings with them.
    for (const outcome of ['unavailable', 'unauthorized', 'invalid-response']) {
      resetTrackUserSettingsProvenance();
      resolve(outcome);
      expect(mayCommitWholesaleSync('t1')).toBe(false);
    }
  });

  it('is allowed when the server answered, including when it answered "nothing saved"', () => {
    resolve('network');
    expect(mayCommitWholesaleSync('t1')).toBe(true);

    // A first save on top of an authoritative absence destroys nothing.
    resetTrackUserSettingsProvenance();
    resolve('absent');
    expect(mayCommitWholesaleSync('t1')).toBe(true);
  });

  it('is refused for a track nothing has read, because no save can legitimately come first', () => {
    // Everything that saves gets its track id from an engine whose config went through the boot
    // attach. A permissive answer here was a hole big enough to drive a session boot through: the
    // snapshot cached between resolving a session and reading the settings claimed no provenance,
    // and any save reaching it was waved past the guard entirely.
    expect(mayCommitWholesaleSync('never-seen')).toBe(false);
  });

  it('is refused when ANY voice holding the track failed to read it', () => {
    // Two tiles, one track, two reads at two moments. Asking by track id used to answer with
    // whichever config the cache scan hit first — so editing the tile whose read had failed was
    // permitted on the strength of the other tile's success, and wrote out values nobody read.
    resolve('network', 'orbiter-1');
    resolve('unavailable', 'orbiter-2');

    expect(mayCommitWholesaleSync('t1')).toBe(false);
  });

  it('takes the provenance the caller states over anything it could look up', () => {
    // The caller that knows WHICH voice is being edited is the only one that can be precise here.
    resolve('unavailable', 'orbiter-2');

    expect(mayCommitWholesaleSync('t1', 'network')).toBe(true);
    expect(mayCommitWholesaleSync('t1', 'unavailable')).toBe(false);
  });

  it('refuses a stated outcome the ledger cannot vouch for, which is what a switch leaves behind', () => {
    // The stated outcome is a field on a CACHED CONFIG, and nothing clears it when the person here
    // changes — only the ledger is cleared. So the config the previous account booted goes on
    // saying `network`, and the arriving account, editing a tempo a second after the switch, was
    // waved through on a read that was somebody else's and wrote a wholesale payload over settings
    // this session had never seen.
    resolve('network');
    resetTrackUserSettingsProvenance();

    expect(mayCommitWholesaleSync('t1', 'network')).toBe(false);
  });

  it('refuses a stated outcome for a track this session has read nothing about', () => {
    expect(mayCommitWholesaleSync('never-seen', 'network')).toBe(false);
  });

  it('allows a file on this machine, which has no settings row to destroy', () => {
    expect(mayCommitWholesaleSync('local:abc123')).toBe(true);
  });

  it('forgets everything at a change of identity', () => {
    resolve('network');
    resetTrackUserSettingsProvenance();

    // Otherwise the arriving person is told THEIR settings were read, when what was read was
    // somebody else's.
    expect(mayCommitWholesaleSync('t1')).toBe(false);
  });
});
