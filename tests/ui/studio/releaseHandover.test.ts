/**
 * Where the Studio hands over once a release lands: the Orbiter's page on the site.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/config/Constants', () => ({ Constants: { ROOT_BASE: 'https://plantasia.space' } }));

import { releaseHandoverUrl } from '../../../src/ui/react/studio/release/releaseHandover';

describe('release hand-over', () => {
  it('goes to the Orbiter\'s page on the site', () => {
    expect(releaseHandoverUrl('abc123', 'https://orbiter.plantasia.space')).toBe('https://plantasia.space/orbiter/abc123');
  });

  it('stays when there is no Orbiter, or no site but this app', () => {
    expect(releaseHandoverUrl(null, 'https://orbiter.plantasia.space')).toBeNull();
    expect(releaseHandoverUrl('  ', 'https://orbiter.plantasia.space')).toBeNull();
    expect(releaseHandoverUrl('abc123', 'https://plantasia.space')).toBeNull();
  });
});
