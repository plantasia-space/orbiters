import { MODULE_MANIFEST } from './manifest';
import { feedbackText, frequencyShifterScreen, msText, rateText, shiftSide, shiftText, spreadText } from './screen';
import { CLOCK, lowCutText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/frequencyShifter.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const frequencyShifterModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: frequencyShifterScreen,
  // Its picture: The Phasor.
  picture: true,
  // A synced Spiral's time follows the tempo: the helix's turns open with it.
  readsTempo: true,
  formats: Object.freeze({
    shift: shiftText,
    spread: spreadText,
    lowCut: lowCutText,
    rate: rateText,
    timeMs: msText,
    feedback: feedbackText,
  }),
  // Up / Down beside Shift's caption.
  sides: Object.freeze({ shift: shiftSide }),
  // The unit's own time: the inner solid's turn.
  readings: Object.freeze([CLOCK]),
});

export default frequencyShifterModule;
