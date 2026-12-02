import { MODULE_MANIFEST } from './manifest';
import { FREQS, parametricEqScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/parametricEq.meta.js';

export { MODULE_MANIFEST as PARAMETRIC_EQ_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const parametricEqModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: parametricEqScreen,
  // The output spectrum behind the curve, on the curve's own grid.
  spectrumFrequencies: FREQS,
});

export default parametricEqModule;
