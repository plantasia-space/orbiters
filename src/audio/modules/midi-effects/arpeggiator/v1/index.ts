import { MODULE_MANIFEST } from './manifest';
import { REPEATS_INFINITE } from './arp';
import { clockRateFormat } from '../../../../notes/clock';
import { vineScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/arpeggiator.meta.js';

export { MODULE_MANIFEST as ARPEGGIATOR_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const arpeggiatorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: vineScreen,
  picture: true,
  formats: Object.freeze({
    // Clocked, Rate reads what it follows (`III · Kick+Open`, two lanes at most; on hits, its note value too).
    rate: clockRateFormat,
    repeats: (value: number) => (Math.round(value) >= REPEATS_INFINITE ? '∞' : `${Math.round(value)} ×`),
  }),
  // Over 100 % a note overlaps the next one.
  captions: Object.freeze({
    gate: (values: Readonly<Record<string, unknown>>) => (Number(values.gate) > 100 ? 'Legato' : 'Gate'),
  }),
});

export default arpeggiatorModule;
