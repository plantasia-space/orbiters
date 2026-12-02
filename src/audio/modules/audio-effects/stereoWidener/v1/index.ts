import { MODULE_MANIFEST } from './manifest';
import { IMAGE, IMAGE_IN, bassText, stereoWidenerScreen } from './screen';
import { CLOCK, percentText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/stereoWidener.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const stereoWidenerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: stereoWidenerScreen,
  // Its picture: Dandelion.
  picture: true,
  formats: Object.freeze({
    width: percentText,
    spread: percentText,
    bassMono: bassText,
  }),
  // The input's image (the source's width), the output's (its correlation), the unit's clock (the waves).
  readings: Object.freeze([IMAGE_IN, IMAGE, CLOCK]),
});

export default stereoWidenerModule;
