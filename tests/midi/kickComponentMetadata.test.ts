// @vitest-environment jsdom
/**
 * The LFO's ×½ / ×2 kick switches register under `${axis}.lfo-octave-down` / `-up` as their scoped
 * MIDI `componentId`. `MIDIController._clearLegacyWidgetMappingsForComponent(componentId)` and the
 * layered-inheritance path both resolve the uiIds via `lookupComponentMetadataByKey(componentId)`: a
 * key with no entry in the component-metadata registry makes both no-op (the learn never goes
 * layered). This pins that mapping contract so a rename can't silently regress it.
 */
import { describe, it, expect } from 'vitest';
import { lookupComponentMetadataByKey } from '../../src/input/midi/uiComponents';
import { UI_COMPONENT_SCOPES } from '../../src/input/midi/uiComponents';

const AXES = ['x', 'y', 'z'];

describe('the LFO kicks resolve their metadata', () => {
  it.each(AXES)('%s.lfo-octave-down / -up resolve (DIMENSION)', (axis) => {
    for (const [key, uiId] of [['lfo-octave-down', 'LfoOctaveDown'], ['lfo-octave-up', 'LfoOctaveUp']]) {
      const meta = lookupComponentMetadataByKey(`${axis}.${key}`);
      expect(meta?.id).toBe(`${axis}.${key}`);
      expect(meta!.uiIds).toEqual([`${axis}${uiId}`]);
      expect(meta!.scope).toBe(UI_COMPONENT_SCOPES.DIMENSION); // → supportsLayers, learn goes layered
      // The uiId `_clearLegacy…` deletes round-trips back to the component.
      expect(lookupComponentMetadataByKey(`${axis}${uiId}`)?.id).toBe(`${axis}.${key}`);
    }
  });

  it.each(AXES)('the Cosmic LFO\'s old %s multiplier keys are gone', (axis) => {
    expect(lookupComponentMetadataByKey(`${axis}.frequency-multiplier-low`)).toBeNull();
    expect(lookupComponentMetadataByKey(`${axis}.frequency-multiplier-high`)).toBeNull();
  });
});
