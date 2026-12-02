import { describe, expect, it } from 'vitest';

import { loadHeadline, stageLoadFor, stagesLoad } from '../../src/multi/stagesLoad';

const light = { total: 20, step: 'light' as const };
const medium = { total: 40, step: 'medium' as const };

describe('stagesLoad', () => {
  it('adds up the readings and reads the sum on the same steps as the Studio meter', () => {
    const load = stagesLoad([{ title: 'A track', load: light }, { title: 'An Orbiter', load: medium }], 2);
    expect(load?.total).toBe(60);
    expect(load?.step).toBe('medium');
    expect(load?.stages.map((stage) => stage.letter)).toEqual(['A', 'B']);
  });

  it('crosses into the next step when the stages together do', () => {
    expect(stagesLoad([{ title: null, load: medium }, { title: null, load: medium }], 2)?.step).toBe('heavy');
  });

  it('leaves out empty stages and keeps the letters of the ones that play', () => {
    const load = stagesLoad([null, { title: 'B', load: light }, null, { title: 'D', load: light }], 4);
    expect(load?.stages.map((stage) => stage.letter)).toEqual(['B', 'D']);
  });

  it('counts only the stages on show', () => {
    expect(stagesLoad([{ title: null, load: light }, { title: null, load: medium }], 1)?.total).toBe(20);
  });

  it('lists a stage with no reading without counting it', () => {
    const load = stagesLoad([{ title: 'Old', load: null }, { title: 'New', load: light }], 2);
    expect(load?.total).toBe(20);
    expect(load?.stages).toHaveLength(2);
    expect(load?.stages[0].load).toBeNull();
    expect(load?.unmeasured).toBe(1);
  });

  it('shows nothing when no stage has a reading', () => {
    expect(stagesLoad([{ title: 'Old', load: null }, null], 2)).toBeNull();
    expect(stagesLoad(undefined, 4)).toBeNull();
  });
});

describe('stageLoadFor', () => {
  const orbiterCard = { entityType: 'orbiter', orbiterId: 'o2', title: 'Other Orbiter', load: medium };

  it("reads the card's own reading", () => {
    expect(stageLoadFor({ title: 'Track', load: light }, null, [])).toEqual({ title: 'Track', load: light });
  });

  it('reads the swapped-in Orbiter after an Orbiter swap, keeping the card name', () => {
    expect(stageLoadFor({ title: 'Track', load: light }, 'o2', [orbiterCard])).toEqual({ title: 'Track', load: medium });
  });

  it('has no reading for a swapped-in Orbiter that is not among the cards', () => {
    expect(stageLoadFor({ title: 'Track', load: light }, 'o9', [orbiterCard])).toEqual({ title: 'Track', load: null });
  });

  it('is empty for an empty stage', () => {
    expect(stageLoadFor(null, null, [])).toBeNull();
  });
});

describe('loadHeadline', () => {
  it('is halfway between the sound and the visuals', () => {
    expect(loadHeadline({ total: 128, step: 'tooHeavy' }, { total: 18, step: 'light' })).toEqual({ total: 73, step: 'heavy' });
    expect(loadHeadline({ total: 20, step: 'light' }, { total: 50, step: 'medium' })).toEqual({ total: 35, step: 'medium' });
  });

  it('is the one there is, when only one is', () => {
    expect(loadHeadline(null, { total: 18, step: 'light' })).toEqual({ total: 18, step: 'light' });
    expect(loadHeadline({ total: 40, step: 'medium' }, null)).toEqual({ total: 40, step: 'medium' });
    expect(loadHeadline(null, null)).toBeNull();
  });
});
