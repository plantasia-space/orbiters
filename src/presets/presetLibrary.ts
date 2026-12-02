/**
 * The official presets everyone can load: the published preset libraries on the read API, shaped
 * as the sample libraries are (`audio/samples/sampleLibrary.ts`).
 *
 * `GET /presets/libraries` lists the published libraries with their presets' names, levels and
 * modules; `GET /presets/libraries/builtin/<id>` is one library with the documents;
 * `GET /presets/defaults` is the preset each module opens with. All are public (the demo reads
 * them too) and change only when a library is published again.
 *
 * Nothing points back at a library: a loaded preset is copied into the rack, so a library that is
 * later changed or unpublished never touches a saved Orbiter.
 */
import { resolveApiBase } from '../api/httpClient';
import type { BodyKey } from '../rack';
import { PresetError, parsePreset, type PlantasiaPreset, type PresetKind } from './preset';

/** A preset as the index lists it: enough to name it and to know where it loads. */
export interface OfficialPresetEntry {
  id: string;
  name: string;
  description: string;
  tags: string[];
  kind: PresetKind;
  moduleId: string | null;
  moduleVersion: string | null;
  /** Which body a body preset is for. */
  bodyKind: BodyKey | null;
}

export interface OfficialLibraryEntry {
  /** `builtin` for the platform's libraries. */
  owner: string;
  id: string;
  name: string;
  description: string;
  tags: string[];
  /** Rises on every publish. */
  version: number;
  presets: OfficialPresetEntry[];
}

export interface OfficialLibraryIndex {
  v: 1;
  libraries: OfficialLibraryEntry[];
}

export interface OfficialLibrary extends Omit<OfficialLibraryEntry, 'presets'> {
  presets: Array<OfficialPresetEntry & { document: unknown }>;
}

/** One library's presets for a place in the Studio (a module, a body or the rack). */
export interface OfficialPresetGroup {
  library: { id: string; name: string; version: number };
  presets: OfficialPresetEntry[];
}

/** The preset a module opens with when it is added to a rack: pinned in a published library. */
export interface ModuleDefaultPreset {
  moduleId: string;
  library: { owner: string; id: string; name: string; version: number };
  preset: { id: string; name: string; document: unknown };
}

/** The platform's libraries: the only owner the read API serves so far. */
const PLATFORM_OWNER = 'builtin';
/** How long a read index is kept: a library published meanwhile shows the next time a list opens. */
const INDEX_FRESH_MS = 60_000;

/** The preset read API, under the app's API base. */
function presetsApi(): string {
  const base = resolveApiBase();
  if (!base) throw new Error('no API configured');
  return `${base}/presets`;
}

let index: Promise<OfficialLibraryIndex> | null = null;
let indexAt = 0;
/** By `id@version`: a library published again is read again, so it always matches the index. */
const libraries = new Map<string, Promise<OfficialLibrary>>();

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<T>;
}

/** The libraries there are. A failed or unreadable answer is not kept: the next call asks again. */
export function loadPresetIndex(): Promise<OfficialLibraryIndex> {
  if (!index || Date.now() - indexAt > INDEX_FRESH_MS) {
    const pending = Promise.resolve().then(() => fetchJson<OfficialLibraryIndex>(`${presetsApi()}/libraries`)).then((read) => {
      if (!Array.isArray(read?.libraries) || read.libraries.some((library) => !Array.isArray(library?.presets))) throw new Error('unreadable preset index');
      return read;
    });
    index = pending;
    indexAt = Date.now();
    pending.catch(() => { if (index === pending) index = null; });
  }
  return index;
}

export function loadPresetLibrary(id: string, version: number): Promise<OfficialLibrary> {
  const key = `${id}@${version}`;
  let pending = libraries.get(key);
  if (!pending) {
    pending = Promise.resolve().then(() => fetchJson<OfficialLibrary>(`${presetsApi()}/libraries/${PLATFORM_OWNER}/${encodeURIComponent(id)}`));
    libraries.set(key, pending);
    pending.catch(() => libraries.delete(key));
  }
  return pending;
}

let defaults = new Map<string, ModuleDefaultPreset>();
let defaultsRead: Promise<void> | null = null;
let defaultsAt = 0;

/**
 * Read the preset each module opens with, ahead of the moment a module is added (adding one never
 * waits). When they can't be read, what was read before stays, and without any a module opens at
 * its own defaults.
 */
export function loadModuleDefaults(): Promise<void> {
  if (!defaultsRead || Date.now() - defaultsAt > INDEX_FRESH_MS) {
    defaultsAt = Date.now();
    defaultsRead = Promise.resolve()
      .then(() => fetchJson<{ defaults?: ModuleDefaultPreset[] }>(`${presetsApi()}/defaults`))
      .then((read) => {
        if (!Array.isArray(read?.defaults)) return;
        defaults = new Map(read.defaults.filter((item) => typeof item?.moduleId === 'string' && item.preset && item.library).map((item) => [item.moduleId, item]));
      })
      // Asked again the next time: a failed read is not kept for the minute a good one is.
      .catch(() => { defaultsAt = 0; });
  }
  return defaultsRead;
}

/** The preset a module opens with, from the last read; none before one landed. */
export function moduleDefaultPreset(moduleId: string): ModuleDefaultPreset | undefined {
  return defaults.get(moduleId);
}

/**
 * The official presets for one place: every preset of that level and, for a module, of that
 * module, or for a body, of that body, under the library it comes from. Libraries with none are
 * left out.
 */
export async function officialPresets(filter: { kind: PresetKind; moduleId?: string; bodyKind?: BodyKey }): Promise<OfficialPresetGroup[]> {
  const { libraries: listed } = await loadPresetIndex();
  return listed
    .filter((library) => library.owner === PLATFORM_OWNER)
    .map((library) => ({
      library: { id: library.id, name: library.name, version: library.version },
      presets: library.presets.filter((preset) => preset.kind === filter.kind
        && (filter.kind !== 'module' || preset.moduleId === filter.moduleId)
        && (filter.kind !== 'body' || preset.bodyKind === filter.bodyKind)),
    }))
    .filter((group) => group.presets.length > 0);
}

/** A listed preset's document, read the way a saved or imported one is. */
export async function officialPreset(library: OfficialPresetGroup['library'], presetId: string): Promise<PlantasiaPreset> {
  const read = await loadPresetLibrary(library.id, library.version);
  const entry = read.presets.find((preset) => preset.id === presetId);
  // Published again without it since the list was read.
  if (!entry) throw new PresetError(`This preset is no longer in ${read.name}. Close this list and open it again.`);
  return parsePreset(entry.document);
}
