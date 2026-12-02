import { describe, expect, it, vi } from 'vitest';
import { rackRulesInWords } from '../../src/ui/react/studio/rack/rackRefusal';

// The default words, filled in: what a user without a translation reads.
vi.mock('../../src/i18n/index', () => ({
  getCurrentLanguage: () => 'en',
  getT: () => (_key: string, { defaultValue, ...values }: Record<string, string>) =>
    defaultValue.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => values[name]),
}));

describe('a refused rack in words', () => {
  it('names the rule and the body and dimension it breaks in', () => {
    expect(rackRulesInWords('AXIS_DOUBLE_CLAIM@bodies.world.dimensions[1].axes.x.mappings[0] w3.cutoff is already driven by I.x'))
      .toBe('in World II, a parameter is driven by two axes');
  });

  it('says a rule once, with every place it breaks', () => {
    expect(rackRulesInWords([
      'MODULE_UNKNOWN@bodies.world.dimensions[0].sound.rack[1] unknown module ps.new@1.0.0',
      'MODULE_UNKNOWN@bodies.world.dimensions[0].sound.rack[2] unknown module ps.new@1.0.0',
      'MODULE_UNKNOWN@bodies.moon.dimensions[2].sound.rack[0] unknown module ps.new@1.0.0',
      'MODULE_UNKNOWN@bodies.star.dimensions[1].sound.rack[0] unknown module ps.new@1.0.0',
      'LANE_BUDGET@bodies.world.dimensions[0].sound.rack[1]',
    ].join(';'))).toBe("in World I, Moon III, and Star II, it has a module this version of Orbiters doesn't know; in World I, an instrument plays more voices than it can (Voices × Unison, with what the MIDI effects add)");
  });

  it('a body without a dimension, or a rule with no place, still reads', () => {
    expect(rackRulesInWords('CHANNEL_PLACE@bodies.star.dimensions[0].sound.rack')).toBe('in Star I, a Channel is missing or out of place');
    expect(rackRulesInWords('ROUTING_HEAD@bodies.star.routing.stages[0]')).toBe('in Star, its bodies and dimensions are not laid out as an Orbiter is');
    // A body alone and one of its dimensions, for the same rule: the dimension says it.
    expect(rackRulesInWords('ROUTING_MISMATCH@bodies.world.routing.stages x;ENABLED_NOT_PREFIX@bodies.world.dimensions[0].enabled y'))
      .toBe('in World I, its bodies and dimensions are not laid out as an Orbiter is');
    expect(rackRulesInWords('SCHEMA_VERSION@schemaVersion')).toBe('its bodies and dimensions are not laid out as an Orbiter is');
  });
});
