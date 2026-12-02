import { MODULE_MANIFEST } from './manifest';
import { CUTOFF_NOW, degText, msText, multimodeFilterScreen, octText } from './screen';
import GENERATED from '../../../engines/faust/generated/multimodeFilter.meta.js';

export { MODULE_MANIFEST as MULTIMODE_FILTER_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const multimodeFilterModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  // Its picture: the Trail.
  picture: true,
  screen: multimodeFilterScreen,
  formats: Object.freeze({
    lfoPhase: degText,
    envAmount: octText,
    envAttack: msText,
    envRelease: msText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the panel's context carries them.
  readsTempo: true,
  // Where the cutoff is now, per channel: the Trail's line while a voice plays.
  readings: Object.freeze([CUTOFF_NOW]),
});

export default multimodeFilterModule;
