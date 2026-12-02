// The route that makes a downloaded collection draw its planet with no network. These pin down the
// two things that went wrong before it existed: nothing read the pinned bytes back at all, and the
// attempt to fix it by swapping the URL for a `blob:` broke the world managers that re-resolve it.
// So the contract here is: answer for the REAL url, and only when the request actually failed.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type PinnedRoute = ReturnType<typeof import('../../src/offline/pinnedAssetRoute').createPinnedAssetRoute>;
import { INDEX_MAX_AGE_MS, createPinnedAssetRoute } from '../../src/offline/pinnedAssetRoute';

const TEXTURE_URL = 'https://dev-herbarium.test/user-uploads/w1/surface-texture-a.ktx2';
const PINNED_KEY = '/__orbiters/audio-cache__?key=texture%3Asurface-a';

function bucketHolding(entries: Map<string, Response>) {
  return { match: vi.fn(async (key: string) => entries.get(key) ?? undefined) };
}

function requestFor(href: string, method = 'GET') {
  return { method, url: href };
}

/** What Workbox passes a matcher. */
function askMatch(route: PinnedRoute, href: string, { method = 'GET', sameOrigin = false } = {}) {
  return route.match({ request: requestFor(href, method), url: new URL(href), sameOrigin });
}

describe('the downloaded-asset route', () => {
  let bucket: ReturnType<typeof bucketHolding>;
  let downloaded: Response;

  beforeEach(() => {
    downloaded = new Response('pinned bytes');
    bucket = bucketHolding(new Map([[PINNED_KEY, downloaded]]));
  });

  function routeWith({
    fetch: fetchImpl,
    index = new Map([[TEXTURE_URL, [PINNED_KEY]]]),
    now,
  }: { fetch?: (...args: Parameters<typeof fetch>) => Promise<Response>; index?: Map<string, string[]>; now?: () => number }) {
    return createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex: async () => index,
      fetch: fetchImpl,
      now,
    });
  }

  // Workbox matches routes SYNCHRONOUSLY: an async matcher returns a promise, which is truthy, so it
  // would match everything AND hand the handler a Promise where it expected params.
  it('matches synchronously, never with a promise', () => {
    const route = routeWith({ fetch: vi.fn() });
    const result = askMatch(route, TEXTURE_URL);
    expect(result).not.toBeInstanceOf(Promise);
    expect(result).toBe(true);
  });

  // The app's own files are the precache's business, and the audio bucket is read by the page itself.
  it('leaves same-origin requests alone', () => {
    const route = routeWith({ fetch: vi.fn() });
    expect(askMatch(route, 'https://orbiters.test/assets/main.js', { sameOrigin: true })).toBe(false);
  });

  // A link out of the app is a cross-origin GET. Putting a top-level navigation through `fetch()`
  // inside a worker changes how its redirects resolve, and nothing downloadable is ever a navigation.
  it('leaves a cross-origin navigation alone', () => {
    const route = routeWith({ fetch: vi.fn() });
    const result = route.match({
      request: { method: 'GET', url: 'https://elsewhere.test/page', mode: 'navigate' },
      url: new URL('https://elsewhere.test/page'),
      sameOrigin: false,
    });
    expect(result).toBe(false);
  });

  it('leaves anything that is not a GET alone', () => {
    expect(askMatch(routeWith({ fetch: vi.fn() }), TEXTURE_URL, { method: 'POST' })).toBe(false);
  });

  // Online, nothing changes: same URL, same server, same freshness. A texture replaced at the same
  // URL must never be served stale to somebody who has a connection.
  it('serves the network answer when there is a network, without reading the store', async () => {
    const fresh = new Response('live bytes', { status: 200 });
    const readIndex = vi.fn(async () => new Map([[TEXTURE_URL, [PINNED_KEY]]]));
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex,
      fetch: async () => fresh,
    });
    await expect(route.handler({ request: requestFor(TEXTURE_URL) })).resolves.toBe(fresh);
    expect(readIndex).not.toHaveBeenCalled();
    expect(bucket.match).not.toHaveBeenCalled();
  });

  it('serves the exact downloaded release before the network for a bound client', async () => {
    const fetch = vi.fn(async () => new Response('live bytes'));
    const route = routeWith({ fetch });
    route.replaceClientBindings('client-a', [{ url: TEXTURE_URL, keys: [PINNED_KEY] }]);

    await expect(route.handler({
      request: requestFor(TEXTURE_URL),
      event: { clientId: 'client-a' },
    })).resolves.toBe(downloaded);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not serve another release cached under the same URL', async () => {
    const fresh = new Response('version 2');
    const fetch = vi.fn(async () => fresh);
    const route = routeWith({ fetch });
    route.replaceClientBindings('client-a', [{ url: TEXTURE_URL, keys: ['/k/version-2'] }]);

    await expect(route.handler({
      request: requestFor(TEXTURE_URL),
      event: { clientId: 'client-a' },
    })).resolves.toBe(fresh);
    expect(bucket.match).toHaveBeenCalledWith('/k/version-2');
    expect(bucket.match).not.toHaveBeenCalledWith(PINNED_KEY);
  });

  it('keeps exact bindings isolated between tabs', async () => {
    const a = new Response('version 1');
    const b = new Response('version 2');
    bucket = bucketHolding(new Map([['/k/v1', a], ['/k/v2', b]]));
    const route = routeWith({ fetch: vi.fn() });
    route.replaceClientBindings('client-a', [{ url: TEXTURE_URL, keys: ['/k/v1'] }]);
    route.replaceClientBindings('client-b', [{ url: TEXTURE_URL, keys: ['/k/v2'] }]);

    await expect(route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-a' } })).resolves.toBe(a);
    await expect(route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-b' } })).resolves.toBe(b);
  });

  it('uses the network when one tab asks for conflicting identities at the same URL', async () => {
    const fresh = new Response('live bytes');
    const fetch = vi.fn(async () => fresh);
    const route = routeWith({ fetch });
    route.replaceClientBindings('client-a', [{ url: TEXTURE_URL, keys: ['/k/v1', '/k/v2'] }]);

    await expect(route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-a' } })).resolves.toBe(fresh);
    expect(bucket.match).not.toHaveBeenCalled();
  });

  it('asks a page to restore bindings after a worker restart and stays network-first meanwhile', async () => {
    const fresh = new Response('live bytes');
    const requestBindings = vi.fn((clientId) => route.replaceClientBindings(clientId, []));
    const fetch = vi.fn(async () => fresh);
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex: async () => new Map([[TEXTURE_URL, [PINNED_KEY]]]),
      fetch,
      requestBindings,
    });

    await route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-a' } });
    await route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-a' } });
    expect(requestBindings).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('restores network-first offline fallback after a restarted worker hears from the page', async () => {
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex: async () => new Map([[TEXTURE_URL, [PINNED_KEY]]]),
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
      requestBindings: (clientId) => route.replaceClientBindings(clientId, []),
    });
    const response = await route.handler({
      request: requestFor(TEXTURE_URL),
      event: { clientId: 'client-a' },
    });
    expect(response).toBe(downloaded);
  });

  it('waits for an exact restored binding before handling the first request after restart', async () => {
    const fetch = vi.fn(async () => new Response('wrong network path'));
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex: async () => new Map([[TEXTURE_URL, [PINNED_KEY]]]),
      fetch,
      requestBindings: (clientId) => route.replaceClientBindings(clientId, [{
        url: TEXTURE_URL, keys: [PINNED_KEY],
      }]),
    });
    const response = await route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-a' } });
    expect(response).toBe(downloaded);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not guess from a URL when the page never restores exact identity', async () => {
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex: async () => new Map([[TEXTURE_URL, [PINNED_KEY]]]),
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
      requestBindings: vi.fn(),
      bindingRestoreTimeoutMs: 0,
    });
    const response = await route.handler({ request: requestFor(TEXTURE_URL), event: { clientId: 'client-a' } });
    expect(response.type).toBe('error');
    expect(bucket.match).not.toHaveBeenCalled();
  });

  // An opaque response is a successful no-cors fetch whose status is simply not readable. Treating it
  // as a failure would mean a store read for every cross-origin image on the page.
  it('treats an opaque response as an answer, not a failure', async () => {
    // `Response.error()`-like: status 0 is not constructible, so it is shaped by hand.
    const opaque = { ok: false, status: 0, type: 'opaque' };
    const readIndex = vi.fn(async () => new Map());
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex,
      fetch: async () => opaque as Response,
    });
    await expect(route.handler({ request: requestFor('https://cdn.test/x.png') })).resolves.toBe(opaque);
    expect(readIndex).not.toHaveBeenCalled();
  });

  it('serves the downloaded bytes when the network cannot answer at all', async () => {
    const route = routeWith({
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await expect(route.handler({ request: requestFor(TEXTURE_URL) })).resolves.toBe(downloaded);
  });

  // A downloaded copy is a better answer than a failure for bytes this person was promised — which is
  // also the shape the reverted blob-URL attempt produced: a 403 from a re-resolved URL.
  it('serves the downloaded bytes when the server refuses', async () => {
    const refusal = new Response('no', { status: 403 });
    const route = routeWith({ fetch: async () => refusal });
    await expect(route.handler({ request: requestFor(TEXTURE_URL) })).resolves.toBe(downloaded);
  });

  // One URL can be filed under two release keys. Without an exact page binding, choosing either is
  // capable of serving the wrong published release and must fail safely.
  it('does not guess between multiple downloaded identities during URL-only fallback', async () => {
    bucket = bucketHolding(new Map([['/k/v2', new Response('version 2')]]));
    const route = createPinnedAssetRoute({
      openBucket: async () => bucket,
      readIndex: async () => new Map([[TEXTURE_URL, ['/k/v1-evicted', '/k/v2']]]),
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const response = await route.handler({ request: requestFor(TEXTURE_URL) });
    expect(response.type).toBe('error');
    expect(bucket.match).not.toHaveBeenCalled();
  });

  // A network-error Response, not a rethrow: the caller's `fetch` rejects either way, but Workbox
  // does not catch a throwing handler, so rethrowing logged an `Uncaught (in promise)` for every
  // failed request on an offline page — all pointing here, as if the route were the broken thing.
  it('answers a network error, not an exception, when the manifest outlived its bytes', async () => {
    bucket = bucketHolding(new Map());
    const route = routeWith({
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const response = await route.handler({ request: requestFor(TEXTURE_URL) });
    expect(response.type).toBe('error');
  });

  it('answers a network error for a url nothing downloaded', async () => {
    const route = routeWith({
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const response = await route.handler({
      request: requestFor('https://dev-herbarium.test/not-downloaded.ktx2'),
    });
    expect(response.type).toBe('error');
  });

  it('hands back the server answer when it refused and nothing is downloaded either', async () => {
    bucket = bucketHolding(new Map());
    const refusal = new Response('no', { status: 404 });
    const route = routeWith({ fetch: async () => refusal });
    await expect(route.handler({ request: requestFor(TEXTURE_URL) })).resolves.toBe(refusal);
  });
});

describe('keeping the address book current', () => {
  function routeOver(readIndex: () => Promise<unknown>, now: () => number) {
    return createPinnedAssetRoute({
      openBucket: async () => bucketHolding(new Map([[PINNED_KEY, new Response('pinned')]])),
      readIndex,
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
      now,
    });
  }

  function offlineRequest(route: PinnedRoute, href: string) {
    return route.handler({ request: requestFor(href) }).catch(() => null);
  }

  /** Whether this lookup found downloaded bytes, as opposed to a network error. */
  async function found(route: PinnedRoute, href: string) {
    const response = await route.handler({ request: requestFor(href) });
    return response?.type !== 'error';
  }

  it('reads the manifests once, not once per failed request', async () => {
    const readIndex = vi.fn(async () => new Map([[TEXTURE_URL, [PINNED_KEY]]]));
    const route = routeOver(readIndex, () => 1000);
    await offlineRequest(route, TEXTURE_URL);
    await offlineRequest(route, TEXTURE_URL);
    expect(readIndex).toHaveBeenCalledTimes(1);
  });

  it('does not re-read on every miss — offline, most failures are not downloaded assets', async () => {
    const readIndex = vi.fn(async () => new Map());
    const route = routeOver(readIndex, () => 1000);
    await offlineRequest(route, 'https://elsewhere.test/a.png');
    await offlineRequest(route, 'https://elsewhere.test/b.png');
    expect(readIndex).toHaveBeenCalledTimes(1);
  });

  it('re-reads on a miss once the index is stale, so another tab’s download is found', async () => {
    let clock = 1000;
    const readIndex = vi
      .fn()
      .mockResolvedValueOnce(new Map())
      .mockResolvedValue(new Map([[TEXTURE_URL, [PINNED_KEY]]]));
    const route = routeOver(readIndex, () => clock);
    await expect(found(route, TEXTURE_URL)).resolves.toBe(false);
    clock += INDEX_MAX_AGE_MS + 1;
    await expect(found(route, TEXTURE_URL)).resolves.toBe(true);
  });

  // The page posts a message when a download settles, which is the one gap the staleness window
  // leaves: downloading and going offline straight afterwards.
  it('re-reads immediately when told the library changed', async () => {
    const readIndex = vi
      .fn()
      .mockResolvedValueOnce(new Map())
      .mockResolvedValue(new Map([[TEXTURE_URL, [PINNED_KEY]]]));
    const route = routeOver(readIndex, () => 1000);
    await expect(found(route, TEXTURE_URL)).resolves.toBe(false);
    route.invalidate();
    await expect(found(route, TEXTURE_URL)).resolves.toBe(true);
  });

  // Offline, a page boot fails a burst of cross-origin requests at once and every one of them misses.
  // Each one invalidating and re-reading meant one IndexedDB open per failed request: measured as 21
  // reads for one build plus twenty concurrent misses.
  it('coalesces a burst of concurrent misses into one re-read', async () => {
    let clock = 1000;
    const readIndex = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return new Map();
    });
    const route = routeOver(readIndex, () => clock);
    await offlineRequest(route, 'https://elsewhere.test/warm.png');
    clock += INDEX_MAX_AGE_MS + 1;

    await Promise.all(
      Array.from({ length: 20 }, (_, i) => offlineRequest(route, `https://elsewhere.test/${i}.png`)),
    );

    // One warm-up read plus at most one refresh for the whole burst.
    expect(readIndex.mock.calls.length).toBeLessThanOrEqual(2);
  });

  // A read that was already running when the library changed took its snapshot BEFORE the change.
  // Installing it stamped the pre-download map as fresh and missed the new asset for 30 s — which is
  // exactly the "download then go offline straight away" case the message exists to close.
  it('drops a read that was in flight when the library changed', async () => {
    const clock = 1000;
    let release;
    const readIndex = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          release = () => resolve(new Map());
        }),
      )
      .mockResolvedValue(new Map([[TEXTURE_URL, [PINNED_KEY]]]));
    const route = routeOver(readIndex, () => clock);

    const firstLook = route.handler({ request: requestFor(TEXTURE_URL) }).catch(() => 'failed');
    await new Promise((r) => setTimeout(r, 0));
    // The download settles and the page says so while that read is still out.
    route.invalidate();
    release!();
    await firstLook;

    // The stale snapshot must not be standing: the very next look finds the new asset, with no wait.
    const after = await route.handler({ request: requestFor(TEXTURE_URL) });
    expect(after.type).not.toBe('error');
  });

  it('treats a failed read as nothing downloaded, never as a failed request', async () => {
    const route = routeOver(async () => {
      throw new Error('the store would not open');
    }, () => 1000);
    await expect(found(route, TEXTURE_URL)).resolves.toBe(false);
  });
});
