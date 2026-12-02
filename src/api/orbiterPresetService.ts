import { resolveViewerAuth } from '../auth/viewerAuth';
import { fetchJsonFromApi } from './httpClient';
import { parsePreset, type PlantasiaPreset, type PresetKind } from '../presets';

/**
 * A preset in the library. `document` is null when this build cannot read the stored file (a newer
 * format, or damage); the entry still lists, exports as stored, and deletes.
 */
export type PresetLibraryEntry = {
  id: string;
  name: string;
  document: PlantasiaPreset | null;
  stored: unknown;
  createdAt: string;
  updatedAt: string;
};

/** A refused library request, with the server's code for the page to word. */
export class PresetLibraryError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = 'PresetLibraryError';
    this.code = code;
  }
}

async function request(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  const { authToken } = await resolveViewerAuth();
  const response = await fetchJsonFromApi(path, { ...init, authToken });
  const data = await response.json().catch(() => null);
  // The server words its refusals as `message`; the demo and offline doors answer with a `code`.
  const code = data?.code ?? data?.message;
  if (!response.ok) throw new PresetLibraryError(typeof code === 'string' ? code : 'presetLibraryFailed');
  return data;
}

const entry = (value: unknown): PresetLibraryEntry | null => {
  const row = value as { id?: unknown; document?: unknown; createdAt?: unknown; updatedAt?: unknown } | null;
  if (!row || typeof row.id !== 'string') return null;
  let document: PlantasiaPreset | null = null;
  try {
    document = parsePreset(row.document);
  } catch {
    // Listed all the same: one file this build cannot read must not hide the rest of the library.
  }
  const storedName = (row.document as { name?: unknown } | null)?.name;
  return {
    id: row.id,
    name: document?.name ?? (typeof storedName === 'string' && storedName.trim() ? storedName : row.id),
    document,
    stored: row.document,
    createdAt: String(row.createdAt ?? ''),
    updatedAt: String(row.updatedAt ?? ''),
  };
};

const saved = (value: unknown): PresetLibraryEntry => {
  const result = entry(value);
  if (!result?.document) throw new PresetLibraryError('presetLibraryFailed');
  return result;
};

export async function listOrbiterPresets(
  filter: { kind?: PresetKind; moduleId?: string; signal?: AbortSignal } = {},
): Promise<PresetLibraryEntry[]> {
  const query = new URLSearchParams();
  if (filter.kind) query.set('kind', filter.kind);
  if (filter.moduleId) query.set('moduleId', filter.moduleId);
  const data = await request(`/me/orbiter-presets${query.size ? `?${query}` : ''}`, { signal: filter.signal }) as { presets?: unknown[] };
  return Array.isArray(data?.presets)
    ? data.presets.map(entry).filter((item): item is PresetLibraryEntry => item !== null)
    : [];
}

export async function createOrbiterPreset(document: PlantasiaPreset): Promise<PresetLibraryEntry> {
  const data = await request('/me/orbiter-presets', { method: 'POST', body: { document: parsePreset(document) } }) as { preset?: unknown };
  return saved(data?.preset);
}

export async function replaceOrbiterPreset(id: string, document: PlantasiaPreset): Promise<PresetLibraryEntry> {
  const data = await request(`/me/orbiter-presets/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { document: parsePreset(document) },
  }) as { preset?: unknown };
  return saved(data?.preset);
}

let libraryAccess: Promise<boolean> | null = null;

/**
 * Whether the signed-in person may update the published libraries' presets (a moderator). The
 * server decides, here and again on every update: this only says whether to offer the action.
 */
export function canUpdateLibraryPresets(): Promise<boolean> {
  libraryAccess ??= request('/admin/presets/studio/access').then(() => true, (error) => {
    // A refusal is the answer for this page; anything else (the network, the server) is asked again next time.
    if (!(error instanceof PresetLibraryError && error.code === 'adminRequired')) libraryAccess = null;
    return false;
  });
  return libraryAccess;
}

/**
 * Write a module preset over a published library's preset (its draft: the library is published
 * again from the dashboard before anyone gets it). The preset keeps its name and its place.
 */
export async function updateLibraryPreset(library: string, id: string, document: PlantasiaPreset): Promise<void> {
  await request(`/admin/presets/studio/${encodeURIComponent(library)}/${encodeURIComponent(id)}`, { method: 'PUT', body: { document: parsePreset(document) } });
}

export async function deleteOrbiterPreset(id: string): Promise<void> {
  await request(`/me/orbiter-presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
