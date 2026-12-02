/**
 * @file tests/offline/offlineReadOnly.test.ts
 * @description That an offline session cannot write, and that it refuses in a shape callers handle.
 *
 * The rule this protects is "one door, not thirteen branches". The test that matters most is the
 * last one: a NEW caller, written by somebody who has never heard of offline mode, is refused
 * anyway — because the refusal lives at the door rather than in each caller.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OFFLINE_WRITE_CODE,
  DEMO_WRITE_CODE,
  enterDemoReadOnly,
  enterOfflineReadOnly,
  isOfflineReadOnly,
  isWriteMethod,
  resetOfflineModeForTests,
} from '../../src/offline/offlineMode';
import { fetchJsonFromApi } from '../../src/api/httpClient';

const realFetch = globalThis.fetch;

beforeEach(() => {
  resetOfflineModeForTests();
  globalThis.window = globalThis.window || {};
  (window as unknown as Record<string, unknown>).API_BASE = 'https://api.example';
  (window as unknown as Record<string, unknown>).API_VERSION = 'v1';
  globalThis.fetch = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
});

afterEach(() => {
  resetOfflineModeForTests();
  globalThis.fetch = realFetch;
});

describe('which methods write', () => {
  it('treats only asking as reading', () => {
    for (const read of ['GET', 'HEAD', 'OPTIONS', 'get']) expect(isWriteMethod(read)).toBe(false);
    for (const write of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(isWriteMethod(write)).toBe(true);
  });

  it('defaults to a read when no method is named, as fetch itself does', () => {
    expect(isWriteMethod(undefined)).toBe(false);
  });
});

describe('the editor demo', () => {
  it('refuses a save without touching the network, in its own words', async () => {
    enterDemoReadOnly();
    const response = await fetchJsonFromApi('/orbiters/o1', { method: 'PATCH', body: {} });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe(DEMO_WRITE_CODE);
    expect(isOfflineReadOnly()).toBe(false);
  });

  it('still reads', async () => {
    enterDemoReadOnly();
    await fetchJsonFromApi('/orbiters/o1');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('an offline session', () => {
  it('starts able to write', async () => {
    expect(isOfflineReadOnly()).toBe(false);
    await fetchJsonFromApi('/collections/c1/layout', { method: 'PUT', body: { layout: {} } });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses a write without touching the network', async () => {
    enterOfflineReadOnly();
    const response = await fetchJsonFromApi('/collections/c1/layout', { method: 'PUT', body: { layout: {} } });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(response.ok).toBe(false);
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe(OFFLINE_WRITE_CODE);
  });

  it('refuses with a Response rather than a throw, which is the shape every caller already reads', async () => {
    enterOfflineReadOnly();
    const response = await fetchJsonFromApi('/collections/c1/items', { method: 'PATCH', body: {} });
    expect(response).toBeInstanceOf(Response);
  });

  it('still lets a read through — a cache or a worker may be able to answer it', async () => {
    enterOfflineReadOnly();
    await fetchJsonFromApi('/collections/c1/public');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses a write even with no api base configured, because that is not why it was refused', async () => {
    enterOfflineReadOnly();
    (window as unknown as Record<string, unknown>).API_BASE = null;
    const response = await fetchJsonFromApi('/anything', { method: 'POST', body: {} });
    expect(response.status).toBe(503);
  });

  it('refuses a caller nobody has thought about yet — the door is the rule, not each caller', async () => {
    enterOfflineReadOnly();
    const response = await fetchJsonFromApi('/some/endpoint/invented/later', {
      method: 'POST',
      body: { anything: true },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(response.status).toBe(503);
  });
});
