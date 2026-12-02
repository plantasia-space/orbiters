import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/sampler.meta.js';
import type { ParamValues } from '../../../schema';
import type { Keymap } from '../../../../notes/keyNames';
import { knownInstrument } from '../../../../samples/sampleLibrary';
import { DEFAULT_INSTRUMENT } from './manifest';
import { rhizomeScreen } from './screen';
import { migrate } from './migrate';
import { timeText } from '../../synthEnvelope';

export { MODULE_MANIFEST as SAMPLER_MANIFEST, DEFAULT_INSTRUMENT } from './manifest';

const TIMES = ['attack', 'decay', 'release', 'glide'];

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const samplerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  migrate,
  screen: rhizomeScreen,
  formats: Object.freeze({
    ...Object.fromEntries(TIMES.map((key) => [key, timeText])),
  }),
  // A kit's keys are its sounds, by name. A pitched instrument sounds on every key (the keys past its
  // zones play the nearest, repitched): every key reads as its pitch, as before its library is in hand.
  keymap: (_values: ParamValues, _context: unknown, assets: Readonly<Record<string, string>>): Keymap => {
    const keymap = knownInstrument(assets.instrument ?? DEFAULT_INSTRUMENT)?.keymap;
    return keymap?.kind === 'kit' ? keymap : { kind: 'pitched' };
  },
});

export default samplerModule;
