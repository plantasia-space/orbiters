import { MODULE_MANIFEST } from './manifest';
import { onePhaserScreen, phaseWord } from './screen';
import { LEVEL } from '../../scene';
import { LFO } from '../../../../screenKit';
import GENERATED from '../../../../engines/faust/generated/onePhaser.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const onePhaserModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: onePhaserScreen,
  sides: Object.freeze({ amount: phaseWord }),
  // The wet's level as it leaves (the ladder) and the sweep's phase (the lunation).
  readings: Object.freeze([LEVEL, LFO]),
});

export default onePhaserModule;
