// The Channel in the rack: one, last, in every World dimension; none in the Moon or the Star;
// a schema-5 record's single Moon send moves onto the World dimensions' utilities.
import { describe, it, expect } from 'vitest';
import { CHANNEL_SLOT, RACK_ERRORS, normalizeRack, validateRack } from '../../src/rack/index';
import { makeRack, resolveKind } from './fixtures';

const utility = (slotId: string, params = {}) => ({ slotId, ...CHANNEL_SLOT, params });
const ids = (rack: { sound: { rack: { moduleId: string }[] } }) => rack.sound.rack.map((slot) => slot.moduleId);

describe('the Channel in the rack', () => {
  it('stays last in a World rack: moved there, its id and values kept, a second one dropped', () => {
    const raw = makeRack();
    const [one] = raw.bodies.world.dimensions;
    one.sound.rack = [one.sound.rack[3], one.sound.rack[0], one.sound.rack[1], utility('extra', { level: -3 }), one.sound.rack[2]];
    const rack = normalizeRack(raw)!;
    const slots = rack.bodies.world.dimensions[0].sound.rack;
    expect(slots.map((slot) => slot.slotId)).toEqual(['w1', 'w2', 'w3', 'u1']);
  });

  it('is added to a World or Moon dimension that has none, kept last there, and taken out of the Star', () => {
    const raw = makeRack();
    raw.bodies.world.dimensions[1].sound.rack.pop();
    raw.bodies.moon!.dimensions[0].sound.rack.unshift(utility('mu'));
    raw.bodies.star.dimensions[0].sound.rack.unshift(utility('su'));
    const rack = normalizeRack(raw)!;
    expect(ids(rack.bodies.world.dimensions[1])).toEqual(['ps.synth', 'ps.channel']);
    // The Moon's own (here first) moves last, with its id.
    expect(ids(rack.bodies.moon!.dimensions[0])).toEqual(['ps.reverb', 'ps.channel']);
    expect(rack.bodies.moon!.dimensions[0].sound.rack[1].slotId).toBe('mu');
    expect(ids(rack.bodies.star!.dimensions[0])).toEqual(['ps.compressor', 'ps.limiter']);
    expect(validateRack(rack, { resolveKind }).ok).toBe(true);
  });

  it('counts toward no rack length: three effects and the utility are legal', () => {
    const raw = makeRack();
    raw.bodies.world.dimensions[2].sound.rack.splice(1, 0,
      { slotId: 'e2', moduleId: 'ps.filter', moduleVersion: '1.0.0', params: {} },
      { slotId: 'e3', moduleId: 'ps.filter', moduleVersion: '1.0.0', params: {} });
    expect(validateRack(normalizeRack(raw)!, { resolveKind }).ok).toBe(true);
  });

  it('is refused anywhere but last in a World rack (a record built by hand)', () => {
    const rack = normalizeRack(makeRack())!;
    const [one] = rack.bodies.world.dimensions;
    one.sound.rack = [one.sound.rack[3], ...one.sound.rack.slice(0, 3)];
    rack.bodies.star!.dimensions[0].sound.rack.push(utility('su'));
    const codes = validateRack(rack, { resolveKind }).errors.map((error) => [error.code, error.path]);
    expect(codes).toContainEqual([RACK_ERRORS.CHANNEL_PLACE, 'bodies.world.dimensions[0].sound.rack']);
    expect(codes).toContainEqual([RACK_ERRORS.CHANNEL_PLACE, 'bodies.star.dimensions[0].sound.rack']);
  });
});

