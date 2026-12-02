/**
 * The Moon and the Star as bodies an Orbiter may not have: a record keeps "no Star", an empty Moon or
 * Star is not there once play reads it, and a release leaves out what holds nothing.
 */
import { describe, expect, it } from 'vitest';

import { normalizeRack } from '../../src/rack/normalize';
import { RACK_SCHEMA_VERSION } from '../../src/rack/constants';
import {
  isEmptyBody,
  releasedBodies,
  withoutEmptyBodies,
} from '../../src/rack/bodies';
import type { RackRecord } from '../../src/rack/types';


const worldOnly = { schemaVersion: RACK_SCHEMA_VERSION, bodies: { world: { dimensions: [{ id: 'I' }] }, moon: null, star: null } };
const empty = () => ({ dimensions: [{ id: 'I' }, { id: 'II', enabled: false }, { id: 'III', enabled: false }] });
const record = (bodies: Record<string, unknown>) =>
  normalizeRack({ schemaVersion: RACK_SCHEMA_VERSION, bodies: { world: { dimensions: [{ id: 'I' }] }, ...bodies } }) as RackRecord;
const reverb = { slotId: 'moon.I.sound.1', moduleId: 'ps.reverb', moduleVersion: '1', params: {} };

describe('a record with no Star', () => {
  it('stays without one', () => {
    const rack = normalizeRack(worldOnly)!;
    expect(rack.bodies.moon).toBeNull();
    expect(rack.bodies.star).toBeNull();
  });

  it('one saved with no Star field at all gets the empty Star, as every Orbiter had', () => {
    const { star: _none, ...bodies } = worldOnly.bodies;
    const rack = normalizeRack({ ...worldOnly, bodies })!;
    expect(rack.bodies.star?.dimensions.filter((d) => d.enabled).map((d) => d.id)).toEqual(['I']);
  });

  it("drops the Star's mappings onto a Moon that is not there", () => {
    const mapping = { module: 'moon.I', parameter: 'x', min: 0, equilibrium: 0.5, max: 1 };
    const star = { dimensions: [{ id: 'I', axes: { x: { mappings: [mapping] } } }] };
    expect(record({ moon: empty(), star }).bodies.star!.dimensions[0].axes.x.mappings).toHaveLength(1);
    expect(record({ moon: null, star }).bodies.star!.dimensions[0].axes.x.mappings).toEqual([]);
  });
});

describe('empty bodies', () => {
  it('a Moon of only Channels and a Star with nothing mapped are empty; a module is not', () => {
    const rack = record({ moon: empty(), star: empty() });
    expect(isEmptyBody(rack.bodies.moon)).toBe(true);
    expect(isEmptyBody(rack.bodies.star)).toBe(true);
    const full = record({ moon: { dimensions: [{ id: 'I', sound: { rack: [reverb] } }] }, star: empty() });
    expect(isEmptyBody(full.bodies.moon)).toBe(false);
  });

  it('are not there once read', () => {
    const read = withoutEmptyBodies(record({ moon: empty(), star: empty() }));
    expect(read.bodies.moon).toBeNull();
    expect(read.bodies.star).toBeNull();
    const kept = record({ moon: { dimensions: [{ id: 'I', sound: { rack: [reverb] } }] }, star: empty() });
    expect(withoutEmptyBodies(kept).bodies.moon).not.toBeNull();
    expect(withoutEmptyBodies(kept).bodies.star).toBeNull();
  });

  it('the Main mix is the Orbiter\'s: it never keeps an empty Star', () => {
    const rack = record({ moon: null, star: { ...empty(), mixer: { params: { worldLevel: -6 } } } });
    expect(isEmptyBody(rack.bodies.star)).toBe(true);
    expect(withoutEmptyBodies(rack).mixer.params).toEqual({ worldLevel: -6 });
  });

  it('what a switched-off dimension keeps counts', () => {
    const moon = { dimensions: [{ id: 'I' }, { id: 'II', enabled: false, sound: { rack: [{ ...reverb, slotId: 'moon.II.sound.1' }] } }] };
    expect(isEmptyBody(record({ moon, star: null }).bodies.moon)).toBe(false);
  });

  it("a Moon that goes takes the World's sends to it and what drove them", () => {
    const rack = record({ moon: empty(), star: null });
    const channel = rack.bodies.world.dimensions[0].sound.rack[0];
    const world = {
      ...rack.bodies.world,
      dimensions: [{
        ...rack.bodies.world.dimensions[0],
        sound: { rack: [{ ...channel, params: { sendI: -6, level: -3 } }] },
        axes: { ...rack.bodies.world.dimensions[0].axes, x: { mappings: [{ module: channel.slotId, parameter: 'sendI', min: -60, equilibrium: -30, max: 0 }] } },
      }, ...rack.bodies.world.dimensions.slice(1)],
    };
    const read = withoutEmptyBodies(normalizeRack({ ...rack, bodies: { ...rack.bodies, world } })!);
    expect(read.bodies.moon).toBeNull();
    expect(read.bodies.world.dimensions[0].sound.rack[0].params).toEqual({ level: -3 });
    expect(read.bodies.world.dimensions[0].axes.x.mappings).toEqual([]);
  });
});

describe('a release', () => {
  it('leaves out an empty body and a kept body\'s empty last dimensions, and says which', () => {
    const moon = {
      dimensions: [
        { id: 'I', sound: { rack: [reverb] } },
        { id: 'II', enabled: true },
        { id: 'III', enabled: true },
      ],
      routing: { stages: [['I', 'II', 'III']] },
    };
    const { rack, dropped } = releasedBodies(record({ moon, star: empty() }));
    expect(dropped).toEqual({ bodies: ['star'], dimensions: [{ body: 'moon', dimensionId: 'III' }, { body: 'moon', dimensionId: 'II' }] });
    expect(rack.bodies.star).toBeNull();
    expect(rack.bodies.moon!.dimensions.filter((d) => d.enabled).map((d) => d.id)).toEqual(['I']);
    expect(rack.bodies.moon!.routing.stages).toEqual([['I']]);
  });

  it('changes nothing when every body holds something', () => {
    const full = record({ moon: { dimensions: [{ id: 'I', sound: { rack: [reverb] } }] }, star: null });
    const { rack, dropped } = releasedBodies(full);
    expect(rack).toEqual(full);
    expect(dropped).toEqual({ bodies: [], dimensions: [] });
  });
});
