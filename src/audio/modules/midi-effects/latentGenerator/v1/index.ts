import { MODULE_MANIFEST } from './manifest';
import { loopScreen } from './screen';
import { DEFAULT_DRUMS_MODEL, DEFAULT_MODEL, lengthName } from './loop';
import type { LatentReading } from '../../../schema';
import { clockRateFormat } from '../../../../notes/clock';

export { MODULE_MANIFEST as LATENT_GENERATOR_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const latentGeneratorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  screen: loopScreen,
  picture: true,
  formats: Object.freeze({
    // Never longer than the model makes: "2 bars" at most for a 2-bar model, "4 bars" for a voices model.
    length: (value: number, _values?: unknown, context?: { latent?: LatentReading }) => lengthName(value, context?.latent?.steps),
    // Clocked, Rate reads what it follows (`III · Kick+Open`, two lanes at most; on hits, its note value too).
    rate: clockRateFormat,
  }),
  // The model is written into the rack from the start, so a release pins it: percussion in front of a
  // drum kit, else a melody.
  startValues: ({ kit }: { kit: boolean }) => (kit ? { kind: 'drums', model: DEFAULT_DRUMS_MODEL } : { kind: 'melody', model: DEFAULT_MODEL }),
});

export default latentGeneratorModule;
