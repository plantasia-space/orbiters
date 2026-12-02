import { MODULE_MANIFEST } from './manifest';
import { SPECTRUM_FREQS, filtersScreen, formatPosition, positionSide } from './screen';
import GENERATED from '../../../engines/faust/generated/filters.meta.js';

export { MODULE_MANIFEST as FILTERS_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const filtersModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  // Its picture: the Plant.
  picture: true,
  screen: filtersScreen,
  // The output spectrum, running up the stem while audio runs.
  spectrumFrequencies: SPECTRUM_FREQS,
  // Position reads as the cutoff, with the side on its caption line.
  formats: Object.freeze({ position: formatPosition }),
  sides: Object.freeze({ position: positionSide }),
});

export default filtersModule;
