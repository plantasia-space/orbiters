// @vitest-environment jsdom
/**
 * @file tests/offline/offlineIntent.test.ts
 * @description The arrival intent root sends: read once, then gone from the address.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  OFFLINE_INTENT_DOWNLOAD,
  OFFLINE_INTENT_PARAM,
  clearOfflineDownloadIntent,
  hasOfflineDownloadIntent,
} from '../../src/offline/offlineIntent';
import { OFFLINE_ENTRY_KEPT_PARAMS } from '../../src/offline/offlineEntryUrl';
import { isOfflineDownloadsEnabled } from '../../src/offline/offlineConfig';

function visit(search: string) {
  window.history.replaceState(null, '', `/${search}`);
}

afterEach(() => {
  visit('');
  window.localStorage.clear();
});

describe('the download intent on the address', () => {
  it('is read from the current location', () => {
    visit(`?collection=c1&${OFFLINE_INTENT_PARAM}=${OFFLINE_INTENT_DOWNLOAD}`);
    expect(hasOfflineDownloadIntent()).toBe(true);
    visit('?collection=c1');
    expect(hasOfflineDownloadIntent()).toBe(false);
    visit(`?collection=c1&${OFFLINE_INTENT_PARAM}=something-else`);
    expect(hasOfflineDownloadIntent()).toBe(false);
  });

  it('is removed from the address without touching anything else', () => {
    visit(`?collection=c1&${OFFLINE_INTENT_PARAM}=${OFFLINE_INTENT_DOWNLOAD}&lang=es`);
    clearOfflineDownloadIntent();
    const params = new URLSearchParams(window.location.search);
    expect(params.get(OFFLINE_INTENT_PARAM)).toBeNull();
    expect(params.get('collection')).toBe('c1');
    expect(params.get('lang')).toBe('es');
    expect(hasOfflineDownloadIntent()).toBe(false);
  });

  it('never survives into a stored entry URL', () => {
    expect(OFFLINE_ENTRY_KEPT_PARAMS).not.toContain(OFFLINE_INTENT_PARAM);
  });

  it('turns the download surface on, because root only offers it when its own switch is on', () => {
    visit('?collection=c1');
    expect(isOfflineDownloadsEnabled()).toBe(false);
    visit(`?collection=c1&${OFFLINE_INTENT_PARAM}=${OFFLINE_INTENT_DOWNLOAD}`);
    expect(isOfflineDownloadsEnabled()).toBe(true);
  });
});
