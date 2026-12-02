import { MODULE_MANIFEST } from './manifest';
import { WET_L, WET_R, delayScreen, msText, rateText } from './screen';
import { CLOCK, highCutText, lowCutText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/delay.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const delayModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: delayScreen,
  // Its picture: The Relay.
  picture: true,
  formats: Object.freeze({
    rate: rateText,
    timeMs: msText,
    lowCut: lowCutText,
    highCut: highCutText,
  }),
  // Each line's level as it leaves (the lit repeats) and the
  // unit's own time (the star's turn).
  readings: Object.freeze([WET_L, WET_R, CLOCK]),
});

export default delayModule;
