import { describe, expect, it } from 'vitest';
import { soundCheck } from '../../../src/ui/react/studio/assistant/soundCheck';
import { newOrbiterRack, rackOf, startingRack, withClips, withMixer, withRack, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { isChannel } from '../../../src/rack/constants';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';

const slot = (slotId: string, moduleId: string, params: Record<string, unknown> = {}) =>
  ({ slotId, moduleId, moduleVersion: MODULE_CATALOG.get(moduleId)!.manifest.version, params });

/** World I with a Subtractive synth before its Channel, and nothing to play: the build that once reported success in silence. */
function synthOnly(): Rack {
  const rack = newOrbiterRack();
  return withRack(rack, 'world', 'I', [slot('world.I.sound.synth', 'ps.subtractive'), ...rackOf(rack, 'world', 'I')] as never);
}

const withNotes = (rack: Rack) => withClips(rack, 'world', 'I', { v: 1, clips: [{ notes: [{ id: 'n0', pitch: 62, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 }], playing: 0 });

const muteChannel = (rack: Rack) => withRack(rack, 'world', 'I', rackOf(rack, 'world', 'I').map((s) => (isChannel(s) ? { ...s, params: { ...s.params, mute: 'on' } } : s)) as never);

describe('soundCheck', () => {
  it('a synth with no notes source is silent, and says how to give it notes', () => {
    const check = soundCheck(synthOnly(), true);
    expect(check.plays).toBe(false);
    expect(check.problems).toEqual([expect.stringMatching(/^noNotes at world I: .*rack\.setClip/)]);
  });

  it('a synth with a clip of notes plays while the transport runs', () => {
    expect(soundCheck(withNotes(synthOnly()), true)).toEqual({ plays: true, problems: [] });
  });

  it('a clip whose notes are all muted gives nothing to play', () => {
    const rack = withClips(synthOnly(), 'world', 'I', { v: 1, clips: [{ notes: [{ id: 'n0', pitch: 62, start: 0, length: 1, velocity: 100, muted: true }], loopStart: 0, loopLength: 4 }], playing: 0 });
    expect(soundCheck(rack, true).problems[0]).toMatch(/^noNotes/);
  });

  it('a sequencer before the synth is a notes source', () => {
    const rack = synthOnly();
    const seq = withRack(rack, 'world', 'I', [slot('world.I.sound.seq', 'ps.stepSequencer'), ...rackOf(rack, 'world', 'I')] as never);
    expect(soundCheck(seq, true).plays).toBe(true);
  });

  it('ready but stopped: the person must press play', () => {
    const check = soundCheck(withNotes(synthOnly()), false);
    expect(check.plays).toBe(false);
    expect(check.problems).toEqual([expect.stringMatching(/^transportStopped: .*press play/)]);
  });

  it('with no voice to ask, the transport is not reported', () => {
    expect(soundCheck(withNotes(synthOnly()), null)).toEqual({ plays: true, problems: [] });
  });

  it('a muted Channel or a muted World in the Main mix keeps it silent', () => {
    expect(soundCheck(muteChannel(withNotes(synthOnly())), true).problems).toEqual([expect.stringMatching(/^muted at world I/)]);
    expect(soundCheck(withMixer(withNotes(synthOnly()), { worldMute: 'on' }), true).problems).toEqual([expect.stringMatching(/^mixMuted at world/)]);
  });

  it('an empty World says it has no instrument; the audio player needs no notes', () => {
    expect(soundCheck(newOrbiterRack(), true).problems).toEqual([expect.stringMatching(/^noInstrument/)]);
    expect(soundCheck(startingRack(), true)).toEqual({ plays: true, problems: [] });
  });
});
