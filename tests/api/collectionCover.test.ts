/**
 * Where a collection's cover actually lives in the payload, and which tier the waiting room asks
 * for. Collection art is filed under `images['square-cover']` as a tier map — it is NOT a flat
 * `coverImage` string like an item's miniCard, which is the shape that is easy to assume and wrong.
 */
import { describe, it, expect } from 'vitest';
import { normalizeCollectionPayload } from '../../src/api/collectionDataService';

const cover = {
  original: 'https://h/x.jpg',
  mid: 'https://h/x_mid.webp',
  small: 'https://h/x_small.webp',
};

describe('collection cover for the waiting room', () => {
  it('reads the name and the square cover off the real payload shape', () => {
    const out = normalizeCollectionPayload({
      collection: { id: 'c1', collectionName: 'mixed stage', images: { 'square-cover': cover }, items: [] },
    });
    expect(out.name).toBe('mixed stage');
    expect(out.coverImage).toBe(cover.mid);
  });

  it('prefers mid over original — the waiting room draws a thumbnail, not a full upload', () => {
    const out = normalizeCollectionPayload({ collection: { id: 'c1', images: { 'square-cover': cover }, items: [] } });
    expect(out.coverImage).toBe(cover.mid);
  });

  it('falls back down the tiers when the smaller renditions are missing', () => {
    const out = normalizeCollectionPayload({
      collection: { id: 'c1', images: { 'square-cover': { original: cover.original } }, items: [] },
    });
    expect(out.coverImage).toBe(cover.original);
  });

  it('is null for a collection with no art, rather than undefined', () => {
    expect(normalizeCollectionPayload({ collection: { id: 'c1', items: [] } }).coverImage).toBeNull();
    expect(normalizeCollectionPayload({ collection: { id: 'c1', images: {}, items: [] } }).coverImage).toBeNull();
  });
});
