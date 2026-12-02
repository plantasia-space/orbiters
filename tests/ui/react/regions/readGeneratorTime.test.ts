/**
 * What a generator's screen and surface read as held: the unit's notes, with Hold's kept marks from
 * the router, and the notes Hold keeps while the transport waits (their offs reached the unit).
 */
import { describe, it, expect, vi } from 'vitest';

const ledger = vi.hoisted(() => ({ notes: [] as unknown[] }));
vi.mock('../../../../src/input/notes/notePlayer', () => ({ noteRouter: () => ({ held: () => ledger.notes }) }));

import { readGeneratorTime } from '../../../../src/ui/react/regions/screenFeeds';

const modules = (unit: { id: string; key: number; vel: number }[]) => ({
  musicalTime: () => ({ beats: 0, running: false, bar: { n: 4, d: 1 } }),
  heldNotes: () => unit,
}) as unknown as Parameters<typeof readGeneratorTime>[0];

describe('readGeneratorTime', () => {
  it('marks a kept note the unit still holds', () => {
    ledger.notes = [{ id: 'c', pitch: 60, source: 'midi', destinations: [{ voice: 'a', dimension: 'I' }], latched: true, velocity: 1 }];
    expect(readGeneratorTime(modules([{ id: 'c', key: 60, vel: 127 }]), 'I')?.held).toEqual([{ key: 60, vel: 127, latched: true }]);
  });

  it('shows the notes Hold keeps while stopped, though the unit let them go', () => {
    ledger.notes = [
      { id: 'c', pitch: 60, source: 'midi', destinations: [{ voice: 'a', dimension: 'I' }], latched: true, silent: true, velocity: 0.5 },
      { id: 'e', pitch: 64, source: 'midi', destinations: [{ voice: 'a', dimension: 'II' }], latched: true, silent: true, velocity: 1 },
    ];
    const reading = readGeneratorTime(modules([]), 'I');
    expect(reading?.held).toEqual([{ key: 60, vel: 63.5, latched: true }]);
    expect(reading?.lowestHeld).toBe(60);
  });

  it('leaves out another Orbiter\'s kept notes on a dimension of the same name', () => {
    ledger.notes = [
      { id: 'c', pitch: 60, source: 'midi', destinations: [{ voice: 'a', dimension: 'I' }], latched: true, silent: true, velocity: 1 },
      { id: 'g', pitch: 67, source: 'midi', destinations: [{ voice: 'b', dimension: 'I' }], latched: true, silent: true, velocity: 1 },
    ];
    expect(readGeneratorTime(modules([]), 'I', 'a')?.held.map((note) => note.key)).toEqual([60]);
  });

  it('shows a note once while its off is on its way to the unit', () => {
    ledger.notes = [{ id: 'c', pitch: 60, source: 'midi', destinations: [{ voice: 'a', dimension: 'I' }], latched: true, silent: true, velocity: 1 }];
    expect(readGeneratorTime(modules([{ id: 'c', key: 60, vel: 127 }]), 'I', 'a')?.held).toEqual([{ key: 60, vel: 127, latched: true }]);
  });
});
