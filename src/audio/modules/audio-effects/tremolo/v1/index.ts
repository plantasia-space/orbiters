import { MODULE_MANIFEST } from './manifest';
import { degText, tremoloScreen } from './screen';
import { LFO } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/tremolo.meta.js';

const percent = (v: number): string => `${Math.round(v)} %`;

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const tremoloModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: tremoloScreen,
  // Its picture: Conversation.
  picture: true,
  formats: Object.freeze({
    depth: percent,
    spread: degText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the panel's context carries them.
  readsTempo: true,
  // The unit's phase: where the pulse is now (the heads, the bands).
  readings: Object.freeze([LFO]),
});

export default tremoloModule;
