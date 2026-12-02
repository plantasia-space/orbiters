import { describe, expect, it } from 'vitest';
import { createAxisDriver, type AxisDriverHost } from '../../../src/audio/modules/axisDriver';
import { NO_MAPPINGS, type AxisMapping, type AxisMappings } from '../../../src/audio/modules/axisMapping';
import { targetsOf } from './drivenFixture';

type Controller = Parameters<AxisDriverHost['subscribe']>[0];

/** A parameter manager in miniature: per-dimension axis values, subscribers by dimension. */
function fakeVoice() {
  const values = new Map<string, number>();
  const subscribers = new Set<{ controller: Controller; name: string; dimensionId: string }>();
  const chain = new Map<string, { moduleId: string }>([['s1', { moduleId: 'ps.bitcrusher' }]]);
  const writes: [string, string, string, number][] = [];
  const host: AxisDriverHost = {
    subscribe: (controller, name, _priority, dimensionId) => void subscribers.add({ controller, name, dimensionId }),
    unsubscribe: (controller, name) => {
      for (const sub of subscribers) if (sub.controller === controller && sub.name === name) subscribers.delete(sub);
    },
    get: (name, dimensionId) => values.get(`${name}@${dimensionId}`) ?? 0,
    target: targetsOf({
      slot: (_dimensionId, slotId) => chain.get(slotId),
      read: () => undefined,
      write: (dimensionId, slotId, key, value) => void writes.push([dimensionId, slotId, key, Number(value)]),
    }).of,
  };
  const move = (name: string, dimensionId: string, value: number) => {
    values.set(`${name}@${dimensionId}`, value);
    for (const sub of subscribers) if (sub.name === name && sub.dimensionId === dimensionId) sub.controller.onParameterChanged(name, value, dimensionId);
  };
  return { host, move, writes, chain, subscribers };
}

const drive: AxisMapping = { module: 's1', parameter: 'drive', min: 0, equilibrium: 12, max: 48, curveLow: 'lin', curveHigh: 'lin' };
const onX = (...mappings: AxisMapping[]): AxisMappings => ({ ...NO_MAPPINGS, x: mappings });

describe('the axis driver', () => {
  it('drives a mapped parameter from the axis, from where the axis already is', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    driver.set('EW::I', onX(drive));
    expect(voice.writes).toEqual([['EW::I', 's1', 'drive', 12]]);
    voice.move('x', 'EW::I', 180);
    voice.move('x', 'EW::I', -180);
    expect(voice.writes.slice(1)).toEqual([['EW::I', 's1', 'drive', 48], ['EW::I', 's1', 'drive', 0]]);
  });

  it('writes only when the driven value changes', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    driver.set('EW::I', onX(drive));
    voice.move('x', 'EW::I', 0);
    voice.move('x', 'EW::I', 0);
    expect(voice.writes).toHaveLength(1);
  });

  it('follows its own dimension only', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    driver.set('EW::I', onX(drive));
    voice.move('x', 'EW::II', 180);
    voice.move('y', 'EW::I', 180);
    expect(voice.writes).toHaveLength(1);
  });

  it('never drives a structural parameter, nor one of a module that is not running', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    driver.set('EW::I', onX({ ...drive, parameter: 'mode' }, { ...drive, module: 'gone' }));
    voice.move('x', 'EW::I', 180);
    expect(voice.writes).toEqual([]);
    expect(voice.subscribers.size).toBe(0);
  });

  it('starts driving a mapping once its module joins the chain', () => {
    const voice = fakeVoice();
    voice.chain.delete('s1');
    const driver = createAxisDriver(voice.host);
    driver.set('EW::I', onX(drive));
    expect(voice.writes).toEqual([]);
    voice.chain.set('s1', { moduleId: 'ps.bitcrusher' });
    driver.chainChanged('EW::I');
    expect(voice.writes).toEqual([['EW::I', 's1', 'drive', 12]]);
  });

  it('the same mappings again change nothing; none at all stop listening', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    const mappings = onX(drive);
    driver.set('EW::I', mappings);
    driver.set('EW::I', { ...mappings });
    expect(voice.writes).toHaveLength(1);
    driver.set('EW::I', NO_MAPPINGS);
    expect(voice.subscribers.size).toBe(0);
    voice.move('x', 'EW::I', 180);
    expect(voice.writes).toHaveLength(1);
  });

  it('reads its own dimension when a write names none, instead of taking one value for all', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    driver.set('EW::I', onX(drive));
    driver.set('EW::II', onX(drive));
    voice.move('x', 'EW::I', 180);
    const before = voice.writes.length;
    // A flat write: every subscriber hears it with no dimension.
    for (const sub of voice.subscribers) sub.controller.onParameterChanged('x', -180, undefined);
    // EW::I is still at 180 and EW::II at 0: nothing new to write.
    expect(voice.writes.length).toBe(before);
  });

  it('an edit to one mapping rewrites only that one', () => {
    const voice = fakeVoice();
    const driver = createAxisDriver(voice.host);
    const resolution: AxisMapping = { module: 's1', parameter: 'resolution', min: 16, equilibrium: 8, max: 2, curveLow: 'lin', curveHigh: 'lin' };
    driver.set('EW::I', { ...NO_MAPPINGS, x: [drive], y: [resolution] });
    const before = voice.writes.length;
    driver.set('EW::I', { ...NO_MAPPINGS, x: [drive], y: [{ ...resolution, equilibrium: 4 }] });
    expect(voice.writes.slice(before)).toEqual([['EW::I', 's1', 'resolution', 4]]);
    // A copy with the same content (an undo restores a clone) is no change at all.
    driver.set('EW::I', JSON.parse(JSON.stringify({ ...NO_MAPPINGS, x: [drive], y: [{ ...resolution, equilibrium: 4 }] })));
    expect(voice.writes.slice(before)).toHaveLength(1);
  });
});
