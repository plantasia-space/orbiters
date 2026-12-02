import { describe, expect, it, vi } from 'vitest';

import { createOrbiterSaver, toStudioDoc } from '../../../src/ui/react/studio/session/orbiterRecord';

const OWNER = { capabilities: { canManageRoles: true, canManageGeneralAccess: true, canPublish: true } };
const EDITOR = { capabilities: { canManageRoles: true, canManageGeneralAccess: false, canPublish: true } };

function saverFor(stored: Record<string, unknown>) {
  const api = {
    patchOrbiter: vi.fn(async () => ({ success: true })),
    fetchOrbiter: vi.fn(async () => JSON.parse(JSON.stringify(stored))),
    checkOrbiterName: vi.fn(async () => ({ available: true, reason: null })),
    finalizeOrbiter: vi.fn(async () => ({})),
  };
  return { api, saver: createOrbiterSaver({ orbiter: { orbiterId: 'o1', orbiterName: 'Moss', ...stored }, api }) };
}

describe('the Orbiter licence', () => {
  it('reads the stored licence, and none when nothing is chosen', () => {
    expect(toStudioDoc({ licenseDetails: { type: 'creative-commons', ccNoncommercial: true } }).licence).toEqual({ noncommercial: true });
    expect(toStudioDoc({ licenseDetails: { type: 'creative-commons' } }).licence).toEqual({ noncommercial: false });
    expect(toStudioDoc({ licenseDetails: null }).licence).toBeNull();
    expect(toStudioDoc({}).licence).toBeNull();
  });

  it('the owner saves a changed licence as the platform stores it', async () => {
    const { api, saver } = saverFor({ permissionsPayload: OWNER });
    await saver.persist({ ...saver.initialDoc, licence: { noncommercial: true } });
    const sent = api.patchOrbiter.mock.calls.map((c) => (c as unknown[])[1] as Record<string, unknown>);
    expect(sent.find((p) => 'licenseDetails' in p)?.licenseDetails).toEqual({
      type: 'creative-commons',
      ccAttribution: true,
      ccNoncommercial: true,
      ccNoDerivativeWorks: false,
      ccShareAlike: false,
    });
    api.patchOrbiter.mockClear();
    await saver.persist({ ...saver.initialDoc, licence: { noncommercial: true } });
    expect(api.patchOrbiter.mock.calls.some((c) => 'licenseDetails' in ((c as unknown[])[1] as object))).toBe(false);
  });

  it('an editor never sends a licence', async () => {
    const { api, saver } = saverFor({ permissionsPayload: EDITOR });
    await saver.persist({ ...saver.initialDoc, licence: { noncommercial: true } });
    expect(api.patchOrbiter.mock.calls.some((c) => 'licenseDetails' in ((c as unknown[])[1] as object))).toBe(false);
  });
});
