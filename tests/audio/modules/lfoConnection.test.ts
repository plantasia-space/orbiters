// @vitest-environment jsdom
/**
 * A module's connection to the Orbiter's LFO bank (`sections.ts`): the module has no LFO of its own,
 * it reads one of the nine, and shows that LFO's controls in place. Which LFO a new slot reads by its
 * place, how the panel draws the bank's controls and where their writes go, what a screen draws.
 */
import { describe, it, expect } from 'vitest';
import { connectionAt, connectionInput, connectionLfo, dimensionPlace, heardValue, lfoGroup, placedParams, placementParams, slotLfoInputs } from '../../../src/audio/modules/sections';
import { modulePanelProps } from '../../../src/audio/modules/panel';
import { validateManifest, freezeManifest, type ModuleManifest } from '../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { applyModulePreset } from '../../../src/presets/preset';
import { panelBank } from './lfoBankFixture';
import type { ModulePanelModes } from 'plantasia.space-design/react/module-components';

const analog = MODULE_CATALOG.get('ps.analog')!;
const subtractive = MODULE_CATALOG.get('ps.subtractive')!;
const INSTRUMENTS = ['ps.analog', 'ps.wavetable', 'ps.fm', 'ps.subtractive', 'ps.sampler'];

const lfoPage = (definition: typeof analog, values: Record<string, string | number> = {}, context = {}, sink?: (key: string, value: number | string) => void) => {
  const props = modulePanelProps(definition, values, { context, onParamChange: sink, onParamCommit: sink });
  // A connection's page: the one with an LFO input among its menus.
  return props.groups.flatMap((group) => group.pages ?? []).filter((page) => (page.modes as readonly ModulePanelModes[] | undefined)?.some((mode) => /Input$/.test(mode.id ?? '')));
};

describe('an LFO connection', () => {
  it('is two parameters, which LFO and its on/off; its page shows the LFO\'s controls, then the module\'s own', () => {
    const group = lfoGroup({ own: [{ key: 'lfoAmount', caption: 'Amount', type: 'float', min: 0, max: 100, default: 100, step: 1, precision: 0, curve: 'lin', reactivity: 'live' }] });
    expect(group.params.map((param) => [param.key, param.default])).toEqual([['lfoInput', '1x'], ['lfoOn', 'on'], ['lfoAmount', 100]]);
    expect(group.params[0]).toMatchObject({ type: 'enum', reactivity: 'live', mappable: false });
    expect(group.strip?.pages[0]).toMatchObject({
      enable: 'lfoOn', menus: ['lfoInput', 'bank:lfo.rateIn'], params: ['bank:lfo.rate', 'bank:lfo.shape', 'bank:lfo.depth', 'lfoAmount'],
    });
    // The input's nine options, groups of three: 1cX … 3cZ.
    expect(group.enums?.[0].options.map((option) => option.text)).toEqual(['1cX', '1cY', '1cZ', '2cX', '2cY', '2cZ', '3cX', '3cY', '3cZ']);
    const manifest = freezeManifest({
      id: 'test.lfo', version: '1.0.0', domain: 'sound', kind: 'effect', type: 'LFO test', label: null, scene: null, wetExport: false, render: 'engine',
      groups: [group],
    } as unknown as ModuleManifest);
    expect(validateManifest(manifest).errors).toEqual([]);
    // A bank control of a connection the group does not have is refused.
    const stray = freezeManifest({ ...manifest, groups: [{ ...group, strip: { ...group.strip!, pages: [{ ...group.strip!.pages[0], params: ['bank:other.rate', 'lfoAmount'] }] } }] } as unknown as ModuleManifest);
    expect(validateManifest(stray).errors.map((issue) => issue.message).join(' ')).toMatch(/bank control/);
  });

  it('every instrument reads the bank: no LFO of its own, a minor version up', () => {
    for (const id of INSTRUMENTS) {
      const definition = MODULE_CATALOG.get(id)!;
      const keys = definition.manifest.groups.flatMap((group) => group.params.map((param) => param.key));
      expect(keys.filter((key) => /(Sync|Shape|Rate|Hz)$/.test(key) && /^(lfo|l)\d?/.test(key)), id).toEqual([]);
      expect(keys.filter((key) => key.endsWith('Input')).length, id).toBeGreaterThan(0);
      expect(definition.version, id).toMatch(/^\d+\.[1-9]\d*\.\d+$/);
    }
  });

  it('a new slot reads its place\'s LFO: dimension n\'s X, and Y for a second connection', () => {
    expect(placementParams(analog.manifest, 'world', 1)).toEqual({});
    expect(placementParams(analog.manifest, 'world', 2)).toEqual({ lfo1Input: '2x', lfo2Input: '2y' });
    expect(placementParams(subtractive.manifest, 'moon', 3)).toEqual({ lfoInput: '3x' });
    // A preset's input is where it was saved: the place wins.
    expect(placedParams(subtractive.manifest, 'world', { lfoInput: '3z', lfoAmount: 40 }, 2)).toEqual({ lfoInput: '2x', lfoAmount: 40 });
    expect(placedParams(subtractive.manifest, 'world', { lfoInput: '3z' }, 1)).toEqual({});
  });

  it('a preset loaded onto a slot keeps the LFOs the slot reads (its dimension\'s own when it stores none); the rest is the preset\'s', () => {
    // The slot reads 2cY by hand: the preset's 3cZ does not travel.
    expect(slotLfoInputs(subtractive.manifest, { lfoInput: '3z', lfoAmount: 40, mix: 20 }, { lfoInput: '2y' }, 2)).toEqual({ lfoInput: '2y', lfoAmount: 40, mix: 20 });
    // A slot that stores none reads its dimension's own, as on add; dimension I's is the default.
    expect(slotLfoInputs(analog.manifest, { lfo1Input: '3z', lfo2Input: '3x' }, {}, 3)).toEqual({ lfo1Input: '3x', lfo2Input: '3y' });
    expect(slotLfoInputs(subtractive.manifest, { lfoInput: '3z' }, {}, 1)).toEqual({});
  });

  it('draws the chosen LFO\'s controls: its rate as it takes it, its Shape and Depth; writes go out as the bank\'s', () => {
    const writes: Array<[string, number | string]> = [];
    const sink = (key: string, value: number | string) => { writes.push([key, value]); };
    const bank = panelBank({ '2y': { rateIn: 'beats', beats: 9, shape: 0.6, depth: 0.5 }, '1x': { rateIn: 'hz', hz: 3.5 } });
    const [lfo1, lfo2] = lfoPage(analog, { lfo2Input: '2y' }, { lfoBank: bank }, sink);
    expect(lfo1.controls.map((control) => control.id)).toEqual(['bank:lfo1.hz', 'bank:lfo1.shape', 'bank:lfo1.depth', 'lfo1Amount']);
    expect(lfo1.controls[0]).toMatchObject({ value: 3.5, log: true });
    expect(lfo1.controls[0].format!(3.5)).toBe('3.50 Hz');
    expect(lfo2.controls.map((control) => control.id)).toEqual(['bank:lfo2.beats', 'bank:lfo2.shape', 'bank:lfo2.depth', 'lfo2Amount']);
    expect(lfo2.controls[0]).toMatchObject({ kind: 'stepped', value: 9 });
    expect(lfo2.controls[0].format!(9)).toBe('1/8');
    expect(lfo2.controls[1].format!(0.6)).toBe('Square');
    expect(lfo2.controls[2].format!(0.5)).toBe('50 %');
    expect(lfo2.controls[0].hint).toMatch(/^2cY's rate: shared by everything that reads 2cY\./);
    // Two things named apart: the slot (LFO 1, LFO 2), then the bank LFO plugged into it.
    expect([lfo1.title, lfo2.title]).toEqual(['LFO 1 · 1cX', 'LFO 2 · 2cY']);
    // The input, the rate in (the bank's menu) and the tab's switch.
    const modes = lfo2.modes as readonly ModulePanelModes[];
    expect(modes.map((mode) => mode.id)).toEqual(['lfo2Input', 'bank:lfo2.rate-in', 'lfo2On']);
    expect(modes[1]).toMatchObject({ value: 'beats', menu: true });
    expect(modes[1].options.map((option) => option.value)).toEqual(['hz', 'beats']);
    lfo2.controls[1].onValueChange!(0.2);
    modes[1].onValueChange!('hz');
    expect(writes).toEqual([['bank:lfo2.shape', 0.2], ['bank:lfo2.rate-in', 'hz']]);
  });

  it('a body of the World is its octaves, stepped', () => {
    const bank = { ...panelBank({ '1x': { rateIn: 'mass', octave: 2 } }), bodyRates: { mass: 0.01 } };
    const [lfo1] = lfoPage(analog, {}, { lfoBank: bank });
    expect(lfo1.controls[0]).toMatchObject({ id: 'bank:lfo1.octave', kind: 'stepped', value: 2 });
    expect(lfo1.controls[0].format!(-1)).toBe('×½');
    expect(lfo1.controls[0].format!(2)).toBe('×4');
  });

  it('a screen draws the LFO the connection reads, at its Depth, and nothing while it is off', () => {
    const context = { lfoBank: panelBank({ '1x': { rateIn: 'hz', hz: 1, depth: 0.5 } }) };
    expect(connectionAt({}, context, 'lfo', 0.25)).toBeCloseTo(0.5, 5);
    expect(connectionAt({ lfoOn: 'off' }, context, 'lfo', 0.25)).toBe(0);
    expect(connectionAt({ lfoInput: '2x' }, context, 'lfo', 0.25)).not.toBeCloseTo(0.5, 2);
  });

  it('a preset made before the bank loads without the LFO it no longer has', () => {
    const slot = { slotId: 's1', moduleId: 'ps.subtractive', moduleVersion: subtractive.version, params: {} };
    const loaded = applyModulePreset(slot, {
      format: 'plantasia.orb', formatVersion: 1, kind: 'module', name: 'Old', createdAt: '2026-10-01T00:00:00.000Z',
      module: { moduleId: 'ps.subtractive', moduleVersion: '3.0.0', params: { lfoSync: 'off', lfoHz: 4, lfoShape: 'square', lfoRate: 3, lfoAmount: 40 } },
    } as never, MODULE_CATALOG);
    expect(loaded.params).toEqual({ lfoAmount: 40 });
    expect(loaded.moduleVersion).toBe('3.1.0');
  });
});

describe('the matrix names the LFO slot and the bank LFO in it', () => {
  const modulation = (definition: typeof analog, values: Record<string, string> = {}) => modulePanelProps(definition, values, { context: { lfoBank: panelBank({}) } })
    .groups.find((group) => group.id === 'matrix')!.pages![0].table!;

  it('Analog and Wavetable: LFO 1 · 1cX, LFO 2 · 1cY, following the input; the cells\' hints say the same', () => {
    expect(modulation(analog).columns.map((column) => column.caption)).toEqual(['LFO 1 · 1cX', 'LFO 2 · 1cY']);
    expect(modulation(analog, { lfo1Input: '2z' }).columns[0].caption).toBe('LFO 1 · 2cZ');
    const wavetable = MODULE_CATALOG.get('ps.wavetable')!;
    expect(modulation(wavetable).columns.map((column) => column.caption)).toEqual(['Env', 'LFO 1 · 1cX', 'LFO 2 · 1cY']);
    const cell = modulation(analog).rows[0].cells[0] as { control?: { label: string; hint?: string } };
    expect(cell.control!.label).toBe('LFO 1 · 1cX');
    expect(cell.control!.hint).toMatch(/^LFO 1 · 1cX › .*how far LFO 1 · 1cX, −1 … 1 moves/);
  });
});

describe('a module offers only the LFOs of the dimensions that exist', () => {
  const at = (dimensions: number, place = 1) => ({ lfoBank: { ...panelBank({ '1x': { rateIn: 'hz', hz: 2 }, '3y': { rateIn: 'hz', hz: 5 } }), dimensions, place } });
  const inputMenu = (values: Record<string, string>, context: object) => (lfoPage(subtractive, values, context)[0].modes as readonly ModulePanelModes[])
    .find((mode) => mode.id === 'lfoInput')!;

  it('its input menu lists dimension n\'s X Y Z for each dimension the Orbiter has', () => {
    expect(inputMenu({}, at(1)).options.map((option) => option.value)).toEqual(['1x', '1y', '1z']);
    expect(inputMenu({}, at(2)).options.map((option) => option.value)).toEqual(['1x', '1y', '1z', '2x', '2y', '2z']);
    expect(inputMenu({}, at(3)).options).toHaveLength(9);
    // Nothing said (a harness, the standalone chain): all nine.
    expect(inputMenu({}, {}).options).toHaveLength(9);
  });

  it('one stored on 3cY in an Orbiter of one dimension reads its place\'s LFO: the menu, the controls and the screen', () => {
    const menu = inputMenu({ lfoInput: '3y' }, at(1));
    expect(menu.value).toBe('1x');
    // The option it reads names the stored one, short, in one spelling; the others are just their names.
    expect(menu.options.map((option) => option.name ?? option.label.split(' · ').pop())).toEqual(['1cX (3cY off)', '1cY', '1cZ']);
    expect(menu.options.every((option) => !/LFO \d|(?<!\d)c[XYZ]|\d [XYZ]/.test(`${option.label} ${option.name ?? ''}`))).toBe(true);
    const [page] = lfoPage(subtractive, { lfoInput: '3y' }, at(1));
    expect(page.controls[0]).toMatchObject({ id: 'bank:lfo.hz', value: 2 });
    expect(page.controls[0].hint).toMatch(/^1cX's rate/);
    expect(page.title).toBe('LFO · 1cX');
    expect(connectionLfo({ lfoInput: '3y' }, at(1), 'lfo').id).toBe('1x');
    expect(connectionAt({ lfoInput: '3y' }, at(1), 'lfo', 0.125)).toBeCloseTo(connectionAt({ lfoInput: '1x' }, at(1), 'lfo', 0.125), 6);
    // A slot of dimension II with two dimensions reads 2cX; with dimension III back, 3cY again.
    expect(connectionInput(subtractive.manifest, { lfoInput: '3y' }, 'lfo', { dimensions: 2, place: 2 })).toBe('2x');
    expect(connectionLfo({ lfoInput: '3y' }, at(3), 'lfo').id).toBe('3y');
    expect(inputMenu({ lfoInput: '3y' }, at(3))).toMatchObject({ value: '3y' });
  });

  it('a Moon module in dimension III reads 3cX even on a World of one: the Moon makes three dimensions', () => {
    // The hand-off counts the body with the most (`lfoDimensionsOf`): a Moon of three gives 3.
    const moon3 = at(3, 3);
    expect(placementParams(subtractive.manifest, 'moon', 3)).toEqual({ lfoInput: '3x' });
    expect(connectionLfo({ lfoInput: '3x' }, moon3, 'lfo').id).toBe('3x');
    expect(heardValue(subtractive.manifest, 'lfoInput', '3x', { dimensions: 3, place: 3 })).toBe('3x');
    expect(inputMenu({ lfoInput: '3x' }, moon3)).toMatchObject({ value: '3x' });
    expect(lfoPage(subtractive, { lfoInput: '3x' }, moon3)[0].title).toBe('LFO · 3cX');
    // Its place always exists, so a stored LFO of a dimension that doesn't reads the place's own.
    expect(connectionInput(subtractive.manifest, { lfoInput: '3y' }, 'lfo', { dimensions: 2, place: 2 })).toBe('2x');
  });

  it('a slot whose own dimension is switched off while its panel shows reads that axis of the last dimension, on offer', () => {
    // A Moon III module, the Moon back to one dimension: its place is past the count.
    const menu = inputMenu({ lfoInput: '3x' }, at(1, 3));
    expect(menu.value).toBe('1x');
    expect(menu.options.map((option) => option.value)).toContain(menu.value);
    const [page] = lfoPage(subtractive, { lfoInput: '3x' }, at(1, 3));
    expect(page.title).toBe('LFO · 1cX');
    expect(page.controls[0]).toMatchObject({ id: 'bank:lfo.hz', value: 2 });
    expect(heardValue(analog.manifest, 'lfo2Input', '3y', { dimensions: 2, place: 3 })).toBe('2y');
  });

  it('the unit hears the LFO it reads; a second connection\'s place is its Y', () => {
    expect(heardValue(subtractive.manifest, 'lfoInput', '3y', { dimensions: 1, place: 1 })).toBe('1x');
    expect(heardValue(subtractive.manifest, 'lfoInput', '3y', { dimensions: 3, place: 1 })).toBe('3y');
    expect(heardValue(analog.manifest, 'lfo2Input', '3z', { dimensions: 2, place: 2 })).toBe('2y');
    expect(heardValue(subtractive.manifest, 'lfoAmount', 40, { dimensions: 1, place: 1 })).toBe(40);
    expect([dimensionPlace('EW::II'), dimensionPlace('moon:III'), dimensionPlace('I'), dimensionPlace(undefined)]).toEqual([2, 3, 1, 1]);
  });
});

