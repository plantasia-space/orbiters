import { MODULE_MANIFEST } from './manifest';
import { intervalName, pitchShifterScreen, spreadText } from './screen';
import { CLOCK } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/pitchShifter.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const pitchShifterModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: pitchShifterScreen,
  // Its picture: Root & bloom.
  picture: true,
  formats: Object.freeze({ spread: spreadText }),
  // The hero names its interval beside the number: "5th up", "octave down".
  sides: Object.freeze({ pitch: intervalName }),
  // The unit's own time: the seed and the copy pulse and sway while the voice plays.
  readings: Object.freeze([CLOCK]),
  // Its two heads read 3 + p·W samples back, faded by Hann windows half a cycle apart: on average
  // half a Window late. Unshifted it hands the input through as it is; at Dry/wet 0 it plays the
  // dry, on a Moon too.
  latency: (values: Record<string, number | string>) => {
    const shifted = Number(values.pitch) !== 0 || Number(values.fine) !== 0 || Number(values.spread) !== 0;
    return shifted && Number(values.mix) > 0 ? Number(values.window) / 2 : 0;
  },
});

export default pitchShifterModule;
