import { MODULE_MANIFEST } from './manifest';
import { LEVELS, METER_MAX, REDUCTION, ceilingText, limiterScreen, msText, reductionDb } from './screen';
import GENERATED from '../../../engines/faust/generated/limiter.meta.js';
import type { PanelContext } from '../../../schema';

/** The look-ahead, s: 1.5 ms, a whole even number of samples at the rate. */
const LOOKAHEAD_S = 0.0015;
/** The true-peak detector's own delay, samples. */
const DETECTOR_DELAY = 6;

/**
 * How late it plays, ms: D = (H − 1) + the detector's delay (6 samples with true peak, 0 without), H
 * the look-ahead in samples (even), at every setting. 1.6 ms at 48 kHz with true peak.
 */
export function latencyMs(sampleRate: number, detectorDelay = DETECTOR_DELAY): number {
  // As the .dsp counts it: FAUST's ma.SR stops at 192 kHz, H is rint'ed (halves to even, as wasm's
  // f32.nearest), 2 … 512.
  const sr = Math.min(sampleRate, 192000);
  const half = sr * LOOKAHEAD_S / 2;
  const even = Math.abs(half % 1) === 0.5 ? 2 * Math.round(half / 2) : Math.round(half);
  const h = Math.min(512, Math.max(2, 2 * even));
  return ((h - 1 + detectorDelay) / sampleRate) * 1000;
}

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const limiterModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  // Its picture: the output over time.
  picture: true,
  screen: limiterScreen,
  formats: Object.freeze({
    ceiling: ceilingText,
    release: msText,
  }),
  // The gain applied now and the output's level: the gauges, the valve and the ladder.
  readings: Object.freeze([REDUCTION, LEVELS]),
  // With no screen (the smallest drawer), the reduction in the Limiter's title row.
  groupReadings: Object.freeze({
    limiter: (readings: Readonly<Record<string, number>>) => {
      const g = readings[REDUCTION];
      if (typeof g !== 'number') return null;
      const reduction = reductionDb(g);
      return { value: Math.min(METER_MAX, reduction), max: METER_MAX, text: `${reduction.toFixed(1)} dB`, label: 'Gain reduction' };
    },
  }),
  latency: (_values: Record<string, number | string>, _body: string, context: PanelContext) => latencyMs(context?.sampleRate && Number.isFinite(context.sampleRate) ? context.sampleRate : 48000),
});

export default limiterModule;
