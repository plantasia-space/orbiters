import { describe, expect, it } from 'vitest';
import {
  collectionAssetBindings,
  createOfflineAssetBindingScope,
  replaceOfflineAssetBindingScope,
  resolvedReleaseAssetBindings,
} from '../../src/offline/offlineAssetBindings';

describe('exact live asset bindings', () => {
  it('gives reused track URLs different cache keys at different releases', () => {
    const track = {
      trackId: 't1',
      version: 1,
      waveformJSONURL: 'https://cdn.test/t1/waveform.json',
      images: { 'square-cover': { mid: 'https://cdn.test/t1/cover.jpg' } },
    };
    const v1 = resolvedReleaseAssetBindings({ track });
    const v2 = resolvedReleaseAssetBindings({ track: { ...track, version: 2 } });
    expect(v1.map((item) => item.url)).toEqual(v2.map((item) => item.url));
    expect(v1.map((item) => item.key)).not.toEqual(v2.map((item) => item.key));
  });

  it('binds a reused texture URL to its world release', () => {
    const world = {
      worldId: 'w1',
      version: 4,
      metadata: { worldTexture: { url: 'https://cdn.test/world.ktx2' } },
    };
    const v4 = resolvedReleaseAssetBindings({ entangledWorld: world });
    const v5 = resolvedReleaseAssetBindings({ entangledWorld: { ...world, version: 5 } });
    expect(v4[0].url).toBe(v5[0].url);
    expect(v4[0].key).not.toBe(v5[0].key);
  });

  it('marks versioned asset URLs unsafe when their release version is missing', () => {
    const bindings = resolvedReleaseAssetBindings({
      entangledWorld: {
        worldId: 'w1',
        metadata: { worldTexture: { url: 'https://cdn.test/world.ktx2' } },
      },
    });
    expect(bindings).toEqual([{
      url: 'https://cdn.test/world.ktx2',
      blocked: true,
    }]);
  });

  it('does not pretend collection or catalogue schema versions identify published bytes', () => {
    expect(collectionAssetBindings({ collectionId: 'c1', coverImage: 'https://cdn.test/c.jpg' } as Parameters<typeof collectionAssetBindings>[0])).toEqual([]);
  });

  it('uses exact keys recorded by an offline manifest, including legacy storage names', () => {
    const stored = [{
      url: 'https://cdn.test/world.ktx2',
      key: 'https://orbiters.test/__orbiters/audio-cache__?key=texture%3Alegacy',
      stored: true,
    }];
    expect(collectionAssetBindings({ offlineAssetBindings: stored })).toEqual(stored);
  });

  it('binds versioned standalone entity covers from a live hydrated collection entry', () => {
    const bindings = collectionAssetBindings({
      roster: [{
        entityType: 'world',
        entangledWorldId: 'w1',
        image: 'https://cdn.test/world-cover.webp',
        hydrated: { release: { version: 7 } },
      }],
    });
    expect(new URL(bindings[0].key!).searchParams.get('key')).toBe('cover:world:w1:version:7');
  });

  it('waits for the worker acknowledgement and lets a stored legacy key override its generated alias', async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    if (!globalThis.navigator) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    }
    const messages: { bindings?: unknown }[] = [];
    const worker = {
      postMessage(message: unknown, ports: MessagePort[]) {
        messages.push(message as { bindings?: unknown });
        ports?.[0]?.postMessage({ ok: true });
      },
    };
    Object.defineProperty(globalThis.navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: worker, addEventListener() {} },
    });

    const liveScope = createOfflineAssetBindingScope();
    const storedScope = createOfflineAssetBindingScope();
    await replaceOfflineAssetBindingScope(liveScope, [{ url: 'https://cdn.test/w.ktx2', key: '/new' }]);
    await replaceOfflineAssetBindingScope(storedScope, [{
      url: 'https://cdn.test/w.ktx2', key: '/legacy', stored: true,
    }]);

    expect(messages.at(-1)!.bindings).toEqual([{
      url: 'https://cdn.test/w.ktx2', keys: ['/legacy'],
    }]);
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });
});
