import { describe, it, expect } from 'vitest';
import { BindingStore, projectTarget, targetKey } from '../../src/input/midi/engine/store';
import { buildLayeredKey } from '../../src/input/midi/uiComponents';
import type { MidiBinding } from '../../src/input/midi/engine/binding';
import type { MidiTargetDescriptor } from '../../src/input/midi/engine/targets';

const CONTEXT = { stackId: 's', dimensionId: 'D1' };
const key = (dimensionId: string, component = 'x.knob') => buildLayeredKey(component, 's', dimensionId);
const cc = (number: number, channel = 0): MidiBinding => ({ channel, cc: number, type: 'cc' });
const knob: MidiTargetDescriptor = { componentKey: 'x.knob', baseParamId: 'x.knob', supportsLayers: true, axis: 'x', voiceId: 'A', legacyKeys: [] };

describe('projecting a control onto its saved bindings', () => {
  it('takes every dimension of its component, and keeps the one in view', () => {
    const saved = new Map([[key('D1'), cc(21)], [key('D2'), cc(22)], [key('D1', 'y.knob'), cc(23)]]);
    const { records, activeKey, migrations } = projectTarget('w', knob, CONTEXT, saved);
    expect(records.map((item) => [item.key, item.binding.cc, item.dimensionId, item.parameterId, item.voiceId])).toEqual([
      [key('D1'), 21, 'D1', 'x', 'A'],
      [key('D2'), 22, 'D2', 'x', 'A'],
    ]);
    expect(activeKey).toBe(key('D1'));
    expect(migrations).toEqual([]);
  });

  it("holds every dimension's binding, the Moon's too, and learns on the one it shows", () => {
    const saved = new Map([[key('D1'), cc(21)], [key('moon:I'), cc(22)]]);
    expect(projectTarget('w', knob, CONTEXT, saved).records.map((item) => item.binding.cc)).toEqual([21, 22]);
    const moon = { ...knob, pinnedDimensionId: 'moon:I' };
    const projection = projectTarget('w', moon, CONTEXT, saved);
    expect(projection.records.map((item) => item.binding.cc)).toEqual([21, 22]);
    expect(projection.activeKey).toBe(key('moon:I'));
  });

  it('moves a binding saved before dimensions existed onto the dimension in view', () => {
    const saved = new Map([['x.knob', cc(21)]]);
    const { records, migrations } = projectTarget('w', knob, CONTEXT, saved);
    expect(records.map((item) => item.key)).toEqual([key('D1')]);
    expect(migrations).toEqual([{ from: 'x.knob', to: key('D1'), binding: cc(21) }]);
  });

  it('finds a control by an older name it was saved under', () => {
    const toggle: MidiTargetDescriptor = { baseParamId: 'new', componentKey: 'new', supportsLayers: false, legacyKeys: ['old'] };
    const { records, migrations, activeKey } = projectTarget('t', toggle, CONTEXT, new Map([['old', cc(5)]]));
    expect(activeKey).toBe('new');
    expect(records.map((item) => [item.key, item.parameterId, item.dimensionId])).toEqual([['new', 'new', null]]);
    expect(migrations).toEqual([{ from: 'old', to: 'new', binding: cc(5) }]);
  });

  it('marks an action as having nothing to show back', () => {
    const kick = { ...knob, kind: 'trigger' as const };
    expect(projectTarget('k', kick, CONTEXT, new Map([[key('D1'), cc(1)]])).records[0].kind).toBe('trigger');
  });

  it('keys a control that is not dimension-scoped by its own key', () => {
    expect(targetKey({ baseParamId: 'tempo', supportsLayers: false }, CONTEXT)).toBe('tempo');
  });
});

describe('the binding store', () => {
  const project = (widgetId: string, descriptor: MidiTargetDescriptor, saved: Map<string, MidiBinding>) =>
    projectTarget(widgetId, descriptor, CONTEXT, saved);

  it('finds records by control and by parameter, and loses them with their control', () => {
    const store = new BindingStore();
    const p = project('w', knob, new Map([[key('D1'), cc(21)], [key('D2'), cc(22)]]));
    store.set('w', p.records, p.activeKey);

    expect(store.size).toBe(2);
    expect(store.matching({ type: 'cc', channel: 0, number: 22 }).map((item) => item.dimensionId)).toEqual(['D2']);
    expect(store.matching({ type: 'cc', channel: 1, number: 22 })).toEqual([]);
    expect(store.forParameter('x')).toHaveLength(2);
    expect(store.active('w')?.binding.cc).toBe(21);

    store.setActiveKey('w', key('D2'));
    expect(store.active('w')?.binding.cc).toBe(22);
    store.setActiveKey('w', key('D3'));
    expect(store.active('w')).toBeNull();

    store.delete('w');
    expect(store.size).toBe(0);
    expect(store.matching({ type: 'cc', channel: 0, number: 21 })).toEqual([]);
    expect(store.forParameter('x')).toEqual([]);
  });

  it('a fresh projection replaces the old one; an untyped binding answers a key or a CC', () => {
    const store = new BindingStore();
    store.set('w', project('w', knob, new Map([[key('D1'), cc(21)]])).records, key('D1'));
    store.set('w', project('w', knob, new Map([[key('D1'), { channel: 0, cc: 30 }]])).records, key('D1'));

    expect(store.size).toBe(1);
    expect(store.matching({ type: 'cc', channel: 0, number: 21 })).toEqual([]);
    expect(store.matching({ type: 'note', channel: 0, number: 30 })).toHaveLength(1);
    expect(store.matching({ type: 'cc', channel: 0, number: 30 })).toHaveLength(1);
    expect(store.matching({ type: 'cc14', channel: 0, number: 30 })).toEqual([]);
  });

  it('a control with no binding holds no entry', () => {
    const store = new BindingStore();
    store.set('w', [], key('D1'));
    expect(store.widgetIds()).toEqual([]);
    expect(store.active('w')).toBeNull();
  });
});
