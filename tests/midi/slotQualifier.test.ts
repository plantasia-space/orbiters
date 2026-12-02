/**
 * The deck-position qualifier on a PERSISTED parameter id.
 *
 * The point of the prefix (rather than putting the slot in the layered key's middle segment) is
 * that the middle segment is the AUDIO STACK: it is parsed back out at runtime and handed to the
 * scoped-state registry, which silently rejects any stack that is not enabled. So the runtime key
 * must come back out of storage completely unchanged — and deck- and orbiter-owned bindings must
 * share an identical runtime key, which is what lets one take precedence over the other.
 */
import { describe, it, expect } from 'vitest';
import {
  qualifyForSlot,
  slotOf,
  stripSlotQualifier,
  bindingsForSlot,
} from '../../src/input/midi/sliceKeys';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const LAYERED = 'layered:x.knob|deck-i|default';

describe('slotQualifier', () => {
  it('round-trips a slot onto a layered key, leaving the runtime key untouched', () => {
    const stored = qualifyForSlot(LAYERED, 2);
    expect(stored).toBe('slot-2::layered:x.knob|deck-i|default');
    expect(slotOf(stored)).toBe(2);
    // The whole design rests on this: what comes back out is byte-identical to the runtime key,
    // so the audio stack segment is still the real, enabled `deck-i`.
    expect(stripSlotQualifier(stored)).toBe(LAYERED);
  });

  it('leaves unqualified ids alone', () => {
    expect(qualifyForSlot(LAYERED, null)).toBe(LAYERED);
    expect(qualifyForSlot(LAYERED, 0)).toBe(LAYERED);
    expect(slotOf(LAYERED)).toBeNull();
    expect(slotOf('collection-stage-focus-1')).toBeNull();
    expect(stripSlotQualifier(LAYERED)).toBe(LAYERED);
  });

  it('keeps each deck to its OWN bindings', () => {
    // One shared collection slice holding both decks plus a shell action. Hydration matches
    // candidates on the component key alone and inbound dispatch fires EVERY match a widget
    // holds — so without this filter deck 2's CC would drive deck 1.
    const slice = new Map([
      [qualifyForSlot(LAYERED, 1), { channel: 0, cc: 1 }],
      [qualifyForSlot(LAYERED, 2), { channel: 0, cc: 2 }],
      ['collection-stage-focus-1', { channel: 0, cc: 9 }],
    ]);

    expect([...bindingsForSlot(slice, 1)!]).toEqual([[LAYERED, { channel: 0, cc: 1 }]]);
    expect([...bindingsForSlot(slice, 2)!]).toEqual([[LAYERED, { channel: 0, cc: 2 }]]);
    // A deck with nothing mapped sees nothing — not the shell action, not the other deck's.
    expect(bindingsForSlot(slice, 3)!.size).toBe(0);
  });

  it('has no slot view without a slot', () => {
    expect(bindingsForSlot(new Map<Loose, Loose>(), null)).toBeNull();
    expect(bindingsForSlot(null, 1)).toBeNull();
  });
});

describe('the collection slice holds every stage without them colliding', () => {
  it('keeps one stage\'s mapping off another stage, in one shared slice', () => {
    // Save/load is one scope at a time — choosing the collection means reading ONLY the
    // collection's slice. All stages share that slice, so the stage qualifier is the only thing
    // keeping them apart, and inbound dispatch fires EVERY channel/CC match a widget holds.
    const collectionSlice = new Map([
      [qualifyForSlot(LAYERED, 1), { channel: 0, cc: 7 }],
      [qualifyForSlot(LAYERED, 2), { channel: 0, cc: 3 }],
    ]);

    expect(bindingsForSlot(collectionSlice, 1)!.get(LAYERED)).toEqual({ channel: 0, cc: 7 });
    expect(bindingsForSlot(collectionSlice, 2)!.get(LAYERED)).toEqual({ channel: 0, cc: 3 });
    // A stage nobody mapped reads as unmapped — it does NOT inherit a neighbour's binding.
    expect(bindingsForSlot(collectionSlice, 3)!.get(LAYERED)).toBeUndefined();
  });
});
