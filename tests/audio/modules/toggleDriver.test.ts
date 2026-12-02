// The toggle driver: a toggle turning on sets the switches mapped to it, turning off gives each back
// its panel value; a switch still held when its mapping goes gets its panel value back too.
import { describe, expect, it } from 'vitest';
import { createToggleDriver, isToggleOn, toggleParam, type ToggleMappings } from '../../../src/audio/modules/toggleDriver';
import { targetsOf } from './drivenFixture';

type Value = number | string;

function rig() {
  const toggles = new Map<string, number>();
  const listeners: Array<{ onParameterChanged(name: string, value: number, dimensionId?: string | null): void }> = [];
  const slots: Record<string, { moduleId: string; params: Record<string, Value>; bypass: number }> = {
    f: { moduleId: 'ps.multimodeFilter', params: { lfoOn: 'off', envEnabled: 'on', type: 'lp' }, bypass: 0 },
    c: { moduleId: 'ps.bitcrusher', params: { drive: 0 }, bypass: 0 },
  };
  const writes: string[] = [];
  // A switch no slot holds: a stand-in kind (keyed as the mixer's) with a power.
  const ring = { bypass: 0, mirror: false };
  const driver = createToggleDriver({
    subscribe: (controller) => void listeners.push(controller),
    unsubscribe: (controller) => {
      const i = listeners.indexOf(controller);
      if (i >= 0) listeners.splice(i, 1);
    },
    get: (name) => toggles.get(name) ?? 0,
    target: targetsOf(
      {
        slot: (_dim, id) => slots[id],
        read: (_dim, id, key) => (key === 'bypass' ? slots[id]?.bypass : slots[id]?.params[key]),
        write: (_dim, id, key, value) => {
          writes.push(`${id}.${key}=${value}`);
          if (key === 'bypass') slots[id].bypass = Number(value);
          else slots[id].params[key] = value as Value;
        },
      },
      {
        mixer: {
          of: () => ({
            axis: () => undefined,
            mirror: ring.mirror,
            toggle: (key) => (key === 'bypass' ? [0, 1] : null),
            read: () => ring.bypass,
            write: (key, value) => {
              writes.push(`ring.${key}=${value}`);
              ring.bypass = Number(value);
            },
          }),
        },
      },
    ).of,
  });
  const flip = (axis: 'x' | 'y' | 'z', on: boolean) => {
    toggles.set(toggleParam(axis), on ? 1 : 0);
    for (const listener of [...listeners]) listener.onParameterChanged(toggleParam(axis), on ? 1 : 0, 'D');
  };
  return { driver, flip, slots, writes, listeners, ring };
}

const line = (x: ToggleMappings['x'] = [], y: ToggleMappings['y'] = [], z: ToggleMappings['z'] = []): ToggleMappings[] => [{ x, y, z }];

describe('toggle driver', () => {
  it('names the toggles like the axes, and reads on from the middle of the travel up', () => {
    expect(toggleParam('x')).toBe('x-toggle');
    expect(toggleParam('z', 1)).toBe('z-toggle-2');
    expect([isToggleOn(0), isToggleOn(0.49), isToggleOn(0.5), isToggleOn(1)]).toEqual([false, false, true, true]);
  });

  it('sets its switches on, or off when inverse, and gives back the panel values', () => {
    const { driver, flip, slots, writes } = rig();
    driver.set('D', line([{ module: 'f', parameter: 'lfoOn' }, { module: 'f', parameter: 'envEnabled', inverse: true }]));
    expect(writes).toEqual([]);
    flip('x', true);
    expect(slots.f.params).toMatchObject({ lfoOn: 'on', envEnabled: 'off' });
    flip('x', false);
    expect(slots.f.params).toMatchObject({ lfoOn: 'off', envEnabled: 'on' });
    expect(writes).toEqual(['f.lfoOn=on', 'f.envEnabled=off', 'f.lfoOn=off', 'f.envEnabled=on']);
  });

  it('takes a module out of the chain through its bypass, and ignores a menu (numbers: see crossTypeDrivers)', () => {
    const { driver, flip, slots, writes } = rig();
    driver.set('D', line([], [{ module: 'c', parameter: 'bypass' }, { module: 'f', parameter: 'type' }]));
    flip('y', true);
    expect(slots.c.bypass).toBe(1);
    flip('y', false);
    expect(slots.c.bypass).toBe(0);
    expect(writes).toEqual(['c.bypass=1', 'c.bypass=0']);
  });

  it('applies a toggle that is already on when its mappings arrive, and lets go of a switch whose mapping goes', () => {
    const { driver, flip, slots } = rig();
    flip('z', true);
    driver.set('D', line([], [], [{ module: 'f', parameter: 'lfoOn' }]));
    expect(slots.f.params.lfoOn).toBe('on');
    driver.set('D', line());
    expect(slots.f.params.lfoOn).toBe('off');
  });

  it('keeps holding a switch moved to another toggle that is on, with its first panel value', () => {
    const { driver, flip, slots } = rig();
    flip('x', true);
    flip('y', true);
    driver.set('D', line([{ module: 'c', parameter: 'bypass' }]));
    expect(slots.c.bypass).toBe(1);
    driver.set('D', line([], [{ module: 'c', parameter: 'bypass' }]));
    expect(slots.c.bypass).toBe(1);
    flip('y', false);
    expect(slots.c.bypass).toBe(0);
  });

  it('after a chain rebuild takes the panel values afresh, keeping a bypass it held', () => {
    const { driver, flip, slots } = rig();
    driver.set('D', line([{ module: 'f', parameter: 'lfoOn' }, { module: 'c', parameter: 'bypass' }]));
    flip('x', true);
    // The rebuilt filter runs its panel values; the crusher keeps the bypass it ran with.
    slots.f.params.lfoOn = 'off';
    driver.chainChanged('D');
    expect(slots.f.params.lfoOn).toBe('on');
    flip('x', false);
    expect(slots.f.params.lfoOn).toBe('off');
    expect(slots.c.bypass).toBe(0);
  });

  it('moves a held switch when its mapping changes what toggle on sets, and still gives back the panel value', () => {
    const { driver, flip, slots } = rig();
    driver.set('D', line([{ module: 'f', parameter: 'lfoOn' }]));
    flip('x', true);
    expect(slots.f.params.lfoOn).toBe('on');
    driver.set('D', line([{ module: 'f', parameter: 'lfoOn', inverse: true }]));
    expect(slots.f.params.lfoOn).toBe('off');
    expect(driver.held('D', 'f', 'lfoOn')).toBe('off');
    flip('x', false);
    expect(slots.f.params.lfoOn).toBe('off');
    expect(driver.held('D', 'f', 'lfoOn')).toBeUndefined();
  });

  it('knows the panel value of a bypass it holds', () => {
    const { driver, flip } = rig();
    driver.set('D', line([{ module: 'c', parameter: 'bypass' }]));
    flip('x', true);
    expect(driver.held('D', 'c', 'bypass')).toBe(0);
  });

  it('lets go of everything on dispose', () => {
    const { driver, flip, slots, listeners } = rig();
    driver.set('D', line([{ module: 'c', parameter: 'bypass' }]));
    flip('x', true);
    driver.dispose();
    expect(slots.c.bypass).toBe(0);
    expect(listeners).toHaveLength(0);
  });
});

describe('toggle lines', () => {
  it('names twelve toggles: four lines of X/Y/Z', async () => {
    const { TOGGLE_PARAMS } = await import('../../../src/audio/modules/toggleDriver');
    expect(TOGGLE_PARAMS).toEqual([
      'x-toggle', 'y-toggle', 'z-toggle', 'x-toggle-2', 'y-toggle-2', 'z-toggle-2',
      'x-toggle-3', 'y-toggle-3', 'z-toggle-3', 'x-toggle-4', 'y-toggle-4', 'z-toggle-4',
    ]);
  });

  it('flips a switch no slot holds through the host (the power of a stand-in kind), and gives it back', () => {
    const { driver, flip, ring, writes } = rig();
    driver.set('D', line([{ module: 'mixer', parameter: 'bypass' }, { module: 'mixer', parameter: 'tilt' }]));
    flip('x', true);
    expect(ring.bypass).toBe(1);
    flip('x', false);
    expect(ring.bypass).toBe(0);
    expect(writes).toEqual(['ring.bypass=1', 'ring.bypass=0']);
  });

  it('follows its toggle both ways where the switch is live state of its own (the transport), with no panel value', () => {
    const { driver, flip, ring, writes } = rig();
    ring.mirror = true;
    // Already on, as loop is by default: toggle on changes nothing, toggle off sets it off.
    ring.bypass = 1;
    driver.set('D', line([{ module: 'mixer', parameter: 'bypass' }]));
    flip('x', true);
    expect(writes).toEqual([]);
    flip('x', false);
    expect(ring.bypass).toBe(0);
    flip('x', true);
    expect(ring.bypass).toBe(1);
    expect(writes).toEqual(['ring.bypass=0', 'ring.bypass=1']);
    // Letting the mapping go leaves it where the toggle put it.
    driver.set('D', line());
    expect(ring.bypass).toBe(1);
  });

  it('follows an inverse toggle the other way round', () => {
    const { driver, flip, ring } = rig();
    ring.mirror = true;
    ring.bypass = 0;
    driver.set('D', line([{ module: 'mixer', parameter: 'bypass', inverse: true }]));
    flip('x', true);
    expect(ring.bypass).toBe(0);
    flip('x', false);
    expect(ring.bypass).toBe(1);
  });

  it('leaves a switch a hand changed alone when a rebuild applies the toggle again', () => {
    const { driver, flip, ring, writes } = rig();
    ring.mirror = true;
    ring.bypass = 0;
    driver.set('D', line([{ module: 'mixer', parameter: 'bypass' }]));
    flip('x', true);
    expect(ring.bypass).toBe(1);
    // A hand turns it off; then the chain is edited and the dimension compiles again.
    ring.bypass = 0;
    writes.length = 0;
    driver.chainChanged('D');
    driver.retarget('D');
    expect(ring.bypass).toBe(0);
    expect(writes).toEqual([]);
    // A real change of the toggle still moves it.
    flip('x', false);
    flip('x', true);
    expect(ring.bypass).toBe(1);
  });

  it('tries a refused write again on the next apply instead of taking it as done', () => {
    const { driver, flip, ring } = rig();
    ring.mirror = true;
    ring.bypass = 0;
    const accepts = { yes: false };
    // The transport is not there yet: the write does nothing.
    const origin = ring;
    Object.defineProperty(origin, 'bypass', { configurable: true, get: () => (accepts.yes ? 1 : 0), set: () => {} });
    driver.set('D', line([{ module: 'mixer', parameter: 'bypass' }]));
    flip('x', true);
    expect(ring.bypass).toBe(0);
    // The next apply (a rebuild) finds it still not where the toggle put it, and goes again.
    accepts.yes = true;
    driver.chainChanged('D');
    expect(ring.bypass).toBe(1);
  });

  it('still turns off what a refused on-at-load later left running', () => {
    const { driver, flip, ring } = rig();
    ring.mirror = true;
    // The toggle is on when the mapping arrives, but the transport is not there: nothing takes the write.
    let there = false;
    let value = 0;
    Object.defineProperty(ring, 'bypass', { configurable: true, get: () => value, set: (v: number) => { if (there) value = v; } });
    flip('x', true);
    driver.set('D', line([{ module: 'mixer', parameter: 'bypass' }]));
    expect(value).toBe(0);
    // Playback starts some other way; then the toggle goes off: it must pause, not be skipped.
    there = true;
    value = 1;
    flip('x', false);
    expect(value).toBe(0);
  });
});
