import { describe, expect, it } from 'vitest';

import { defaultLook, hasOwnLook, isUntied, lookOf, normalizeRack, withLookPart, withTie, type RackRecord } from '../../src/rack/index';
import { moonFixtureRack } from '../fixtures/moonFixtureRack';

const record = () => normalizeRack(moonFixtureRack()) as RackRecord;

describe('the look a dimension shows', () => {
  it('is the tied look until the dimension unties a part', () => {
    const rack = record();
    expect(lookOf(rack, 'world', 'I')).toEqual(rack.look);
    expect(hasOwnLook(rack, 'world', 'I')).toBe(false);
  });

  it('edits the tied look for every tied dimension', () => {
    const rack = record();
    const next = withLookPart(rack, 'world', 'I', 'panel', { ...rack.look.panel, theme: 'th-004' });
    expect(next.look.panel.theme).toBe('th-004');
    expect(lookOf(next, 'moon', 'I').panel.theme).toBe('th-004');
  });

  it('unties the Panel from a copy of the tied one', () => {
    const rack = withTie(record(), 'world', 'II', 'panel', false);
    expect(isUntied(rack, 'world', 'II', 'panel')).toBe(true);
    expect(lookOf(rack, 'world', 'II')).toEqual(rack.look);
    expect(lookOf(rack, 'world', 'II').panel).not.toBe(rack.look.panel);

    // An edit now lands on the dimension's own copy; the others keep the tied one.
    const edited = withLookPart(rack, 'world', 'II', 'panel', { theme: 'th-010', colors: { primary: '#ff0000' }, fonts: {} });
    expect(lookOf(edited, 'world', 'II').panel.theme).toBe('th-010');
    expect(edited.look.panel).toEqual(defaultLook().panel);
    expect(lookOf(edited, 'world', 'I').panel.theme).toBeNull();
  });

  it('drops the own copy when tied again, and survives the round trip through the stored record', () => {
    const own = { theme: 'th-010', colors: {}, fonts: {} };
    const untied = withLookPart(withTie(record(), 'world', 'II', 'panel', false), 'world', 'II', 'panel', own);
    const stored = normalizeRack(JSON.parse(JSON.stringify(untied))) as RackRecord;
    expect(lookOf(stored, 'world', 'II').panel.theme).toBe('th-010');
    expect(lookOf(stored, 'world', 'I').panel.theme).toBeNull();
    const tied = withTie(stored, 'world', 'II', 'panel', true);
    expect(hasOwnLook(tied, 'world', 'II')).toBe(false);
    expect(tied.bodies.world.dimensions[1].visual).not.toHaveProperty('look');
  });

  it('changes nothing for a dimension the body lacks, or a tie already so', () => {
    const rack = record();
    expect(withTie(rack, 'world', 'I', 'panel', true)).toBe(rack);
  });
});
