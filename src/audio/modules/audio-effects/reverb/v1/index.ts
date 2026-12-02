import { MODULE_MANIFEST } from './manifest';
import { bassText, msText, reverbScreen, secondsText } from './screen';
import { CLOCK, highCutText, hzText, lowCutText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/reverb.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const reverbModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: reverbScreen,
  // Its picture: The Cube.
  picture: true,
  formats: Object.freeze({
    decay: secondsText,
    preDelay: msText,
    bass: bassText,
    damping: hzText,
    lowCut: lowCutText,
    highCut: highCutText,
  }),
  // The unit's own time: the picture moves while the voice plays.
  readings: Object.freeze([CLOCK]),
});

export default reverbModule;
