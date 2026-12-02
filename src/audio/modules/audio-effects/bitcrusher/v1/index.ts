import { MODULE_MANIFEST } from './manifest';
import { bitcrusherScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/bitcrusher.meta.js';

export { MODULE_MANIFEST as BITCRUSHER_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const bitcrusherModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: bitcrusherScreen,
});

export default bitcrusherModule;
