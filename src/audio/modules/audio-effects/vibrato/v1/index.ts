import { MODULE_MANIFEST } from './manifest';
import { centsText, vibState, vibratoScreen } from './screen';
import { LFO, percentText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/vibrato.meta.js';
import type { PanelContext } from '../../../schema';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const vibratoModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: vibratoScreen,
  // Its picture: Sliding runner bean.
  picture: true,
  formats: Object.freeze({
    depth: centsText,
    spread: percentText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the panel's context carries them.
  readsTempo: true,
  // The unit's phase, so a still picture sits where the sound is.
  readings: Object.freeze([LFO]),
  // Its read sits behind the line by the guard plus the swing; at Dry/wet 0 it plays the dry.
  latency: (values: Record<string, number | string>, _body: string, context: PanelContext) =>
    (Number(values.mix) > 0 ? vibState(values, context).lat * 1000 : 0),
});

export default vibratoModule;
