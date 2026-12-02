import { MODULE_MANIFEST } from './manifest';
import { GAIN_REDUCTION, oneCompressorScreen } from './screen';
import { LEVEL, zoneWord } from '../../scene';
import GENERATED from '../../../../engines/faust/generated/oneCompressor.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneCompressorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneCompressorScreen,
  sides: Object.freeze({ amount: zoneWord('Glue', 'Dense') }),
  // The reduction it applies and the input's level, for the Press.
  readings: Object.freeze([GAIN_REDUCTION, LEVEL]),
});

export default oneCompressorModule;
