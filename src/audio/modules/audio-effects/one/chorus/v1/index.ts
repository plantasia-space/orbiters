import { MODULE_MANIFEST } from './manifest';
import { oneChorusScreen, sideWord, signedPercent } from './screen';
import { LEVEL } from '../../scene';
import { CLOCK } from '../../../../screenKit';
import GENERATED from '../../../../engines/faust/generated/oneChorus.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneChorusModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneChorusScreen,
  formats: Object.freeze({ amount: signedPercent }),
  sides: Object.freeze({ amount: sideWord }),
  // The wet's level as it leaves (the ladder) and the unit's own time (the solids' turn).
  readings: Object.freeze([LEVEL, CLOCK]),
});

export default oneChorusModule;
