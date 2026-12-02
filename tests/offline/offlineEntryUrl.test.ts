/**
 * @file tests/offline/offlineEntryUrl.test.ts
 * @description What survives into a stored entry URL, and what must not.
 *
 * The point of these is the SECOND half. A stored address that still names a room, or still claims
 * to have come from a host page, boots a cold offline session into a waiting room for something
 * that ended — and reports itself as "offline is broken" when what is broken is the link.
 */
import { describe, expect, it } from 'vitest';
import { OFFLINE_ENTRY_KEPT_PARAMS, buildOfflineEntryUrl } from '../../src/offline/offlineEntryUrl';

describe('the address a downloaded collection reopens at', () => {
  it('names the collection it was given, never one from the link', () => {
    const url = buildOfflineEntryUrl('wanted', 'https://orbiter.example/?collection=other');
    expect(new URLSearchParams(url!.split('?')[1]).get('collection')).toBe('wanted');
  });

  it('drops everything that needs a server', () => {
    const url = buildOfflineEntryUrl(
      'c1',
      'https://orbiter.example/?collection=c1&room=r9&roomId=r9&joinCode=ABCD&decks=4&players=2&source=host&embed=1&hydrationLevel=2',
    );
    const params = new URLSearchParams(url!.split('?')[1]);
    for (const dead of ['room', 'roomId', 'joinCode', 'decks', 'players', 'source', 'embed', 'hydrationLevel']) {
      expect(params.get(dead), `${dead} must not survive into a stored entry`).toBeNull();
    }
  });

  it('keeps the display choices a person made', () => {
    const url = buildOfflineEntryUrl('c1', 'https://orbiter.example/?collection=c1&graphics=low&lang=es');
    const params = new URLSearchParams(url!.split('?')[1]);
    expect(params.get('graphics')).toBe('low');
    expect(params.get('lang')).toBe('es');
  });

  it('is an allowlist, so a parameter invented tomorrow is dropped without anyone editing this', () => {
    const url = buildOfflineEntryUrl('c1', 'https://orbiter.example/?collection=c1&somethingNew=1');
    expect(new URLSearchParams(url!.split('?')[1]).get('somethingNew')).toBeNull();
    expect(OFFLINE_ENTRY_KEPT_PARAMS).not.toContain('somethingNew');
  });

  it('stays relative, so a download made on one host still opens on another', () => {
    const url = buildOfflineEntryUrl('c1', 'https://dev-orbiter.example/?collection=c1');
    expect(url!.startsWith('/?')).toBe(true);
    expect(url).not.toContain('dev-orbiter.example');
  });

  it('works with no source url at all', () => {
    expect(buildOfflineEntryUrl('c1')).toBe('/?collection=c1');
  });

  it('refuses to build an address for nothing', () => {
    expect(buildOfflineEntryUrl('')).toBeNull();
    expect(buildOfflineEntryUrl(null)).toBeNull();
  });

  it('survives a source url that is not a url', () => {
    expect(buildOfflineEntryUrl('c1', 'not a url at all')).toBe('/?collection=c1');
  });
});
