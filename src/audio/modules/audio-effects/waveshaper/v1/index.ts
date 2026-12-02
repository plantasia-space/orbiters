import { MODULE_MANIFEST } from './manifest';
import { evenOddText, waveshaperScreen } from './screen';
import { CLOCK } from '../../../screenKit';
import { LEVEL } from '../../one/scene';
import GENERATED from '../../../engines/faust/generated/waveshaper.meta.js';

const percent = (v: number): string => `${Math.round(v)} %`;

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const waveshaperModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: waveshaperScreen,
  // Its picture: Flytrap.
  picture: true,
  formats: Object.freeze({ amount: percent, height: percent, evenOdd: evenOddText }),
  // The input's level (the traps breathe with it) and the unit's clock (the flies run on it).
  readings: Object.freeze([LEVEL, CLOCK]),
});

export default waveshaperModule;
