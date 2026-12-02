import { MODULE_MANIFEST } from './manifest';
import { DEAD_ZONE, oneSaturatorScreen } from '../v1/screen';
import { LEVEL, zoneWord } from '../../scene';
import GENERATED from '../../../../engines/faust/generated/oneSaturatorV2.meta.js';

import { migrate } from './migrate';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneSaturatorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  migrate,
  dsp: GENERATED,
  screen: oneSaturatorScreen,
  sides: Object.freeze({ amount: zoneWord('Warmth', 'Crunch', 'Tube', DEAD_ZONE * 100) }),
  // The input's level, for the Bloom.
  readings: Object.freeze([LEVEL]),
});

export default oneSaturatorModule;
