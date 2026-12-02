/**
 * A rack with every knob of the dimensions a release checks driving something: a release holds back
 * an Orbiter with one that drives nothing. Knobs already mapped keep their own; the rest drive the
 * dimension's first module (a mapping must name a module of its own dimension to survive a load). An
 * empty Moon or Star dimension is left as it is: a release skips it. For tests about the other rules.
 */
import { AXIS_KEYS } from '../../src/rack/constants';
import { BODIES, type Rack } from '../../src/ui/react/studio/rack/stageRack';

export function mapEveryKnob(source: Rack): Rack {
  const rack = structuredClone(source);
  for (const body of BODIES) {
    for (const d of rack.bodies[body]?.dimensions ?? []) {
      const module = d.sound.rack[0]?.slotId;
      if (!d.enabled || !module) continue;
      for (const axis of AXIS_KEYS) {
        if (!d.axes[axis].mappings.length) {
          d.axes[axis].mappings = [{ module, parameter: `knob-${axis}`, min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' }];
        }
      }
    }
  }
  return rack;
}
