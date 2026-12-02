/**
 * A control showing a Moon's or Star's dimension learns on that dimension, whatever World dimension is
 * in focus; showing the World, it learns on the focus. Either way it holds every dimension's binding.
 */
import { describe, it, expect } from 'vitest';
import { BindingStore, projectTarget, targetKey } from '../../src/input/midi/engine/store';

/** A layered key, its parts encoded as the store writes them. */
const key = (dimension: string) => `layered:x.knob|deck-i|${encodeURIComponent(dimension)}`;

describe('a control pinned to a dimension', () => {
  it('keys its mapping on that dimension, not the one in focus', () => {
    const context = { stackId: 'deck-i', dimensionId: 'EW::II' };
    const world = { supportsLayers: true, componentKey: 'x.knob' };
    const star = { ...world, pinnedDimensionId: 'star:I' };
    expect(targetKey(world, context)).toBe(key('EW::II'));
    expect(targetKey(star, context)).toBe(key('star:I'));
    expect(targetKey(star, { ...context, dimensionId: 'EW::I' })).toBe(key('star:I'));
  });
});

describe('loading bindings onto a control', () => {
  it('holds the World\'s and the Moon\'s bindings on one control, whichever it shows', () => {
    const context = { stackId: 'deck-i', dimensionId: 'EW::I' };
    const saved = () =>
      new Map([
        [`layered:x.toggle|deck-i|${encodeURIComponent('EW::I')}`, { channel: 0, cc: 10 }],
        [`layered:x.toggle|deck-i|${encodeURIComponent('moon:I')}`, { channel: 0, cc: 20 }],
      ]);
    const world = { supportsLayers: true, componentKey: 'x.toggle' };
    for (const descriptor of [world, { ...world, pinnedDimensionId: 'moon:I' }]) {
      const store = new BindingStore();
      const { records, activeKey } = projectTarget('toggle', descriptor, context, saved());
      store.set('toggle', records, activeKey);
      expect(store.matching({ type: 'cc', channel: 0, number: 10 }).map((m) => m.dimensionId)).toEqual(['EW::I']);
      expect(store.matching({ type: 'cc', channel: 0, number: 20 }).map((m) => m.dimensionId)).toEqual(['moon:I']);
    }
  });
});
