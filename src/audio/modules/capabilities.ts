// A parameter in words for the assistant (MODULE_DESIGN_STANDARD.md §12). A module needs no capability code:
// every parameter is set through the Studio's `rack.setModuleParam`, and the assistant reads what a
// parameter takes from this one line (`modules.describe`), so a module is controllable the moment
// it ships.

import { enumOptions, type ModuleManifest, type ModuleParam } from './schema';

/** The one line the assistant reads to decide whether, and how, to call it. */
export function describeParam(manifest: ModuleManifest, param: ModuleParam): string {
  const moduleName = manifest.label ? `${manifest.type} (${manifest.label})` : manifest.type;
  const unit = param.unit ? ` ${param.unit}` : '';
  const range = param.type === 'enum'
    ? `one of ${enumOptions(manifest, param.key).map((option) => option.value).join(', ')}`
    : param.type === 'text'
      ? `a text of up to ${param.maxLength} characters (empty reads as the default)`
      : `${param.min}–${param.max}${unit}`;
  const cost = param.reactivity !== 'live'
    ? 'Structural: rebuilds the voice; no axis can drive it.'
    : param.pattern
      ? 'Pattern: changes what plays at once; no axis can drive it.'
      : param.mappable === false
        ? 'Live: changes the running sound; no axis drives it.'
        : 'Live: changes the running sound; an axis can drive it.';
  const extra = param.description ? ` ${param.description}` : '';
  return `Set ${param.caption} on a ${moduleName} slot: ${range}, default ${param.default}. ${cost}${extra}`;
}
