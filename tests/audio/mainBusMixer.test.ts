// The Main mix's gains: each body's level, its Mute, and a Solo playing only the soloed bodies.
import { describe, expect, it } from 'vitest';
import { MIXER_DEFAULTS, mixerGains, mixerValues } from '../../src/audio/mainBus';

describe('the Main mix gains', () => {
  it('reads the switches stored as off / on, anything else as their default', () => {
    expect(mixerValues({ worldMute: 'on', moonSolo: 'yes' as never })).toMatchObject({ worldMute: 'on', moonSolo: 'off' });
    expect(mixerValues(null)).toEqual(MIXER_DEFAULTS);
  });

  it('silences a muted body, plays only a soloed one, and lets Mute win', () => {
    const gains = (params: object) => mixerGains(mixerValues({ worldLevel: 0, moonLevel: 0, ...params }));
    expect(gains({})).toEqual({ world: 1, moon: 1 });
    expect(gains({ moonMute: 'on' })).toEqual({ world: 1, moon: 0 });
    expect(gains({ worldSolo: 'on' })).toEqual({ world: 1, moon: 0 });
    expect(gains({ worldSolo: 'on', moonSolo: 'on' })).toEqual({ world: 1, moon: 1 });
    expect(gains({ moonSolo: 'on', moonMute: 'on' })).toEqual({ world: 0, moon: 0 });
  });

  it('solos a body in place for a Channel Solo on one of its dimensions', () => {
    const gains = (channel: { world: boolean; moon: boolean }, params: object = {}) =>
      mixerGains(mixerValues({ worldLevel: 0, moonLevel: 0, ...params }), channel);
    // A soloed Moon dimension plays the Moon's return alone: the World's dry way is silent.
    expect(gains({ world: false, moon: true })).toEqual({ world: 0, moon: 1 });
    // A soloed World dimension keeps the Moon (its share there).
    expect(gains({ world: true, moon: false })).toEqual({ world: 1, moon: 1 });
    expect(gains({ world: true, moon: true })).toEqual({ world: 1, moon: 1 });
    // The World's Main mix Solo still plays it dry; a Moon Channel Solo brings the Moon back.
    expect(gains({ world: false, moon: false }, { worldSolo: 'on' })).toEqual({ world: 1, moon: 0 });
    expect(gains({ world: false, moon: true }, { worldSolo: 'on' })).toEqual({ world: 1, moon: 1 });
    expect(gains({ world: true, moon: false }, { worldSolo: 'on' })).toEqual({ world: 1, moon: 0 });
    expect(gains({ world: false, moon: true }, { moonMute: 'on' })).toEqual({ world: 0, moon: 0 });
  });
});
