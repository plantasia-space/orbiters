/**
 * Edit mode on a stored Orbiter opens only for someone the API lets edit it. The single-Orbiter
 * boot asks `GET /orbiters/:id` before the app exists, so the rail editor and the Studio both stay
 * unmounted for anyone else; the way back is the same page in play mode.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  bootSingleOrbiter,
  editRefusal,
  studioEditRefusal,
  orbiterToEditFromUrl,
  playModeHref,
  resolveEditAccess,
} from '../../src/boot/editAccess';

type Verdict = Awaited<ReturnType<typeof resolveEditAccess>>;
type EditDeps = Required<NonNullable<Parameters<typeof resolveEditAccess>[1]>>;
type Booted = { start: () => unknown; dispose?: () => void };

const answer = (status: number, body: unknown = null) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

function deps(status: number, body?: unknown) {
  return {
    fetchJson: vi.fn<EditDeps['fetchJson']>(async () => answer(status, body)),
    resolveAuth: vi.fn(async () => ({ authToken: 'token', userId: 'u1' })),
  };
}

describe('the Orbiter a URL asks to edit', () => {
  it('is the named Orbiter in edit mode', () => {
    expect(orbiterToEditFromUrl(new URLSearchParams('?mode=edit&orbiterId=o1&trackId=t1'))).toBe('o1');
  });

  it.each([
    ['play mode', '?orbiterId=o1'],
    ['edit mode that names no Orbiter (the guest page)', '?mode=edit&trackId=t1'],
    ['a blank id', '?mode=edit&orbiterId=%20'],
    ['the demo, even with an Orbiter on the URL', '?mode=edit&demo=1&orbiterId=o1'],
    ['a multi-stage boot', '?collection=c1&mode=edit&orbiterId=o1'],
  ])('is none for %s', (_label, search) => {
    expect(orbiterToEditFromUrl(new URLSearchParams(search))).toBeNull();
  });
});

describe('the edit read’s answer', () => {
  it('lets the owner or an editor in', async () => {
    const d = deps(200, { orbiter: {} });
    await expect(resolveEditAccess('o1', d)).resolves.toBe('allowed');
    expect(d.fetchJson).toHaveBeenCalledWith('/orbiters/o1', { authToken: 'token' });
  });

  it('asks a signed-out viewer, who may be the owner, to sign in (401)', async () => {
    await expect(resolveEditAccess('o1', deps(401, { message: 'authenticationRequired' }))).resolves.toBe('signin');
  });

  it('refuses anyone the API says needs edit access (403)', async () => {
    await expect(resolveEditAccess('o1', deps(403, { message: 'editAccessRequired' }))).resolves.toBe('forbidden');
  });

  it.each([
    ['a missing Orbiter (404)', 404, { message: 'orbiterNotFound' }],
    ['an id that cannot be one (400)', 400, { message: 'invalidOrbiterId' }],
  ])('shows the not-found page for %s', async (_label, status, body) => {
    await expect(resolveEditAccess('o1', deps(status, body))).resolves.toBe('forbidden');
  });

  it.each([
    ['another 403', 403, { message: 'somethingElse' }],
    ['a server error', 500, null],
  ])('does not treat %s as a refusal', async (_label, status, body) => {
    await expect(resolveEditAccess('o1', deps(status, body))).resolves.toBe('allowed');
  });

  it('does not treat a network failure as a refusal', async () => {
    const d = deps(200);
    d.fetchJson.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(resolveEditAccess('o1', d)).resolves.toBe('allowed');
  });

  it('reads a refusal the same way the Studio does', () => {
    expect(editRefusal(401, null)).toBe('signin');
    expect(editRefusal(403, { message: 'editAccessRequired' })).toBe('forbidden');
    expect(editRefusal(403, { message: 'notAuthorized' })).toBeNull();
    expect(editRefusal(undefined, undefined)).toBeNull();
  });
});

describe('the single-Orbiter boot', () => {
  const boot = (search: string, verdict: Verdict, framed = false) => {
    // The app is a stand-in the boot only hands back, so a plain marker is enough.
    const createApp = vi.fn((): Booted => 'app' as unknown as Booted);
    const page = { start: vi.fn(), dispose: vi.fn() };
    const mountForbidden = vi.fn(() => page);
    const resolveAccess = vi.fn(async () => verdict);
    return {
      run: () =>
        bootSingleOrbiter(new URLSearchParams(search), {
          createApp,
          mountForbidden,
          resolveAccess,
          framed,
        }),
      createApp,
      mountForbidden,
      resolveAccess,
      page,
    };
  };

  it('shows a non-editor the forbidden page and never builds the editor', async () => {
    const b = boot('?mode=edit&orbiterId=o1', 'forbidden');
    const booted = await b.run();
    booted.start();
    expect(b.resolveAccess).toHaveBeenCalledWith('o1');
    expect(b.page.start).toHaveBeenCalled();
    expect(b.mountForbidden).toHaveBeenCalledWith('forbidden');
    expect(b.createApp).not.toHaveBeenCalled();
    booted.dispose!();
    expect(b.page.dispose).toHaveBeenCalled();
  });

  it('never opens a stored Orbiter\'s editor in a frame, even for its owner', async () => {
    const b = boot('?mode=edit&orbiterId=o1', 'allowed', true);
    await b.run();
    expect(b.mountForbidden).toHaveBeenCalledWith('forbidden');
    expect(b.createApp).not.toHaveBeenCalled();
    expect(b.resolveAccess).not.toHaveBeenCalled();
  });

  it('still opens the editor demo in a frame: it saves nothing', async () => {
    const b = boot('?mode=edit&demo=1', 'forbidden', true);
    await expect(b.run()).resolves.toBe('app');
    expect(b.mountForbidden).not.toHaveBeenCalled();
  });

  it('opens the editor for the owner or an editor', async () => {
    const b = boot('?mode=edit&orbiterId=o1', 'allowed');
    await expect(b.run()).resolves.toBe('app');
    expect(b.mountForbidden).not.toHaveBeenCalled();
  });

  it.each([
    ['play mode', '?orbiterId=o1'],
    ['edit mode with no Orbiter named', '?mode=edit'],
  ])('asks nothing in %s', async (_label, search) => {
    const b = boot(search, 'forbidden');
    await expect(b.run()).resolves.toBe('app');
    expect(b.resolveAccess).not.toHaveBeenCalled();
  });
});

describe('the Studio’s own read being refused', () => {
  const params = new URLSearchParams('?mode=edit&orbiterId=o1');
  const refused = { status: 403, body: { message: 'editAccessRequired' } };

  it('is the forbidden page for the Orbiter the URL named', () => {
    expect(studioEditRefusal(refused, 'o1', params)).toBe('forbidden');
    expect(studioEditRefusal({ status: 401, body: null }, 'o1', params)).toBe('signin');
  });

  it('is the forbidden page for an Orbiter loaded onto the voice after boot (a track swap)', () => {
    expect(studioEditRefusal(refused, 'o2', params)).toBe('forbidden');
    expect(studioEditRefusal({ status: 404, body: { message: 'orbiterNotFound' } }, 'o2', params)).toBe('forbidden');
  });

  it('stays a plain error outside edit mode or for any other failure', () => {
    expect(studioEditRefusal(refused, 'o1', new URLSearchParams('?mode=edit'))).toBeNull();
    expect(studioEditRefusal({ status: 403, body: { message: 'notAuthorized' } }, 'o1', params)).toBeNull();
    expect(studioEditRefusal(new TypeError('Failed to fetch'), 'o1', params)).toBeNull();
  });
});

describe('the way back', () => {
  it('is the same page in play mode', () => {
    const next = new URL(playModeHref('https://orbiter.example/?mode=edit&orbiterId=o1&trackId=t1'));
    expect(next.searchParams.get('mode')).toBe('play');
    expect(next.searchParams.get('orbiterId')).toBe('o1');
    expect(next.searchParams.get('trackId')).toBe('t1');
    expect(orbiterToEditFromUrl(next.searchParams)).toBeNull();
  });
});
