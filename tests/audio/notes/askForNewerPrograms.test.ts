/**
 * A release whose compiled files were built for an older runtime than this app runs: the page
 * compiles the heads itself, and asks the platform once to build them for this runtime. It names
 * only its recipes file; never for a release built for this runtime or a newer one.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));

const { HEAD_RUNTIME_VERSION } = await import('../../../src/audio/modules/engines/faust/headRuntime');
const { SOURCES_FINGERPRINT } = await import('../../../src/audio/modules/engines/faust/generated/sources-fingerprint.js');

async function load() {
  vi.resetModules();
  return (await import('../../../src/audio/modules/engines/faust/releasedPrograms')).askForNewerPrograms;
}

const programsFor = (runtime: number) => ({ runtime, sources: 'abc', heads: { I: { notes: null, instrument: 'fm-1' } } });
const ORBITER = 'a'.repeat(24);

describe('asking for newer programs', () => {
  it('asks once per release built for an older runtime, naming only its recipes file', async () => {
    const ask = await load();
    const post = vi.fn(async () => new Response(null, { status: 202 }));
    const release = { orbiterId: ORBITER, version: 4, programs: programsFor(HEAD_RUNTIME_VERSION - 1) };
    expect(ask(release, { post })).toBe(true);
    expect(ask(release, { post })).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.test/v1/orbiters/${ORBITER}/releases/4/programs/refresh`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ fingerprint: SOURCES_FINGERPRINT });
    // Another release of it is its own ask.
    expect(ask({ ...release, version: 5 }, { post })).toBe(true);
  });

  it('never asks for programs this runtime plays, newer ones, none, or a release it cannot name', async () => {
    const ask = await load();
    const post = vi.fn(async () => new Response(null, { status: 202 }));
    for (const release of [
      { orbiterId: ORBITER, version: 1, programs: programsFor(HEAD_RUNTIME_VERSION) },
      { orbiterId: ORBITER, version: 2, programs: programsFor(HEAD_RUNTIME_VERSION + 1) },
      { orbiterId: ORBITER, version: 3, programs: null },
      { orbiterId: ORBITER, version: 3, programs: { pending: true } },
      { orbiterId: null, version: 3, programs: programsFor(HEAD_RUNTIME_VERSION - 1) },
      { orbiterId: ORBITER, version: 0, programs: programsFor(HEAD_RUNTIME_VERSION - 1) },
      null,
    ]) {
      expect(ask(release, { post })).toBe(false);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('never throws when the platform cannot be reached', async () => {
    const ask = await load();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const release = { orbiterId: ORBITER, version: 4, programs: programsFor(HEAD_RUNTIME_VERSION - 1) };
    expect(ask(release, { post: vi.fn(async () => { throw new Error('offline'); }) })).toBe(true);
    expect(ask({ ...release, version: 6 }, { post: (() => { throw new Error('no fetch'); }) as never })).toBe(true);
    await Promise.resolve();
    warn.mockRestore();
  });
});
