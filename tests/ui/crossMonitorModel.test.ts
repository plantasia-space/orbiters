// Play's monitor: one value per axis, the Panels that are on in their order (screens or range lines,
// mapped or not), and the words a toggle's flip leaves.
import { describe, expect, it } from 'vitest';
import { crossMonitor, toggleLabel, toggleWords } from '../../src/ui/react/regions/crossMonitorModel';
import { NO_VOICE_AXES, heldAtRest, type VoiceAxes } from '../../src/audio/modules/axisNames';
import { NO_MAPPINGS, type AxisMapping } from '../../src/audio/modules/axisMapping';
import type { EngineModuleSlot } from '../../src/ui/react/engine/engineTypes';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import type { DevicePanel } from '../../src/rack';

const map = (module: string, parameter: string, min: number, equilibrium: number, max: number, extra: Partial<AxisMapping> = {}): AxisMapping =>
  ({ module, parameter, min, equilibrium, max, curveLow: 'lin', curveHigh: 'lin', ...extra });

const chain: EngineModuleSlot[] = [
  { slotId: 'c', moduleId: 'ps.bitcrusher', params: { drive: 24, resolution: 12, mode: 'hold' }, bypass: 0 },
  { slotId: 'f', moduleId: 'ps.multimodeFilter', params: { cutoff: 1200, resonance: 20, lfoOn: 'on', envEnabled: 'off' }, bypass: 1 },
];
const at = { x: 90, y: -45, z: 0 };

const axes = (over: Partial<VoiceAxes>): VoiceAxes => ({ ...NO_VOICE_AXES, ...over });
const panel = (slotId: string, show: DevicePanel['show'] = 'screen', on = true): DevicePanel => ({ slotId, on, show });
const hasFilter = MODULE_CATALOG.get('ps.multimodeFilter') ? it : it.skip;

describe('cross monitor', () => {
  it('reads one parameter as its value, several as the knob, none as a dash', () => {
    const m = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, x: [map('c', 'drive', 0, 12, 48)], y: [map('c', 'drive', 0, 0, 1), map('c', 'resolution', 24, 24, 2)] } }), chain, at);
    expect(m.values).toEqual({ x: '+24.0 dB', y: '-45°', z: '—' });
  });

  it('draws a range line per mapped parameter, where it rests and where it is, and a muted one without its value', () => {
    const drive = map('c', 'drive', 0, 12, 48);
    const m = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, x: [drive, map('c', 'resolution', 24, 24, 2)] }, muted: ['c:resolution'], panels: [panel('c', 'mapping')] }), chain, at);
    expect(m.places[0].lines[0]).toMatchObject({ label: 'Bitcrusher · Drive', value: '+24.0 dB', position: 0.5, rest: 0.25, muted: false });
    expect(m.places[0].lines[1]).toMatchObject({ value: 'muted', muted: true });
  });

  hasFilter('shows the Panels that are on, in their order, mapped or not, each as it says', () => {
    const m = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, x: [map('c', 'drive', 0, 12, 48)] }, panels: [panel('f'), panel('c', 'mapping')] }), chain, at);
    expect(m.places.map((place) => [place.id, place.name, !!place.screen, place.lines.length])).toEqual([['f', 'Multimode filter', true, 0], ['c', 'Bitcrusher', false, 1]]);
  });

  hasFilter('leaves out a Panel that is off, and keeps its value on the axis', () => {
    const m = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, x: [map('f', 'cutoff', 300, 1200, 12000)] }, panels: [panel('c'), panel('f', 'screen', false)] }), chain, at);
    expect(m.places.map((place) => place.id)).toEqual(['c']);
    expect(m.values.x).toBe('1.20 kHz');
  });

  hasFilter("gathers a module's lines from every axis that maps it, axis by axis, for when its screen has no room", () => {
    const mappings = { ...NO_MAPPINGS, x: [map('f', 'cutoff', 300, 1200, 12000)], y: [map('f', 'resonance', 5, 20, 70)] };
    const m = crossMonitor(axes({ mappings, panels: [panel('f')] }), chain, at);
    expect(m.places[0].lines.map((line) => line.label)).toEqual(['Multimode filter · Cutoff', 'Multimode filter · Resonance']);
  });

  it('gives at most six Panels a place', () => {
    const many = Array.from({ length: 8 }, (_, n) => ({ slotId: `c${n}`, moduleId: 'ps.bitcrusher', params: {}, bypass: 0 }));
    expect(crossMonitor(axes({ panels: many.map((slot) => panel(slot.slotId)) }), many, at).places).toHaveLength(6);
  });

  it("holds a muted mapping at rest in the voice, and leaves the rest alone", () => {
    const x = [map('c', 'drive', 0, 12, 48), map('c', 'resolution', 24, 24, 2)];
    const held = heldAtRest({ ...NO_MAPPINGS, x }, ['c:drive']);
    expect(held.x[0]).toMatchObject({ min: 12, equilibrium: 12, max: 12 });
    expect(held.x[1]).toBe(x[1]);
    expect(heldAtRest(NO_MAPPINGS, [])).toBe(NO_MAPPINGS);
  });

  (MODULE_CATALOG.get('ps.multimodeFilter') ? it : it.skip)('says what a toggle left its switches as, and names it after its first switch', () => {
    const toggles = [{ x: [{ module: 'f', parameter: 'lfoOn' }, { module: 'f', parameter: 'envEnabled', inverse: true as const }], y: [{ module: 'f', parameter: 'bypass' }], z: [] }];
    const a = axes({ toggles });
    expect(toggleWords(a, chain, 'x')).toBe('LFO on · Envelope off');
    expect(toggleWords(a, chain, 'y')).toBe('Multimode filter bypassed');
    expect(toggleWords(a, chain, 'z')).toBe('');
    expect(toggleLabel(a, chain, 'x')).toBe('LFO +1');
    expect(toggleLabel(a, chain, 'y')).toBe('Multimode bypass');
    expect(toggleLabel(axes({ toggles, toggleNames: [{ z: 'Dry' }] }), chain, 'z')).toBe('Dry');
  });
});

describe("a Panel's name in the monitor", () => {
  it("is its panel's where the dimension sits: one Channel a World or a Moon channel, screen or note alike", () => {
    const strip = [{ slotId: 'ch', moduleId: 'ps.channel', params: {}, bypass: 0 }];
    const names = (body?: 'world' | 'moon', show: DevicePanel['show'] = 'screen') =>
      crossMonitor(axes({ panels: [panel('ch', show)] }), strip as never, at, 'muted', null, body).places.map((p) => p.name);
    expect(names('world')).toEqual(['World channel']);
    expect(names('moon')).toEqual(['Moon channel']);
    expect(names('moon', 'mapping')).toEqual(['Moon channel']);
  });
});
