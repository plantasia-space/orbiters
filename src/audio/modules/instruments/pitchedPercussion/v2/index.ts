import { MODULE_MANIFEST } from './manifest';
import { struckScreen } from './screen';
import { migrate } from './migrate';
import GENERATED from '../../../engines/faust/generated/pitchedPercussion.meta.js';
import { timeText } from '../../synthEnvelope';

export { MODULE_MANIFEST as PITCHED_PERCUSSION_MANIFEST } from './manifest';

const TIMES = ['fmSweep', 'attack', 'decay', 'release', 'glide'];

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const pitchedPercussionModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  migrate,
  screen: struckScreen,
  // Its picture: Struck.
  picture: true,
  formats: Object.freeze<Record<string, (value: number) => string>>({
    ...Object.fromEntries(TIMES.map((key) => [key, timeText])),
    // "3.50 : 1".
    fmRatio: (value: number) => `${value.toFixed(2)} : 1`,
    fmIndex: (value: number) => value.toFixed(2),
  }),
});

export default pitchedPercussionModule;
