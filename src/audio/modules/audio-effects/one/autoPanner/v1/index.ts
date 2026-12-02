import { MODULE_MANIFEST } from './manifest';
import { oneAutoPannerScreen, sideWord, signedPercent } from './screen';
import { LFO } from '../../../../screenKit';
import { LEVEL } from '../../scene';
import GENERATED from '../../../../engines/faust/generated/oneAutoPanner.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneAutoPannerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneAutoPannerScreen,
  formats: Object.freeze({ amount: signedPercent }),
  sides: Object.freeze({ amount: sideWord }),
  // The Chop's beat length in the readout follows the tempo.
  readsTempo: true,
  // The heard phasor's phase (the pendulum), and the input's level (the ladder).
  readings: Object.freeze([LFO, LEVEL]),
});

export default oneAutoPannerModule;
