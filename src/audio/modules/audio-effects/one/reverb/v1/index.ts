import { MODULE_MANIFEST } from './manifest';
import { oneReverbScreen, roomWord } from './screen';
import { LEVEL } from '../../scene';
import { CLOCK } from '../../../../screenKit';
import GENERATED from '../../../../engines/faust/generated/oneReverb.meta.js';

export { MODULE_MANIFEST as ONE_REVERB_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneReverbModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneReverbScreen,
  sides: Object.freeze({ amount: roomWord }),
  // The wet's level as it leaves (the rim lights, the ladder) and the unit's own time (the echoes).
  readings: Object.freeze([LEVEL, CLOCK]),
});

export default oneReverbModule;
