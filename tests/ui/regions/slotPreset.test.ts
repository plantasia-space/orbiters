/**
 * A module preset loaded onto a running slot in play: every parameter is written (a play edit only
 * overwrites what it names), the slot keeps its LFO wiring, and a preset of another module is refused.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { listParams } from '../../../src/audio/modules/schema';
import { lfoInputDefaults } from '../../../src/audio/modules/sections';
import { createModulePreset } from '../../../src/presets';
import { slotPresetEdits } from '../../../src/ui/react/regions/slotPreset';

const MODULE = 'ps.bitcrusher';
const definition = MODULE_CATALOG.get(MODULE)!;
const manifest = definition.manifest;
const version = (manifest as { version?: string }).version ?? '1.0.0';
const numeric = listParams(manifest).map(({ param }) => param).filter((param) => !param.monitor && typeof param.default === 'number');
const lfoKeys = [...lfoInputDefaults(manifest).keys()];
const plain = numeric.filter((param) => !lfoKeys.includes(param.key));

describe('a module preset in play', () => {
  it('writes every parameter: one the preset leaves at its default goes back to it', () => {
    const [moved, kept] = plain;
    const preset = createModulePreset('Moved', { slotId: 'p', moduleId: MODULE, moduleVersion: version, params: { [kept.key]: (kept.default as number) + 1 } });
    const slot = { slotId: 's1', moduleId: MODULE, params: { [moved.key]: (moved.default as number) + 1 } };
    const [{ slotId, edit }] = slotPresetEdits([slot], slot, preset);
    expect(slotId).toBe('s1');
    expect(edit.values?.[moved.key]).toBe(moved.default);
    expect(edit.values?.[kept.key]).toBe((kept.default as number) + 1);
    for (const param of plain) expect(edit.values).toHaveProperty(param.key);
  });

  it("keeps the slot's LFO inputs: the wiring is the Orbiter's, not the patch's", () => {
    const wired = [...MODULE_CATALOG.list({ kind: 'effect' }), ...MODULE_CATALOG.list({ kind: 'instrument' })]
      .find((item) => lfoInputDefaults(item.manifest).size > 0)!;
    expect(wired).toBeTruthy();
    const [[key, fallback]] = [...lfoInputDefaults(wired.manifest)];
    const other = ['lfo1', 'lfo2', 'lfo3'].find((id) => id !== fallback)!;
    const slot = { slotId: 's1', moduleId: wired.id, params: { [key]: other } };
    const preset = createModulePreset('Any', { slotId: 'p', moduleId: wired.id, moduleVersion: (wired.manifest as { version?: string }).version ?? '1.0.0', params: {} });
    const [{ edit }] = slotPresetEdits([slot], slot, preset);
    expect(edit.values?.[key]).toBe(other);
  });

  it('refuses a preset of another module', () => {
    const other = [...MODULE_CATALOG.list({ kind: 'effect' })].find((item) => item.id !== MODULE)!;
    const otherVersion = (other.manifest as { version?: string }).version ?? '1.0.0';
    const preset = createModulePreset('Other', { slotId: 'p', moduleId: other.id, moduleVersion: otherVersion, params: {} });
    const slot = { slotId: 's1', moduleId: MODULE, params: {} };
    expect(() => slotPresetEdits([slot], slot, preset)).toThrow();
  });
});
