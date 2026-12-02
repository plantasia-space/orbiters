import { MODULE_MANIFEST } from './manifest';
import { sidScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/sid.meta.js';
import { timeText } from '../../synthEnvelope';

export { MODULE_MANIFEST as SID_MANIFEST } from './manifest';

const TIMES = ['attack', 'decay', 'release', 'fAttack', 'fDecay', 'dropTime', 'lfoDelay', 'glide'];

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const sidModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: sidScreen,
  picture: true,
  formats: Object.freeze({
    ...Object.fromEntries(TIMES.map((key) => [key, timeText])),
  }),
});

export default sidModule;
