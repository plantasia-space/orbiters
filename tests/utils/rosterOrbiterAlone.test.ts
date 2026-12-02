// @vitest-environment jsdom
/** An inline roster may name an Orbiter with no track: that voice plays the Orbiter on its own. */
import { describe, expect, it } from 'vitest';
import { getRosterFromUrl } from '../../src/utils/urlParams';

const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');

describe('a roster voice that names only an Orbiter', () => {
  it('is kept, with no track, and named by its Orbiter', () => {
    const roster = getRosterFromUrl(new URLSearchParams({ roster: encode([{ orbiterId: 'o1' }, { trackId: 't2' }, {}]) }));
    expect(roster).toHaveLength(2);
    expect(roster![0]).toMatchObject({ voiceId: 'o1', trackId: null, orbiterId: 'o1' });
    expect(roster![1]).toMatchObject({ voiceId: 't2', trackId: 't2' });
  });
});
