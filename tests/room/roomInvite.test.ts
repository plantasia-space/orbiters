// @vitest-environment jsdom
/**
 * The invite link, and the creator-only facts that ride beside it on the boot URL.
 *
 * The load-bearing property is subtraction: an invite is this tab's URL MINUS the params that
 * describe the creator's own arrival. Everything else has to survive verbatim, because the room id,
 * the grant and the room shape are what make the link work at all.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { getPlaygroundUrl, getRoomInviteUrl, getRoomSkippedCount } from '../../src/room/roomInvite';

const original = window.location.href;

function at(href: string) {
  window.history.replaceState({}, '', href);
}

afterEach(() => at(original));

describe('getRoomInviteUrl', () => {
  it('drops the mint flag so a joiner never tries to create the room again', () => {
    at('/?collection=c1&room=r1&grant=g1&players=2&decks=2&create=1');
    expect(getRoomInviteUrl()).not.toContain('create=');
  });

  it("drops the creator's skipped count — it describes THEIR access, not the room", () => {
    at('/?room=r1&grant=g1&create=1&skipped=3');
    const url = getRoomInviteUrl();
    expect(url).not.toContain('skipped');
    expect(url).not.toContain('create');
  });

  it('keeps everything a joiner actually needs', () => {
    at('/?collection=c1&room=r1&grant=g1&players=2&decks=4&lang=es&create=1');
    const params = new URL(getRoomInviteUrl()!).searchParams;
    expect(params.get('collection')).toBe('c1');
    expect(params.get('room')).toBe('r1');
    expect(params.get('grant')).toBe('g1');
    expect(params.get('players')).toBe('2');
    expect(params.get('decks')).toBe('4');
    expect(params.get('lang')).toBe('es');
  });

  it('is a no-op on a link that was already an invite', () => {
    at('/?room=r1&grant=g1&players=2&decks=2');
    const once = getRoomInviteUrl();
    at(once!);
    expect(getRoomInviteUrl()).toBe(once);
  });
});

describe('getRoomSkippedCount', () => {
  it('reads the count the website put on the creator link', () => {
    at('/?room=r1&skipped=3');
    expect(getRoomSkippedCount()).toBe(3);
  });

  it('is 0 when absent — a joiner is never told about a stranger’s access', () => {
    at('/?room=r1');
    expect(getRoomSkippedCount()).toBe(0);
  });

  it('refuses junk and negatives rather than rendering "-3 items aren’t included"', () => {
    for (const raw of ['-3', 'abc', '', '0', '1.5e3']) {
      at(`/?room=r1&skipped=${encodeURIComponent(raw)}`);
      const n = getRoomSkippedCount();
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
    }
    at('/?room=r1&skipped=-3');
    expect(getRoomSkippedCount()).toBe(0);
    at('/?room=r1&skipped=abc');
    expect(getRoomSkippedCount()).toBe(0);
  });
});

describe('getPlaygroundUrl', () => {
  // `VITE_ROOT_BASE` is not defined under vitest, so every assertion here stubs it. Reading the
  // ambient value instead would make each of these a no-op that still reports as passing.
  const BASE = 'https://site.test';
  afterEach(() => vi.unstubAllEnvs());

  it('sends a code to the site, in the reader\u2019s language', () => {
    vi.stubEnv('VITE_ROOT_BASE', BASE);
    expect(getPlaygroundUrl('es')).toBe(`${BASE}/es/playground`);
  });

  it('keeps only the language, never a region \u2014 the site routes are /en and /es', () => {
    vi.stubEnv('VITE_ROOT_BASE', BASE);
    expect(getPlaygroundUrl('es-AR')).toBe(`${BASE}/es/playground`);
    expect(getPlaygroundUrl('EN')).toBe(`${BASE}/en/playground`);
  });

  it('falls back to english rather than minting a /undefined/ route', () => {
    vi.stubEnv('VITE_ROOT_BASE', BASE);
    for (const junk of [undefined, null, '', '   ']) {
      expect(getPlaygroundUrl(junk as string)).toBe(`${BASE}/en/playground`);
    }
  });

  it('trims a trailing slash rather than doubling it', () => {
    vi.stubEnv('VITE_ROOT_BASE', `${BASE}/`);
    expect(getPlaygroundUrl('en')).toBe(`${BASE}/en/playground`);
  });

  it('is null when the site origin is not configured, never the orbiter\u2019s own', () => {
    // The failure this guards is silent and public. `Constants.ROOT_BASE` would fall back to
    // `window.location.origin` \u2014 the ORBITER \u2014 and `orbiter.plantasia.space/en/playground` does
    // not exist, so an unset variable would paint a dead link onto an image made for posting.
    vi.stubEnv('VITE_ROOT_BASE', '');
    expect(getPlaygroundUrl('en')).toBeNull();
  });
});
