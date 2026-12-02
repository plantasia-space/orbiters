// @vitest-environment jsdom
/**
 * The mappable controls: a React control's descriptor is the truth from the moment it registers (a
 * learn stamping the element never re-reads it, which once dropped the typed range and collapsed value
 * scaling), and a page control's is read off its attributes when it registers.
 */
import { describe, it, expect } from 'vitest';
import { MidiTargets, descriptorOf } from '../../src/input/midi/engine/targets';

const element = (id: string) => {
  const el = document.createElement('div');
  el.id = id;
  return el;
};

describe('a React control', () => {
  it('keeps its typed range after a learn stamps its element', () => {
    const targets = new MidiTargets();
    const el = element('pm-x.knob-1');
    targets.registerDescriptor('pm-x.knob-1', el, descriptorOf({ id: 'pm-x.knob-1', element: el, componentId: 'x.knob', componentType: 'knob', axis: 'x', min: -180, max: 180 }));
    el.setAttribute('data-midi-param-id', 'layered:x.knob|deck-i|EW::I');

    const descriptor = targets.descriptor('pm-x.knob-1');
    expect(descriptor).toMatchObject({ pinned: true, min: -180, max: 180, axis: 'x', supportsLayers: true });
  });

  it('is gone, element and descriptor, once unregistered', () => {
    const targets = new MidiTargets();
    const el = element('pm-y.knob-1');
    targets.registerDescriptor('pm-y.knob-1', el, descriptorOf({ id: 'pm-y.knob-1', element: el, componentId: 'y.knob' }));
    targets.unregister('pm-y.knob-1');
    expect(targets.element('pm-y.knob-1')).toBeNull();
    expect(targets.descriptor('pm-y.knob-1')).toBeNull();
  });

  it('tags the actions with nothing to show back as triggers', () => {
    const el = element('a');
    expect(descriptorOf({ id: 'a', element: el, componentId: 'k', componentType: 'kick' }).kind).toBe('trigger');
    expect(descriptorOf({ id: 'a', element: el, componentId: 'p', componentType: 'value', scope: 'GLOBAL' }).kind).toBe('trigger');
    expect(descriptorOf({ id: 'a', element: el, componentId: 'x.knob', componentType: 'knob' }).kind).toBeNull();
  });
});
