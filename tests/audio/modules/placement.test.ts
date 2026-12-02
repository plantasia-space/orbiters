// Where a chain sits: its body, dimension, stage and stage width, from the routing the engine wires.
import { describe, it, expect } from 'vitest';
import { placementOf, samePlacement } from '../../../src/audio/modules/placement';
import { contextValue, validateManifest } from '../../../src/audio/modules/schema';
import { ONE_REVERB_MANIFEST } from '../../../src/audio/modules/audio-effects/one/reverb/latest';

describe('placementOf', () => {
  it('a World dimension in series, and in parallel', () => {
    const order = ['EW::I', 'EW::II', 'EW::III'];
    expect(placementOf('EW::II', { routing: [['EW::I'], ['EW::II'], ['EW::III']], order }))
      .toEqual({ body: 'world', dimension: 'II', stage: 1, stageWidth: 1 });
    expect(placementOf('EW::III', { routing: [['EW::I'], ['EW::II', 'EW::III']], order }))
      .toEqual({ body: 'world', dimension: 'III', stage: 1, stageWidth: 2 });
  });

  it('counts only the dimensions the engine runs, as it wires them', () => {
    const routing = [['EW::I', 'EW::II'], ['EW::III']];
    expect(placementOf('EW::I', { routing, has: (id) => id !== 'EW::II' })).toMatchObject({ stage: 0, stageWidth: 1 });
    expect(placementOf('EW::III', { routing, has: (id) => id !== 'EW::I' && id !== 'EW::II' })).toMatchObject({ stage: 0, stageWidth: 1 });
  });

  it('a World dimension the track names its own way takes its place in the order', () => {
    expect(placementOf('track-b', { routing: [['track-a', 'track-b']], order: ['track-a', 'track-b'] }))
      .toEqual({ body: 'world', dimension: 'II', stage: 0, stageWidth: 2 });
  });

  it('a Moon or Star dimension reads its own body', () => {
    expect(placementOf('moon:II', { routing: [['I', 'II']] }))
      .toEqual({ body: 'moon', dimension: 'II', stage: 0, stageWidth: 2 });
    expect(placementOf('star:I', { routing: [['I'], ['II']] }))
      .toEqual({ body: 'star', dimension: 'I', stage: 0, stageWidth: 1 });
  });

  it('a dimension out of the path reads the first stage, alone', () => {
    expect(placementOf('moon:III', { routing: [['I']] })).toMatchObject({ stage: 0, stageWidth: 1 });
  });

  it('samePlacement compares every field', () => {
    const a = placementOf('moon:I', { routing: [['I']] });
    expect(samePlacement(a, { ...a })).toBe(true);
    expect(samePlacement(a, { ...a, stageWidth: 2 })).toBe(false);
  });
});

describe('context controls', () => {
  it("read their placement field, 0 for a value they don't name", () => {
    const [wetOnly] = ONE_REVERB_MANIFEST.context!;
    expect(contextValue(wetOnly, placementOf('moon:I', { routing: [['I']] }))).toBe(1);
    expect(contextValue(wetOnly, placementOf('star:I', { routing: [['I']] }))).toBe(0);
    expect(contextValue({ key: 'w', from: 'stageWidth', values: { 2: 0.5 } }, { body: 'world', dimension: 'I', stage: 0, stageWidth: 2 })).toBe(0.5);
  });

  it("the validator refuses a context key that is a parameter, a field it doesn't know, or values that aren't numbers", () => {
    const base = { ...ONE_REVERB_MANIFEST };
    const codes = (context: unknown) => validateManifest({ ...base, context }).errors.map((e) => `${e.code} ${e.path}`);
    expect(codes([{ key: 'amount', from: 'body', values: { moon: 1 } }])).toEqual(['CONTEXT context[0].key']);
    expect(codes([{ key: 'x', from: 'planet', values: { moon: 1 } }])).toEqual(['CONTEXT context[0].from']);
    expect(codes([{ key: 'x', from: 'body', values: { moon: 'yes' } }])).toEqual(['CONTEXT context[0].values']);
    expect(codes([{ key: 'x', from: 'body', values: {} }, { key: 'x', from: 'stage', values: {} }])).toEqual(['CONTEXT context[1].key']);
  });
});
