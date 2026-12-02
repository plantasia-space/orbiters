import { MODULE_MANIFEST } from './manifest';
import { autoPannerScreen } from './screen';
import { LFO, lowCutText, percentText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/autoPanner.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const autoPannerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: autoPannerScreen,
  // Its picture: Flight.
  picture: true,
  formats: Object.freeze({
    amount: percentText,
    lowCut: lowCutText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the panel's context carries them.
  readsTempo: true,
  // The unit's phase: where the sound is now (the dot, the trace).
  readings: Object.freeze([LFO]),
});

export default autoPannerModule;
