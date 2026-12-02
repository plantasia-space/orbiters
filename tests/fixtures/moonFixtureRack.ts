/**
 * The Studio's starting rack with a Moon (and an empty Star) holding modules (a new Orbiter has neither): a
 * filter in I (its resonance on y), a bitcrusher in II, a filter in III. For tests that map, copy or
 * load Moon modules.
 */
import { startingRack, type Rack } from '../../src/ui/react/studio/rack/stageRack';
import { withBodies } from './withBodies';

export function moonFixtureRack(): Rack {
  const rack = withBodies(startingRack());
  const moon = rack.bodies.moon!;
  const slot = (id: string, moduleId: string) => [{ slotId: id, moduleId, moduleVersion: '1.0.0', params: {} }];
  moon.dimensions[0].sound.rack = slot('moon.I.sound.1', 'ps.filters');
  moon.dimensions[0].axes.y.mappings = [{ module: 'moon.I.sound.1', parameter: 'resonance', min: 0, equilibrium: 0.2, max: 0.8, curveLow: 'lin', curveHigh: 'lin' }];
  moon.dimensions[1].sound.rack = slot('moon.II.sound.1', 'ps.bitcrusher');
  moon.dimensions[2].sound.rack = slot('moon.III.sound.1', 'ps.filters');
  return rack;
}
