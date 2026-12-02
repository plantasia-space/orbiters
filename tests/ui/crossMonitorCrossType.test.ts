// Play's monitor once either kind may drive either control: an axis that flips a switch reads on or
// off (and its line sits at one end), a toggle that sets a number leaves its value in the words.
import { describe, expect, it } from 'vitest';
import { crossMonitor, toggleWords } from '../../src/ui/react/regions/crossMonitorModel';
import { NO_VOICE_AXES, autoAxisName, type VoiceAxes } from '../../src/audio/modules/axisNames';
import { NO_MAPPINGS, type AxisMapping } from '../../src/audio/modules/axisMapping';
import type { EngineModuleSlot } from '../../src/ui/react/engine/engineTypes';

const flip = (module: string, parameter: string, extra: Partial<AxisMapping> = {}): AxisMapping =>
  ({ module, parameter, min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin', threshold: 0.5, ...extra });
const chain: EngineModuleSlot[] = [
  { slotId: 'c', moduleId: 'ps.bitcrusher', params: { drive: 24, resolution: 12 }, bypass: 0 },
  { slotId: 'f', moduleId: 'ps.multimodeFilter', params: { cutoff: 1200, lfoOn: 'on' }, bypass: 1 },
];
const axes = (over: Partial<VoiceAxes>): VoiceAxes => ({ ...NO_VOICE_AXES, ...over });
const at = { x: 90, y: -90, z: 0 };

describe('an axis that flips a switch', () => {
  it('reads on or off on its row, as the module runs it', () => {
    const x = [flip('f', 'lfoOn')];
    const m = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, x, y: [flip('f', 'bypass')] } }), chain, at);
    expect(m.values.x).toBe('on');
    expect(m.values.y).toBe('bypassed');
    // The name the knob carries beside that value.
    expect(autoAxisName(x, chain)).toBe('LFO');
  });

  it('falls back to where the axis stands when the module is not running it', () => {
    const bare = [{ slotId: 'c', moduleId: 'ps.bitcrusher', params: {}, bypass: undefined }] as never;
    const mappings = { ...NO_MAPPINGS, x: [flip('c', 'bypass')], y: [flip('c', 'bypass')], z: [flip('c', 'bypass', { inverse: true })] };
    const m = crossMonitor(axes({ mappings }), bare, at);
    // x at 90° is past the middle: on. y at −90° is below it: off. z, at rest, is on neither side.
    expect([m.values.x, m.values.y, m.values.z]).toEqual(['bypassed', 'in', 'in']);
    const low = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, y: [flip('c', 'bypass', { inverse: true })] } }), bare, at);
    expect(low.values.y).toBe('bypassed');
  });

  it('draws a line at one end, where it rests, and holds a muted one at rest', () => {
    const mappings = { ...NO_MAPPINGS, x: [flip('f', 'lfoOn'), flip('c', 'bypass', { threshold: 0.25 })] };
    const panels = [{ slotId: 'f', on: true, show: 'mapping' as const }, { slotId: 'c', on: true, show: 'mapping' as const }];
    const m = crossMonitor(axes({ mappings, muted: ['c:bypass'], panels }), chain, at);
    expect(m.places.flatMap((module) => module.lines)[0]).toMatchObject({ label: 'Multimode filter · LFO', value: 'on', position: 1, rest: 0, muted: false });
    expect(m.places.flatMap((module) => module.lines)[1]).toMatchObject({ value: 'muted', muted: true });
  });

  it('reads the knob when it drives several things', () => {
    const m = crossMonitor(axes({ mappings: { ...NO_MAPPINGS, x: [flip('f', 'lfoOn'), flip('c', 'bypass')] } }), chain, at);
    expect(m.values.x).toBe('90°');
  });
});

describe('a toggle that sets a number', () => {
  const toggles = (x: { module: string; parameter: string }[]) => axes({ toggles: [{ x, y: [], z: [] }] });

  it("leaves the number's value in its words, beside the switches it flips", () => {
    expect(toggleWords(toggles([{ module: 'c', parameter: 'drive' }, { module: 'f', parameter: 'lfoOn' }]), chain, 'x')).toBe('Drive +24.0 dB · LFO on');
  });

  it('says nothing for a target the chain does not run', () => {
    expect(toggleWords(toggles([{ module: 'gone', parameter: 'drive' }]), chain, 'x')).toBe('');
  });
});
