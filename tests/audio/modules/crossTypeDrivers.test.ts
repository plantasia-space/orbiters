// Cross-type driving: an axis flips a two-state switch past a threshold, a toggle sets a number and
// hands the panel value back. One parameter has one driver, so each driver is tested alone.
import { describe, expect, it } from 'vitest';
import { createAxisDriver, type AxisDriverHost } from '../../../src/audio/modules/axisDriver';
import { NO_MAPPINGS, switchIsOn, type AxisMapping, type AxisMappings } from '../../../src/audio/modules/axisMapping';
import { heldAtRest } from '../../../src/audio/modules/axisNames';
import { createToggleDriver, toggleParam, type ToggleMappings } from '../../../src/audio/modules/toggleDriver';
import { targetsOf } from './drivenFixture';

type Value = number | string;
type Controller = { onParameterChanged(name: string, value: number, dimensionId?: string | null): void };

/** A voice in miniature: per-dimension control values, one chain, a stand-in kind with a power, every write logged. */
function rig() {
  const values = new Map<string, number>();
  const listeners: { controller: Controller; name: string }[] = [];
  const slots: Record<string, { moduleId: string; params: Record<string, Value>; bypass: number }> = {
    c: { moduleId: 'ps.bitcrusher', params: { drive: 7, clipLevel: -3, resolution: 8 }, bypass: 0 },
    f: { moduleId: 'ps.multimodeFilter', params: { lfoOn: 'off', type: 'lp' }, bypass: 0 },
  };
  const writes: string[] = [];
  const ring = { bypass: 0 };
  const targets = targetsOf(
    {
      slot: (_dim, id) => slots[id],
      read: (_dim, id, key) => (key === 'bypass' ? slots[id]?.bypass : slots[id]?.params[key]),
      write: (_dim, id, key, value, via) => {
        writes.push(`${id}.${key}=${value} (${via})`);
        if (key === 'bypass') slots[id].bypass = Number(value);
        else slots[id].params[key] = value as Value;
      },
    },
    {
      mixer: {
        of: () => ({
          axis: () => undefined,
          toggle: (key) => (key === 'bypass' ? [0, 1] : null),
          read: () => ring.bypass,
          write: (key, value, via) => {
            writes.push(`ring.${key}=${value} (${via})`);
            ring.bypass = Number(value);
          },
        }),
      },
    },
  );
  const host = {
    subscribe: (controller: Controller, name: string) => void listeners.push({ controller, name }),
    unsubscribe: (controller: Controller, name: string) => {
      const i = listeners.findIndex((l) => l.controller === controller && l.name === name);
      if (i >= 0) listeners.splice(i, 1);
    },
    get: (name: string) => values.get(name) ?? 0,
    target: targets.of,
  };
  const move = (name: string, value: number) => {
    values.set(name, value);
    for (const l of [...listeners]) if (l.name === name) l.controller.onParameterChanged(name, value, 'D');
  };
  return { host: host as AxisDriverHost, move, slots, writes, ring, targets };
}

const sw = (module: string, parameter: string, extra: Partial<AxisMapping> = {}): AxisMapping => ({
  module, parameter, min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin', threshold: 0.5, ...extra,
});
const onX = (...mappings: AxisMapping[]): AxisMappings => ({ ...NO_MAPPINGS, x: mappings });

describe('an axis flips a switch', () => {
  it('is on strictly above the threshold, off at rest, and writes only when it crosses', () => {
    const { host, move, writes } = rig();
    const driver = createAxisDriver(host);
    driver.set('D', onX(sw('c', 'bypass')));
    expect(writes).toEqual(['c.bypass=0 (toggle)']);
    move('x', 10);
    move('x', 170);
    move('x', 120);
    expect(writes.slice(1)).toEqual(['c.bypass=1 (toggle)']);
    move('x', 0);
    expect(writes.slice(1)).toEqual(['c.bypass=1 (toggle)', 'c.bypass=0 (toggle)']);
  });

  it('flips where the threshold says, and the other way with inverse', () => {
    const { host, move, writes } = rig();
    const driver = createAxisDriver(host);
    // 0.25 of the travel is −90°: strictly above turns it on.
    driver.set('D', onX(sw('c', 'bypass', { threshold: 0.25 })));
    move('x', -90);
    expect(writes.at(-1)).toBe('c.bypass=0 (toggle)');
    move('x', -89);
    expect(writes.at(-1)).toBe('c.bypass=1 (toggle)');
    driver.set('D', onX(sw('c', 'bypass', { threshold: 0.25, inverse: true })));
    move('x', -89);
    expect(writes.at(-1)).toBe('c.bypass=0 (toggle)');
    move('x', -150);
    expect(writes.at(-1)).toBe('c.bypass=1 (toggle)');
  });

  it("writes the switch's own two values, whatever they are", () => {
    const { host, move, slots } = rig();
    const driver = createAxisDriver(host);
    driver.set('D', onX(sw('f', 'lfoOn')));
    move('x', 180);
    expect(slots.f.params.lfoOn).toBe('on');
    move('x', -180);
    expect(slots.f.params.lfoOn).toBe('off');
  });

  it("flips a target no slot holds (a stand-in kind's power)", () => {
    const { host, move, ring } = rig();
    const driver = createAxisDriver(host);
    driver.set('D', onX(sw('mixer', 'bypass')));
    move('x', 180);
    expect(ring.bypass).toBe(1);
  });

  it('never flips a menu of more than two options, nor a number as a switch', () => {
    const { host, move, writes } = rig();
    const driver = createAxisDriver(host);
    driver.set('D', onX(sw('f', 'type'), sw('c', 'nope')));
    move('x', 180);
    expect(writes).toEqual([]);
  });

  it('keeps a muted switch where the axis rests', () => {
    const { host, move, writes } = rig();
    const driver = createAxisDriver(host);
    const mapping = sw('c', 'bypass', { threshold: 0.25 });
    driver.set('D', heldAtRest(onX(mapping), ['c:bypass']));
    // At rest (0.5) it is above 0.25: on, and the axis no longer moves it.
    expect(writes).toEqual(['c.bypass=1 (toggle)']);
    move('x', -180);
    expect(writes).toHaveLength(1);
  });

  it('reads a position as the axis shows it: inside the travel, strict', () => {
    expect(switchIsOn(sw('c', 'bypass'), 0)).toBe(false);
    expect(switchIsOn(sw('c', 'bypass'), 1)).toBe(true);
    expect(switchIsOn(sw('c', 'bypass', { threshold: 0 }), -180)).toBe(false);
    expect(switchIsOn(sw('c', 'bypass', { threshold: 1 }), 180)).toBe(false);
    expect(switchIsOn(sw('c', 'bypass', { threshold: 1, inverse: true }), 180)).toBe(false);
    expect(switchIsOn(sw('c', 'bypass', { threshold: 1, inverse: true }), 179)).toBe(true);
  });
});

describe('a toggle sets a number', () => {
  const line = (x: ToggleMappings['x'] = [], y: ToggleMappings['y'] = []): ToggleMappings[] => [{ x, y, z: [] }];

  it("sets the number's maximum, and gives the panel value back when it turns off", () => {
    const { host, move, slots, writes } = rig();
    const driver = createToggleDriver(host);
    driver.set('D', line([{ module: 'c', parameter: 'drive' }]));
    move(toggleParam('x'), 1);
    expect(slots.c.params.drive).toBe(48);
    expect(driver.held('D', 'c', 'drive')).toBe(7);
    move(toggleParam('x'), 0);
    expect(slots.c.params.drive).toBe(7);
    expect(writes).toEqual(['c.drive=48 (toggle)', 'c.drive=7 (toggle)']);
  });

  it("sets its minimum with inverse, and the value it is given inside the parameter's range", () => {
    const { host, move, slots } = rig();
    const driver = createToggleDriver(host);
    driver.set('D', line(
      [{ module: 'c', parameter: 'drive', inverse: true }, { module: 'c', parameter: 'clipLevel', on: -12 }],
    ));
    move(toggleParam('x'), 1);
    expect(slots.c.params.drive).toBe(0);
    expect(slots.c.params.clipLevel).toBe(-12);
  });

  it("fits the value to the parameter: its step and its range", () => {
    const { host, move, slots } = rig();
    const driver = createToggleDriver(host);
    // `resolution` is a whole number of bits: 5.6 sets 6; a value past its top sets its top.
    driver.set('D', line([{ module: 'c', parameter: 'resolution', on: 5.6 }], [{ module: 'c', parameter: 'drive', on: 9999 }]));
    move(toggleParam('x'), 1);
    move(toggleParam('y'), 1);
    expect(slots.c.params.resolution).toBe(6);
    expect(slots.c.params.drive).toBe(48);
  });

  it('hands the panel value back when its mapping goes while on', () => {
    const { host, move, slots } = rig();
    const driver = createToggleDriver(host);
    driver.set('D', line([{ module: 'c', parameter: 'drive' }]));
    move(toggleParam('x'), 1);
    driver.set('D', line());
    expect(slots.c.params.drive).toBe(7);
  });

  it('moves the number when the value is edited while the toggle is on', () => {
    const { host, move, slots } = rig();
    const driver = createToggleDriver(host);
    driver.set('D', line([{ module: 'c', parameter: 'drive', on: 20 }]));
    move(toggleParam('x'), 1);
    expect(slots.c.params.drive).toBe(20);
    driver.set('D', line([{ module: 'c', parameter: 'drive', on: 30 }]));
    expect(slots.c.params.drive).toBe(30);
    move(toggleParam('x'), 0);
    expect(slots.c.params.drive).toBe(7);
  });

  it('leaves a target that cannot be read alone, and a menu', () => {
    const { host, move, writes } = rig();
    const driver = createToggleDriver(host);
    driver.set('D', line([{ module: 'f', parameter: 'type' }, { module: 'world.I', parameter: 'x' }]));
    move(toggleParam('x'), 1);
    expect(writes).toEqual([]);
  });
});

describe('a toggle holding a target no slot holds', () => {
  const line = (x: ToggleMappings['x']): ToggleMappings[] => [{ x, y: [], z: [] }];

  it('keeps the panel value it holds when the chain is rebuilt, and hands it back after', () => {
    const values = new Map<string, number>();
    const listeners: { controller: Controller; name: string }[] = [];
    // A Main mix level, not in any slot: it keeps its value across a rebuild.
    const mixer = { worldLevel: 0.5 };
    const targets = targetsOf({ slot: () => undefined, read: () => undefined, write: () => undefined }, {
      mixer: {
        of: () => ({
          axis: (key) => (key === 'worldLevel' ? { param: { key, caption: 'World', unit: null, type: 'float', min: 0, max: 1, default: 1, step: 0, precision: 2, curve: 'lin', display: null, reactivity: 'live' } as never } : undefined),
          read: (key) => mixer[key as 'worldLevel'],
          write: (key, value) => void (mixer[key as 'worldLevel'] = Number(value)),
        }),
      },
    });
    const driver = createToggleDriver({
      subscribe: (controller: Controller, name: string) => void listeners.push({ controller, name }),
      unsubscribe: () => undefined,
      get: (name: string) => values.get(name) ?? 0,
      target: targets.of,
    } as never);
    driver.set('D', line([{ module: 'mixer', parameter: 'worldLevel', on: 1 }]));
    values.set(toggleParam('x'), 1);
    for (const l of listeners) l.controller.onParameterChanged(toggleParam('x'), 1, 'D');
    expect(mixer.worldLevel).toBe(1);
    // The chain is rebuilt while the toggle is on: the held panel value is still 0.5.
    driver.chainChanged('D');
    expect(driver.held('D', 'mixer', 'worldLevel')).toBe(0.5);
    values.set(toggleParam('x'), 0);
    for (const l of listeners) l.controller.onParameterChanged(toggleParam('x'), 0, 'D');
    expect(mixer.worldLevel).toBe(0.5);
  });
});
