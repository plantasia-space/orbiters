/**
 * The harness's three groups and where each module's files live, so a card can open its screen or
 * manifest in the editor. Pure data over the catalog; nothing here loads a screen.
 */
import { MODULE_CATALOG } from '../../audio/modules/catalog';
import type { ModuleDefinition, ModuleKind } from '../../audio/modules/schema';

export type GroupId = 'audio' | 'midi' | 'instruments';
export const GROUPS: readonly { id: GroupId; title: string }[] = [
  { id: 'audio', title: 'Audio effects' },
  { id: 'midi', title: 'MIDI effects' },
  { id: 'instruments', title: 'Instruments' },
];

/** Generators (sequencers, arpeggiator) sit with the MIDI effects, as their folders do. */
const GROUP_OF: Record<ModuleKind, GroupId> = { effect: 'audio', midi: 'midi', generator: 'midi', instrument: 'instruments' };

export interface HarnessModule {
  id: string;
  /** The embed query's id (`ps.delay` → `delay`). */
  short: string;
  group: GroupId;
  name: string;
  definition: ModuleDefinition;
  /** Repo-relative files, for the editor: the version folder's screen and manifest. */
  files: { screen: string | null; manifest: string | null };
}

const MANIFESTS = import.meta.glob<{ id: string; version: string }>('/src/audio/modules/**/manifest.ts', { eager: true, import: 'MODULE_MANIFEST' });
const SCREENS = new Set(Object.keys(import.meta.glob(['/src/audio/modules/**/screen.ts', '/src/audio/modules/**/screen.tsx'])));

function filesOf(definition: ModuleDefinition): HarnessModule['files'] {
  const found = Object.entries(MANIFESTS).find(([, manifest]) => manifest?.id === definition.manifest.id && manifest.version === definition.manifest.version);
  if (!found) return { screen: null, manifest: null };
  const folder = found[0].slice(0, found[0].lastIndexOf('/'));
  const screen = [`${folder}/screen.ts`, `${folder}/screen.tsx`].find((file) => SCREENS.has(file));
  return { screen: screen ? screen.slice(1) : null, manifest: found[0].slice(1) };
}

export const HARNESS_MODULES: readonly HarnessModule[] = MODULE_CATALOG.list({ includeDeprecated: true })
  .map((definition) => {
    const { id, type, label } = definition.manifest;
    return {
      id,
      short: id.replace(/^ps\./, ''),
      group: GROUP_OF[definition.kind] ?? 'audio',
      name: label ? `${type} · ${label}` : type,
      definition,
      files: filesOf(definition),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
