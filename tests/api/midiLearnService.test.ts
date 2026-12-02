import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { fetchJsonFromApi } from '../../src/api/httpClient';
import { ensureLoginPrompt } from '../../src/ui/loginPrompt';
import { fetchMidiMappings } from '../../src/api/midiLearnService';
// The slice-level writers moved out of the HTTP service and into the module that also owns the
// local mirror, so a save and the local copy of it cannot drift apart. The wire shape they produce
// is unchanged, which is what these pin.
import { replaceScopedMappings } from '../../src/input/midi/replaceScopedMappings';

vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(),
}));

vi.mock('../../src/ui/loginPrompt', () => ({
  ensureLoginPrompt: vi.fn(),
  getLoginHref: vi.fn(() => '/login'),
}));

/** The mocked request helper, answered per test. */
const fetchMock = fetchJsonFromApi as unknown as Mock;
const okJson = (body = {}) => ({ ok: true, status: 200, json: vi.fn().mockResolvedValue(body) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('fetchMidiMappings', () => {
  it('scopes the request to one orbiter when an id is passed', async () => {
    fetchMock.mockResolvedValue(okJson({ midiLearn: { orbiters: {} } }));
    await fetchMidiMappings('orb-123');
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/midi-learn?orbiterId=orb-123',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('scopes the request to one collection when a {scope, entityId} ref is passed', async () => {
    fetchMock.mockResolvedValue(okJson({ midiLearn: { collections: {} } }));
    await fetchMidiMappings({ scope: 'collection', entityId: 'col-9' });
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/midi-learn?scope=collection&entityId=col-9',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('requests the full tree (no param) when called with no id', async () => {
    fetchMock.mockResolvedValue(okJson({ midiLearn: { orbiters: {} }, orbiterNames: {} }));
    await fetchMidiMappings();
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/midi-learn',
      expect.objectContaining({ method: 'GET' }),
    );
  });
});

describe('fetchMidiMappings — an empty tree means the account has nothing', () => {
  it('and a stated absence is the only other thing that reads as empty', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204, json: vi.fn() });
    await expect(fetchMidiMappings()).resolves.toEqual({});
  });

  it('a session the server will not confirm is an error, and prompts for a log in', async () => {
    // Answered as an empty tree, this is a dialog telling somebody whose session simply expired
    // that they have no saved mappings — with nothing to retry and no way back in.
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: vi.fn() });
    await expect(fetchMidiMappings()).rejects.toThrow();
    expect(ensureLoginPrompt).toHaveBeenCalled();
  });

  it('so is a body that would not parse', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new Error('unexpected token')),
    });
    await expect(fetchMidiMappings()).rejects.toThrow();
  });
});

describe('replaceScopedMappings', () => {
  it('copies every source binding BEFORE clearing any leftover (no data-loss window)', async () => {
    fetchMock.mockResolvedValue(okJson({}));

    await replaceScopedMappings({
      scope: 'orbiter',
      sourceBindings: { pA: { cc: 1 }, pB: { cc: 2 } },
      targetEntityId: 'target',
      targetParamIds: ['pB', 'pOld1', 'pOld2'], // pB is overwritten; pOld1/pOld2 are leftovers
    });

    const bodies = fetchMock.mock.calls.map(([, opts]) => opts.body);
    const isCopy = (b: { binding: unknown }) => b.binding !== null;
    const lastCopyIdx = bodies.map(isCopy).lastIndexOf(true);
    const firstClearIdx = bodies.map(isCopy).indexOf(false);

    // All copies precede all clears.
    expect(lastCopyIdx).toBeLessThan(firstClearIdx);

    // Copies: both source params written to the target.
    const copies = bodies.filter(isCopy);
    expect(copies).toEqual([
      { scope: 'orbiter', entityId: 'target', parameterId: 'pA', binding: { cc: 1 } },
      { scope: 'orbiter', entityId: 'target', parameterId: 'pB', binding: { cc: 2 } },
    ]);

    // Clears: only the leftovers the source didn't overwrite (pB is NOT cleared).
    const clearedParams = bodies.filter((b: { binding: unknown }) => b.binding === null).map((b: { parameterId: string }) => b.parameterId);
    expect(clearedParams).toEqual(['pOld1', 'pOld2']);
  });

  it('clears nothing when the target had no prior mappings', async () => {
    fetchMock.mockResolvedValue(okJson({}));
    await replaceScopedMappings({
      scope: 'orbiter',
      sourceBindings: { pA: { cc: 1 } },
      targetEntityId: 'target',
      targetParamIds: [],
    });
    const cleared = fetchMock.mock.calls.filter(([, o]) => o.body.binding === null);
    expect(cleared).toHaveLength(0);
  });

  it('throws without a scope or a target entity id', async () => {
    await expect(
      replaceScopedMappings({ scope: 'orbiter', sourceBindings: {}, targetEntityId: '' }),
    ).rejects.toThrow(/targetEntityId/);
    await expect(
      replaceScopedMappings({ scope: '', sourceBindings: {}, targetEntityId: 'x' }),
    ).rejects.toThrow(/scope/);
  });

  it('copies collection shell mappings under the collection scope', async () => {
    fetchMock.mockResolvedValue(okJson({}));
    await replaceScopedMappings({
      scope: 'collection',
      sourceBindings: { 'drawer-toggle': { cc: 40 } },
      targetEntityId: 'col-9',
      targetParamIds: [],
    });
    const [, opts] = fetchMock.mock.calls[0];
    expect(opts.body).toEqual({
      scope: 'collection',
      entityId: 'col-9',
      parameterId: 'drawer-toggle',
      binding: { cc: 40 },
    });
  });
});
