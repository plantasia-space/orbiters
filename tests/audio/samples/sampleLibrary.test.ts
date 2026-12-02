/**
 * The sample libraries on the API: the manifest and file URLs the app asks for, Cache Storage by
 * hash, and a release's pinned instruments winning over the live manifest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const HASH = 'a'.repeat(64);
const zone = { sample: HASH, lokey: 0, hikey: 127, root: 60, lovel: 0, hivel: 127, rr: 0, rrCount: 1, gain: 0, frames: 4, rate: 48000, source: 's', licence: 'CC0-1.0' };
const instrument = (id: string, name: string) => ({ id, name, from: '', tags: [], channels: 1, zones: [zone], bytes: 16, layers: 1, roundRobins: 1, keymap: { kind: 'pitched', range: [0, 127] } });
const manifest = { v: 1, owner: 'builtin', id: 'vcsl', name: 'VCSL', source: '', licence: 'CC0-1.0', url: '', version: 2, instruments: [instrument('marimba', 'Marimba (live)')] };

async function load() {
  vi.resetModules();
  const pins = await import('../../../src/audio/samples/samplePins');
  return { ...(await import('../../../src/audio/samples/sampleLibrary')), pinRelease: pins.pinRelease };
}

describe('sample libraries on the API', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal('window', { API_BASE: 'https://api.test', API_VERSION: 'v1', location: { search: '' } });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (url.endsWith('/samples/libraries')) return new Response(JSON.stringify({ v: 1, libraries: [{ owner: 'builtin', id: 'vcsl', name: 'VCSL', licence: 'CC0-1.0', version: 2, instruments: [] }] }));
      if (url.endsWith('/samples/libraries/builtin/vcsl')) return new Response(JSON.stringify(manifest));
      if (url.includes('/samples/files/')) return new Response(JSON.stringify({ url: `https://storage.test/${url.split('/').pop()}?sig=1`, expiresIn: 600 }));
      if (url.startsWith('https://storage.test/')) return new Response(new Uint8Array([1, 2, 3]));
      return new Response('nope', { status: 404 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reads the index and a manifest from the read API', async () => {
    const lib = await load();
    const index = await lib.loadIndex();
    expect(index.libraries[0].id).toBe('vcsl');
    const library = await lib.loadLibrary('vcsl');
    expect(library.version).toBe(2);
    expect(calls).toEqual(['https://api.test/v1/samples/libraries', 'https://api.test/v1/samples/libraries/builtin/vcsl']);
    expect(lib.knownInstrument('builtin:vcsl/marimba')?.name).toBe('Marimba (live)');
  });

  it('a released Orbiter plays its pinned instrument, by version, and the live one stays live', async () => {
    const lib = await load();
    const rack = { bodies: [{ slots: [{ assets: { instrument: 'builtin:vcsl/marimba' } }] }] };
    const a = lib.pinRelease(rack, { 'builtin:vcsl/marimba': { library: 'vcsl', version: 1, instrument: instrument('marimba', 'Marimba (v1)') } });
    const b = lib.pinRelease(rack, { 'builtin:vcsl/marimba': { library: 'vcsl', version: 3, instrument: instrument('marimba', 'Marimba (v3)') } });
    expect(rack.bodies[0].slots[0].assets.instrument).toBe('builtin:vcsl/marimba');
    expect(a.bodies[0].slots[0].assets.instrument).toBe('builtin:vcsl/marimba@1');
    expect(b.bodies[0].slots[0].assets.instrument).toBe('builtin:vcsl/marimba@3');
    // Two released Orbiters side by side: each its own version.
    expect((await lib.instrumentEntry('builtin:vcsl/marimba@1')).name).toBe('Marimba (v1)');
    expect(lib.knownInstrument('builtin:vcsl/marimba@3')?.name).toBe('Marimba (v3)');
    expect(calls).toEqual([]);
    // A draft's plain reference (the Studio) follows the live library.
    expect((await lib.instrumentEntry('builtin:vcsl/marimba')).name).toBe('Marimba (live)');
    // A version no loaded release pinned plays the live one too.
    expect((await lib.instrumentEntry('builtin:vcsl/marimba@7')).name).toBe('Marimba (live)');
    // Junk pins change nothing.
    expect(lib.pinRelease(rack, { 'builtin:vcsl/marimba': { nope: true } })).toBe(rack);
  });

  it('without an API the picker gets a failed promise, not a throw', async () => {
    vi.stubGlobal('window', { location: { search: '' } });
    const lib = await load();
    const index = lib.loadIndex();
    await expect(index).rejects.toThrow('no API configured');
    await expect(lib.loadLibrary('vcsl')).rejects.toThrow('no API configured');
  });

  it('fetches a sample once through the file route and keeps it by hash', async () => {
    const stored = new Map<string, Response>();
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (key: string) => stored.get(key)?.clone(),
        put: async (key: string, response: Response) => { stored.set(key, response); },
      }),
    });
    vi.stubGlobal('location', { href: 'https://local.test/studio' });
    class FakeOfflineContext {
      async decodeAudioData() { return { getChannelData: () => new Float32Array([0, 0.5, -0.5, 0]) }; }
    }
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const lib = await load();
    await lib.loadInstrument('builtin:vcsl/marimba', 48000);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.filter((c) => c.includes('/files/') || c.includes('storage.test'))).toEqual([`https://api.test/v1/samples/files/${HASH}`, `https://storage.test/${HASH}?sig=1`]);
    expect([...stored.keys()]).toEqual([`https://local.test/__samples/${HASH}`]);
    // A second load never asks the API for the file again.
    const again = await load();
    await again.loadInstrument('builtin:vcsl/marimba', 48000);
    expect(calls.filter((c) => c.includes('/files/'))).toHaveLength(1);
  });
  it('a downloaded collection\'s samples play with no connection', async () => {
    // Only the download bucket holds the sample; the play cache is empty and the network is gone.
    const downloaded = `https://local.test/__orbiters/audio-cache__?key=${encodeURIComponent(`sample:${HASH}`)}`;
    vi.stubGlobal('window', { API_BASE: 'https://api.test', API_VERSION: 'v1', location: { search: '', origin: 'https://local.test' } });
    vi.stubGlobal('caches', {
      open: async (name: string) => ({
        match: async (key: string) => (name === 'orbiters-audio-assets-v1' && key === downloaded ? new Response(new Uint8Array([1, 2, 3])) : undefined),
        put: async () => {},
      }),
    });
    vi.stubGlobal('location', { href: 'https://local.test/collection' });
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('fetch', offline);
    class FakeOfflineContext {
      async decodeAudioData() { return { getChannelData: () => new Float32Array([0, 0.5, -0.5, 0]) }; }
    }
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const lib = await load();
    lib.pinRelease({ slot: 'builtin:vcsl/marimba' }, { 'builtin:vcsl/marimba': { library: 'vcsl', version: 3, instrument: instrument('marimba', 'Marimba (v3)') } });
    const loaded = await lib.loadInstrument('builtin:vcsl/marimba@3', 48000);
    expect(loaded.zones).toHaveLength(1);
    expect(offline).not.toHaveBeenCalled();
  });
  // A kept copy that will not decode (cut short) is not the sample: it is asked for again.
  it('a kept sample that will not decode is fetched again', async () => {
    vi.stubGlobal('caches', {
      open: async (name: string) => ({
        match: async (key: string) => (name === 'orbiters-samples-v1' && key.endsWith(`/__samples/${HASH}`) ? new Response(new Uint8Array([9])) : undefined),
        put: async () => {},
      }),
    });
    vi.stubGlobal('location', { href: 'https://local.test/studio' });
    class FakeOfflineContext {
      async decodeAudioData(bytes: ArrayBuffer) {
        if (bytes.byteLength === 1) throw new Error('truncated');
        return { getChannelData: () => new Float32Array([0, 0.5, -0.5, 0]) };
      }
    }
    vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
    const lib = await load();
    const loaded = await lib.loadInstrument('builtin:vcsl/marimba', 48000);
    expect(loaded.zones).toHaveLength(1);
    expect(calls.filter((c) => c.includes('/files/') || c.includes('storage.test'))).toEqual([`https://api.test/v1/samples/files/${HASH}`, `https://storage.test/${HASH}?sig=1`]);
  });
});
