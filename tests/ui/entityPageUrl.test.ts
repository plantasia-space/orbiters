// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// The studio card menu resolves an entry to its page on the main site. Only the URL mapping is
// under test here — it is the part that silently breaks (a renamed route, a swapped id field) with
// no visible symptom until someone right-clicks a card and lands on a 404.
vi.mock('../../src/config/Constants', () => ({
  Constants: { ROOT_BASE: 'https://root.test' },
}));

const { entityPageUrl } = await import('../../src/ui/react/studio/multiStage/entityMeta');

describe('entityPageUrl', () => {
  it('sends a track to the site audio page', () => {
    expect(entityPageUrl({ entityType: 'track', trackId: 'trk_1' })).toBe(
      'https://root.test/audio/trk_1',
    );
  });

  it('sends an orbiter to the orbiter page', () => {
    expect(entityPageUrl({ entityType: 'orbiter', orbiterId: 'orb_1' })).toBe(
      'https://root.test/orbiter/orb_1',
    );
  });

  // Both spellings reach the drawer: the collection service normalizes to 'world', but a raw
  // 'entangled-world' entityType still classifies through entityMeta.
  it.each(['world', 'entangled-world'])('sends a %s to the entangled-world page', (entityType) => {
    expect(entityPageUrl({ entityType, entangledWorldId: 'wrl_1' })).toBe(
      'https://root.test/entangled-world/wrl_1',
    );
  });

  it('reads the id field belonging to the entry type, not whatever id is present', () => {
    // A track card in a mixed collection can carry its related orbiter/world ids too. Opening it
    // must land on the TRACK, never on a sibling entity that happens to be listed first.
    const url = entityPageUrl({
      entityType: 'track',
      trackId: 'trk_1',
      orbiterId: 'orb_1',
      entangledWorldId: 'wrl_1',
    });
    expect(url).toBe('https://root.test/audio/trk_1');
  });

  it('has no page for an entry whose id never arrived', () => {
    expect(entityPageUrl({ entityType: 'track', trackId: null })).toBeNull();
    expect(entityPageUrl({ entityType: 'orbiter', trackId: 'trk_1' })).toBeNull();
  });

  it('has no page for an unknown entity type', () => {
    expect(entityPageUrl({ entityType: 'collection', trackId: 'trk_1' })).toBeNull();
    expect(entityPageUrl(null)).toBeNull();
  });

  it('escapes an id so it cannot break out of its path segment', () => {
    expect(entityPageUrl({ entityType: 'track', trackId: 'a/b?c' })).toBe(
      'https://root.test/audio/a%2Fb%3Fc',
    );
  });
});
