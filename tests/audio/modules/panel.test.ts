// @vitest-environment node
// A module's panel, built from its definition alone.
import { describe, it, expect, vi } from 'vitest';

import type { ModulePanelGroup, ModulePanelModes } from 'plantasia.space-design/react/module-components';

import { createPanelMemo, formatParam, modulePanelProps, withGroupReadings } from '../../../src/audio/modules/panel';
import subtractiveModule from '../../../src/audio/modules/instruments/subtractive/latest';
import { outputGroup } from '../../../src/audio/modules/sections';
import compressorModule from '../../../src/audio/modules/audio-effects/compressor/latest';
import saturatorModule from '../../../src/audio/modules/audio-effects/saturator/latest';
import { isNumberParam, type ModuleParam, type NumberParam } from '../../../src/audio/modules/schema';
import bitcrusherModule from '../../../src/audio/modules/audio-effects/bitcrusher/latest';
import oneReverbModule from '../../../src/audio/modules/audio-effects/one/reverb/latest';

/** formatParam reads only a parameter's unit, precision and display; these tests give just those. */
const param = (fields: Partial<NumberParam>): NumberParam => fields as NumberParam;

/** A group with one enum carries its modes as a single set. */
function singleModes(modes: ModulePanelGroup['modes']): ModulePanelModes {
  if (!modes || 'length' in modes) throw new Error('expected one set of modes');
  return modes;
}

function numberParam(p: ModuleParam): NumberParam {
  if (!isNumberParam(p)) throw new Error(`${p.key} is not a number`);
  return p;
}

describe('formatParam', () => {
  it('signs a dB display with a true minus', () => {
    const db = formatParam(param({ unit: 'dB', precision: 1, display: 'db' }));
    expect(db(-6)).toBe('−6.0 dB');
    expect(db(12)).toBe('+12.0 dB');
    expect(db(0)).toBe('0.0 dB');
  });

  it('writes a multiplier against the number, and other units after a space', () => {
    expect(formatParam(param({ unit: '×', precision: 0 }))(10)).toBe('10×');
    expect(formatParam(param({ unit: 'bit', precision: 0 }))(6)).toBe('6 bit');
    expect(formatParam(param({ unit: '%', precision: 0 }))(100)).toBe('100 %');
    expect(formatParam(param({ precision: 2 }))(0.5)).toBe('0.50');
  });

  it('signs a dB display, its unit after the value', () => {
    const db = formatParam(param({ unit: 'dB', precision: 1, display: 'db' }));
    expect(db(3)).toBe('+3.0 dB');
    expect(db(-6)).toBe('−6.0 dB');
    expect(db(0)).toBe('0.0 dB');
  });
});

describe('modulePanelProps (bitcrusher)', () => {
  it('lays out the manifest: its type, kind, groups in order, and the enum as mode buttons', () => {
    const panel = modulePanelProps(bitcrusherModule, {});
    expect(panel).toMatchObject({ name: 'Bitcrusher', sub: undefined, kind: 'audio-effect' });
    expect(panel.groups.map((group) => group.title)).toEqual(['Distortion', 'Crush', 'Output']);
    const [distortion] = panel.groups;
    expect(distortion.modes).toMatchObject({ label: 'Mode', value: 'clip' });
    expect(singleModes(distortion.modes).options.map((option) => option.icon)).toEqual(['fold', 'clip', 'wrap']);
    expect(distortion.controls.map((control) => control.id)).toEqual(['clipLevel', 'drive']);
  });

  it('puts each parameter on the control that fits it, with the standard Output section', () => {
    const [, crush, output] = modulePanelProps(bitcrusherModule, {}).groups;
    expect(crush).toMatchObject({ stack: true });
    // Resolution is the module's primary: its 88 px knob, before the rest.
    expect([crush.hero, ...crush.controls].map((control) => [control!.id, control!.kind])).toEqual([['resolution', 'stepped'], ['downsample', 'box']]);
    expect(output).toMatchObject({ title: 'Output', stack: true });
    expect(output.controls.map((control) => [control.id, control.kind, control.label])).toEqual([
      ['mix', 'knob-s', 'Dry/wet'], ['trim', 'knob-s', 'Level'],
    ]);
    const trim = output.controls[1];
    expect(trim).toMatchObject({ min: -24, max: 12, origin: 'center' });
    expect(trim.format!(3)).toBe('+3.0 dB');
  });

  it('gives each control its range, step, default and curve', () => {
    const controls = modulePanelProps(bitcrusherModule, {}).groups.flatMap((group) => group.controls);
    const byId = Object.fromEntries(controls.map((control) => [control.id, control]));
    expect(byId.drive).toMatchObject({ min: 0, max: 48, step: 0.01, precision: 1, defaultValue: 0, log: false });
    expect(byId.downsample).toMatchObject({ min: 1, max: 100, step: 1, log: true });
    expect(byId.downsample.format!(10)).toBe('10×');
  });

  it('reads stored values over defaults and sends changes by manifest key', () => {
    const onParamChange = vi.fn();
    const onParamCommit = vi.fn();
    const panel = modulePanelProps(bitcrusherModule, { resolution: 8, mode: 'wrap' }, { onParamChange, onParamCommit });
    const resolution = panel.groups[1].hero!;
    expect(resolution.value).toBe(8);
    resolution.onValueChange!(6);
    resolution.onValueCommit!(6);
    expect(onParamChange).toHaveBeenCalledWith('resolution', 6);
    expect(onParamCommit).toHaveBeenCalledWith('resolution', 6);
    // A mode press is one discrete edit: it changes and commits at once.
    singleModes(panel.groups[0].modes).onValueChange!('fold');
    expect(onParamChange).toHaveBeenCalledWith('mode', 'fold');
    expect(onParamCommit).toHaveBeenCalledWith('mode', 'fold');
  });

  it('draws the screen from the same values', () => {
    const panel = modulePanelProps(bitcrusherModule, { resolution: 8 });
    expect(panel.screen!.stateLabel).toBe('Crushed');
    expect(modulePanelProps(bitcrusherModule, {}, { bypassed: true }).screen!.state).toBe('bypassed');
  });

  it('lets a host that only listens for commits pick a mode', () => {
    const onParamCommit = vi.fn();
    singleModes(modulePanelProps(bitcrusherModule, {}, { onParamCommit }).groups[0].modes).onValueChange!('wrap');
    expect(onParamCommit).toHaveBeenCalledWith('mode', 'wrap');
  });

  it('is read-only without handlers', () => {
    const panel = modulePanelProps(bitcrusherModule, {});
    expect(singleModes(panel.groups[0].modes).onValueChange).toBeUndefined();
    expect(panel.groups[0].controls[0].onValueChange).toBeUndefined();
  });
});

describe('modulePanelProps with a memo', () => {
  const build = (values: Record<string, number | string>, onParamChange: (key: string, value: number | string) => void, memo = createPanelMemo()) => ({
    memo, groups: modulePanelProps(subtractiveModule, values, { memo, onParamChange }).groups,
  });
  const byId = (groups: ModulePanelGroup[], id: string) => groups.find((g) => g.id === id)!;

  it('keeps every group and control a move didn\'t change, and gives the moved one a new object', () => {
    const { memo, groups: first } = build({ cutoff: 2000 }, () => {});
    const { groups: second } = build({ cutoff: 1500 }, () => {}, memo);
    expect(byId(second, 'osc')).toBe(byId(first, 'osc'));
    expect(byId(second, 'amp')).toBe(byId(first, 'amp'));
    expect(byId(second, 'filter')).not.toBe(byId(first, 'filter'));
    const cutoff = (groups: ModulePanelGroup[]) => byId(groups, 'filter').controls.find((c) => c.id === 'cutoff')!;
    const resonance = (groups: ModulePanelGroup[]) => byId(groups, 'filter').controls.find((c) => c.id === 'resonance')!;
    expect(cutoff(second)).not.toBe(cutoff(first));
    expect(cutoff(second).value).toBe(1500);
    expect(resonance(second)).toBe(resonance(first));
  });

  it('never keeps a control across another module or another key', () => {
    const { memo, groups: first } = build({}, () => {});
    const other = modulePanelProps(compressorModule, {}, { memo, onParamChange: () => {} }).groups;
    expect(other.flatMap((g) => g.controls)).not.toContain(first[0].controls[0]);
    expect(memo.definition).toBe(compressorModule);
  });

  it('a kept control\'s closures reach the latest handler', () => {
    const older = vi.fn();
    const newer = vi.fn();
    const { memo, groups: first } = build({}, older);
    const { groups: second } = build({}, newer, memo);
    expect(byId(second, 'osc')).toBe(byId(first, 'osc'));
    byId(second, 'osc').controls[0].onValueChange?.(30);
    expect(newer).toHaveBeenCalledWith(byId(second, 'osc').controls[0].id, 30);
    expect(older).not.toHaveBeenCalled();
  });
});

describe('outputGroup', () => {
  it('builds the standard Output section, frozen all the way down, with per-module overrides', async () => {
    const { outputGroup } = await import('../../../src/audio/modules/sections');
    const group = outputGroup({ mix: false, trim: { min: -12, max: 12, knob: { origin: 'center', originValue: 0 } } });
    expect(group).toMatchObject({ id: 'output', caption: 'Output', stack: true });
    expect(group.params.map((param) => param.key)).toEqual(['trim']);
    expect(group.params[0]).toMatchObject({ min: -12, max: 12, control: 'knob-s', display: 'db', caption: 'Level' });
    expect(Object.isFrozen(numberParam(group.params[0]).knob)).toBe(true);
    expect(Object.isFrozen(group.params)).toBe(true);
  });
});

describe('outputGroup with Makeup', () => {
  it('puts Makeup first, then Dry/wet and Level, in a row', () => {
    const group = outputGroup({ makeup: { default: 3 } });
    expect(group.params.map((p) => p.key)).toEqual(['makeup', 'mix', 'trim']);
    expect(group.params[0]).toMatchObject({ caption: 'Makeup', unit: 'dB', default: 3, min: 0, max: 24, display: 'db', control: 'knob-s' });
    expect(group.stack).toBe(false);
  });
});

describe('screen controls', () => {
  it('reads, not drags, what an axis drives; bypassed, it drags as the knobs do', () => {
    const write = { onParamChange: vi.fn(), onParamCommit: vi.fn(), onParamsCommit: vi.fn() };
    const free = modulePanelProps(compressorModule, {}, write).screen;
    expect(free?.corners?.topLeft?.control).toMatchObject({ kind: 'drag' });
    expect((free?.corners?.topLeft?.control as { onChange?: unknown }).onChange).toBeTypeOf('function');
    const driven = modulePanelProps(compressorModule, {}, { ...write, mappings: { ratio: { axis: 'x' } } }).screen;
    expect((driven?.corners?.topLeft?.control as { onChange?: unknown }).onChange).toBeUndefined();
    expect((driven?.corners?.topRight?.control as { onChange?: unknown }).onChange).toBeTypeOf('function');
    const off = modulePanelProps(compressorModule, {}, { ...write, bypassed: true }).screen;
    expect((off?.corners?.topRight?.control as { onChange?: unknown }).onChange).toBeDefined();
    expect(off?.crosshairs?.[0].onChange).toBeDefined();
  });

  it('a One screen\'s one control is its top-left number, Amount: no other corner, dragged on its knob\'s range', () => {
    const write = { onParamChange: vi.fn(), onParamCommit: vi.fn() };
    const corners = modulePanelProps(oneReverbModule, { amount: 40 }, write).screen?.corners;
    expect(Object.keys(corners ?? {})).toEqual(['topLeft']);
    expect(corners?.topLeft?.label).toBe('Amount');
    const control = corners?.topLeft?.control as { at: number; onChange: (at: number) => void };
    expect(control.at).toBeCloseTo(0.7);
    control.onChange(0);
    control.onChange(1);
    expect(write.onParamChange.mock.calls).toEqual([['amount', -100], ['amount', 100]]);
  });

  it('names a choice by its word in the caption rows, and keeps a step back to the start', () => {
    const commit = vi.fn();
    const mode = modulePanelProps(bitcrusherModule, { mode: 'clip' }, { onParamCommit: commit }).screen?.corners?.topLeft;
    expect(mode?.value).toBe('Clip');
    const control = mode?.control as { onChange: (at: number) => void };
    control.onChange(0);
    control.onChange(0.5);
    expect(commit.mock.calls.map((c) => c[1])).toEqual(['fold', 'clip']);
  });
});

describe('group readings', () => {
  it('reads only while the unit reports, and gives only the reading group a new object', () => {
    const { groups } = modulePanelProps(compressorModule, {});
    expect(groups.every((group) => group.reading === undefined)).toBe(true);
    const read = withGroupReadings(compressorModule, groups, {}, { gainReduction: 6, levels: 0 });
    expect(read[0]).toMatchObject({ id: 'detector', reading: { value: 6, max: 24, text: '6.0 dB' } });
    expect(read.slice(1)).toEqual(groups.slice(1));
    read.slice(1).forEach((group, i) => expect(group).toBe(groups[i + 1]));
    // A panel built with its readings while playing carries it too.
    const live = modulePanelProps(compressorModule, {}, { playing: true, readings: { gainReduction: 3 } });
    expect(live.groups[0].reading?.text).toBe('3.0 dB');
  });

  it("passes a module's own width to its panel", () => {
    expect(modulePanelProps(saturatorModule, {}).width).toBe(340);
    expect(modulePanelProps(compressorModule, {})).not.toHaveProperty('width');
  });
});
