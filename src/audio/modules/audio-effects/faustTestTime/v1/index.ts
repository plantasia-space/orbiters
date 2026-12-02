import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/faustTestTime.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const faustTestTimeModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
});

export default faustTestTimeModule;
