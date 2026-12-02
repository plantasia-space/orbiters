/**
 * The One Limiter's screen: a simpler machine than the Limiter's, a pancake compressor (one gauge for
 * the output, the valve's air while it limits), drawn by the Limiter's scene, with the One rail: Amount
 * the number, no meter.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { limiterScene, liveReading, motionOf, restReading, type Settings } from '../../../limiter/v1/screen';
import { BYPASSED } from '../../scene';
import * as PANCAKE from './pancakeFigure';

/** What Amount sets inside (the .dsp's curves): the drive, the ceiling, the release. */
export function settingsOf(amount: number): Settings {
  const a = Math.min(1, Math.abs(amount) / 100);
  // The ceiling comes down from +23 dB over the first 10 %: the gauge's mark parks at its right stop.
  return { gain: 12 * a, ceiling: -1 + 24 * (1 - Math.min(1, a / 0.1)), release: amount < 0 ? 400 : 40, auto: true };
}

export function oneLimiterScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, playing = false, readings = null, owner } = options;
  const amount = Number(values.amount) || 0;
  const s = settingsOf(amount);
  const live = liveReading(playing, readings);
  // At rest, Dense takes the push back off: what comes out is the passage's own level, its peaks held.
  const rest = restReading(s);
  const reading = live ?? (amount < 0 ? { ...rest, output: Math.min(rest.output, -4) } : rest);
  const motion = live ? motionOf(owner, s, live, playing) : null;
  const rails = { numeral: String(Math.round(amount)), lit: amount !== 0, meter: null };
  return {
    label: 'Pressure',
    ...(bypassed ? BYPASSED : { state: amount === 0 ? 'neutral' : 'engaged', stateLabel: amount === 0 ? 'Off' : amount < 0 ? 'Dense' : 'Loud' }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => limiterScene(PANCAKE, s, reading, motion, half, unit, bypassed, rails),
    readouts: [],
  };
}

export default oneLimiterScreen;
