// @vitest-environment jsdom
/**
 * The warp commit seam.
 *
 * Warp used to be applied straight on the deck by the toolbar button and forgotten on reload. It is
 * now a persisted per-user preference, so the toggle goes through `commitWarpFromUi`: apply, then
 * save what was ACTUALLY applied.
 *
 * The two things pinned here are the ones that silently corrupt stored data rather than throwing:
 *  - a REFUSED toggle (speed lock / no tempo / a room deck this client doesn't hold) must persist
 *    nothing, or storage claims a preference the app visibly did not honour;
 *  - warp must be re-sent on saves it wasn't the subject of, because the backend replaces a track's
 *    stored settings wholesale — omitting it deletes it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/sync/trackUserSettingsPersistence', () => ({
  queueTrackSyncSettingsSave: vi.fn(() => Promise.resolve(null)),
}));

import { voiceRegistry } from '../../src/voice/VoiceRegistry';
import { commitWarpFromUi, commitLoopFromUi, saveActiveTrackSyncSettings } from '../../src/sync/trackSettingsCommit';
import { queueTrackSyncSettingsSave } from '../../src/sync/trackUserSettingsPersistence';

type VoiceOptions = { trackId?: string; warp?: boolean; accepts?: boolean; tempoMissing?: boolean; warpPreference?: boolean | null; meter?: string | null };

/** A voice whose deck accepts or refuses `setWarp`, the way the real Deck does under its locks. */
function makeVoice(id: string, { trackId = `track-${id}`, warp = true, accepts = true, tempoMissing = false, warpPreference = warp, meter = null }: VoiceOptions = {}) {
  const deck = {
    warp,
    warpPreference,
    tempoMissing,
    meter,
    setWarp: vi.fn(function (this: { warp: boolean; warpPreference: boolean | null }, next: boolean) {
      if (!accepts) return;          // refused: the deck keeps its current value
      this.warp = next !== false;
      this.warpPreference = this.warp;
    }),
  };
  voiceRegistry.register(id, { id, audioEngine: { trackData: { track: { trackId } } }, deck });
  return deck;
}

beforeEach(() => {
  voiceRegistry.clear();
  vi.mocked(queueTrackSyncSettingsSave).mockClear();
});

describe('commitWarpFromUi', () => {
  it('applies the toggle and persists it', () => {
    const deck = makeVoice('A', { warp: true });
    commitWarpFromUi(false, 'A');

    expect(deck.setWarp).toHaveBeenCalledWith(false);
    expect(deck.warp).toBe(false);
    const [payload] = vi.mocked(queueTrackSyncSettingsSave).mock.calls[0];
    expect(payload!.warpEnabled).toBe(false);
    expect(payload!.trackId).toBe('track-A');
  });

  it('persists warp-on as well', () => {
    makeVoice('B', { warp: false });
    commitWarpFromUi(true, 'B');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.warpEnabled).toBe(true);
  });

  it('a REFUSED toggle persists nothing', () => {
    // Speed-locked, tempo-less, or a room deck this client does not hold: the deck keeps its value.
    const deck = makeVoice('C', { warp: true, accepts: false });
    commitWarpFromUi(false, 'C');

    expect(deck.warp).toBe(true);
    expect(queueTrackSyncSettingsSave).not.toHaveBeenCalled();
  });

  it('does nothing when there is no deck for the voice', () => {
    commitWarpFromUi(false, 'missing');
    expect(queueTrackSyncSettingsSave).not.toHaveBeenCalled();
  });
});

describe('saveActiveTrackSyncSettings — warp rides along on every save', () => {
  it('re-sends the live warp value on a tempo-only commit, so a wholesale replace cannot drop it', () => {
    makeVoice('D', { warp: false });
    saveActiveTrackSyncSettings({ trackBpm: 128 }, 'D');

    const [payload] = vi.mocked(queueTrackSyncSettingsSave).mock.calls[0];
    expect(payload!.trackBpm).toBe(128);
    expect(payload!.warpEnabled).toBe(false);
  });

  it('sends no warp value only when the user has never chosen one', () => {
    // Nothing to preserve, so omitting it deletes nothing. This is the ONLY case that omits: the
    // earlier version also omitted whenever the deck had no tempo, which — against a backend that
    // replaces wholesale — deleted a real stored preference instead of protecting it.
    makeVoice('E', { warp: false, warpPreference: null, tempoMissing: true });
    saveActiveTrackSyncSettings({ trackBpm: 128 }, 'E');

    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.warpEnabled).toBeNull();
  });
});

// ── loop ─────────────────────────────────────────────────────────────────────
// The loop is read off the ENGINE rather than passed in, so every surface that can move it persists
// through one call. Milliseconds at the engine, seconds in storage.

/** A voice whose engine reports a logical loop, the way `getSharedLoopState` does. */
type LoopOptions = { trackId?: string; loop?: { startMs: number; endMs: number; enabled: boolean } | null };

function makeLoopVoice(id: string, { trackId = `track-${id}`, loop = null }: LoopOptions = {}) {
  const audioEngine = {
    trackData: { track: { trackId } },
    getSharedLoopState: () => loop,
  };
  voiceRegistry.register(id, { id, audioEngine, deck: { warp: true, warpPreference: null, tempoMissing: true, meter: null } });
  return audioEngine;
}

describe('commitLoopFromUi', () => {
  it('persists the region in seconds and whether it is on', () => {
    makeLoopVoice('L', { loop: { startMs: 12500, endMs: 28000, enabled: true } });
    commitLoopFromUi('L');

    const [payload] = vi.mocked(queueTrackSyncSettingsSave).mock.calls[0];
    expect(payload!.loopEnabled).toBe(true);
    expect(payload!.loopStartSec).toBe(12.5);
    expect(payload!.loopEndSec).toBe(28);
  });

  it('persists an armed-but-off loop as off, keeping the region', () => {
    makeLoopVoice('M', { loop: { startMs: 1000, endMs: 2000, enabled: false } });
    commitLoopFromUi('M');

    const [payload] = vi.mocked(queueTrackSyncSettingsSave).mock.calls[0];
    expect(payload!.loopEnabled).toBe(false);
    expect(payload!.loopStartSec).toBe(1);
  });

  it('a CLEARED loop stores off and no region, so the saved one is erased', () => {
    // The backend replaces settings wholesale, so omitting the pair is what deletes it.
    makeLoopVoice('N', { loop: null });
    commitLoopFromUi('N');

    const [payload] = vi.mocked(queueTrackSyncSettingsSave).mock.calls[0];
    expect(payload!.loopEnabled).toBe(false);
    expect(payload!.loopStartSec).toBeNull();
    expect(payload!.loopEndSec).toBeNull();
  });

  it('a loop region rides along on an unrelated tempo commit', () => {
    // Same wholesale-replace reason as warp: omitting it would delete it, not leave it alone.
    makeLoopVoice('O', { loop: { startMs: 0, endMs: 5000, enabled: true } });
    saveActiveTrackSyncSettings({ trackBpm: 120 }, 'O');

    const [payload] = vi.mocked(queueTrackSyncSettingsSave).mock.calls[0];
    expect(payload!.trackBpm).toBe(120);
    expect(payload!.loopStartSec).toBe(0);
    expect(payload!.loopEndSec).toBe(5);
  });

  it('a loop starting at 0 is preserved, not treated as absent', () => {
    makeLoopVoice('P', { loop: { startMs: 0, endMs: 4000, enabled: true } });
    commitLoopFromUi('P');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.loopStartSec).toBe(0);
  });
});

// ── review fixes ───────────────────────────────────────────────────────────────
describe('what gets re-sent on an unrelated save', () => {
  it('persists the saved warp CHOICE, not the live flag the speed lock forced off', () => {
    // On mobile the speed lock forces warp off. Re-sending that would write it down as a permanent
    // preference that then wins on desktop.
    makeVoice('SL', { warp: false, warpPreference: true });
    saveActiveTrackSyncSettings({ trackBpm: 120 }, 'SL');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.warpEnabled).toBe(true);
  });

  it("does not persist a room peer's warp as this user's", () => {
    // A peer's toggle moves deck.warp but never deck.warpPreference.
    makeVoice('RP', { warp: false, warpPreference: true });
    saveActiveTrackSyncSettings({ gridMarkerTimeSec: 1 }, 'RP');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.warpEnabled).toBe(true);
  });

  it('re-sends a warp preference even while the deck has no tempo', () => {
    // The old tempoMissing guard sent null, and the backend replaces wholesale — so "don't write"
    // meant "delete the stored preference".
    makeVoice('NT', { warp: false, warpPreference: false, tempoMissing: true });
    saveActiveTrackSyncSettings({ trackBpm: 120 }, 'NT');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.warpEnabled).toBe(false);
  });

  it('re-sends the meter, so a loop or tempo save cannot delete it', () => {
    makeVoice('MT', { meter: '6/8' });
    saveActiveTrackSyncSettings({ trackBpm: 120 }, 'MT');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.meter).toBe('6/8');
  });

  it('an explicit meter commit still wins over the deck read', () => {
    makeVoice('MC', { meter: '6/8' });
    saveActiveTrackSyncSettings({ meter: '3/4' }, 'MC');
    expect(vi.mocked(queueTrackSyncSettingsSave).mock.calls[0][0]!.meter).toBe('3/4');
  });
});
