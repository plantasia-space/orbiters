import { MODULE_MANIFEST } from './manifest';
import { echoWord, oneEchoScreen } from './screen';
import { WET_L, WET_R } from '../../../delay/v1/screen';
import { CLOCK } from '../../../../screenKit';
import GENERATED from '../../../../engines/faust/generated/oneEcho.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneEchoModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneEchoScreen,
  sides: Object.freeze({ amount: echoWord }),
  // Each side's echoes as they leave (the ladder, the lit
  // diamonds) and the unit's own time (the craft's turn).
  readings: Object.freeze([WET_L, WET_R, CLOCK]),
});

export default oneEchoModule;
