import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HAND_COMPOSITION,
  drawHand,
  normalizeDrawPinned,
  resolveDrawConfig,
} from '../../src/room/handDraw';

/** A pinned pool: `n` ids of each kind, named so a failure reads. */
function pool({ tracks = 0, orbiters = 0, worlds = 0 } = {}) {
  const items = [];
  for (let i = 0; i < tracks; i += 1) items.push({ id: `t${i}`, kind: 'track' });
  for (let i = 0; i < orbiters; i += 1) items.push({ id: `o${i}`, kind: 'orbiter' });
  for (let i = 0; i < worlds; i += 1) items.push({ id: `w${i}`, kind: 'entangled-world' });
  return items;
}

const SECTIONS = ['intro', 'build', 'drop', 'outro'];

function deal(overrides = {}) {
  return drawHand({
    pinned: pool({ tracks: 6, orbiters: 6, worlds: 6 }),
    composition: DEFAULT_HAND_COMPOSITION,
    roomId: 'room-abc',
    sectionIds: SECTIONS,
    sectionIndex: 0,
    drawIndex: 0,
    ...overrides,
  });
}

describe('hand draw', () => {
  it('deals the composition from each kind, and only from that kind', () => {
    const hand = deal();
    expect(hand.byKind.track).toHaveLength(5);
    expect(hand.byKind.orbiter).toHaveLength(1);
    expect(hand.byKind['entangled-world']).toHaveLength(1);
    expect(hand.ids).toHaveLength(7);
    expect(hand.byKind.track.every((id) => id.startsWith('t'))).toBe(true);
    expect(hand.byKind.orbiter.every((id) => id.startsWith('o'))).toBe(true);
    expect(hand.byKind['entangled-world'].every((id) => id.startsWith('w'))).toBe(true);
  });

  it('is a pure function — the same inputs deal the same hand every time', () => {
    expect(deal()).toEqual(deal());
    expect(deal({ sectionIndex: 2 })).toEqual(deal({ sectionIndex: 2 }));
  });

  it('ignores the order the pinned ids arrive in, so two clients that read the pool differently agree', () => {
    const forward = pool({ tracks: 6, orbiters: 6, worlds: 6 });
    const shuffledPool = [...forward].reverse();
    expect(deal({ pinned: shuffledPool })).toEqual(deal({ pinned: forward }));
  });

  it('re-deals on a section change, and on a draw-index change within one section', () => {
    const first = deal({ sectionIndex: 0 });
    const second = deal({ sectionIndex: 1 });
    const redraw = deal({ sectionIndex: 0, drawIndex: 1 });
    expect(second.ids).not.toEqual(first.ids);
    expect(redraw.ids).not.toEqual(first.ids);
  });

  it('deals a different hand in a different room', () => {
    expect(deal({ roomId: 'room-xyz' }).ids).not.toEqual(deal({ roomId: 'room-abc' }).ids);
  });

  it('keys on the section ID, not its position — a score retimed with the same sections deals the same hands', () => {
    // Section lengths, names and grants live elsewhere; the draw sees only the ids, so re-resolving
    // the same score against a longer room cannot move anybody's cards.
    expect(deal({ sectionIndex: 1 })).toEqual(deal({ sectionIndex: 1, sectionIds: [...SECTIONS] }));
    // Different section identities are a different score, and deal differently.
    expect(deal({ sectionIds: ['a', 'b', 'c', 'd'] }).ids).not.toEqual(deal().ids);
  });

  it('walks each pile without replacement until it is exhausted', () => {
    const pinned = pool({ tracks: 6 });
    const seen = [];
    for (let sectionIndex = 0; sectionIndex < 3; sectionIndex += 1) {
      seen.push(...drawHand({
        pinned,
        composition: { track: 2, orbiter: 2, 'entangled-world': 2 },
        roomId: 'room-abc',
        sectionIds: SECTIONS,
        sectionIndex,
      }).byKind.track);
    }
    // Three sections × two cards = the whole six-card pile, each card exactly once.
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
  });

  it('reshuffles a pile only once it is exhausted, and never repeats a card inside one hand', () => {
    const pinned = pool({ tracks: 5 });
    const hands = [0, 1, 2, 3, 4].map((sectionIndex) => drawHand({
      pinned,
      composition: { track: 2, orbiter: 0, 'entangled-world': 0 },
      roomId: 'room-abc',
      sectionIds: ['a', 'b', 'c', 'd', 'e'],
      sectionIndex,
    }).byKind.track);
    // A five-card pile dealt two at a time straddles the reshuffle; no hand may hold a card twice.
    for (const hand of hands) {
      expect(hand).toHaveLength(2);
      expect(new Set(hand).size).toBe(2);
    }
    // The first five cards dealt are still the whole pile — the reshuffle happens after, not during.
    const firstFive = [...hands[0], ...hands[1], hands[2][0]];
    expect(new Set(firstFive).size).toBe(5);
  });

  it('gives a kind the pool lacks nothing at all, and never tops it up from another pile', () => {
    const hand = deal({ pinned: pool({ tracks: 6, orbiters: 0, worlds: 6 }) });
    expect(hand.byKind.orbiter).toEqual([]);
    expect(hand.ids).toHaveLength(6);
    expect(hand.ids.some((id) => id.startsWith('o'))).toBe(false);
  });

  it('deals the whole pile, once, when a kind holds fewer cards than the hand asks for', () => {
    const hand = deal({ pinned: pool({ tracks: 1, orbiters: 6, worlds: 6 }), sectionIndex: 3 });
    expect(hand.byKind.track).toEqual(['t0']);
  });

  it('shuffles the piles independently — the same seed does not deal parallel positions', () => {
    // Identical ids in two piles would deal in lockstep if the kind were left out of the seed.
    const pinned = [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, kind: 'track' })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, kind: 'orbiter' })),
    ];
    const hand = deal({ pinned });
    expect(hand.byKind.track).not.toEqual(hand.byKind.orbiter);
  });

  it('survives a malformed pool without dealing junk', () => {
    const hand = deal({ pinned: [null, { id: '', kind: 'track' }, { kind: 'track' }, { id: 't0', kind: 'track' }] });
    expect(hand.ids).toEqual(['t0']);
  });
});

describe('draw config', () => {
  it('treats an absent draw as OFF, not as the default hand', () => {
    // "Nobody told us" must not mean "deal a hand". A room whose draw never arrived — a relay from
    // before this feature, a collection read made without a grant, an expired grant — would
    // otherwise fall through to `enabled: true` AND to each client's own release-filtered roster as
    // the pool, and two clients whose rosters differ by one archived track would deal genuinely
    // different hands in silence. Dealing the whole album is always a safe answer.
    expect(resolveDrawConfig(null)).toEqual({
      enabled: false,
      composition: { track: 5, orbiter: 1, 'entangled-world': 1 },
    });
    expect(resolveDrawConfig({})).toEqual({
      enabled: false,
      composition: { track: 5, orbiter: 1, 'entangled-world': 1 },
    });
  });

  it('deals only when the room says so outright', () => {
    expect(resolveDrawConfig({ enabled: true }).enabled).toBe(true);
    expect(resolveDrawConfig({ enabled: false }).enabled).toBe(false);
  });

  it('honours an explicit composition, including zero of a kind', () => {
    const config = resolveDrawConfig({ composition: { track: 3, orbiter: 0, 'entangled-world': 1 } });
    expect(config.composition).toEqual({ track: 3, orbiter: 0, 'entangled-world': 1 });
  });

  it('falls back per kind, so one nonsense count cannot take the others down with it', () => {
    const config = resolveDrawConfig({ composition: { track: -1, orbiter: 'many' as unknown as number, 'entangled-world': 4 } });
    expect(config.composition).toEqual({ track: 5, orbiter: 1, 'entangled-world': 4 });
  });

  it('turns the draw off only when a room explicitly says so', () => {
    expect(resolveDrawConfig({ enabled: false }).enabled).toBe(false);
    expect(resolveDrawConfig({ enabled: true }).enabled).toBe(true);
  });
});

describe('the pinned pool, from wherever it arrives', () => {
  it('normalizes the collection read and the room wire to the same list', () => {
    // Three sources name these kinds and only two agree. Both spellings must land on one, or the
    // creator and the joiner build different piles out of the same collection.
    const fromCollection = normalizeDrawPinned([
      { entityId: 't1', entityType: 'track' },
      { entityId: 'w1', entityType: 'world' },
    ]);
    const fromWire = normalizeDrawPinned([
      { id: 't1', kind: 'track' },
      { id: 'w1', kind: 'entangled-world' },
    ]);
    expect(fromCollection).toEqual(fromWire);
    expect(fromWire).toEqual([{ id: 't1', kind: 'track' }, { id: 'w1', kind: 'entangled-world' }]);
  });

  it('drops what it cannot use and counts a duplicate once', () => {
    expect(normalizeDrawPinned([
      { id: 't1', kind: 'track' },
      { id: 't1', kind: 'track' },
      { id: '  ', kind: 'track' },
      { id: 'p1', kind: 'playlist' },
      { id: 42, kind: 'track' },
      null,
    ])).toEqual([{ id: 't1', kind: 'track' }]);
    expect(normalizeDrawPinned(null)).toEqual([]);
    expect(normalizeDrawPinned('nope')).toEqual([]);
  });

  it('deals a different hand for a moved draw index, and the same one for the same index', () => {
    const pinned = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, kind: 'track' }));
    const at = (drawIndex: number) => drawHand({
      pinned,
      composition: { track: 2, orbiter: 0, 'entangled-world': 0 },
      roomId: 'room-dice',
      sectionIds: ['one', 'two'],
      sectionIndex: 0,
      drawIndex,
    }).ids;
    expect(at(1)).toEqual(at(1));
    expect(at(1)).not.toEqual(at(0));
    expect(at(2)).not.toEqual(at(1));
    expect(at(0)).toHaveLength(2);
  });
});
