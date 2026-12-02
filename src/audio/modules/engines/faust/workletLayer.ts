/**
 * Our own layer inside the shared Faust worklet runtime: the one entry `scripts/faust-build.mjs`
 * bundles, and the one call every processor is registered through.
 *
 * Each wrapper hands its processor back untouched when the DSP has none of its controls, so a
 * module pays only for what it uses.
 */
import { withFront, type FrontDependencies } from './frontProcessor';
import { withMusicalTime } from './musicalTimeProcessor';
import { withNoteVoices } from './noteVoicesProcessor';
import { withSamples } from './samplesProcessor';

export { powf } from './powHelper';

export function wrapProcessor<P extends Parameters<typeof withMusicalTime>[0]>(
  Processor: P,
  dspMeta: Parameters<typeof withMusicalTime>[1],
  dependencies?: FrontDependencies,
): P {
  // The front first: the layers above reach into a DSP themselves, and find both built.
  const withBoth = withFront(Processor, dspMeta as Parameters<typeof withFront>[1], dependencies);
  return withSamples(withNoteVoices(withMusicalTime(withBoth, dspMeta), dspMeta), dspMeta);
}
