/**
 * Restoring a collection's saved arrangement.
 *
 * The bug this replaces was a half-wired feature: the studio wrote an arrangement nothing read.
 * These pin the resolving half — what a saved layout means once the collection it names has moved
 * on. Everything here is about a layout that is STALE in some way, because in practice every saved
 * layout eventually is.
 */
import { describe, it, expect } from 'vitest';
import { planRestoredArrangement } from '../../src/multi/stageArrangement';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/** Only a track may seed a stage — orbiter and world cards are swap-only. */
const isBootable = (entry: Loose) => Boolean(entry?.trackId);

const track = (id: string) => ({ voiceId: id, trackId: `t-${id}` });
const orbiterCard = (id: string) => ({ voiceId: id, orbiterId: `o-${id}` });

const roster = [track('a'), track('b'), track('c'), orbiterCard('d')];

describe('the rail order', () => {
  it('comes back in the saved order', () => {
    const { entries } = planRestoredArrangement({ entryOrder: ['c', 'a', 'd', 'b'] }, roster, isBootable);
    expect(entries.map((e: Loose) => e.voiceId)).toEqual(['c', 'a', 'd', 'b']);
  });

  it('drops a saved id the collection no longer holds', () => {
    const { entries } = planRestoredArrangement({ entryOrder: ['c', 'deleted', 'a'] }, roster, isBootable);
    expect(entries.map((e: Loose) => e.voiceId)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('puts cards added since the save after the remembered ones, in collection order', () => {
    const { entries } = planRestoredArrangement({ entryOrder: ['c'] }, roster, isBootable);
    expect(entries.map((e: Loose) => e.voiceId)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('returns the roster itself when nothing was remembered, so the caller can skip the update', () => {
    expect(planRestoredArrangement({}, roster, isBootable).entries).toBe(roster);
    expect(planRestoredArrangement({ entryOrder: ['gone'] }, roster, isBootable).entries).toBe(roster);
    expect(planRestoredArrangement(null, roster, isBootable).entries).toBe(roster);
  });

  it('ignores a repeated id rather than showing the same card twice', () => {
    const { entries } = planRestoredArrangement({ entryOrder: ['a', 'a', 'b'] }, roster, isBootable);
    expect(entries.map((e: Loose) => e.voiceId)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('the stage placements', () => {
  it('restores each stage to the entry that was on it', () => {
    const { placements } = planRestoredArrangement({ order: ['b', 'a'] }, roster, isBootable);
    expect(placements).toEqual([
      { index: 0, entry: roster[1] },
      { index: 1, entry: roster[0] },
    ]);
  });

  it('keeps a stage left empty empty — a hole does not slide the later stages down', () => {
    const { placements, stages } = planRestoredArrangement({ order: [null, null, 'a'] }, roster, isBootable);
    expect(placements).toEqual([{ index: 2, entry: roster[0] }]);
    expect(stages).toBe(3);
  });

  it('skips a saved occupant the collection no longer holds', () => {
    const { placements } = planRestoredArrangement({ order: ['deleted', 'b'] }, roster, isBootable);
    expect(placements).toEqual([{ index: 1, entry: roster[1] }]);
  });

  it('skips an occupant that may no longer seed a stage', () => {
    // Saved before orbiter cards became swap-only: stage 0 named an orbiter, which must now be
    // ignored rather than booted.
    const { placements, stages } = planRestoredArrangement({ order: ['d', 'b'] }, roster, isBootable);
    expect(placements).toEqual([{ index: 1, entry: roster[1] }]);
    expect(stages).toBe(2);
  });
});

describe('how many stages the arrangement needs', () => {
  it('counts to the LAST occupied stage, so a four-stage arrangement is not truncated', () => {
    expect(planRestoredArrangement({ order: ['a', 'b', 'c', 'a'] }, roster, isBootable).stages).toBe(4);
  });

  it('ignores trailing empty stages — they carry nothing worth growing for', () => {
    expect(planRestoredArrangement({ order: ['a', null, null, null] }, roster, isBootable).stages).toBe(1);
  });

  it('is 0 when nothing restorable was saved, so the caller keeps its own stage count', () => {
    expect(planRestoredArrangement({ order: [null, null] }, roster, isBootable).stages).toBe(0);
    expect(planRestoredArrangement({ order: ['deleted'] }, roster, isBootable).stages).toBe(0);
    expect(planRestoredArrangement({}, roster, isBootable).stages).toBe(0);
  });
});

describe('a layout that is not one', () => {
  it('changes nothing', () => {
    for (const bad of [null, undefined, 'nope', 42]) {
      const plan = planRestoredArrangement(bad as Loose, roster, isBootable);
      expect(plan.entries).toBe(roster);
      expect(plan.placements).toEqual([]);
      expect(plan.stages).toBe(0);
    }
  });

  it('survives an empty collection', () => {
    const plan = planRestoredArrangement({ order: ['a'], entryOrder: ['a'] }, [], isBootable);
    expect(plan.entries).toEqual([]);
    expect(plan.placements).toEqual([]);
    expect(plan.stages).toBe(0);
  });
});
