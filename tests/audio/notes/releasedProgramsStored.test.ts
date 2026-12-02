/**
 * A released Orbiter's compiled files, as play mode reads them: a downloaded copy first, and the
 * network's when the stored one will not read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('entangled-worlds-orbiters-shared/faust', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildHeadPrograms: () => ({ notes: null, instrument: { key: 'fm-1' } }),
}));
vi.mock('../../../src/audio/modules/engines/faust/faustArtifact', () => ({
  assertFaustArtifact: (value: { name?: string }) => {
    if (value?.name !== 'program') throw new Error('not a program');
    return value;
  },
  chainArtifacts: (a: unknown, b: unknown) => [a, b],
}));

const { HEAD_RUNTIME_VERSION } = await import('../../../src/audio/modules/engines/faust/headRuntime');

/** A fresh module each time: the bucket handle and the programs in hand are kept per page. */
async function load() {
  vi.resetModules();
  return (await import('../../../src/audio/modules/engines/faust/releasedPrograms')).releasedHead;
}

const programs = { runtime: HEAD_RUNTIME_VERSION, sources: 'abc', heads: { I: { notes: null, instrument: 'fm-1' } } };
const address = (sources: string, key: string) => `https://api.test/v1/orbiter-programs/${sources}/${key}`;

function bucketWith(body: string) {
  vi.stubGlobal('window', { location: { origin: 'https://local.test' } });
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (key: string) => (key === 'https://local.test/__orbiters/audio-cache__?key=program%3Aabc%3Afm-1' ? new Response(body) : undefined),
    }),
  });
}

describe('a released Orbiter\'s compiled files', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('plays the downloaded copy without asking the network', async () => {
    bucketWith(JSON.stringify({ name: 'program' }));
    const network = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const releasedHead = await load();
    expect(await releasedHead(programs, [], { address, load: network })).toEqual({ name: 'program' });
    expect(network).not.toHaveBeenCalled();
  });

  it('asks the network when the downloaded copy will not read', async () => {
    bucketWith('<!doctype html>');
    const network = vi.fn(async () => new Response(JSON.stringify({ name: 'program' })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const releasedHead = await load();
    expect(await releasedHead(programs, [], { address, load: network })).toEqual({ name: 'program' });
    expect(network).toHaveBeenCalledTimes(1);
  });
});
