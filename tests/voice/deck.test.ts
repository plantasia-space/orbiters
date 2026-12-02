// @vitest-environment jsdom
/**
 * The Deck — the one per-player owner of sync/warp/tempo/meter/grid/clock.
 *
 * Pins the tempo model (Bruna's continuous-transport rule): the header number is ONE continuous
 * transport tempo — master-driven while synced, the deck's own while unsynced; un-syncing HOLDS the
 * last session tempo (no revert, no audible jump); the first enabler ESTABLISHES the master from its
 * tempo (captured BEFORE the adopt fan can overwrite it); a later enabler ADOPTS the running master.
 * Warp is independent of sync for collection decks (unsynced+warp = varispeed to the deck's own
 * tempo); solo keeps the historical follow rule (only while the session is enabled).
 *
 * Also carries the characterization the folded modules held: per-voice native tempo (own trackData
 * wins over the fanned singleton), per-voice meter (never adopted from a status fan), notification
 * fan-out + unsubscribe + listener isolation, live clock source, dispose.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { registry, coordinator } = vi.hoisted((): Loose => {
  const voices = new Map<Loose, Loose>();
  return {
    registry: {
      voices,
      activeId: null,
      get: (id: string) => voices.get(id),
      getActive: () => voices.get(registry.activeId),
      all: () => [...voices.values()],
      get size() { return voices.size; },
    },
    coordinator: {
      bpm: 120,
      trackBpm: null,
      detectedTrackBpm: null,
      isRoom: false,
      isEnabled: false,
      // Live once initSync has wired the adapter — the gate the sync-on default defers behind.
      isInitialized: true,
      enable: vi.fn(),
      disable: vi.fn(),
      notifyVoiceSyncChanged: vi.fn(),
      notifyVoiceWrapChanged: vi.fn(),
      setTempo: vi.fn(() => true),
      seedTrackTempo: vi.fn(),
    },
  };
});

vi.mock('../../src/voice/VoiceRegistry', () => ({ voiceRegistry: registry }));
vi.mock('../../src/sync/SyncCoordinator', () => ({ syncCoordinator: coordinator }));

import { Deck, deckFor, syncEnabledDeckCount } from '../../src/voice/Deck';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeTrackData({ trackBpm, meter }: { trackBpm?: Loose; meter?: Loose } = {}) {
  return { track: { metadata: { trackBpm, meter } } };
}

function addDeck(id: string, opts: Loose = {}) {
  const deck = new Deck({ voiceId: id, collection: true, ...opts });
  registry.voices.set(id, { id, deck });
  return deck;
}

beforeEach(() => {
  registry.voices.clear();
  registry.activeId = null;
  coordinator.bpm = 120;
  coordinator.trackBpm = null;
  coordinator.detectedTrackBpm = null;
  coordinator.isRoom = false;
  coordinator.isEnabled = false;
  coordinator.isInitialized = true;
  coordinator.enable.mockReset();
  coordinator.disable.mockReset();
  coordinator.setTempo.mockClear();
  coordinator.notifyVoiceSyncChanged.mockClear();
  coordinator.notifyVoiceWrapChanged.mockClear();
  coordinator.seedTrackTempo.mockClear();
});

describe('Deck — continuous transport tempo', () => {
  it('a collection deck seeds its tempo from its OWN track (ratio 1 at load)', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    expect(deck.tempo).toBe(90);
    expect(deck.nativeTempo).toBe(90);
    expect(deck.followRatio).toBe(1);
  });

  it('an unsynced collection edit moves only this deck (never the coordinator)', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    deck.setTempo(95);
    expect(deck.tempo).toBe(95);
    expect(coordinator.setTempo).not.toHaveBeenCalled();
    expect(deck.followRatio).toBeCloseTo(95 / 90, 10);
  });

  it('a synced deck edit proposes the master through the coordinator single gate', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    deck.setSyncEnabled(true);
    coordinator.setTempo.mockClear();
    deck.setTempo(140);
    expect(coordinator.setTempo).toHaveBeenCalledWith(140, { sourceType: 'manual', byVoiceId: 'A' });
  });

  it('a synced deck adopts the master fan; an unsynced sibling ignores it', () => {
    const a = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const b = addDeck('B', { trackData: makeTrackData({ trackBpm: 120 }) });
    a.setSyncEnabled(true);
    a.receiveMasterChange({ bpm: 140 });
    b.receiveMasterChange({ bpm: 140 });
    expect(a.tempo).toBe(140);
    expect(b.tempo).toBe(120); // its own — the fan never leaks into an unsynced deck
  });

  it('sync-off HOLDS the last session tempo — no revert, no jump (Bruna rule two)', () => {
    const deck = addDeck('B', { trackData: makeTrackData({ trackBpm: 120 }) });
    deck.setSyncEnabled(true);
    deck.receiveMasterChange({ bpm: 140 });
    expect(deck.tempo).toBe(140);
    const ratioWhileSynced = deck.followRatio;
    deck.setSyncEnabled(false);
    expect(deck.tempo).toBe(140); // stays — 140 is the new reference, never back to 120
    expect(deck.followRatio).toBe(ratioWhileSynced); // zero audible jump at the seam
  });

  it('the FIRST enabler establishes the master from its tempo, captured BEFORE the adopt fan', () => {
    const deck = addDeck('D', { trackData: makeTrackData({ trackBpm: 70 }) });
    addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    // The real enable() fans the OLD master synchronously and the deck (synced by then) adopts it —
    // simulate that clobber inside the mock. The establish write must still carry the deck's 70.
    coordinator.enable.mockImplementationOnce(() => {
      deck.receiveMasterChange({ bpm: 120 });
    });
    deck.setTempo(70);
    deck.setSyncEnabled(true);
    expect(coordinator.setTempo).toHaveBeenCalledWith(70, { sourceType: 'manual', byVoiceId: 'D' });
  });

  it('a LATER enabler does NOT reseed the master (it adopts via the fan instead)', () => {
    const a = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    const d = addDeck('D', { trackData: makeTrackData({ trackBpm: 70 }) });
    a.setSyncEnabled(true);
    coordinator.setTempo.mockClear();
    d.setSyncEnabled(true);
    expect(coordinator.setTempo).not.toHaveBeenCalled();
  });

  it('a room never seeds — it adopts a peer tempo on join', () => {
    coordinator.isRoom = true;
    const deck = addDeck('D', { trackData: makeTrackData({ trackBpm: 70 }) });
    deck.setSyncEnabled(true);
    expect(coordinator.setTempo).not.toHaveBeenCalled();
  });
});

describe('Deck — warp and the follow rule', () => {
  it('collection: warp alone decides following; unsynced+warp = varispeed to OWN tempo', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    expect(deck.following).toBe(true); // warp default on
    deck.setTempo(99);
    expect(deck.followRatio).toBeCloseTo(1.1, 10);
    deck.setWarp(false);
    expect(deck.following).toBe(false);
    expect(deck.followRatio).toBe(1); // no grid — natural rate
  });

  it('solo keeps the historical rule: follows only while the sync session is enabled', () => {
    const deck = new Deck({ voiceId: 'S', collection: false, trackData: makeTrackData({ trackBpm: 90 }) });
    registry.voices.set('S', { id: 'S', deck });
    expect(deck.tempo).toBe(120); // solo mirrors the master, not its native
    expect(deck.following).toBe(false); // session off → natural rate, byte-identical
    coordinator.isEnabled = true;
    expect(deck.following).toBe(true);
    expect(deck.followRatio).toBeCloseTo(120 / 90, 10);
  });

  it('setWarp re-fans status so the rate owners re-apply', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    deck.setWarp(false);
    expect(coordinator.notifyVoiceWrapChanged).toHaveBeenCalled();
  });

  it('fresh session, two-phase load: the transport adopts the track tempo, never sticks at 120', () => {
    // The regression: decks are constructed BEFORE trackData exists, so the ctor seeds
    // the master default (120) as a placeholder. The real tempo arriving must replace it.
    const deck = addDeck('A'); // registration: no trackData yet
    expect(deck.tempo).toBe(120); // placeholder from the master default
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.tempo).toBe(90); // the track's own tempo, not the placeholder
    expect(deck.followRatio).toBe(1);
  });

  it('a tempo the user typed before the track finished loading is NOT overwritten by the seed', () => {
    const deck = addDeck('A');
    deck.setTempo(99); // deliberate edit while loading
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.tempo).toBe(99);
    expect(deck.nativeTempo).toBe(90);
  });

  it('collection: the shared singleton never masks a tempo-less track (no borrowed native)', () => {
    coordinator.trackBpm = 75; // a sibling's value sits in the singleton
    const deck = addDeck('A'); // own track has no tempo
    expect(deck.tempoMissing).toBe(true);
    expect(deck.warp).toBe(false); // locked, not silently stretching to a sibling's grid
  });

  it('no tempo → warp starts OFF and is locked until a tempo is set (never a silent ratio-1)', () => {
    const deck = addDeck('A'); // no trackData, no singleton fallback → tempoMissing
    expect(deck.tempoMissing).toBe(true);
    expect(deck.warp).toBe(false);
    deck.setWarp(true); // refused — nothing to stretch to
    expect(deck.warp).toBe(false);
    expect(deck.following).toBe(false);

    deck.setNativeTempo(90); // the user sets the track tempo → lock lifts, warp back to default (on)
    expect(deck.tempoMissing).toBe(false);
    expect(deck.warp).toBe(true);
    expect(coordinator.notifyVoiceWrapChanged).toHaveBeenCalled();
  });

  it('a late trackData seed with a BPM also lifts the no-tempo lock', () => {
    const deck = addDeck('A');
    expect(deck.warp).toBe(false);
    deck.seedFromTrackData(makeTrackData({ trackBpm: 100 }));
    expect(deck.tempoMissing).toBe(false);
    expect(deck.warp).toBe(true);
  });

  it('the speed lock still wins when a tempo arrives', () => {
    const deck = addDeck('A');
    deck.setSpeedLocked(true);
    deck.setNativeTempo(90); // tempo lock lifts, but the speed lock keeps warp off
    expect(deck.warp).toBe(false);
  });

  it('speed lock forces warp off, blocks re-enable, and releases on unlock', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    expect(deck.warp).toBe(true);
    expect(deck.speedLocked).toBe(false);

    deck.setSpeedLocked(true);
    expect(deck.speedLocked).toBe(true);
    expect(deck.warp).toBe(false);        // forced off — its stretch is a no-op under the lock
    expect(deck.following).toBe(false);
    expect(deck.followRatio).toBe(1);     // metronome/grid stay on native, matching the pinned audio

    deck.setWarp(true);                   // user/MIDI re-enable attempt is refused while locked
    expect(deck.warp).toBe(false);

    deck.setSpeedLocked(false);           // lock released → control usable again (stays off until asked)
    expect(deck.speedLocked).toBe(false);
    expect(deck.warp).toBe(false);
    deck.setWarp(true);
    expect(deck.warp).toBe(true);
  });
});

describe('Deck — per-voice native tempo (the singleton-contamination class)', () => {
  it('native seeds from its OWN trackData, not the shared singleton', () => {
    coordinator.trackBpm = 75; // another track's value in the singleton
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 100 }) });
    expect(deck.nativeTempo).toBe(100);
  });

  it('a master fan recomputes the ratio from the deck OWN native, ignoring the fanned singleton', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 100 }) });
    deck.setSyncEnabled(true);
    deck.receiveMasterChange({ bpm: 120, trackBpm: 75, baseRate: 1.6 });
    expect(deck.tempo).toBe(120);
    expect(deck.nativeTempo).toBe(100); // own native survives the fan
    expect(deck.followRatio).toBeCloseTo(1.2, 10); // master / OWN native, never the fanned 1.6
  });

  it('setNativeTempo: an unsynced deck still riding its native follows it 1:1 (ratio stays 1)', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 100 }) });
    deck.setNativeTempo(80);
    expect(deck.nativeTempo).toBe(80);
    expect(deck.tempo).toBe(80);
    expect(deck.followRatio).toBe(1);
  });

  it('setNativeTempo: a detached tempo (user-edited number) is not dragged along', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 100 }) });
    deck.setTempo(110); // user detached the transport from native
    deck.setNativeTempo(80);
    expect(deck.tempo).toBe(110);
    expect(deck.followRatio).toBeCloseTo(110 / 80, 10);
  });

  it('ignores same/invalid native values without re-emitting', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 100 }) });
    let emits = 0;
    deck.onChange(() => { emits += 1; });
    deck.setNativeTempo(100);
    deck.setNativeTempo(0);
    deck.setNativeTempo(Number.NaN);
    deck.setNativeTempo(-4);
    expect(emits).toBe(0);
    expect(deck.nativeTempo).toBe(100);
  });
});

describe('Deck — per-voice meter', () => {
  it('seeds its OWN meter from its own trackData; defaults to 4/4', () => {
    expect(addDeck('A', { trackData: makeTrackData({ meter: '3/4' }) }).meter).toBe('3/4');
    expect(addDeck('B', { trackData: makeTrackData({}) }).meter).toBe('4/4');
  });

  it('setMeter applies locally and emits; same value is a silent no-op', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ meter: '4/4' }) });
    const seen: Loose[] = [];
    deck.onChange((snapshot: Loose, reason: string) => seen.push({ meter: snapshot.meter, reason }));
    deck.setMeter('6/8');
    expect(deck.meter).toBe('6/8');
    expect(seen.at(-1)).toMatchObject({ meter: '6/8', reason: 'meter' });
    const emits = seen.length;
    deck.setMeter('6/8');
    expect(seen.length).toBe(emits);
  });

  it('a status fan NEVER touches this deck meter, synced or not', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ meter: '3/4' }) });
    deck.receiveStatusChange({ enabled: true, meter: '6/8' });
    expect(deck.meter).toBe('3/4');
    deck.setSyncEnabled(true);
    deck.receiveStatusChange({ enabled: true, meter: '5/4' });
    expect(deck.meter).toBe('3/4');
  });

  it('an unchanged status re-fan does not re-emit (no event churn)', () => {
    const deck = addDeck('A');
    deck.receiveStatusChange({ enabled: false, peerCount: 0 });
    let emits = 0;
    deck.onChange(() => { emits += 1; });
    deck.receiveStatusChange({ enabled: false, peerCount: 3 }); // peers moved, deck flags did not
    expect(emits).toBe(0);
  });
});

describe('Deck — clock seam', () => {
  it('synced with a live shared session: the shared clock wins', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 100 }) });
    deck.setSyncEnabled(true);
    deck.setSharedClockSource(() => ({ joined: true, beatNow: 16, tempoBpm: 120 }));
    expect(deck.clock()).toEqual({ beatNow: 16, secondsPerBeat: 0.5 });
  });

  it('unsynced: beats from OWN position over OWN grid marker at the tempo it actually plays', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    deck.setGridMarkerTimeSec(2);
    deck.setPositionSource(() => ({ playing: true, positionMs: 4000 }));
    // 2s past the grid at native 120 → beat 4; warp riding native → wall tempo = native.
    expect(deck.clock()).toEqual({ beatNow: 4, secondsPerBeat: 0.5 });
  });

  it('unsynced with the transport detached: beat position stays on the source grid, wall tempo follows', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    deck.setPositionSource(() => ({ playing: true, positionMs: 2000 }));
    deck.setTempo(60); // half speed varispeed
    const clock = deck.clock()!;
    expect(clock.beatNow).toBe(4); // source beats are rate-invariant
    expect(clock.secondsPerBeat).toBe(1); // wall tempo = 60
  });

  it('a paused or engine-less deck has no clock; a synced deck with no live session falls back to its own', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    expect(deck.clock()).toBeNull(); // no position source
    deck.setPositionSource(() => ({ playing: false, positionMs: 1000 }));
    expect(deck.clock()).toBeNull(); // paused
    deck.setSyncEnabled(true);
    deck.setSharedClockSource(() => null); // session not joined
    deck.setPositionSource(() => ({ playing: true, positionMs: 1000 }));
    expect(deck.clock()).toEqual({ beatNow: 2, secondsPerBeat: 0.5 });
  });

  it('reads the shared clock live and null-safe (source errors never throw)', () => {
    const deck = addDeck('A');
    expect(deck.getSharedClockState()).toBeNull();
    let beat = 4;
    deck.setSharedClockSource(() => ({ joined: true, beatNow: beat, quantum: 4 }));
    expect(deck.getSharedClockState().beatNow).toBe(4);
    beat = 8;
    expect(deck.getSharedClockState().beatNow).toBe(8); // live, never cached
    deck.setSharedClockSource(() => { throw new Error('clock down'); });
    expect(deck.getSharedClockState()).toBeNull();
  });
});

describe('Deck — the phase anchor (beat→playhead projection)', () => {
  function anchoredDeck({ trackBpm = 120, beatNow = 0 }: { trackBpm?: number; beatNow?: number } = {}) {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm }) });
    deck.setSyncEnabled(true);
    deck.setSharedClockSource(() => ({ joined: true, beatNow, tempoBpm: trackBpm }));
    return deck;
  }

  it('with no anchor set, projects from the grid marker exactly as before', () => {
    const deck = anchoredDeck({ beatNow: 4 }); // 4 beats at 120bpm = 2000 ms past the marker
    expect(deck.seekAnchor).toBeNull();
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(2000, 6);
    deck.setGridMarkerTimeSec(1); // the marker still drives the un-anchored projection
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(3000, 6);
  });

  it('an anchor REPLACES the reference: the projection runs from it, not the grid marker', () => {
    const deck = anchoredDeck({ beatNow: 10 });
    deck.setSeekAnchor(8, 30_000); // "at shared beat 8 this voice was at 30 s"
    expect(deck.seekAnchor).toEqual({ beat: 8, sourceMs: 30_000 });
    // 2 beats past the anchor at 120bpm → 30 000 + 1000.
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(31_000, 6);
  });

  it('projects the same answer from any client, whenever the beat is read', () => {
    // The point of an anchor over a position: two clients reading DIFFERENT beats each land where
    // that beat says they should, so a late apply converges instead of freezing an old number.
    let beatNow = 8;
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    deck.setSyncEnabled(true);
    deck.setSharedClockSource(() => ({ joined: true, beatNow, tempoBpm: 120 }));
    deck.setSeekAnchor(8, 30_000);
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(30_000, 6);
    beatNow = 16; // the event landed four beats late on this client
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(34_000, 6);
  });

  it('wraps the anchored projection into the engaged loop, like the un-anchored one', () => {
    const deck = anchoredDeck({ beatNow: 12 });
    deck.setSeekAnchor(8, 3500);
    // 4 beats past the anchor = +2000 → 5500, folded into [1000, 3000) → 1500.
    expect(deck.computeAlignedSourcePositionMs({
      durationMs: 100_000,
      loopRange: { start: 1000, end: 3000 },
    })).toBeCloseTo(1500, 6);
  });

  describe('which regime the shared phase is in', () => {
    it('is the loop once the phase has REACHED it, and the track until then', () => {
      // A loop drawn ahead of the playhead waits: folding the phase into a range it has not travelled
      // to yet would teleport it forward. It engages when the projection arrives at the range.
      const range = { start: 3000, end: 5000 };
      const early = anchoredDeck({ beatNow: 8 });
      early.setSeekAnchor(8, 1000); // the phase is at 1000 — still short of the loop
      expect(early.phaseLoopRange(range)).toBeNull();

      const arrived = anchoredDeck({ beatNow: 12 });
      arrived.setSeekAnchor(8, 3500); // 4 beats on = 5500, well into the loop's laps
      expect(arrived.phaseLoopRange(range)).toEqual(range);
    });

    it('is the TRACK when the anchor sits past the loop — the room left it deliberately', () => {
      // A seek out of a loop replaces the anchor with the point it left for. Folding that phase back
      // through the loop is the wrap-back-in that reads as the seek being ignored.
      const deck = anchoredDeck({ beatNow: 12 });
      deck.setSeekAnchor(8, 9000);
      expect(deck.phaseLoopRange({ start: 1000, end: 3000 })).toBeNull();
    });

    it('keeps an anchor exactly ON the loop end in the loop, where the sink engages it', () => {
      // The loop is the half-open [start, end) the wrap implies, so an anchor on `end` has already
      // wrapped to `start` — and the sink engages a playhead there too. Calling it "outside" would put
      // the phase on the track while the playhead wrapped into the loop: the same divergence again,
      // one client looping and the room not.
      const deck = anchoredDeck({ beatNow: 8 });
      deck.setSeekAnchor(8, 3000);
      expect(deck.phaseLoopRange({ start: 1000, end: 3000 })).toEqual({ start: 1000, end: 3000 });
      // A hair past it is a deliberate exit.
      deck.setSeekAnchor(8, 3001);
      expect(deck.phaseLoopRange({ start: 1000, end: 3000 })).toBeNull();
    });

    it('ignores a range that is absent, empty or backwards', () => {
      const deck = anchoredDeck({ beatNow: 12 });
      deck.setSeekAnchor(8, 1500);
      expect(deck.phaseLoopRange(null)).toBeNull();
      expect(deck.phaseLoopRange({ start: 2000, end: 2000 })).toBeNull();
      expect(deck.phaseLoopRange({ start: 3000, end: 1000 })).toBeNull();
    });

    it('answers the same for two clients whose PLAYHEADS have drifted apart', () => {
      // The bug this rule exists to kill: the regime used to be read from the local playhead, so two
      // clients holding the SAME anchor and the SAME loop projected it through different periods and
      // settled a whole loop-length apart — each reading almost no drift, because each was correct in
      // its own regime, which is why the tolerance could never fire. Nothing about a playhead may
      // reach this answer.
      const range = { start: 10_000, end: 14_000 };
      const a = anchoredDeck({ beatNow: 12 });
      const b = addDeck('B', { trackData: makeTrackData({ trackBpm: 120 }) });
      b.setSyncEnabled(true);
      b.setSharedClockSource(() => ({ joined: true, beatNow: 12, tempoBpm: 120 }));
      a.setSeekAnchor(8, 12_000);
      b.setSeekAnchor(8, 12_000);
      expect(a.phaseLoopRange(range)).toEqual(b.phaseLoopRange(range));
      const args = { durationMs: 100_000, loopRange: range };
      expect(a.computeAlignedSourcePositionMs(args))
        .toBeCloseTo(b.computeAlignedSourcePositionMs(args)!, 6);
    });
  });

  it('survives a tempo change: the shared beat stays the independent coordinate', () => {
    const deck = anchoredDeck({ beatNow: 12 });
    deck.setSeekAnchor(8, 30_000);
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(32_000, 6);
    deck.setNativeTempo(240); // the track is re-analyzed at double tempo
    // Same 4 beats past the anchor, now half as long in source time.
    expect(deck.computeAlignedSourcePositionMs({ durationMs: 100_000 })).toBeCloseTo(31_000, 6);
  });

  it('is cleared ONLY by a new track — never by the aligned start that reads it', () => {
    const deck = anchoredDeck({ beatNow: 8 });
    deck.setSeekAnchor(8, 30_000);
    deck.computeAlignedSourcePositionMs({ durationMs: 100_000 }); // a start aligns THROUGH it
    expect(deck.seekAnchor).toEqual({ beat: 8, sourceMs: 30_000 });
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 })); // a new track — the old grid is gone
    expect(deck.seekAnchor).toBeNull();
  });

  it('bumps the projection generation whenever a scheduled correction would go stale', () => {
    const deck = anchoredDeck({ beatNow: 8 });
    const start = deck.projectionGeneration;
    deck.setSeekAnchor(8, 30_000);
    expect(deck.projectionGeneration).toBeGreaterThan(start);
    const afterAnchor = deck.projectionGeneration;
    deck.setNativeTempo(150);
    expect(deck.projectionGeneration).toBeGreaterThan(afterAnchor);
    const afterTempo = deck.projectionGeneration;
    deck.setGridMarkerTimeSec(3);
    expect(deck.projectionGeneration).toBeGreaterThan(afterTempo);
  });

  it('refuses a malformed anchor rather than projecting from a half-set one', () => {
    const deck = anchoredDeck({ beatNow: 8 });
    deck.setSeekAnchor(null, 30_000);
    deck.setSeekAnchor(8, undefined);
    expect(deck.seekAnchor).toBeNull();
  });
});

describe('Deck — sync is ON by default (applied at the track seed)', () => {
  it('a deck is unsynced until its track is seeded, then defaults to synced', () => {
    const deck = addDeck('A');
    expect(deck.syncEnabled).toBe(false); // constructed, no track yet
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.syncEnabled).toBe(true);
  });

  it('defers while the coordinator has no adapter yet, and applies on the later sweep', () => {
    // Boot order: decks are seeded while the audio engine is BUILT, which is before initSync wires
    // the coordinator's adapter. Enabling then would drive the coordinator into a null adapter.
    coordinator.isInitialized = false;
    const deck = addDeck('A');
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.syncEnabled).toBe(false); // deferred — nothing to enable into
    expect(coordinator.enable).not.toHaveBeenCalled();

    coordinator.isInitialized = true; // initSync ran
    deck.applyDefaultSync();
    expect(deck.syncEnabled).toBe(true);
  });

  it('a tempo-less seed defers too — the default must not fix the master at the placeholder', () => {
    const deck = addDeck('A');
    deck.seedFromTrackData(makeTrackData({})); // no trackBpm
    expect(deck.syncEnabled).toBe(false);

    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 })); // the real tempo arrives
    expect(deck.syncEnabled).toBe(true);
    expect(deck.tempo).toBe(90);
    expect(deck.followRatio).toBe(1);
  });

  it('the default lands AFTER the tempo, so the first deck establishes the master from its own track', () => {
    // The trap this pins: enabling sync before the seed skips the deck's native-tempo adoption, and
    // the deck then rides the placeholder master (ratio != 1) — audibly the wrong speed.
    const deck = addDeck('A');
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.nativeTempo).toBe(90);
    expect(deck.tempo).toBe(90);
    expect(deck.followRatio).toBe(1);
    expect(coordinator.setTempo).toHaveBeenCalledWith(90, expect.objectContaining({ sourceType: 'manual' }));
  });

  it('a SOLO deck establishes from its track too (the master fan lands before the default)', () => {
    // A solo deck's transport MIRRORS the master, so at construction it holds the boot default (120)
    // and only reaches its track's tempo through the coordinator's synchronous master fan. The
    // default-on must land after that fan, or the deck establishes the master at 120 over a 90bpm
    // track and plays a third too fast.
    coordinator.seedTrackTempo.mockImplementation((bpm: number) => {
      registry.all().forEach((v: Loose) => v.deck.receiveMasterChange({ bpm }));
    });
    const deck = new Deck({ voiceId: 'solo', collection: false });
    registry.voices.set('solo', { id: 'solo', deck });
    expect(deck.tempo).toBe(120); // the boot master, not its track

    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));

    expect(deck.syncEnabled).toBe(true);
    expect(deck.tempo).toBe(90);
    expect(coordinator.setTempo).toHaveBeenCalledWith(90, expect.objectContaining({ sourceType: 'manual' }));
  });

  it('a tempo typed in by hand also takes the default (a track with no BPM boots unsynced)', () => {
    coordinator.seedTrackTempo.mockImplementation((bpm: number) => {
      registry.all().forEach((v: Loose) => v.deck.receiveMasterChange({ bpm }));
    });
    const deck = addDeck('A'); // no trackData → no tempo
    deck.seedFromTrackData(makeTrackData({}));
    expect(deck.syncEnabled).toBe(false);

    deck.setNativeTempo(90); // the kit panel BPM edit
    expect(deck.syncEnabled).toBe(true);
    expect(deck.tempo).toBe(90);
    expect(deck.followRatio).toBe(1);
  });

  it('applies once per deck — a later re-seed never re-forces a sync the user turned off', () => {
    const deck = addDeck('A');
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    deck.setSyncEnabled(false);
    deck.seedFromTrackData(makeTrackData({ trackBpm: 120 })); // track swap on the same deck
    expect(deck.syncEnabled).toBe(false);
  });

  it('a deck someone already enabled by hand is left alone by the default', () => {
    const deck = addDeck('A');
    deck.setSyncEnabled(true);
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.syncEnabled).toBe(true);
  });
});

describe('Deck — room SYNC bridge (shared state, same shape as warp)', () => {
  it('a holder toggle applies AND publishes; a non-holder toggle never reaches the clock', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const published: Loose[] = [];
    let allowed = true;
    deck.setRoomSyncBridge({ canControl: () => allowed, publish: (on) => published.push(on) });

    deck.setSyncEnabled(true);
    expect(deck.syncEnabled).toBe(true);
    expect(published).toEqual([true]);

    allowed = false; // this client does not hold the slot
    deck.setSyncEnabled(false);
    expect(deck.syncEnabled).toBe(true); // dropped before it touched the clock
    expect(published).toEqual([true]); // and nothing went on the wire
  });

  it('a remote apply neither gates nor echoes', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const published: Loose[] = [];
    deck.setRoomSyncBridge({ canControl: () => false, publish: (on) => published.push(on) });

    deck.setSyncEnabled(true, { roomRemote: true });
    expect(deck.syncEnabled).toBe(true); // applied despite canControl false — it IS the event
    expect(published).toEqual([]); // no echo back to the room
  });

  it('the boot default stands aside in a room — the room owns that decision', () => {
    const deck = addDeck('A');
    const published: Loose[] = [];
    deck.setRoomSyncBridge({ canControl: () => true, publish: (on) => published.push(on) });
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.syncEnabled).toBe(false); // Start / the room snapshot decides, not the boot default
    expect(published).toEqual([]); // and it is never published as if the user had chosen it

    // The one shot was NOT consumed: a deck that outlives the room still gets its default.
    deck.setRoomSyncBridge(null);
    deck.applyDefaultSync();
    expect(deck.syncEnabled).toBe(true);
  });

  it('clearing the bridge restores the plain local toggle', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    deck.setRoomSyncBridge({ canControl: () => false, publish: () => {} });
    deck.setRoomSyncBridge(null);
    deck.setSyncEnabled(true);
    expect(deck.syncEnabled).toBe(true);
  });
});

describe('Deck — per-deck launch grid', () => {
  it('each deck owns its launch grid — changing A never moves B', () => {
    const a = addDeck('A');
    const b = addDeck('B');
    a.setLaunchGridBars(4);
    expect(a.launchGridBars).toBe(4);
    expect(b.launchGridBars).toBe(1); // the boot default (1 bar) — untouched by A's edit
  });

  it('derives quarter-note beats over the deck OWN meter; 0 = none', () => {
    const a = addDeck('A', { trackData: makeTrackData({ meter: '3/4' }) });
    expect(a.launchGridQuarterBeats).toBe(3); // boot default: 1 bar of 3/4
    a.setLaunchGridBars(0);
    expect(a.launchGridQuarterBeats).toBe(0); // 'none'
    a.setLaunchGridBars(2);
    expect(a.launchGridQuarterBeats).toBe(6);
  });

  it('emits launch-grid on change; same/invalid values are silent no-ops', () => {
    const a = addDeck('A');
    const reasons: Loose[] = [];
    a.onChange((_s: Loose, reason: string) => reasons.push(reason));
    a.setLaunchGridBars(2);
    a.setLaunchGridBars(2);
    a.setLaunchGridBars(-2);
    a.setLaunchGridBars(Number.NaN);
    expect(reasons).toEqual(['launch-grid']);
  });
});

describe('Deck — room GRID bridge (the shared-projection inputs)', () => {
  /** A deck with the room bridge installed, plus the log of what it published. */
  function bridgedDeck({ canControl = true }: { canControl?: boolean } = {}) {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    const published: Loose[] = [];
    deck.setRoomGridBridge({
      canControl: () => canControl,
      publishNativeTempo: (bpm) => published.push(['native-tempo', bpm]),
      publishDownbeat: (sec) => published.push(['downbeat', sec]),
      publishLaunchGrid: (bars) => published.push(['launch-grid', bars]),
    });
    return { deck, published };
  }

  it("a holder's edit applies AND publishes each value", () => {
    const { deck, published } = bridgedDeck();
    expect(deck.setNativeTempo(96)).toBe(true);
    expect(deck.setGridMarkerTimeSec(1.25)).toBe(true);
    expect(deck.setLaunchGridBars(2)).toBe(true);
    expect(deck.nativeTempo).toBe(96);
    expect(deck.getGridMarkerTimeSec()).toBe(1.25);
    expect(deck.launchGridBars).toBe(2);
    expect(published).toEqual([['native-tempo', 96], ['downbeat', 1.25], ['launch-grid', 2]]);
  });

  it("a non-holder's edit is refused before it moves the grid, and says so", () => {
    const { deck, published } = bridgedDeck({ canControl: false });
    // `false` is the signal the persist seams read: a refused edit must never become a saved override.
    expect(deck.setNativeTempo(96)).toBe(false);
    expect(deck.setGridMarkerTimeSec(1.25)).toBe(false);
    expect(deck.setLaunchGridBars(2)).toBe(false);
    expect(deck.nativeTempo).toBe(120);
    expect(deck.getGridMarkerTimeSec()).toBe(0);
    expect(deck.launchGridBars).toBe(1);
    expect(published).toEqual([]);
  });

  it('a remote apply lands without gating and without echoing', () => {
    const { deck, published } = bridgedDeck({ canControl: false });
    deck.setNativeTempo(96, { roomRemote: true });
    deck.setGridMarkerTimeSec(1.25, { roomRemote: true });
    deck.setLaunchGridBars(2, { roomRemote: true });
    expect(deck.nativeTempo).toBe(96);
    expect(deck.getGridMarkerTimeSec()).toBe(1.25);
    expect(deck.launchGridBars).toBe(2);
    expect(published).toEqual([]);
  });

  it("a room refuses launch grid 'none' at the WRITE, so no peer is ever told about one", () => {
    // Accepting 0 locally while every receiver dropped it would leave the holder launching free and
    // the peers on a grid — different boundaries for the same shared event.
    const { deck, published } = bridgedDeck();
    deck.setLaunchGridBars(2);
    published.length = 0;
    expect(deck.setLaunchGridBars(0)).toBe(false);
    expect(deck.launchGridBars).toBe(2);
    expect(published).toEqual([]);
    // The room's own teardown still hands the user's 'none' back.
    deck.setLaunchGridBars(0, { roomRemote: true });
    expect(deck.launchGridBars).toBe(0);
    expect(published).toEqual([]);
  });

  it('a no-op or clamped write reports permitted (true) but publishes nothing', () => {
    const { deck, published } = bridgedDeck();
    expect(deck.setNativeTempo(120)).toBe(true); // already the native tempo
    expect(deck.setNativeTempo(0)).toBe(true); // rejected as a value, not by the room
    expect(published).toEqual([]);
  });

  it('a REMOTE projection-input change still invalidates what was computed from it', () => {
    // The adapter re-checks `projectionGeneration` (half of its `_projectionToken()`) both when a
    // scheduled drift correction fires and while its write is in flight. A remote apply has to move
    // that token too, or a correction lands against a timeline the room has already left.
    const { deck } = bridgedDeck({ canControl: false });
    const start = deck.projectionGeneration;
    deck.setNativeTempo(96, { roomRemote: true });
    const afterTempo = deck.projectionGeneration;
    expect(afterTempo).toBeGreaterThan(start);
    deck.setGridMarkerTimeSec(1.25, { roomRemote: true });
    expect(deck.projectionGeneration).toBeGreaterThan(afterTempo);
  });

  it('clearing the bridge restores the ungated solo behaviour byte-for-byte', () => {
    const { deck, published } = bridgedDeck({ canControl: false });
    deck.setRoomGridBridge(null);
    expect(deck.setNativeTempo(96)).toBe(true);
    expect(deck.nativeTempo).toBe(96);
    expect(published).toEqual([]);
  });
});

describe('Deck — snapToOwnGridMs (unsynced launch snap)', () => {
  // Native 120 → a quarter beat is 0.5s; a 4-quarter-beat launch grid = 2s bars, anchored on the marker.
  function gridDeck({ gridSec = 0 }: { gridSec?: number } = {}) {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 120 }) });
    if (gridSec) deck.setGridMarkerTimeSec(gridSec);
    return deck;
  }

  it('snaps to the NEAREST launch-grid boundary of the deck own grid', () => {
    const deck = gridDeck();
    expect(deck.snapToOwnGridMs(2300, { launchGridQuarterBeats: 4, durationMs: 100000 })).toBe(2000);
    expect(deck.snapToOwnGridMs(3200, { launchGridQuarterBeats: 4, durationMs: 100000 })).toBe(4000);
  });

  it('bars are anchored on the grid marker, not on 0', () => {
    const deck = gridDeck({ gridSec: 0.5 });
    expect(deck.snapToOwnGridMs(2400, { launchGridQuarterBeats: 4, durationMs: 100000 })).toBe(2500);
  });

  it('a nearest boundary before the track start moves to the first one at/after 0', () => {
    const deck = gridDeck({ gridSec: 1.5 }); // boundaries at ..., -0.5, 1.5, 3.5
    expect(deck.snapToOwnGridMs(200, { launchGridQuarterBeats: 4, durationMs: 100000 })).toBe(1500);
  });

  it('returns null with no grid, no native tempo, or warp off (nothing to snap to)', () => {
    const deck = gridDeck();
    expect(deck.snapToOwnGridMs(2300, { launchGridQuarterBeats: 0, durationMs: 100000 })).toBeNull();
    deck.setWarp(false);
    expect(deck.snapToOwnGridMs(2300, { launchGridQuarterBeats: 4, durationMs: 100000 })).toBeNull();
    const bare = addDeck('N'); // no trackData → no native tempo
    expect(bare.snapToOwnGridMs(2300, { launchGridQuarterBeats: 4, durationMs: 100000 })).toBeNull();
  });
});

describe('Deck — notification + lifecycle', () => {
  it('fans a change to all subscribers; unsubscribe stops delivery; throwing listeners are isolated', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const a = vi.fn();
    const bad = vi.fn(() => { throw new Error('boom'); });
    const b = vi.fn();
    const offA = deck.onChange(a);
    deck.onChange(bad);
    deck.onChange(b);
    expect(() => deck.setTempo(95)).not.toThrow();
    expect(a).toHaveBeenCalled();
    expect(b).toHaveBeenCalled();
    const heard = a.mock.calls.length;
    offA();
    deck.setTempo(96);
    expect(a).toHaveBeenCalledTimes(heard);
  });

  it('deckFor resolves a specific voice, falling back to the active voice for null (solo)', () => {
    const a = addDeck('A');
    const b = addDeck('B');
    registry.activeId = 'B';
    expect(deckFor('A')).toBe(a);
    expect(deckFor(null)).toBe(b);
  });

  it('syncEnabledDeckCount counts only decks that opted in', () => {
    const a = addDeck('A');
    addDeck('B');
    expect(syncEnabledDeckCount()).toBe(0);
    a.setSyncEnabled(true);
    expect(syncEnabledDeckCount()).toBe(1);
  });

  it('dispose releases sync membership and goes inert', () => {
    const a = addDeck('A');
    a.setSyncEnabled(true);
    coordinator.disable.mockClear();
    const fn = vi.fn();
    a.onChange(fn);
    a.dispose();
    expect(a.syncEnabled).toBe(false);
    expect(coordinator.disable).toHaveBeenCalled(); // last synced deck released the session
    a.receiveMasterChange({ bpm: 140 });
    expect(fn).not.toHaveBeenCalled();
  });
});

// "Load: the transport adopts the track's native BPM" (SDS) is ONE rule for both deck kinds.
// It used to be hard-gated to `this.#collection`, so a single orbiter never picked up its track's tempo
// while a collection deck did. The two kinds differ only in WHERE their transport tempo lives.
describe('Deck — a track load seeds the transport, solo and collection alike', () => {
  it('SOLO: seeds the session master from the track (its transport IS the master)', () => {
    const deck = new Deck({ voiceId: 'S', collection: false }); // registration: no trackData yet
    registry.voices.set('S', { id: 'S', deck });

    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));

    expect(coordinator.seedTrackTempo).toHaveBeenCalledWith(90);
  });

  it('SOLO: does NOT seed while synced (the session owns the tempo then)', () => {
    coordinator.isEnabled = true; // solo is "synced" when the aggregate is on
    const deck = new Deck({ voiceId: 'S', collection: false });
    registry.voices.set('S', { id: 'S', deck });

    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));

    expect(coordinator.seedTrackTempo).not.toHaveBeenCalled();
  });

  it('COLLECTION: adopts the track tempo into its OWN transport, never the master', () => {
    const deck = addDeck('A'); // no trackData yet → placeholder
    deck.seedFromTrackData(makeTrackData({ trackBpm: 90 }));
    expect(deck.tempo).toBe(90);
    expect(coordinator.seedTrackTempo).not.toHaveBeenCalled();
  });
});

describe('Deck — room warp bridge', () => {
  const makeBridge = ({ canControl = true }: { canControl?: boolean } = {}) => ({
    canControl: () => canControl,
    publish: vi.fn(),
  });

  it('publishes an allowed local toggle (owner edit) after applying it', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const bridge = makeBridge();
    deck.setRoomWarpBridge(bridge);
    deck.setWarp(false);
    expect(deck.warp).toBe(false);
    expect(bridge.publish).toHaveBeenCalledWith(false);
    deck.setWarp(true);
    expect(bridge.publish).toHaveBeenLastCalledWith(true);
  });

  it('drops a local toggle when the bridge denies control (no rate touch, no publish)', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const bridge = makeBridge({ canControl: false });
    deck.setRoomWarpBridge(bridge);
    coordinator.notifyVoiceWrapChanged.mockClear();
    deck.setWarp(false);
    expect(deck.warp).toBe(true); // unchanged — the edit was blocked
    expect(coordinator.notifyVoiceWrapChanged).not.toHaveBeenCalled();
    expect(bridge.publish).not.toHaveBeenCalled();
  });

  it('applies a remote toggle without gating or re-publishing (roomRemote)', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const bridge = makeBridge({ canControl: false }); // even a denied client applies remote events
    deck.setRoomWarpBridge(bridge);
    deck.setWarp(false, { roomRemote: true });
    expect(deck.warp).toBe(false);
    expect(bridge.publish).not.toHaveBeenCalled();
  });

  it('a REFUSED toggle never publishes (speed lock wins over a warp-on ask)', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    deck.setSpeedLocked(true); // forces warp off and blocks re-enable
    const bridge = makeBridge();
    deck.setRoomWarpBridge(bridge);
    deck.setWarp(true);
    expect(deck.warp).toBe(false);
    expect(bridge.publish).not.toHaveBeenCalled();
  });

  it('clearing the bridge restores the plain local path', () => {
    const deck = addDeck('A', { trackData: makeTrackData({ trackBpm: 90 }) });
    const bridge = makeBridge({ canControl: false });
    deck.setRoomWarpBridge(bridge);
    deck.setRoomWarpBridge(null);
    deck.setWarp(false);
    expect(deck.warp).toBe(false); // no gate left — behaves exactly as before the room
  });
});

// ── the saved warp preference ────────────────────────────────────────────────
// Warp used to be a runtime-only flag that reset to "on" on every load. It is now a persisted
// per-user preference, resolved by the server and handed to the deck on trackData. These pin the
// two ways that goes wrong: a stored `false` read as "nothing stored", and a preference quietly
// overruling the locks (no tempo, speed lock) that exist for reasons unrelated to preference.

/** trackData carrying the server-resolved warp answer, the way a real payload does. */
function makeWarpTrackData(warpEnabled: Loose, { trackBpm = 120 }: { trackBpm?: number } = {}) {
  return { track: { metadata: { trackBpm, effectiveSettings: { sync: { warpEnabled } } } } };
}

describe('Deck — saved warp preference', () => {
  it('a saved warp-off is applied on load instead of the default on', () => {
    const deck = new Deck({ voiceId: 'W', collection: true, trackData: makeWarpTrackData(false) });
    expect(deck.warp).toBe(false);
  });

  it('a saved warp-on loads as on, and no saved preference still defaults to on', () => {
    expect(new Deck({ voiceId: 'A', collection: true, trackData: makeWarpTrackData(true) }).warp).toBe(true);
    expect(new Deck({ voiceId: 'B', collection: true, trackData: makeTrackData({ trackBpm: 120 }) }).warp).toBe(true);
  });

  it('THE RESTORE: loading the track again brings the saved choice back', () => {
    // The ticket's example: turn warp off, leave, come back to the same audio.
    const deck = addDeck('R', { trackData: makeTrackData({ trackBpm: 120 }) });
    expect(deck.warp).toBe(true);
    deck.setWarp(false);
    expect(deck.warp).toBe(false);

    // A fresh session: a new deck seeded from what the server now returns for this user.
    const reloaded = addDeck('R2', {});
    reloaded.seedFromTrackData(makeWarpTrackData(false));
    expect(reloaded.warp).toBe(false);
  });

  it('a reused deck adopts the NEW track\'s preference, not the previous track\'s live value', () => {
    const deck = addDeck('S', { trackData: makeWarpTrackData(false) });
    expect(deck.warp).toBe(false);
    deck.seedFromTrackData(makeWarpTrackData(true));
    expect(deck.warp).toBe(true);
  });

  it('the no-tempo lock still outranks a saved warp-on', () => {
    // A stored "on" cannot conjure a grid that does not exist.
    const deck = addDeck('T', { trackData: { track: { metadata: { effectiveSettings: { sync: { warpEnabled: true } } } } } });
    expect(deck.tempoMissing).toBe(true);
    expect(deck.warp).toBe(false);
  });

  it('when the tempo arrives, the lock lifts to the SAVED preference, not to a blanket on', () => {
    const deck = addDeck('U', {});
    deck.seedFromTrackData({ track: { metadata: { effectiveSettings: { sync: { warpEnabled: false } } } } });
    expect(deck.warp).toBe(false);
    deck.setNativeTempo(90); // lock lifts — but this user said off for this track
    expect(deck.warp).toBe(false);
  });

  it('with no saved preference the tempo arrival still restores warp on (unchanged behaviour)', () => {
    const deck = addDeck('V', {});
    expect(deck.warp).toBe(false); // no tempo yet
    deck.setNativeTempo(90);
    expect(deck.warp).toBe(true);
  });

  it('the speed lock still outranks a saved warp-on', () => {
    const deck = addDeck('X', { trackData: makeWarpTrackData(true) });
    deck.setSpeedLocked(true);
    expect(deck.warp).toBe(false);
    deck.seedFromTrackData(makeWarpTrackData(true)); // reload while locked
    expect(deck.warp).toBe(false);
  });

  it('a remote toggle in a room does not become this user\'s preference', () => {
    const deck = addDeck('Y', { trackData: makeWarpTrackData(true) });
    deck.setWarp(false, { roomRemote: true }); // a peer turned warp off for the room
    expect(deck.warp).toBe(false);

    // The user's own preference is still "on": a tempo re-arrival restores THAT, not the peer's value.
    const own = addDeck('Z', { trackData: makeWarpTrackData(true) });
    own.setWarp(false); // this time the USER chose it
    expect(own.warp).toBe(false);
  });
});
