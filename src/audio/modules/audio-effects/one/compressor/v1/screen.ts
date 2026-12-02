/**
 * The One Compressor's screen, the Press: the mix as a triangular prism on a plate and a press
 * coming down on it by the gain reduction the unit reports (`gainReduction`, while audio runs).
 * Clear at 0 dB, touching at glue, flattening the block and squeezing out drops past 6 dB; the
 * block breathes with the input level the unit reports (`level`) while it plays. The dot
 * numeral is Amount, signed (the screen's one control), and a ladder lights the reduction
 * 0.3 … 24 dB.
 */
import type { ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../../schema';
import { } from '../../../../screenKit';
import { BYPASSED, iso, liveLevel, prism, type SceneItem, withNumeral } from '../../scene';

/** The bargraph the unit reports its reduction on, dB in tenths. */
export const GAIN_REDUCTION = 'gainReduction';

/** Lift's fixed compressor (SPEC §3): Amount only blends it under the dry. */
export const LIFT = Object.freeze({ threshold: -40, ratio: 10 });

/** What Amount moves inside (SPEC §3), as the .dsp computes it: Glue on the right, Lift on the left. */
export function inside(amount: number): { threshold: number; ratio: number } {
  if (amount < 0) return { ...LIFT };
  const a = Math.min(1, amount / 100);
  return { threshold: -28 * a, ratio: 1 + 3 * a * a };
}

/** The ladder's steps, dB. */
const STEPS = [0.3, 1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 24];
/** The reduction at which the press bottoms out, dB (the ladder keeps counting). */
const FULL = 18;

export function oneCompressorScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const amount = Number(values.amount);
  const on = !options.bypassed;
  const gr = on ? Math.max(0, options.readings?.[GAIN_REDUCTION] ?? 0) : 0;
  const level = on ? liveLevel(options.readings) : 0;
  const g = Math.min(1, gr / FULL);
  // Centred on the box.
  const cx = 0;
  const by = 0.26;
  // The mix flattens and spreads as the reduction grows, and swells with the input while it is free;
  // the press closes the gap by the first dB.
  const r = 0.3 * (1 + 0.32 * g);
  const h = Math.max(0.05, 0.3 * (1 - 0.62 * g) + 0.06 * level * (1 - g));
  const pressAt = h + 0.26 * Math.max(0, 1 - gr / 1.2);
  const scene: SceneItem[] = [
    ...prism(cx, by - 0.025, 0.56, 0, 0.04, { ink: 'muted', w: 1, op: 0.45 }),
    ...prism(cx, by, r, 0, h, { ink: 'accent', w: 1.4 }),
  ];
  // The press on its rod, coming in from the top edge.
  const top = iso(cx, by, 0, 0, pressAt + 0.1);
  scene.push({ pts: [top, [top[0], 1.02]], ink: 'fg', w: 1, op: 0.55 });
  scene.push(...prism(cx, by, 0.26, pressAt, 0.1, { ink: 'fg', w: 1.3 }));
  // Squeezed out past 6 dB: drops at the two side corners.
  if (gr > 6) {
    const drops = Math.min(4, Math.round((gr - 6) / 3) + 1);
    for (let i = 0; i < drops; i++) {
      const angle = ((i % 2 ? 345 : 105) * Math.PI) / 180;
      const reach = r + 0.05 * (1 + Math.floor(i / 2));
      scene.push({ c: iso(cx, by, reach * Math.cos(angle), reach * Math.sin(angle), 0.02 + 0.03 * Math.floor(i / 2)), r: 1.6 + (i % 2), fill: 'accent', ink: 'none' });
    }
  }
  const working = gr >= 0.1;
  const rung = { y0: 0.06, y1: 0.92, steps: STEPS.length, lit: STEPS.filter((s) => gr >= s).length };
  return {
    label: 'Reduction',
    ...(on
      ? { state: working ? 'engaged' : 'neutral', stateLabel: amount === 0 ? 'Off' : !working ? 'None' : amount < 0 ? 'Lift' : gr < 6 ? 'Glue' : 'Dense' }
      : BYPASSED),
    range: { min: 0, max: 1 },
    layers: [],
    scene: withNumeral(scene, String(Math.round(amount)), on && amount !== 0, rung),
    // The screen's one control is its number (Amount): no readouts under the picture.
    readouts: [],
  };
}

export default oneCompressorScreen;
