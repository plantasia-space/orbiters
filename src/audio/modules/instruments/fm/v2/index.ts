import { MODULE_MANIFEST, OPERATORS, ratioName } from './manifest';
import { fmScreen } from './screen';
import { migrate } from './migrate';
import GENERATED from '../../../engines/faust/generated/fm.meta.js';

export { MODULE_MANIFEST as FM_MANIFEST } from './manifest';

/** A time: ms, then seconds from one second on. */
const time = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const TIMES = ['attack', 'decay', 'release', 'tAttack', 'tDecay', 'tRelease', 'glide'];
const RATIO_KEYS = OPERATORS.map((op) => `${op}Ratio`);

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const fmModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  migrate,
  screen: fmScreen,
  picture: true,
  formats: Object.freeze({
    ...Object.fromEntries(TIMES.map((key) => [key, time])),
    // A ratio reads as a multiple of the key: ×½, ×1 … ×16.
    ...Object.fromEntries(RATIO_KEYS.map((key) => [key, ratioName])),
  }),
});

export default fmModule;
