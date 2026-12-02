// @vitest-environment jsdom
/**
 * Key and scale sync in one tab: the real coordinator and real decks. Two following Orbiters share
 * a change of key and scale; key sync alone takes the root, scale sync alone the scale; a source with
 * no scale sends only the key; turning both off keeps what it was playing. Tempo sync plays no part.
 */
import { beforeEach, describe, expect, it } from 'vitest';

type Tonality = { root: number; scale: string | null };
interface TestDeck {
  tonality: Tonality;
  keySync: boolean;
  scaleSync: boolean;
  setTonality(t: Tonality): void;
  setKeySync(on: boolean): void;
  setScaleSync(on: boolean): void;
}

let addDeck: (id: string, own: Tonality) => TestDeck;
let addDeckFollowing: (id: string) => TestDeck;
let coordinator: { tonality: Tonality | null };

beforeEach(async () => {
  // Fresh singletons (registry, coordinator) for every case.
  const { vi } = await import('vitest');
  vi.resetModules();
  const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
  const { syncCoordinator } = await import('../../src/sync/SyncCoordinator');
  const { Deck } = await import('../../src/voice/Deck');
  syncCoordinator.init({
    adapter: { connect: () => true, onPeerCount: () => () => {}, destroy: () => {}, peerCount: 0 },
    pulse: null,
  });
  coordinator = syncCoordinator;
  addDeck = (id, own) => {
    const deck = new Deck({ voiceId: id, collection: true });
    voiceRegistry.register(id, { id, deck } as never);
    // Its own key, picked before it joins the session.
    deck.setKeySync(false);
    deck.setScaleSync(false);
    deck.setTonality(own);
    return deck as unknown as TestDeck;
  };
  addDeckFollowing = (id) => {
    const deck = new Deck({ voiceId: id, collection: true });
    voiceRegistry.register(id, { id, deck } as never);
    return deck as unknown as TestDeck;
  };
});

/** Both switches on: takes the root and the scale. */
const follow = (d: TestDeck) => { d.setKeySync(true); d.setScaleSync(true); };

describe('key and scale sync in one tab', () => {
  it('the first Orbiter to follow establishes it and the next adopts it; a change reaches both', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    const b = addDeck('b', { root: 2, scale: 'major' });
    follow(a);
    expect(coordinator.tonality).toEqual({ root: 0, scale: 'minor' });
    follow(b);
    expect(b.tonality).toEqual({ root: 0, scale: 'minor' });

    a.setTonality({ root: 7, scale: 'major' });
    expect(b.tonality).toEqual({ root: 7, scale: 'major' });
    b.setTonality({ root: 5, scale: 'dorian' });
    expect(a.tonality).toEqual({ root: 5, scale: 'dorian' });
  });

  it('key sync alone takes the root and keeps its own scale', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    const b = addDeck('b', { root: 0, scale: 'minorPentatonic' });
    follow(a);
    b.setKeySync(true);
    expect(b.tonality).toEqual({ root: 0, scale: 'minorPentatonic' });
    a.setTonality({ root: 9, scale: 'major' });
    expect(b.tonality).toEqual({ root: 9, scale: 'minorPentatonic' });
    // Its own scale edit stays its own; its root edit moves the session, not the session's scale.
    b.setTonality({ root: 4, scale: 'minorBlues' });
    expect(b.tonality).toEqual({ root: 4, scale: 'minorBlues' });
    expect(a.tonality).toEqual({ root: 4, scale: 'major' });
  });

  it('scale sync alone takes the scale and keeps its own root', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    const b = addDeck('b', { root: 9, scale: 'major' });
    follow(a);
    b.setScaleSync(true);
    a.setTonality({ root: 4, scale: 'dorian' });
    expect(b.tonality).toEqual({ root: 9, scale: 'dorian' });
  });

  it('a source with no scale sends only the key', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    const b = addDeck('b', { root: 0, scale: 'dorian' });
    follow(a);
    follow(b);
    expect(b.tonality).toEqual({ root: 0, scale: 'minor' });
    // Only the key travels: the follower goes back to its OWN scale, not the one it was taking.
    a.setTonality({ root: 3, scale: null });
    expect(b.tonality).toEqual({ root: 3, scale: 'dorian' });
  });

  it('turning both off keeps the key it was playing, and later edits stay local', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    const b = addDeck('b', { root: 2, scale: 'major' });
    follow(a);
    follow(b);
    a.setTonality({ root: 7, scale: 'lydian' });
    b.setKeySync(false);
    b.setScaleSync(false);
    expect(b.tonality).toEqual({ root: 7, scale: 'lydian' });
    b.setTonality({ root: 1, scale: 'locrian' });
    expect(a.tonality).toEqual({ root: 7, scale: 'lydian' });
    a.setTonality({ root: 11, scale: 'major' });
    expect(b.tonality).toEqual({ root: 1, scale: 'locrian' });
  });

  it('both are on by default and apart from tempo sync: a fresh deck follows an edit at once', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    follow(a);
    const b = addDeckFollowing('b');
    expect([b.keySync, b.scaleSync]).toEqual([true, true]);
    a.setTonality({ root: 2, scale: 'phrygian' });
    expect(b.tonality).toEqual({ root: 2, scale: 'phrygian' });
  });

  it('a deck added to a live session plays its tonality at once', () => {
    const a = addDeck('a', { root: 0, scale: 'minor' });
    follow(a);
    a.setTonality({ root: 2, scale: 'minor' });
    expect(addDeckFollowing('late').tonality).toEqual({ root: 2, scale: 'minor' });
  });
});
