import { MODULE_MANIFEST } from './manifest';
import { sheafScreen } from './screen';
import { migrate } from './migrate';
import GENERATED from '../../../engines/faust/generated/subtractive.meta.js';
import { timeText } from '../../synthEnvelope';

export { MODULE_MANIFEST as SUBTRACTIVE_MANIFEST } from './manifest';

const TIMES = ['attack', 'decay', 'release', 'fAttack', 'fDecay', 'fRelease', 'glide'];

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const subtractiveModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  migrate,
  screen: sheafScreen,
  picture: true,
  formats: Object.freeze({
    ...Object.fromEntries(TIMES.map((key) => [key, timeText])),
  }),
});

export default subtractiveModule;
