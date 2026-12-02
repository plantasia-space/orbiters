import { MODULE_MANIFEST } from './manifest';
import { chorusScreen } from './screen';
import { CLOCK, lowCutText, percentText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/chorus.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const chorusModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: chorusScreen,
  // Its picture: Unison.
  picture: true,
  formats: Object.freeze({
    depth: percentText,
    feedback: percentText,
    width: percentText,
    lowCut: lowCutText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the panel's context carries them.
  readsTempo: true,
  // The unit's own time: the wave flows while the voice plays.
  readings: Object.freeze([CLOCK]),
});

export default chorusModule;
