import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/faustTestGain.meta.js';

export { MODULE_MANIFEST as FAUST_TEST_GAIN_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const faustTestGainModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
});

export default faustTestGainModule;
