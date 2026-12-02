import { MODULE_MANIFEST } from './manifest';
import { flangeWord, oneFlangerScreen } from './screen';
import { LEVEL } from '../../scene';
import { LFO } from '../../../flanger/v1/screen';
import GENERATED from '../../../../engines/faust/generated/oneFlanger.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneFlangerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: oneFlangerScreen,
  sides: Object.freeze({ amount: flangeWord }),
  // The wet's level as it leaves (the tendrils' tips, the ladder) and the sweep's phase (the bell's pulse).
  readings: Object.freeze([LEVEL, LFO]),
});

export default oneFlangerModule;
