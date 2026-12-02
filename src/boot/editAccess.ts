/**
 * @file src/boot/editAccess.ts
 * @description Whether this viewer may open the editor on the Orbiter the URL names, asked of the
 * API before either editor (the rail editor or the Studio) mounts.
 *
 * The question goes to `GET /orbiters/:id`, the read that opens an Orbiter for editing: it answers
 * 401 to a signed-out viewer and 403 `editAccessRequired` to anyone who is neither the owner nor an
 * editor, 404 to an Orbiter that is not there, and it answers for a draft that was never released,
 * where the release read has nothing to say. A server or network failure is not a refusal: the
 * editor opens as it always has, and the API still refuses whatever this viewer may not save.
 *
 * Edit mode always names its Orbiter: `?mode=edit` without `orbiterId` is play (see
 * `getWorldInteractionModeFromUrl`), so the boot asks about that Orbiter before anything loads.
 */
import { fetchJsonFromApi } from '../api/httpClient';
import { resolveViewerAuth } from '../auth/viewerAuth';
import { sanitizeId } from '../session/sessionDescriptor';
import { ensureParams, getWorldInteractionModeFromUrl, isDemoEditorFromUrl } from '../utils/urlParams';

/**
 * How the edit read refused, or null when it did not: `signin` for a signed-out viewer (401), who
 * may well be the owner, and `forbidden` for anyone the API says needs edit access (403) and for an
 * Orbiter that is not there to edit (404, or 400 for an id that cannot be one). A server or network
 * failure is not a refusal.
 */
export function editRefusal(status: number | null | undefined, body: { message?: string; } | null | undefined): 'signin' | 'forbidden' | null {
  if (status === 401) return 'signin';
  if (status === 403 && body?.message === 'editAccessRequired') return 'forbidden';
  if (status === 404 || status === 400) return 'forbidden';
  return null;
}

/**
 * The stored Orbiter this URL asks to edit, or null when it asks for play mode or names none.
 */
export function orbiterToEditFromUrl(params?: URLSearchParams): string | null {
  const search = ensureParams(params);
  if (getWorldInteractionModeFromUrl(search) !== 'edit' || isDemoEditorFromUrl(search)) return null;
  return sanitizeId(search.get('orbiterId'));
}

export async function resolveEditAccess(orbiterId: string, { fetchJson = fetchJsonFromApi, resolveAuth = resolveViewerAuth }: { fetchJson?: typeof fetchJsonFromApi; resolveAuth?: typeof resolveViewerAuth; } = {}): Promise<'allowed' | 'signin' | 'forbidden'> {
  try {
    const { authToken } = await resolveAuth();
    const res = await fetchJson(`/orbiters/${encodeURIComponent(orbiterId)}`, { authToken });
    if (res.ok) return 'allowed';
    const body = await res.json().catch(() => null);
    return editRefusal(res.status, body) ?? 'allowed';
  } catch {
    return 'allowed';
  }
}

/**
 * The single-Orbiter boot: the app, unless the URL asks to edit an Orbiter this viewer may not
 * edit, in which case the forbidden page instead and no editor at all.
 *
 * Never an editor in a frame: the visitor's session cookie still reaches the API from inside one, so
 * any page could frame a stored Orbiter's editor and steer its owner into changing it. The editor
 * demo saves nothing (`enterDemoReadOnly`), so it still opens framed.
 */
export async function bootSingleOrbiter<App extends { start: () => void; dispose?: () => void }>(
  params: URLSearchParams,
  {
    createApp,
    mountForbidden,
    resolveAccess = resolveEditAccess,
    framed = typeof window !== 'undefined' && window.self !== window.top,
  }: {
    createApp: () => App;
    mountForbidden: (refusal: 'signin' | 'forbidden') => App | Promise<App>;
    resolveAccess?: typeof resolveEditAccess;
    framed?: boolean;
  },
): Promise<App> {
  const orbiterId = orbiterToEditFromUrl(params);
  if (orbiterId && framed) return mountForbidden('forbidden');
  const verdict = orbiterId ? await resolveAccess(orbiterId) : 'allowed';
  return verdict === 'allowed' ? createApp() : mountForbidden(verdict);
}

/**
 * How a failed Studio read refused, or null. In edit mode any refusal counts, whichever Orbiter the
 * Studio read: the one the URL named (access lost since the boot asked) or one loaded onto the
 * voice afterwards (a track swap, or a host's session).
 * @param error what the read threw (`ApiError` carries `status` and `body`)
 * @param orbiterId the Orbiter the Studio read
 */
export function studioEditRefusal(error: unknown, orbiterId: string | null, params?: URLSearchParams): 'signin' | 'forbidden' | null {
  const { status, body } = (error ?? {}) as { status?: number; body?: { message?: string } };
  const refusal = editRefusal(status, body);
  return refusal && orbiterId != null && orbiterToEditFromUrl(params) ? refusal : null;
}

/**
 * This page in play mode: the way back from an editor this viewer may not open.
 */
export function playModeHref(href: string) {
  const url = new URL(href);
  url.searchParams.set('mode', 'play');
  return url.toString();
}
