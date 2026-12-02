import { MODULE_MANIFEST } from './manifest';
import { IMAGE, LEVEL, balTxt, dbInt, dbTxt, fTxt, pct, utilityScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/utility.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const utilityModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: utilityScreen,
  // Its picture: The signal flow.
  picture: true,
  // The groups grow with the drawer: their small knobs drawn medium from the Medium drawer up.
  grow: true,
  formats: Object.freeze({
    width: pct,
    midLevel: dbInt,
    sideLevel: dbInt,
    bassMono: fTxt,
    gain: dbTxt,
    balance: balTxt,
  }),
  // The output's mid and side (the correlation), and its left and right (the Out meters).
  readings: Object.freeze([IMAGE, LEVEL]),
});

export default utilityModule;
