import { MODULE_MANIFEST } from './manifest';
import { oneSaturatorScreen } from './screen';
import { LEVEL, zoneWord } from '../../scene';
import GENERATED from '../../../../engines/faust/generated/oneSaturator.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneSaturatorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneSaturatorScreen,
  sides: Object.freeze({ amount: zoneWord('Warmth', 'Crunch') }),
  // The input's level, for the Bloom.
  readings: Object.freeze([LEVEL]),
});

export default oneSaturatorModule;
