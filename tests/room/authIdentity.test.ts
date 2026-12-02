// @vitest-environment jsdom
/**
 * The one-shot bounded account resolution behind the room register: a logged-in viewer's platform
 * display name / username + userId ride the register; guests, failures, and resolutions that
 * outlive the bound all fall back to the guest outcome (nulls) so the register can always go out.
 *
 * The profile call is authenticated by the session cookie the http client already sends, so it goes
 * out whether or not the auth stack produced a bearer — a bearer is for cross-site embeds, where
 * the cookie never reaches the API, and its absence must not cost a same-site viewer their name.
 *
 * A resolved outcome stays frozen — with ONE exception: a real account landing after a guest
 * fallback upgrades it once (guest → account only) and notifies upgrade subscribers, so neither a
 * slow auth stack nor a host token that arrives after boot can strand a logged-in member on the
 * generated handle.
 *
 * jsdom because the late-token retry listens on `document`.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  getAuthRoomIdentity,
  resolveAuthRoomIdentity as resolveWithSeams,
  resetAuthRoomIdentity,
  onAuthRoomIdentityUpgrade,
} from '../../src/room/authIdentity';

/** The fakes answer only what the resolver reads, so they cross into its seam types here, once. */
type FakeSeams = {
  timeoutMs?: number;
  resolveAuth?: () => Promise<unknown>;
  fetchApi?: (path: string, options: { authToken?: string | null }) => Promise<unknown>;
};
const resolveAuthRoomIdentity = resolveWithSeams as unknown as (options?: FakeSeams) => ReturnType<typeof resolveWithSeams>;

const okResponse = (body: unknown) => ({ ok: true, json: async () => body });
const unauthorized = { ok: false, status: 401 };
const guest = async () => ({ authToken: null, userId: null });
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  resetAuthRoomIdentity();
});

describe('resolveAuthRoomIdentity', () => {
  it('logged in: resolves the profile display name + userId (and freezes the outcome)', async () => {
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: async () => ({ authToken: 'tok', userId: 'user-1' }),
      fetchApi: async (path, { authToken }) => {
        expect(path).toBe('/me/users/profile');
        expect(authToken).toBe('tok');
        return okResponse({ userId: 'user-1', username: 'bruna', displayName: 'Bruna' });
      },
    });
    expect(outcome).toEqual({ displayName: 'Bruna', userId: 'user-1' });
    expect(getAuthRoomIdentity()).toEqual({ displayName: 'Bruna', userId: 'user-1' });
  });

  it('falls back to the username when the profile has no display name', async () => {
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: async () => ({ authToken: 'tok', userId: 'user-1' }),
      fetchApi: async () => okResponse({ userId: 'user-1', username: 'bruna', displayName: '  ' }),
    });
    expect(outcome).toEqual({ displayName: 'bruna', userId: 'user-1' });
  });

  it('no bearer: still asks for the profile — the session cookie is the credential', async () => {
    let sentToken: string | null | undefined = 'unset';
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: guest,
      fetchApi: async (_path, { authToken }) => {
        sentToken = authToken;
        return okResponse({ userId: 'user-1', username: 'bruna', displayName: 'Bruna' });
      },
    });
    // No Authorization header is fabricated; the client's `credentials: 'include'` does the work.
    expect(sentToken).toBeNull();
    expect(outcome).toEqual({ displayName: 'Bruna', userId: 'user-1' });
  });

  it('signed out: the profile call is refused and the viewer stays a guest', async () => {
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: guest,
      fetchApi: async () => unauthorized,
    });
    expect(outcome).toEqual({ displayName: null, userId: null });
  });

  it('keeps the token userId when the profile fetch fails', async () => {
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: async () => ({ authToken: 'tok', userId: 'user-1' }),
      fetchApi: async () => ({ ok: false }),
    });
    expect(outcome).toEqual({ displayName: null, userId: 'user-1' });
  });

  it('a broken auth stack does not block the cookie-authenticated profile call', async () => {
    // Exactly the production failure: the custom-token mint is down, so no bearer can be produced.
    // That must cost nothing — the cookie still authenticates the request.
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: async () => { throw new Error('custom-token mint is down'); },
      fetchApi: async (_path, { authToken }) => {
        expect(authToken).toBeNull();
        return okResponse({ userId: 'user-1', displayName: 'Bruna' });
      },
    });
    expect(outcome).toEqual({ displayName: 'Bruna', userId: 'user-1' });
  });

  it('a thrown resolution with no session resolves as guest instead of rejecting', async () => {
    const outcome = await resolveAuthRoomIdentity({
      resolveAuth: async () => { throw new Error('auth exploded'); },
      fetchApi: async () => { throw new Error('network exploded'); },
    });
    expect(outcome).toEqual({ displayName: null, userId: null });
  });

  it('one resolution per page: a second call returns the first outcome untouched', async () => {
    const first = await resolveAuthRoomIdentity({
      resolveAuth: async () => ({ authToken: 'tok', userId: 'user-1' }),
      fetchApi: async () => okResponse({ userId: 'user-1', displayName: 'Bruna' }),
    });
    const second = await resolveAuthRoomIdentity({
      resolveAuth: async () => ({ authToken: 'tok2', userId: 'user-2' }),
      fetchApi: async () => okResponse({ userId: 'user-2', displayName: 'Someone Else' }),
    });
    expect(second).toBe(first);
  });
});

describe('the guest → account upgrade', () => {
  it('bounded: a resolution slower than the timeout falls back to guest, then a late REAL account upgrades once and notifies', async () => {
    let releaseAuth;
    const hanging = new Promise((resolve) => { releaseAuth = resolve; });
    const upgrades: unknown[] = [];
    onAuthRoomIdentityUpgrade((identity) => upgrades.push(identity));
    const outcome = await resolveAuthRoomIdentity({
      timeoutMs: 10,
      resolveAuth: () => hanging,
      fetchApi: async () => okResponse({ userId: 'user-1', displayName: 'Bruna' }),
    });
    // The register goes out as guest — the bound must never block the join.
    expect(outcome).toEqual({ displayName: null, userId: null });
    expect(upgrades).toEqual([]);

    // The slow lookup landing a real account upgrades the frozen guest outcome exactly once.
    releaseAuth!({ authToken: 'tok', userId: 'user-1' });
    await tick();
    expect(getAuthRoomIdentity()).toEqual({ displayName: 'Bruna', userId: 'user-1' });
    expect(upgrades).toEqual([{ displayName: 'Bruna', userId: 'user-1' }]);
  });

  it('a late lookup that is still guest does not upgrade or notify', async () => {
    let releaseAuth;
    const hanging = new Promise((resolve) => { releaseAuth = resolve; });
    const upgrades: unknown[] = [];
    onAuthRoomIdentityUpgrade((identity) => upgrades.push(identity));
    await resolveAuthRoomIdentity({
      timeoutMs: 10,
      resolveAuth: () => hanging,
      fetchApi: async () => unauthorized,
    });
    releaseAuth!({ authToken: null, userId: null });
    await tick();
    expect(getAuthRoomIdentity()).toEqual({ displayName: null, userId: null });
    expect(upgrades).toEqual([]);
  });

  it('an unsubscribed upgrade listener is not called', async () => {
    let releaseAuth;
    const hanging = new Promise((resolve) => { releaseAuth = resolve; });
    const upgrades: unknown[] = [];
    const unsubscribe = onAuthRoomIdentityUpgrade((identity) => upgrades.push(identity));
    await resolveAuthRoomIdentity({
      timeoutMs: 10,
      resolveAuth: () => hanging,
      fetchApi: async () => okResponse({ userId: 'user-1', displayName: 'Bruna' }),
    });
    unsubscribe();
    releaseAuth!({ authToken: 'tok', userId: 'user-1' });
    await tick();
    expect(getAuthRoomIdentity()).toEqual({ displayName: 'Bruna', userId: 'user-1' });
    expect(upgrades).toEqual([]);
  });

  it('a lookup that settles after a reset does not resurrect the logged-out account', async () => {
    let releaseAuth;
    const hanging = new Promise((resolve) => { releaseAuth = resolve; });
    await resolveAuthRoomIdentity({
      timeoutMs: 10,
      resolveAuth: () => hanging,
      fetchApi: async () => okResponse({ userId: 'user-1', displayName: 'Bruna' }),
    });
    resetAuthRoomIdentity(); // the viewer logs out while that lookup is still in flight
    releaseAuth!({ authToken: 'tok', userId: 'user-1' });
    await tick();
    expect(getAuthRoomIdentity()).toBeNull();
  });
});
