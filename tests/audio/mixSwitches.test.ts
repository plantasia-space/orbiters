// The mix's Solos and Mutes: a press sets one; with ⌘ it clears the rest of its kind.
import { describe, expect, it } from 'vitest';
import { channelSwitchOf, mixSwitchWrites, mixerSwitchOf } from '../../src/audio/mixSwitches';

const states = [
  { body: 'world' as const, dimension: 'I' as const, on: true },
  { body: 'world' as const, dimension: 'II' as const, on: false },
  { body: 'moon' as const, dimension: 'I' as const, on: true },
  { body: 'world' as const, on: false },
];

describe('the mix switches', () => {
  it('sets only the pressed one without ⌘', () => {
    expect(mixSwitchWrites(states, { body: 'world', dimension: 'II' }, true, false)).toEqual([{ body: 'world', dimension: 'II', on: true }]);
  });

  it('with ⌘ on one that is off, leaves it the only one on', () => {
    expect(mixSwitchWrites(states, { body: 'world', dimension: 'II' }, true, true)).toEqual([
      { body: 'world', dimension: 'I', on: false },
      { body: 'world', dimension: 'II', on: true },
      { body: 'moon', dimension: 'I', on: false },
    ]);
  });

  it('with ⌘ on one that is on, turns them all off', () => {
    expect(mixSwitchWrites(states, { body: 'moon', dimension: 'I' }, false, true).every((w) => !w.on)).toBe(true);
    expect(mixSwitchWrites(states, { body: 'moon', dimension: 'I' }, false, true)).toHaveLength(2);
  });

  it('reads a Channel switch or a Main mix one from what a control writes', () => {
    const channel = { moduleId: 'ps.channel' };
    expect(channelSwitchOf('EW::B', ['EW::A', 'EW::B'], channel, { solo: 'on' })).toEqual({ kind: 'solo', body: 'world', dimension: 'II', on: true });
    expect(channelSwitchOf('moon:III', [], channel, { mute: 'off' })).toEqual({ kind: 'mute', body: 'moon', dimension: 'III', on: false });
    expect(channelSwitchOf('EW::A', ['EW::A'], channel, { level: -6 })).toBeNull();
    expect(channelSwitchOf('EW::A', ['EW::A'], { moduleId: 'ps.reverb' }, { solo: 'on' })).toBeNull();
    expect(mixerSwitchOf('moonMute')).toEqual({ body: 'moon', kind: 'mute' });
    expect(mixerSwitchOf('worldLevel')).toBeNull();
  });
});
