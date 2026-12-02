// @vitest-environment node
import { describe, it, expect } from 'vitest';

import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { FIXED_META, NOTE_MESSAGE_TYPE, VALUE_MESSAGE_TYPE, type ValueOp } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { fixedControls, screenWrites, withFixedControls, type FixedSlot } from '../../../src/audio/modules/engines/faust/fixedControls';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { moduleScreenProps } from '../../../src/audio/modules/panel';
import type { FaustModuleDefinition } from '../../../src/audio/modules/schema';
import type { FaustArtifact, FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';
import type { RackRecord } from '../../../src/rack/types';
import { BLOCK, createOfflineWorklet } from './offlineWorklet';

const SR = 48000;
const LEVEL = '/noteTest/level';

/** noteTest with its Level fixed: not an AudioParam, its values as messages. */
const fixedLevel = withFixedControls(noteTest, new Set([LEVEL]));

/** One note through `artifact`, with `write` run once before the first block: the output. */
function render(artifact: FaustArtifact, write: (post: (message: unknown) => void) => void): Float32Array {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  write((message) => worklet.post(message));
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', id: 'a', pitch: 60, velocity: 0.8, time: 0, source: 'keys', dimension: 'I' });
  return worklet.render(BLOCK * 40)[0];
}
const values = (ops: ValueOp[]) => ({ type: VALUE_MESSAGE_TYPE, ops });
// The runtime's own `param` message ends in the same `setParamValue` an AudioParam's change does.
const param = (value: number, frame?: number) => ({ type: 'param', data: { path: LEVEL, value }, ...(frame === undefined ? {} : { frame }) });

describe('a head\'s fixed controls in the worklet', () => {
  it('leave the AudioParams, and only they', () => {
    const worklet = createOfflineWorklet(fixedLevel, { sampleRate: SR });
    const names = (worklet.processor.constructor as unknown as { parameterDescriptors: Array<{ name: string }> }).parameterDescriptors.map((d) => d.name);
    expect(names).not.toContain(LEVEL);
    expect(names).toContain('/noteTest/decay');
  });

  it('take a value as the AudioParam path wrote it, to the sample', () => {
    const viaParam = render(noteTest, (post) => post(param(-12)));
    const viaMessage = render(fixedLevel, (post) => post(values([{ path: LEVEL, value: -12 }])));
    expect(Array.from(viaMessage)).toEqual(Array.from(viaParam));
  });

  it('hold a value to the control\'s range, as its AudioParam did (a DSP clamps nothing)', () => {
    const held = render(noteTest, (post) => post(param(6)));
    const past = render(fixedLevel, (post) => post(values([{ path: LEVEL, value: 100 }])));
    expect(Array.from(past)).toEqual(Array.from(held));
    expect(Math.max(...Array.from(past, Math.abs))).toBeLessThan(4);
  });

  it('land a planned value on its own frame', () => {
    const frame = BLOCK * 10 + 37;
    const viaParam = render(noteTest, (post) => post(param(-30, frame)));
    const viaMessage = render(fixedLevel, (post) => post(values([{ path: LEVEL, value: -30, frame }])));
    expect(Array.from(viaMessage)).toEqual(Array.from(viaParam));
  });

  it('drop a planned value when the plan is cancelled', () => {
    const untouched = render(fixedLevel, () => {});
    const cancelled = render(fixedLevel, (post) => {
      post(values([{ path: LEVEL, value: -30, frame: BLOCK * 10 }]));
      post(values([{ cancel: LEVEL, from: BLOCK * 5 }]));
    });
    expect(Array.from(cancelled)).toEqual(Array.from(untouched));
  });

  it('ignore a value for a control that is not fixed, and one that is not a number', () => {
    const untouched = render(fixedLevel, () => {});
    const ignored = render(fixedLevel, (post) => post(values([{ path: '/noteTest/decay', value: 1 }, { path: LEVEL, value: Number.NaN }])));
    expect(Array.from(ignored)).toEqual(Array.from(untouched));
  });

  it('register under a name of their own per list, the list in the program\'s meta', () => {
    expect(fixedLevel.processorName).not.toBe(noteTest.processorName);
    expect(withFixedControls(noteTest, new Set([LEVEL])).processorName).toBe(fixedLevel.processorName);
    expect(withFixedControls(noteTest, new Set([LEVEL, '/noteTest/decay'])).processorName).not.toBe(fixedLevel.processorName);
    expect((fixedLevel.dspMeta as unknown as Record<string, unknown>)[FIXED_META]).toEqual([LEVEL]);
  });
});

const def = (id: string) => MODULE_CATALOG.get(id) as FaustModuleDefinition;

/** A head's UI as a released program has it: each slot's controls under its slot group. */
function uiOf(placed: readonly FixedSlot[]): FaustUiItem[] {
  return [{
    type: 'vgroup', label: 'psHead',
    items: placed.map(({ definition }, index) => ({
      type: 'vgroup', label: `s${index}`,
      items: Object.values(definition.manifest.dsp?.controls ?? {}).map((label) => ({ type: 'hslider', label, address: `/psHead/s${index}/${label}`, min: 0, max: 1, init: 0, step: 0.01 })),
    })),
  }] as unknown as FaustUiItem[];
}

function rackOf(dimension: Record<string, unknown>, moon: Record<string, unknown> | null = null): RackRecord {
  const empty = { x: { mappings: [] }, y: { mappings: [] }, z: { mappings: [] } };
  const sound = { rack: ['world.I.sound.1', 'world.I.sound.2', 'world.I.sound.3'].map((slotId) => ({ slotId })) };
  const dim = (id: string, extra: Record<string, unknown>) => ({ id, enabled: true, sound, visual: { rack: [], panels: [] }, axes: empty, toggles: [empty], ...extra });
  return {
    bodies: { world: { dimensions: [dim('I', dimension)] }, moon: moon ? { dimensions: [{ ...dim('I', moon), sound: { rack: [] } }] } : null, star: null },
  } as unknown as RackRecord;
}

const labelOf = (definition: FaustModuleDefinition, key: string) => definition.manifest.dsp!.controls![key];

describe('which controls of a released head stay fixed', () => {
  const head: FixedSlot[] = [
    { slot: { slotId: 'world.I.sound.3' }, definition: def('ps.stepSequencer') },
    { slot: { slotId: 'world.I.sound.2' }, definition: def('ps.pitchedPercussion') },
  ];
  const ui = uiOf(head);
  const perc = head[1].definition;
  const panels = (on: boolean) => ({ visual: { rack: [], panels: [{ slotId: 'world.I.sound.3', on: true, show: 'screen' }, { slotId: 'world.I.sound.2', on, show: 'screen' }] } });

  it('keeps every control of a generator a play surface edits', () => {
    const fixed = fixedControls(rackOf(panels(true)), head, ui);
    expect([...fixed].some((path) => path.startsWith('/psHead/s0/'))).toBe(false);
  });

  it('keeps what the screen in play writes, what an axis maps, the expression, and fixes the rest', () => {
    const rack = rackOf({ ...panels(true), axes: { x: { mappings: [{ module: 'world.I.sound.2', parameter: 'decay' }] }, y: { mappings: [] }, z: { mappings: [] } } });
    const fixed = fixedControls(rack, head, ui);
    const writes = screenWrites(perc);
    expect(writes).not.toBe('all');
    for (const key of writes as Set<string>) expect(fixed.has(`/psHead/s1/${labelOf(perc, key)}`)).toBe(false);
    for (const key of ['decay', 'bend', 'mod', 'pressure']) if (labelOf(perc, key)) expect(fixed.has(`/psHead/s1/${labelOf(perc, key)}`)).toBe(false);
    expect(fixed.has(`/psHead/s1/${labelOf(perc, 'attack')}`)).toBe(true);
    expect([...fixed].some((path) => /\/m_velocity_/.test(path))).toBe(true);
  });

  it('fixes a screen\'s controls once its Panel is off', () => {
    const fixed = fixedControls(rackOf(panels(false)), head, ui);
    expect(fixed.has(`/psHead/s1/${labelOf(perc, 'ring')}`)).toBe(true);
  });

  it('keeps a control another body\'s axis maps', () => {
    const moon = { axes: { x: { mappings: [{ module: 'world.I.sound.2', parameter: 'attack' }] }, y: { mappings: [] }, z: { mappings: [] } } };
    const fixed = fixedControls(rackOf(panels(true), moon), head, ui);
    expect(fixed.has(`/psHead/s1/${labelOf(perc, 'attack')}`)).toBe(false);
  });

  it('keeps every control of a module whose screen has handles of its own', () => {
    const chordHead: FixedSlot[] = [{ slot: { slotId: 'world.I.sound.1' }, definition: def('ps.chord') }, head[1]];
    expect(screenWrites(def('ps.chord'))).toBe('all');
    const fixed = fixedControls(rackOf(panels(true)), chordHead, uiOf(chordHead));
    expect([...fixed].some((path) => path.startsWith('/psHead/s0/'))).toBe(false);
  });
});

/** Every key a module's play screen writes when each of its handles is used. */
function screenKeysUsed(definition: FaustModuleDefinition): Set<string> {
  const written = new Set<string>();
  const one = (key: unknown) => { if (typeof key === 'string') written.add(key); };
  const many = (changes: unknown) => { if (changes && typeof changes === 'object') Object.keys(changes).forEach((key) => written.add(key)); };
  const screen = moduleScreenProps(definition, {}, { onParamChange: one, onParamCommit: one, onParamsCommit: many, playing: true }) as Record<string, unknown> | null;
  const frame = { width: 300, height: 200, half: 100, unit: 10, x: 0, y: 0, w: 300, h: 200 };
  const fire = (node: unknown, depth = 0) => {
    if (!node || depth > 6 || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'function' && /^on[A-Z]/.test(key) && !/Audition|Page/.test(key)) {
        for (const arg of [0, 0.5, 1, 3, 'a']) { try { (value as (...a: unknown[]) => void)(arg, arg); } catch { /* a handle that wants a real gesture */ } }
      } else if (typeof value === 'function' && ['sliders', 'taps', 'markers'].includes(key)) {
        try { fire((value as (f: unknown) => unknown)(frame), depth + 1); } catch { /* drawn only with a real frame */ }
      } else fire(value, depth + 1);
    }
  };
  fire(screen);
  return written;
}

describe('the screen rule', () => {
  const heads = MODULE_CATALOG.list().filter((d) => d.manifest.render === 'faust' && ['generator', 'midi', 'instrument'].includes(d.kind)) as FaustModuleDefinition[];

  it.each(heads.map((d) => [d.id, d] as const))('%s: its play screen writes nothing the rule would fix', (_id, definition) => {
    const kept = screenWrites(definition);
    if (kept === 'all') return;
    for (const key of screenKeysUsed(definition)) expect(kept.has(key), key).toBe(true);
  });
});
