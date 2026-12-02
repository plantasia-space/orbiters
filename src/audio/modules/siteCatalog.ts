/**
 * The module catalog reduced to what an Orbiter's card needs to draw how it is built: per module id,
 * its kind, what an instrument plays, and the caption of each parameter an axis can drive, by key.
 * The card names an axis the author left unnamed from these captions, as the Studio does
 * (`autoAxisName`). The visual modules and the Star's Main mix are in it too: an axis drives those as
 * it drives a sound module. The rest of a module's parameters stay out.
 *
 * One builder for both readers: the card details here, and `scripts/site-modules.ts`, which writes the
 * same catalog into the site, whose cards are the same card.
 */
import type { OrbiterModuleCatalog, OrbiterModuleEntry } from 'plantasia.space-design/react';
import { MODULE_CATALOG } from './catalog';
import { isMappable, listParams, type ModuleManifest } from './schema';
import { STAR_MIXER_DEFINITION } from './starMixer';
import { SCENE_CATALOG } from '../../visual/scene/catalog';

/** Plain order, the same on every machine (a locale's own order would reorder the file). */
const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);

function siteModule(manifest: ModuleManifest): OrbiterModuleEntry {
  const driven = listParams(manifest).filter(({ param }) => isMappable(param));
  const params = Object.fromEntries(driven.map(({ param }) => [param.key, param.caption] as const).sort(byKey));
  return {
    kind: manifest.kind as OrbiterModuleEntry['kind'],
    ...('plays' in manifest && manifest.plays ? { plays: manifest.plays as OrbiterModuleEntry['plays'] } : {}),
    params,
  };
}

let built: OrbiterModuleCatalog | null = null;

/** The catalog, built once, in id order. */
export function siteModuleCatalog(): OrbiterModuleCatalog {
  if (built) return built;
  const manifests: ModuleManifest[] = [
    ...MODULE_CATALOG.list({ includeDeprecated: true }).map((definition) => definition.manifest),
    // A scene module's manifest is read as a sound module's (as the mapping targets read it).
    ...SCENE_CATALOG.list().map((definition) => definition.manifest as unknown as ModuleManifest),
    STAR_MIXER_DEFINITION.manifest,
  ];
  const entries = manifests.map((manifest) => [manifest.id, siteModule(manifest)] as const).sort(byKey);
  const modules = Object.fromEntries(entries);
  if (Object.keys(modules).length !== entries.length) throw new Error('two modules share an id');
  built = modules;
  return modules;
}
