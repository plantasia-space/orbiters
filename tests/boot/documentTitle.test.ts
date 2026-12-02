import { describe, expect, it } from 'vitest';
import { documentTitleFromUrl } from '../../src/boot/documentTitle';

const title = (search: string) => documentTitleFromUrl(new URLSearchParams(search));

describe('the tab title names the surface the URL boots', () => {
  it.each([
    ['play', '', 'Orbiters'],
    ['play on a named Orbiter', '?orbiterId=o1', 'Orbiters'],
    ['edit without an Orbiter (play)', '?mode=edit', 'Orbiters'],
    ['the Studio', '?mode=edit&orbiterId=o1', 'Orbiter Studio'],
    ['the demo Studio', '?mode=edit&demo=1', 'Orbiter Studio'],
    ['a collection', '?collection=abc123', 'Multi-Orbiter'],
    ['a collection asking for edit', '?collection=abc123&mode=edit&orbiterId=o1', 'Multi-Orbiter'],
    ['the user queue', '?queue=me', 'Multi-Orbiter'],
    ['an inline track list', '?tracks=t1,t2', 'Multi-Orbiter'],
    ['a room', '?collection=abc123&room=r1', 'Playground'],
  ])('%s', (_label, search, expected) => {
    expect(title(search)).toBe(expected);
  });
});
