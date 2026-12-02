import { describe, expect, it } from 'vitest';

import { DEFAULT_LFO_DEFINITION, normalizeRack, type RackRecord } from '../../src/rack/index';
import { axisLfoOf, lfoOf, withAxisLfo, withLfo, type Rack } from '../../src/ui/react/studio/rack/stageRack';
import { moonFixtureRack } from '../fixtures/moonFixtureRack';

const record = () => normalizeRack(moonFixtureRack()) as RackRecord;

describe('the LFO bank in the rack', () => {
  it('stores nothing while every LFO and every axis is at its default', () => {
    const rack = record();
    expect(rack.lfos).toBeUndefined();
    expect(rack.bodies.world.dimensions[0].axes.x.lfo).toBeUndefined();
    expect(lfoOf(rack as Rack, '2y')).toEqual(DEFAULT_LFO_DEFINITION);
    expect(axisLfoOf(rack as Rack, 'II', 'y')).toEqual({ offset: 0.5 });
  });

  it('keeps an LFO changed from its default, clamped, and drops the ones at their default', () => {
    const rack = normalizeRack({
      ...record(),
      lfos: {
        '2y': { rateIn: 'beats', hz: 99, beats: '1/8D', octave: 40, shape: 2, depth: -1 },
        '1x': { ...DEFAULT_LFO_DEFINITION },
        bogus: { rateIn: 'hz' },
      },
    }) as RackRecord;
    expect(rack.lfos).toEqual({ '2y': { rateIn: 'beats', hz: 21, beats: '1/8D', octave: 15, shape: 1, depth: 0 } });
  });

  it('reads an unknown rate in, a missing field or an overlong Beats name as the default', () => {
    const rack = normalizeRack({ ...record(), lfos: { '3z': { rateIn: 'comet', beats: 'x'.repeat(40), shape: 0.25 } } }) as RackRecord;
    expect(rack.lfos?.['3z']).toEqual({ ...DEFAULT_LFO_DEFINITION, shape: 0.25 });
  });

  it("keeps a World axis's connection, drops it at rest and on the Moon's and the Star's axes", () => {
    const source = record() as unknown as { bodies: Record<string, { dimensions: { axes: Record<string, Record<string, unknown>> }[] } | null> };
    source.bodies.world!.dimensions[0].axes.x.lfo = { offset: 0.25 };
    source.bodies.world!.dimensions[0].axes.y.lfo = { offset: 0.5 };
    source.bodies.moon!.dimensions[0].axes.x.lfo = { offset: 0.25 };
    source.bodies.star!.dimensions[0].axes.z.lfo = { offset: 1 };
    const rack = normalizeRack(source) as RackRecord;
    expect(rack.bodies.world.dimensions[0].axes.x.lfo).toEqual({ offset: 0.25 });
    expect(rack.bodies.world.dimensions[0].axes.y.lfo).toBeUndefined();
    expect(rack.bodies.moon!.dimensions[0].axes.x.lfo).toBeUndefined();
    expect(rack.bodies.star!.dimensions[0].axes.z.lfo).toBeUndefined();
  });

  it('is idempotent with the bank stored', () => {
    const once = normalizeRack({ ...record(), lfos: { '1z': { ...DEFAULT_LFO_DEFINITION, rateIn: 'hz', hz: 0.5 } } });
    expect(normalizeRack(once)).toEqual(once);
  });

  it('withLfo / withAxisLfo store a change and forget a return to the default', () => {
    const rack = record() as Rack;
    const changed = withLfo(rack, '2x', { ...DEFAULT_LFO_DEFINITION, shape: 0.6 });
    expect(lfoOf(changed, '2x').shape).toBe(0.6);
    expect(withLfo(changed, '2x', { ...DEFAULT_LFO_DEFINITION }).lfos).toBeUndefined();

    const wired = withAxisLfo(rack, 'I', 'z', { offset: 0.75 });
    expect(axisLfoOf(wired, 'I', 'z')).toEqual({ offset: 0.75 });
    expect(withAxisLfo(wired, 'I', 'z', { offset: 0.5 }).bodies.world.dimensions[0].axes.z.lfo).toBeUndefined();
    // The record the Studio saves reads back the same.
    expect(normalizeRack(wired)?.bodies.world.dimensions[0].axes.z.lfo).toEqual({ offset: 0.75 });
  });
});
