import { MODULE_MANIFEST } from './manifest';
import { LFO, flangerScreen, msText } from './screen';
import { degreesText, lowCutText } from '../../../screenKit';
import GENERATED from '../../../engines/faust/generated/flanger.meta.js';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const flangerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: flangerScreen,
  // Its picture: The Ring station.
  picture: true,
  formats: Object.freeze({
    phase: degreesText,
    time: msText,
    lowCut: lowCutText,
  }),
  // An LFO on the tempo reads the tempo and the meter: the hub's speed (and the screens' ceiling) follows them.
  readsTempo: true,
  // The sweep's phase: the hub turns with the unit's own sweep, on the beat on the tempo.
  readings: Object.freeze([LFO]),
  // Through-zero plays the dry 5 ms (and two samples) late, the copy swept through it; Classic keeps
  // the dry on time.
  latency: (values: Record<string, number | string>) => (values.mode === 'throughZero' ? 5 : 0),
});

export default flangerModule;
