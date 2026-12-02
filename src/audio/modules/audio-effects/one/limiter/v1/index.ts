import { MODULE_MANIFEST } from './manifest';
import { oneLimiterScreen } from './screen';
import { LEVELS, REDUCTION } from '../../../limiter/v1/screen';
import { latencyMs } from '../../../limiter/v1/index';
import { zoneWord } from '../../scene';
import GENERATED from '../../../../engines/faust/generated/oneLimiter.meta.js';
import type { PanelContext } from '../../../../schema';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const oneLimiterModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  picture: true,
  screen: oneLimiterScreen,
  sides: Object.freeze({ amount: zoneWord('Loud', 'Loud', 'Dense') }),
  // The gain applied now and the output's level: the gauge, the valve and the ladder.
  readings: Object.freeze([REDUCTION, LEVELS]),
  // Always the look-ahead (sample peak: no detector delay), Amount 0 included: one path, no switch.
  latency: (_values: Record<string, number | string>, _body: string, context: PanelContext) =>
    latencyMs(context?.sampleRate && Number.isFinite(context.sampleRate) ? context.sampleRate : 48000, 0),
});

export default oneLimiterModule;
