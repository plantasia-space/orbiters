import { MODULE_MANIFEST } from './manifest';
import { orbitScreen } from './screen';
import { clockRateFormat } from '../../../../notes/clock';
import GENERATED from '../../../engines/faust/generated/stepSequencer.meta.js';

export { MODULE_MANIFEST as STEP_SEQUENCER_MANIFEST } from './manifest';

/** A lane's length reads Loop while it follows the loop. */
const laneSteps = (value: number) => (Math.round(value) > 0 ? `${Math.round(value)} steps` : 'Loop');

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const stepSequencerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: orbitScreen,
  picture: true,
  // The knobs spread beside the Orbit.
  spread: true,
  formats: Object.freeze({
    // Clocked, Rate reads what it steps on (`III · Kick+Open`, two lanes at most), on the screen's corner too.
    rate: clockRateFormat,
    octLength: laneSteps,
    lenLength: laneSteps,
    velLength: laneSteps,
    chanceLength: laneSteps,
  }),
});

export default stepSequencerModule;
