import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/api/httpClient', () => ({ fetchJsonFromApi: mocks.fetchJsonFromApi }));
vi.mock('../../src/auth/viewerAuth', () => ({ resolveViewerAuth: vi.fn(async () => ({ authToken: 'token-a' })) }));

import { createOrbiterPreset, listOrbiterPresets } from '../../src/api/orbiterPresetService';
import { createModulePreset } from '../../src/presets';

const preset = createModulePreset('Crunch', {
  slotId: 'world.I.sound.1',
  moduleId: 'ps.bitcrusher',
  moduleVersion: '1.0.0',
  params: { bits: 8 },
}, '2026-09-28T12:00:00.000Z');

const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: vi.fn(async () => body),
});

describe('orbiter preset service', () => {
  beforeEach(() => mocks.fetchJsonFromApi.mockReset());

  it('filters module presets on the server and parses returned documents', async () => {
    mocks.fetchJsonFromApi.mockResolvedValue(response({
      presets: [{ id: 'p1', document: preset, createdAt: preset.createdAt, updatedAt: preset.createdAt }],
    }));

    await expect(listOrbiterPresets({ kind: 'module', moduleId: 'ps.bitcrusher' })).resolves.toMatchObject([
      { id: 'p1', document: { name: 'Crunch', kind: 'module' } },
    ]);
    expect(mocks.fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/orbiter-presets?kind=module&moduleId=ps.bitcrusher',
      expect.objectContaining({ authToken: 'token-a' }),
    );
  });

  it('posts the portable document unchanged', async () => {
    mocks.fetchJsonFromApi.mockResolvedValue(response({
      preset: { id: 'p2', document: preset, createdAt: preset.createdAt, updatedAt: preset.createdAt },
    }, 201));

    await createOrbiterPreset(preset);
    expect(mocks.fetchJsonFromApi).toHaveBeenCalledWith('/me/orbiter-presets', {
      method: 'POST',
      body: { document: preset },
      authToken: 'token-a',
    });
  });

  it('writes a module preset over a library preset, and asks the server who may', async () => {
    const service = await import('../../src/api/orbiterPresetService');
    mocks.fetchJsonFromApi.mockResolvedValue(response({ ok: true }));
    await service.updateLibraryPreset('drafts', 'small room/1', preset);
    expect(mocks.fetchJsonFromApi).toHaveBeenCalledWith('/admin/presets/studio/drafts/small%20room%2F1', expect.objectContaining({ method: 'PUT', body: { document: preset }, authToken: 'token-a' }));

    // Refused: the server's code reaches the page, and nothing pretends it was written.
    mocks.fetchJsonFromApi.mockResolvedValue(response({ code: 'adminRequired', message: 'Admin privileges required.' }, 403));
    await expect(service.updateLibraryPreset('drafts', 'small-room', preset)).rejects.toMatchObject({ code: 'adminRequired' });

    // The server could not be asked: not offered now, asked again the next time.
    mocks.fetchJsonFromApi.mockClear();
    mocks.fetchJsonFromApi.mockResolvedValueOnce(response({ message: 'down' }, 503));
    await expect(service.canUpdateLibraryPresets()).resolves.toBe(false);
    expect(mocks.fetchJsonFromApi).toHaveBeenCalledTimes(1);

    // Not a moderator: the action is not offered. Asked once per page.
    mocks.fetchJsonFromApi.mockClear();
    await expect(service.canUpdateLibraryPresets()).resolves.toBe(false);
    await expect(service.canUpdateLibraryPresets()).resolves.toBe(false);
    expect(mocks.fetchJsonFromApi).toHaveBeenCalledTimes(1);
    expect(mocks.fetchJsonFromApi).toHaveBeenCalledWith('/admin/presets/studio/access', expect.objectContaining({ authToken: 'token-a' }));
  });
});
