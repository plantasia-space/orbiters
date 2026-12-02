// @vitest-environment jsdom
/**
 * @file tests/react/offlineDownloadIntent.test.ts
 * @description `?offline=download` is honoured once, only when the collection is here, and never
 * for a collection that is already stored. Drives the hook through a bare React root with a fake
 * offline controller — no store, no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useOfflineDownloadIntent } from '../../src/ui/react/studio/multiStage/useOfflineDownloadIntent';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function visit(search: Loose) {
  window.history.replaceState(null, '', `/${search}`);
}

function fakeOffline(overrides: Loose = {}) {
  return {
    enabled: true,
    loaded: true,
    status: null,
    busy: false,
    download: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    ...overrides,
  };
}

/** A stored status at one quality, shaped as `readCollectionOfflineStatus` reports it. */
function storedAt(effective: Loose, state = 'ready') {
  return {
    state,
    running: false,
    evicted: false,
    quality: effective,
  };
}

function Probe({ offline, ready, allowed }: Loose) {
  useOfflineDownloadIntent({ offline, ready, allowed });
  return null;
}

let host: Loose;
let root: Loose;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  visit('');
});

function render(props: Loose) {
  act(() => {
    root.render(createElement(Probe, props));
  });
}

describe('the arrival intent', () => {
  it('starts the download once the roster and the store are ready, then leaves the address clean', () => {
    visit('?collection=c1&offline=download');
    const offline = fakeOffline();
    render({ offline, ready: false, allowed: true });
    expect(offline.download).not.toHaveBeenCalled();
    expect(window.location.search).toContain('offline=download');

    render({ offline, ready: true, allowed: true });
    expect(offline.download).toHaveBeenCalledTimes(1);
    expect(window.location.search).not.toContain('offline=');
    expect(window.location.search).toContain('collection=c1');

    // A re-render with the same props is not a second request.
    render({ offline, ready: true, allowed: true });
    expect(offline.download).toHaveBeenCalledTimes(1);
  });

  it('does nothing where the control itself would not be offered', () => {
    visit('?collection=c1&offline=download');
    const offline = fakeOffline();
    render({ offline, ready: true, allowed: false });
    expect(offline.download).not.toHaveBeenCalled();
    expect(window.location.search).toContain('offline=download');
  });

  it('does nothing without the intent', () => {
    visit('?collection=c1');
    const offline = fakeOffline();
    render({ offline, ready: true, allowed: true });
    expect(offline.download).not.toHaveBeenCalled();
  });

  it('leaves a collection that is already stored alone', () => {
    visit('?collection=c1&offline=download');
    const offline = fakeOffline({ status: { state: 'ready', running: false, evicted: false } });
    render({ offline, ready: true, allowed: true });
    expect(offline.download).not.toHaveBeenCalled();
    expect(offline.resume).not.toHaveBeenCalled();
    expect(window.location.search).not.toContain('offline=');
  });

  it('finishes a partial or reclaimed download rather than starting over', () => {
    visit('?collection=c1&offline=download');
    const offline = fakeOffline({ status: { state: 'partial', running: false, evicted: false } });
    render({ offline, ready: true, allowed: true });
    expect(offline.resume).toHaveBeenCalledTimes(1);
    expect(offline.download).not.toHaveBeenCalled();
  });

  it('takes the quality the intent asks for on a collection never downloaded', () => {
    visit('?collection=c1&offline=download&quality=lossless');
    const offline = fakeOffline();
    render({ offline, ready: true, allowed: true });
    expect(offline.download).toHaveBeenCalledWith('lossless');
  });

  it('defaults to compressed when the intent names no quality', () => {
    visit('?collection=c1&offline=download');
    const offline = fakeOffline();
    render({ offline, ready: true, allowed: true });
    expect(offline.download).toHaveBeenCalledWith('compressed');
  });

  // Root asks which quality BEFORE sending anybody here, so arriving at a collection that is
  // already stored is not a request to fetch it again at the other one.
  it('leaves a stored collection alone whatever quality the intent names', () => {
    visit('?collection=c1&offline=download&quality=lossless');
    const offline = fakeOffline({ status: storedAt('compressed') });
    render({ offline, ready: true, allowed: true });
    expect(offline.download).not.toHaveBeenCalled();
    expect(offline.resume).not.toHaveBeenCalled();
  });

  // A download made before quality existed carries none, and every one of those is compressed.
  it('finishes a partial download rather than starting it over at another quality', () => {
    visit('?collection=c1&offline=download&quality=lossless');
    const offline = fakeOffline({ status: storedAt('compressed', 'partial') });
    render({ offline, ready: true, allowed: true });
    expect(offline.resume).toHaveBeenCalledTimes(1);
    expect(offline.download).not.toHaveBeenCalled();
  });
});
