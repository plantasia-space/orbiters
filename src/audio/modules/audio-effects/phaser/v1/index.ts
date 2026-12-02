import { MODULE_MANIFEST } from './manifest';
import { notchesText, phaserScreen } from './screen';
import { LFO, degreesText, hzText, lowCutText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/phaser.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const phaserModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: phaserScreen,
  // Its picture: Moon phases.
  picture: true,
  formats: Object.freeze({
    phase: degreesText,
    notches: notchesText,
    centre: hzText,
    lowCut: lowCutText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the panel's context carries them.
  readsTempo: true,
  // The sweep's phase: the moons wax and wane with the unit's own sweep, on the beat on the tempo.
  readings: Object.freeze([LFO]),
});

export default phaserModule;
