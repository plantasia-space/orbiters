/**
 * The test note modules: sound definitions the registry takes, so a development build can offer them
 * behind `?noteModules=1` and the note path can be played in the app, and in a room.
 */
import { describe, it, expect } from 'vitest';
import { createModuleRegistry } from '../../../src/audio/modules/registry';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { TEST_NOTE_MODULES, devNoteModulesEnabled } from '../../../src/audio/modules/devNoteModules';

describe('the test note modules', () => {
  const registry = createModuleRegistry(TEST_NOTE_MODULES);

  it('pass the registry: a notes instrument, a MIDI effect and a generator', () => {
    expect(registry.rejected).toEqual([]);
    expect(registry.list().map((definition) => [definition.id, definition.kind])).toEqual([
      ['test.notes.instrument', 'instrument'],
      ['test.notes.transpose', 'midi'],
      ['test.notes.arp', 'generator'],
    ]);
  });

  it('say what they do with notes: the synth its polyphony, the others a lane out per lane in', () => {
    expect(registry.resolveNotes('test.notes.instrument', '1.0.0', {})).toEqual({ kind: 'instrument', polyphony: 8 });
    expect(registry.resolveNotes('test.notes.instrument', '1.0.0', { polyphony: 3 })).toEqual({ kind: 'instrument', polyphony: 3 });
    expect(registry.resolveNotes('test.notes.arp', '1.0.0', {})).toEqual({ kind: 'generator', lanesPerLane: 1 });
    expect(registry.resolveNotes('test.notes.transpose', '1.0.0', {})).toEqual({ kind: 'midi', lanesPerLane: 1 });
  });

  it('stay out of the catalog unless a development build asks for them', () => {
    expect(devNoteModulesEnabled()).toBe(false);
    for (const { id } of TEST_NOTE_MODULES) expect(MODULE_CATALOG.get(id)).toBeNull();
  });
});
