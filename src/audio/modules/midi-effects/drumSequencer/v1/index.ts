import { MODULE_MANIFEST } from './manifest';
import { ROLL_RATES } from './drums';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). Its editor is the design library's drum sequencer. */
export const drumSequencerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  formats: Object.freeze({
    rollRate: (value: number) => ROLL_RATES[Math.max(0, Math.min(ROLL_RATES.length - 1, Math.round(value)))].id,
  }),
});

export default drumSequencerModule;
