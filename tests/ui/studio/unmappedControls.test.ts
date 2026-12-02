// A knob or a toggle that drives nothing is not shown in play. A knob that drives nothing holds a release
// back; a toggle never does. Only the dimensions that are on count, and a Moon or Star dimension with
// nothing in it is left out. Play shows only the first line of toggles.
import { describe, expect, it } from 'vitest';
import { NO_VOICE_AXES } from '../../../src/audio/modules/axisNames';
import { drivenControls } from '../../../src/audio/modules/drivenControls';
import { listUnmappedKnobs, toggleLinesOf, voiceAxesOf, withToggle, type Rack, type RackDimension } from '../../../src/ui/react/studio/rack/stageRack';

const mapping = { module: 'w1', parameter: 'mix', min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' };
const flip = { module: 'w1', parameter: 'bypass' };

function dimension(id: 'I' | 'II' | 'III', mapped: { knobs?: string[]; toggles?: string[]; secondLine?: string[]; modules?: number }, enabled = true): RackDimension {
  const axis = (key: string) => ({ mappings: mapped.knobs?.includes(key) ? [mapping] : [] });
  const line = (list?: string[]) => ({ x: { mappings: list?.includes('x') ? [flip] : [] }, y: { mappings: list?.includes('y') ? [flip] : [] }, z: { mappings: list?.includes('z') ? [flip] : [] } });
  return {
    id,
    enabled,
    sound: { rack: Array.from({ length: mapped.modules ?? 0 }, (_, n) => ({ slotId: `s${n}`, moduleId: 'ps.filters', moduleVersion: '1.0.0', params: {} })) },
    visual: { rack: [], panels: [] },
    axes: { x: axis('x'), y: axis('y'), z: axis('z') },
    toggles: [line(mapped.toggles), line(mapped.secondLine)],
  } as unknown as RackDimension;
}

const rackOf = (world: RackDimension[], star: RackDimension[] = [], moon: RackDimension[] | null = null) => ({
  bodies: {
    world: { dimensions: world, routing: { stages: [] } },
    moon: moon && { dimensions: moon, routing: { stages: [] } },
    star: { dimensions: star, routing: { stages: [] } },
  },
}) as unknown as Rack;

const all = { knobs: ['x', 'y', 'z'], toggles: ['x', 'y', 'z'] };

describe('the unmapped knobs that hold a release back', () => {
  it('lists nothing when every knob drives something, toggles or not', () => {
    expect(listUnmappedKnobs(rackOf([dimension('I', { knobs: ['x', 'y', 'z'] })], [dimension('I', all)]))).toEqual([]);
  });

  it('names each one by body, dimension and axis', () => {
    const rack = rackOf([dimension('I', { knobs: ['x', 'z'] })], [dimension('II', { knobs: ['y'] })]);
    expect(listUnmappedKnobs(rack)).toEqual([
      { body: 'world', dimensionId: 'I', axis: 'y' },
      { body: 'star', dimensionId: 'II', axis: 'x' },
      { body: 'star', dimensionId: 'II', axis: 'z' },
    ]);
  });

  it('leaves out dimensions that are off', () => {
    const rack = rackOf([dimension('I', all), dimension('II', {}, false)]);
    expect(listUnmappedKnobs(rack)).toEqual([]);
  });

  it('leaves out a Moon or Star dimension with nothing in it, never a World one', () => {
    expect(listUnmappedKnobs(rackOf([dimension('I', all)], [dimension('I', {})], [dimension('I', {})]))).toEqual([]);
    expect(listUnmappedKnobs(rackOf([dimension('I', {})]))).toHaveLength(3);
  });

  it('checks a Moon or Star dimension once it holds a module or a mapping', () => {
    const rack = rackOf([dimension('I', all)], [dimension('I', { toggles: ['x'] })], [dimension('I', { modules: 1 })]);
    expect(listUnmappedKnobs(rack).map(({ body }) => body)).toEqual(['moon', 'moon', 'moon', 'star', 'star', 'star']);
  });

  it('reads the same rule play and the phone read', () => {
    const rack = rackOf([dimension('I', { knobs: ['y'], toggles: ['z'] })]);
    expect(drivenControls(voiceAxesOf(rack, 'world', 'I', []))).toEqual({
      knobs: { x: false, y: true, z: false },
      toggles: { x: false, y: false, z: true },
    });
    // A dimension the voice holds nothing of shows everything.
    expect(drivenControls(NO_VOICE_AXES)).toBeNull();
    expect(drivenControls(undefined)).toBeNull();
  });
});

describe('a toggle that loses its last switch', () => {
  it('loses its name too, and one named before it flips anything keeps it', () => {
    let rack = rackOf([dimension('I', { toggles: ['x'] })]);
    rack = withToggle(rack, 'world', 'I', 0, 'x', { name: 'Mods' });
    rack = withToggle(rack, 'world', 'I', 0, 'y', { name: 'Later' });
    rack = withToggle(rack, 'world', 'I', 0, 'x', { mappings: [] });
    // A rack edit hands every toggle its switches again: an empty one stays as it was.
    rack = withToggle(rack, 'world', 'I', 0, 'y', { mappings: [] });
    const line = toggleLinesOf(rack, 'world', 'I')[0];
    expect(line.x).not.toHaveProperty('name');
    expect(line.y.name).toBe('Later');
  });
});
