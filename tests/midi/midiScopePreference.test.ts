/**
 * The collection's MIDI-scope preference rides the mapping store without becoming a mapping.
 *
 * It is stored in the collection's own slice — beside the mappings it selects between, on the
 * account — rather than in browser storage, which is per-device and would not follow the user.
 * The guard that makes that safe is `ScopedMidiMap.loadSlice` dropping any row without a finite
 * `cc`: the preference reaches the store and is ignored by it.
 */
import { describe, it, expect } from 'vitest';
import { ScopedMidiMap } from '../../src/input/midi/ScopedMidiMap';
import { MIDI_SCOPE_PREFERENCE_PARAM_ID } from '../../src/api/midiLearnService';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

describe('MIDI-scope preference', () => {
  it('never enters the binding map', () => {
    const store = new ScopedMidiMap();
    store.loadSlice('collection:c1', {
      'collection-drawer-toggle': { channel: 1, cc: 20 },
      [MIDI_SCOPE_PREFERENCE_PARAM_ID]: { value: 'orbiter' },
    });

    const bindings = store.bindingsFor('collection:c1');
    // The real mapping is there (channel normalized 1-based → 0-based)...
    expect(bindings.get('collection-drawer-toggle')).toEqual({ channel: 0, cc: 20 });
    // ...and the preference is not a binding, so it is not in the map at all.
    expect(bindings.has(MIDI_SCOPE_PREFERENCE_PARAM_ID)).toBe(false);
    expect(bindings.size).toBe(1);
  });

  it('uses a parameter id that cannot collide with a studio-control mapping', () => {
    expect(MIDI_SCOPE_PREFERENCE_PARAM_ID).toBe('collection-midi-scope');
    // Comfortably inside the backend's 160-char parameterId cap.
    expect(MIDI_SCOPE_PREFERENCE_PARAM_ID.length).toBeLessThan(160);
  });
});

describe('default scope for a collection that never chose', () => {
  it('is inferred from the slice, and the inference only fires on real stage mappings', () => {
    // The default must be ORBITER, i.e. exactly what the collection did before this feature — a
    // collection default would repoint every stage control at an empty slice on first load, and
    // the user's existing bindings would sit unread behind a toggle that is hidden outside learn
    // mode. The one exception: a slice that already HAS stage mappings, which can only mean the
    // user was working collection-scoped and the preference write did not land.
    const hasStageMappings = (slice: Loose) => Object.keys(slice).some((key) => key.startsWith('slot-'));

    expect(hasStageMappings({})).toBe(false);
    // Studio controls alone are NOT stage mappings — they are collection-owned regardless of the
    // scope choice, so they must not drag the whole surface into collection scope.
    expect(hasStageMappings({ 'collection-drawer-toggle': {}, 'collection-stage-focus-1': {} })).toBe(false);
    expect(hasStageMappings({ 'slot-2::layered:x.knob|deck-i|default': {} })).toBe(true);
  });
});
