import { MODULE_MANIFEST } from './manifest';
import { GAIN_REDUCTION, LEVELS, METER_MAX, compressorScreen, hpText, msText, ratioText } from './screen';
import GENERATED from '../../../engines/faust/generated/compressor.meta.js';

export { MODULE_MANIFEST as COMPRESSOR_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const compressorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  // Its picture: the Ring.
  picture: true,
  screen: compressorScreen,
  formats: Object.freeze({
    ratio: ratioText,
    attack: msText,
    release: msText,
    sidechainHp: hpText,
  }),
  // The reduction applied now, and the levels the detector and the input are at: the ring's last
  // seconds and the arc round it.
  readings: Object.freeze([GAIN_REDUCTION, LEVELS]),
  // With no screen (the smallest drawer), the reduction in the Detector's title row.
  groupReadings: Object.freeze({
    detector: (readings: Readonly<Record<string, number>>) => {
      const reduction = readings[GAIN_REDUCTION];
      return typeof reduction === 'number'
        ? { value: Math.min(METER_MAX, Math.max(0, reduction)), max: METER_MAX, text: `${Math.max(0, reduction).toFixed(1)} dB`, label: 'Gain reduction' }
        : null;
    },
  }),
});

export default compressorModule;
