// @vitest-environment jsdom
/**
 * Where a player starts: the audio leads its tempo and key (its listener's and owner's track
 * settings, then its analysis), the Orbiter's own values are the base under them, and its launch
 * grid plays unless the URL pins one. The real coordinator and real decks.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePlay } from '../../src/rack';
import { resolveTrackTonalityFromTrackData } from '../../src/sync/playBase';

type Tonality = { root: number; scale: string | null };
interface TestDeck {
  tonality: Tonality;
  tempo: number | null;
  launchGridBars: number;
  savedTrackTonality: Tonality | null;
  seedFromTrackData(trackData: unknown, options?: { orbiterPlay?: unknown; playsAudio?: boolean }): void;
  setSyncEnabled(on: boolean): void;
  setOrbiterPlay(play: unknown, options?: { edit?: boolean; orbiterId?: string | null }): void;
}

const withEffective = (sync: Record<string, unknown>) => ({ track: { metadata: { effectiveSettings: { sync } } } });

describe('what the Orbiter plays in, as stored', () => {
  it('keeps only usable values, and nothing when none is', () => {
    expect(normalizePlay({ tonality: { root: 2, scale: 'minorPentatonic' }, tempo: 80, launchGrid: '1/16' }))
      .toEqual({ tonality: { root: 2, scale: 'minorPentatonic' }, tempo: 80, launchGrid: '1/16' });
    // A grid is a name, never a decimal of bars.
    expect(normalizePlay({ tonality: { root: 12, scale: 'minor' }, tempo: -3, launchGrid: 0.0625 })).toBeNull();
    expect(normalizePlay({ tonality: { root: 0 }, tempo: 5000 })).toEqual({ tonality: { root: 0, scale: null }, tempo: 5000 });
    expect(normalizePlay(null)).toBeNull();
  });
});

describe("the key a track's audio leads with", () => {
  it("reads the server's answer and who set it", () => {
    expect(resolveTrackTonalityFromTrackData(withEffective({ tonality: { root: 9, scale: 'minor' }, tonalitySource: 'owner' })))
      .toEqual({ tonality: { root: 9, scale: 'minor' }, source: 'owner' });
  });

  it("falls back to this listener's own layer, then the analysis", () => {
    expect(resolveTrackTonalityFromTrackData({ trackUserSettings: { sync: { tonality: { root: 3, scale: null } } } }))
      .toEqual({ tonality: { root: 3, scale: null }, source: 'user' });
    // The analysis is the server's to read (and to withhold): never parsed here.
    expect(resolveTrackTonalityFromTrackData({ track: { metadata: { audioAnalysis: { analysis: { key: { key: 'F#', mode: 'major' } } } } } }))
      .toBeNull();
  });

  it('says nothing for an audio with no key', () => {
    expect(resolveTrackTonalityFromTrackData({ track: { metadata: {} } })).toBeNull();
    expect(resolveTrackTonalityFromTrackData(null)).toBeNull();
  });
});

let makeGridDeck: () => TestDeck;
beforeEach(async () => {
  vi.resetModules();
  const { Deck } = await import('../../src/voice/Deck');
  makeGridDeck = () => new Deck({ voiceId: 'grid', collection: true }) as unknown as TestDeck;
});

describe('where a player starts', () => {
  let makeDeck: (collection?: boolean) => TestDeck;
  let coordinator: { bpm: number; tonality: Tonality | null };

  beforeEach(async () => {
    vi.resetModules();
    const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
    const { syncCoordinator } = await import('../../src/sync/SyncCoordinator');
    const { Deck } = await import('../../src/voice/Deck');
    syncCoordinator.init({
      adapter: { connect: () => true, onPeerCount: () => () => {}, destroy: () => {}, peerCount: 0 },
      pulse: null,
    });
    coordinator = syncCoordinator as never;
    let n = 0;
    makeDeck = (collection = false) => {
      const id = `v${n += 1}`;
      const deck = new Deck({ voiceId: id, collection });
      voiceRegistry.register(id, { id, deck } as never);
      return deck as unknown as TestDeck;
    };
  });

  it("a Notes Orbiter opens in its own key, tempo and launch grid", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({});
    deck.setOrbiterPlay({ tonality: { root: 2, scale: 'minorPentatonic' }, tempo: 80, launchGrid: '2bar' });
    expect(deck.tonality).toEqual({ root: 2, scale: 'minorPentatonic' });
    expect(deck.tempo).toBe(80);
    expect(deck.launchGridBars).toBe(2);
  });

  it("a lone Notes Orbiter seeds the session tempo with its own", () => {
    const deck = makeDeck(false);
    deck.seedFromTrackData({});
    deck.setOrbiterPlay({ tempo: 80 });
    expect(coordinator.bpm).toBe(80);
  });

  it("the audio's tempo and key lead the Orbiter's", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData(withEffective({ trackBpm: 124, tonality: { root: 4, scale: 'major' }, tonalitySource: 'analysis' }));
    deck.setOrbiterPlay({ tonality: { root: 2, scale: 'minor' }, tempo: 80 });
    expect(deck.tempo).toBe(124);
    expect(deck.tonality).toEqual({ root: 4, scale: 'major' });
    // The analysis's key is not a choice to re-save.
    expect(deck.savedTrackTonality).toBeNull();
  });

  it("the audio's tempo still takes over when it arrives after the Orbiter's", () => {
    const deck = makeDeck(true);
    deck.setOrbiterPlay({ tempo: 80 });
    deck.seedFromTrackData(withEffective({ trackBpm: 124 }));
    expect(deck.tempo).toBe(124);
  });

  it("an author's edit plays at once, and only what it changed", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({});
    deck.setOrbiterPlay({ tonality: { root: 0, scale: 'minor' }, launchGrid: '1bar' });
    deck.setOrbiterPlay({ tonality: { root: 7, scale: 'dorian' }, launchGrid: '1bar' }, { edit: true });
    expect(deck.tonality).toEqual({ root: 7, scale: 'dorian' });
    deck.setOrbiterPlay({ tonality: { root: 7, scale: 'dorian' }, launchGrid: '1bar', tempo: 95 }, { edit: true });
    expect(deck.tempo).toBe(95);
  });

  it("an author's edit plays at once, over the audio's key and tempo", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData(withEffective({ trackBpm: 124, tonality: { root: 4, scale: 'major' }, tonalitySource: 'owner' }));
    deck.setSyncEnabled(false);
    deck.setOrbiterPlay(null);
    deck.setOrbiterPlay({ tonality: { root: 2, scale: 'minor' }, tempo: 110 }, { edit: true });
    expect(deck.tonality).toEqual({ root: 2, scale: 'minor' });
    expect(deck.tempo).toBe(110);
    // The owner's key stays the owner's: a listener's save never re-sends it.
    expect(deck.savedTrackTonality).toBeNull();
  });

  it("a track a Notes Orbiter doesn't play decides nothing (the Studio's preview)", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData(
      withEffective({ trackBpm: 120.51, tonality: { root: 4, scale: 'major' }, tonalitySource: 'analysis' }),
      { orbiterPlay: { tempo: 80, tonality: { root: 2, scale: 'minorPentatonic' } }, playsAudio: false },
    );
    expect(deck.tempo).toBe(80);
    expect(deck.tonality).toEqual({ root: 2, scale: 'minorPentatonic' });
  });

  it('once the voice turns out to play no track, it starts from the Orbiter', () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData(withEffective({ trackBpm: 120.51 }), { orbiterPlay: { tempo: 80 } });
    deck.setSyncEnabled(false);
    expect(deck.tempo).toBe(120.51);
    (deck as unknown as { setPlaysAudio(p: boolean): void }).setPlaysAudio(false);
    expect(deck.tempo).toBe(80);
  });

  it("the next Orbiter never starts from the last one's values", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({}, { orbiterPlay: { tempo: 90, tonality: { root: 2, scale: 'minor' } } });
    expect(deck.tempo).toBe(90);
    deck.seedFromTrackData({}, { orbiterPlay: { tempo: 70 } });
    expect(deck.tempo).toBe(70);
    expect(deck.tonality).toEqual({ root: 0, scale: null });
  });

  it("a Notes Orbiter after an audio one plays its own tempo, not the last audio's", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData(withEffective({ trackBpm: 128 }), { orbiterPlay: null });
    expect(deck.tempo).toBe(128);
    // Off the shared tempo (synced, the shared one leads).
    deck.setSyncEnabled(false);
    deck.seedFromTrackData({}, { orbiterPlay: { tempo: 100 } });
    expect(deck.tempo).toBe(100);
  });

  it("the same Orbiter on another audio keeps the player's grid", () => {
    const deck = makeDeck(true) as TestDeck & { setLaunchGridBars(b: number): void };
    deck.seedFromTrackData({}, { orbiterPlay: { tempo: 90 } });
    deck.setLaunchGridBars(2);
    deck.seedFromTrackData(withEffective({ trackBpm: 100 }), { orbiterPlay: { tempo: 90 } });
    expect(deck.launchGridBars).toBe(2);
  });

  it('a 1/16 stays a sixteenth when the meter changes', () => {
    const deck = makeDeck(true) as TestDeck & { setMeter(m: string): void };
    deck.setOrbiterPlay({ launchGrid: '1/16' });
    expect(deck.launchGridBars).toBe(0.0625);
    deck.setMeter('6/8');
    expect(deck.launchGridBars).toBeCloseTo(0.25 / 3);
  });

  it("another Orbiter with no grid starts on the default, not the last one's", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { launchGrid: '1/16' } });
    expect(deck.launchGridBars).toBe(0.0625);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'B' } }, { orbiterPlay: { tempo: 90 } });
    expect(deck.launchGridBars).toBe(1);
  });

  it('a lone Notes Orbiter opens at its tempo though the last audio left sync on', () => {
    const deck = makeDeck(false) as TestDeck & { syncEnabled: boolean };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { orbiterPlay: null });
    deck.seedFromTrackData({ orbiter: { orbiterId: 'B' } }, { orbiterPlay: { tempo: 90 }, playsAudio: false });
    expect(coordinator.bpm).toBe(90);
  });

  it("the same Orbiter on another audio keeps a tempo the player chose (sync off)", () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void; setSyncEnabled(on: boolean): void };
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { tempo: 90 }, playsAudio: false });
    deck.setTempo(100);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { tempo: 90 }, playsAudio: false });
    expect(coordinator.bpm).toBe(100);
  });

  it('an undo that clears the tempo goes back to what decides it at load', () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({}, { orbiterPlay: null });
    deck.setOrbiterPlay({ tempo: 90 }, { edit: true });
    expect(deck.tempo).toBe(90);
    deck.setOrbiterPlay(null, { edit: true });
    expect(deck.tempo).toBe(120);
  });

  it("keeps a stored scale this build doesn't know, so a save never erases it", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({ trackUserSettings: { sync: { tonality: { root: 2, scale: 'someNewScale' } } } });
    expect(deck.savedTrackTonality).toEqual({ root: 2, scale: 'someNewScale' });
    expect(deck.tonality).toEqual({ root: 2, scale: null });
  });

  it('a BPM typed while the first Orbiter loads stays', () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.setTempo(100);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { tempo: 90 }, playsAudio: false });
    expect(coordinator.bpm).toBe(100);
  });

  it("the Studio handing the same Orbiter's draft keeps a tempo the player chose", () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { tempo: 90 }, playsAudio: false });
    deck.setTempo(100);
    deck.setOrbiterPlay({ tempo: 90 });
    expect(coordinator.bpm).toBe(100);
  });

  it('an undo that clears the tempo is nobody\'s choice: an audio tempo later still takes over', () => {
    const deck = makeDeck(false);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: null, playsAudio: false });
    deck.setOrbiterPlay({ tempo: 90 }, { edit: true });
    deck.setOrbiterPlay(null, { edit: true });
    expect(coordinator.bpm).toBe(120);
    (deck as unknown as { setPlaysAudio(p: boolean): void }).setPlaysAudio(true);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(128);
  });

  it("a Studio's draft of another Orbiter starts on its own grid, else the default", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { launchGrid: '1/16' } });
    deck.setOrbiterPlay({ tempo: 90 }, { orbiterId: null });
    expect(deck.launchGridBars).toBe(1);
  });

  it("an unsynced collection deck goes back to its audio's tempo on an undo", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { orbiterPlay: null });
    deck.setSyncEnabled(false);
    deck.setOrbiterPlay({ tempo: 90 }, { edit: true });
    expect(deck.tempo).toBe(90);
    deck.setOrbiterPlay(null, { edit: true });
    expect(deck.tempo).toBe(128);
  });

  it("the Studio's load of another Notes Orbiter restarts a lone tempo once its audio is here", () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { tempo: 100 }, playsAudio: false });
    deck.setTempo(110);
    deck.setOrbiterPlay({ tempo: 90 }, { orbiterId: 'B' });
    expect(coordinator.bpm).toBe(110);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'B' } }, { playsAudio: false });
    expect(coordinator.bpm).toBe(90);
  });

  it('a tempo chosen while the new Orbiter is still arriving is kept', () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 100 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.setOrbiterPlay(null, { orbiterId: 'B' });
    deck.setTempo(140);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'B' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(140);
  });

  it("a synced collection deck keeps the session's tempo on an undo, as at a load", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { orbiterPlay: null });
    expect((deck as unknown as { syncEnabled: boolean }).syncEnabled).toBe(true);
    deck.setOrbiterPlay({ tempo: 90 }, { edit: true });
    expect(deck.tempo).toBe(90);
    deck.setOrbiterPlay(null, { edit: true });
    expect(deck.tempo).toBe(90);
  });

  it('leaving a new, unsaved Orbiter for a saved one is a switch', () => {
    const deck = makeDeck(false);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 120 }), orbiter: { orbiterId: 'D' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: null });
    deck.setOrbiterPlay({ tempo: 90 }, { edit: true });
    expect(coordinator.bpm).toBe(90);
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(128);
  });

  it("the Studio switching first: the new Orbiter's audio sets the tempo when it arrives", () => {
    const deck = makeDeck(false);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.setOrbiterPlay(null, { orbiterId: 'B' });
    expect(coordinator.bpm).toBe(128);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 140 }), orbiter: { orbiterId: 'B' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(140);
  });

  it("the Studio switching first onto an audio with no tempo: the new Orbiter's own tempo", () => {
    const deck = makeDeck(false);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.setOrbiterPlay({ tempo: 90 }, { orbiterId: 'B' });
    deck.seedFromTrackData({ orbiter: { orbiterId: 'B' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(90);
  });

  it("the Studio's switch to another Orbiter whose audio is already here starts at its tempo", () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 100 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay({ tempo: 90 }, { orbiterId: 'A' });
    deck.setTempo(90);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'B' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'B' });
    expect(coordinator.bpm).toBe(128);
  });

  it('the same Orbiter on another preview audio keeps a tempo the player chose', () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 100 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.setTempo(95);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 150 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(95);
  });

  it("a load that doesn't know whose values these are changes no Orbiter", () => {
    const deck = makeDeck(true);
    deck.seedFromTrackData({ orbiter: { orbiterId: 'A' } }, { orbiterPlay: { launchGrid: '1/16' } });
    deck.setOrbiterPlay({ tempo: 90 });
    expect(deck.launchGridBars).toBe(0.0625);
  });

  it('a Studio with no Orbiter of its own (the demo): a preview pick keeps a chosen tempo', () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 120 }), orbiter: { orbiterId: 'D1' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: null });
    deck.setTempo(100);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 140 }), orbiter: { orbiterId: 'D2' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(100);
  });

  it("the new Orbiter's audio before its values: one restart, when both are here; a tempo chosen after it stays", () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 100 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay({ tempo: 90 }, { orbiterId: 'A' });
    deck.seedFromTrackData({ orbiter: { orbiterId: 'B' } }, { playsAudio: true });
    // Its values are not here yet: nothing starts from A's.
    deck.setOrbiterPlay({ tempo: 70 }, { orbiterId: 'B' });
    expect(coordinator.bpm).toBe(70);
    deck.setTempo(110);
    deck.setOrbiterPlay({ tempo: 70 }, { orbiterId: 'B' });
    expect(coordinator.bpm).toBe(110);
  });

  it("a Studio's preview pick away from its Orbiter's audio and back restarts nothing", () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 100 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.setTempo(110);
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 140 }), orbiter: { orbiterId: 'X' } }, { playsAudio: true });
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 100 }), orbiter: { orbiterId: 'A' } }, { playsAudio: true });
    expect(coordinator.bpm).toBe(110);
  });

  it('back to an Orbiter whose audio stayed: the switch restarts the tempo', () => {
    const deck = makeDeck(false) as TestDeck & { setTempo(b: number): void };
    deck.seedFromTrackData({ ...withEffective({ trackBpm: 128 }), orbiter: { orbiterId: 'B' } }, { playsAudio: true });
    deck.setOrbiterPlay(null, { orbiterId: 'B' });
    deck.setOrbiterPlay(null, { orbiterId: 'A' });
    deck.setTempo(100);
    deck.setOrbiterPlay(null, { orbiterId: 'B' });
    expect(coordinator.bpm).toBe(128);
  });

  it('a URL launch grid wins over the Orbiter\'s', () => {
    window.history.replaceState(null, '', '/?launchGrid=0');
    try {
      const deck = makeDeck(true);
      const pinned = deck.launchGridBars;
      deck.setOrbiterPlay({ launchGrid: '2bar' });
      expect(deck.launchGridBars).toBe(pinned);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});

describe('the launch grid by name', () => {
  it('a note value is that note, not a share of the bar', async () => {
    const { launchGridBarsOf, launchGridNameOf } = await import('../../src/sync/launchGridNames');
    expect(launchGridBarsOf('1bar', '4/4')).toBe(1);
    expect(launchGridBarsOf('2bar', '4/4')).toBe(2);
    expect(launchGridBarsOf('1/4', '4/4')).toBe(0.25);
    expect(launchGridBarsOf('1/16', '4/4')).toBe(0.0625);
    expect(launchGridBarsOf('1/32', '4/4')).toBe(0.03125);
    expect(launchGridBarsOf('none', '4/4')).toBe(0);
    // In 6/8 a bar is three quarter notes: a 1/8 is a sixth of it.
    expect(launchGridBarsOf('1/8', '6/8')).toBeCloseTo(1 / 6);
    expect(launchGridNameOf(0.0625, '4/4')).toBe('1/16');
    expect(launchGridNameOf(0.03125, '4/4')).toBe('1/32');
    expect(launchGridNameOf(0, '4/4')).toBe('none');
  });

  it('an Orbiter opens on the grid its name means', () => {
    const deck = makeGridDeck();
    deck.setOrbiterPlay({ launchGrid: '1/16' });
    expect(deck.launchGridBars).toBe(0.0625);
  });
});

describe('the launch grid names the rack keeps', () => {
  it('take every picker name', async () => {
    const { PLAY_LAUNCH_GRID_NAME } = await import('../../src/rack');
    const { LAUNCH_GRID_NAMES } = await import('../../src/sync/launchGridNames');
    for (const name of LAUNCH_GRID_NAMES) expect(PLAY_LAUNCH_GRID_NAME.test(name), name).toBe(true);
  });
});
