import { describe, expect, it } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { docWithBodies } from '../../fixtures/withBodies';
import { routingStateOf } from '../../../src/ui/react/studio/dimensions/routingState';
import { routingLatencyOf } from '../../../src/ui/react/studio/dimensions/routingLatency';
import { slotLatencyMs } from '../../../src/audio/modules/latency';
import { isChannel } from '../../../src/rack/constants';

type Session = ReturnType<typeof session>;
type Body = 'world' | 'moon' | 'star';
const session = () => createStudioSession({ initialDoc: docWithBodies('Test'), persist: () => {} });
const rack = (s: Session) => s.docStore.getSnapshot().doc.rack;
const latency = (s: Session) => routingLatencyOf(rack(s), routingStateOf(rack(s)));
const slotOf = (s: Session, body: Body, dimension: string, find: (slot: { moduleId: string }) => boolean) =>
  rack(s).bodies[body]!.dimensions.find((d: { id: string }) => d.id === dimension)!.sound.rack.find(find)!;
function set(s: Session, body: Body, dimension: string, moduleId: string, key: string, value: number | string) {
  const slot = slotOf(s, body, dimension, (x) => x.moduleId === moduleId);
  s.setModuleParam({ body, dimension, slotId: slot.slotId, key, value }, 'commit');
}
const send = (s: Session, from: string, to: string) => {
  const slot = slotOf(s, 'world', from, isChannel);
  s.setModuleParam({ body: 'world', dimension: from, slotId: slot.slotId, key: `send${to}`, value: -6 }, 'commit');
};

describe('how late the voice is heard', () => {
  it('a Pitch shifter adds half its Window once it shifts, nothing at rest', () => {
    const slot = { moduleId: 'ps.pitchShifter', params: {} };
    expect(slotLatencyMs(slot, 'world')).toBe(0);
    expect(slotLatencyMs({ ...slot, params: { pitch: 7, window: 60, mix: 50 } }, 'world')).toBe(30);
    // Dry/wet 0 plays the dry on time, on a Moon too.
    expect(slotLatencyMs({ ...slot, params: { pitch: 7, window: 60, mix: 0 } }, 'world')).toBe(0);
    expect(slotLatencyMs({ ...slot, params: { pitch: 7, window: 60, mix: 0 } }, 'moon')).toBe(0);
    // Bypassed, it hands the input through.
    expect(slotLatencyMs({ ...slot, params: { pitch: 7 }, bypass: 1 }, 'world')).toBe(0);
  });

  it('a Through-zero Flanger plays 5 ms late; a Vibrato by its swing, nothing at Depth 0', () => {
    expect(slotLatencyMs({ moduleId: 'ps.flanger', params: { mode: 'classic' } }, 'world')).toBe(0);
    expect(slotLatencyMs({ moduleId: 'ps.flanger', params: { mode: 'throughZero' } }, 'world')).toBe(5);
    expect(slotLatencyMs({ moduleId: 'ps.vibrato', params: { depth: 0, mix: 100 } }, 'world')).toBe(0);
    expect(slotLatencyMs({ moduleId: 'ps.vibrato', params: { depth: 50, mix: 100 } }, 'world')).toBeGreaterThan(0);
  });

  it('an Audio player plays a touch as late as its track’s sink: the time stretch, nothing on a stream', () => {
    const slot = { moduleId: 'ps.trackPlayer', params: {} };
    expect(slotLatencyMs(slot, 'world', slot.params, { trackLatencyMs: 60 })).toBe(60);
    expect(slotLatencyMs({ ...slot, params: { stretch: 'tape' } }, 'world', { stretch: 'tape' }, { trackLatencyMs: 60 })).toBe(60);
    expect(slotLatencyMs(slot, 'world', slot.params, { trackLatencyMs: 0 })).toBe(0);
    expect(slotLatencyMs(slot, 'world')).toBe(0);
    expect(slotLatencyMs({ ...slot, bypass: 1 }, 'world', slot.params, { trackLatencyMs: 60 })).toBe(0);
  });

  it('counts the track’s sink on the World way through the Audio player', () => {
    const s = session();
    expect(routingLatencyOf(rack(s), routingStateOf(rack(s)), (body) => ({ body, trackLatencyMs: 60 }))).toEqual({ world: 60, moon: 0, star: 0 });
  });

  it('adds the stages in series and takes the slowest of a stage', () => {
    const s = session();
    expect(latency(s)).toEqual({ world: 0, moon: 0, star: 0 });
    s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'world', 'I', 'ps.pitchShifter', 'pitch', 12);
    set(s, 'world', 'I', 'ps.pitchShifter', 'window', 40);
    expect(latency(s).world).toBe(20);
    s.addModule({ body: 'star', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'star', 'I', 'ps.pitchShifter', 'pitch', -12);
    expect(latency(s).star).toBeGreaterThan(0);
  });

  it('takes the Moon way when it is the slower one: out of the World dimension, through the Moon', () => {
    const s = session();
    s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'world', 'I', 'ps.pitchShifter', 'pitch', 12);
    set(s, 'world', 'I', 'ps.pitchShifter', 'window', 20);
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'moon', 'I', 'ps.pitchShifter', 'pitch', 7);
    set(s, 'moon', 'I', 'ps.pitchShifter', 'window', 80);
    // No send: the Moon hears nothing, so it makes nothing late.
    expect(latency(s)).toEqual({ world: 10, moon: 0, star: 0 });
    send(s, 'I', 'I');
    expect(latency(s)).toEqual({ world: 10, moon: 40, star: 0 });
  });

  it('leaves out a body the Main mix mutes', () => {
    const s = session();
    s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'world', 'I', 'ps.pitchShifter', 'pitch', 12);
    set(s, 'world', 'I', 'ps.pitchShifter', 'window', 20);
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'moon', 'I', 'ps.pitchShifter', 'pitch', 7);
    set(s, 'moon', 'I', 'ps.pitchShifter', 'window', 80);
    send(s, 'I', 'I');
    s.setMixerParam({ key: 'moonMute', value: 'on' }, 'commit');
    expect(latency(s)).toEqual({ world: 10, moon: 0, star: 0 });
  });

  it('leaves out a muted dimension: nothing of it is heard', () => {
    const s = session();
    s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.pitchShifter' });
    set(s, 'world', 'I', 'ps.pitchShifter', 'pitch', 12);
    set(s, 'world', 'I', 'ps.pitchShifter', 'window', 40);
    const channel = slotOf(s, 'world', 'I', isChannel);
    s.setModuleParam({ body: 'world', dimension: 'I', slotId: channel.slotId, key: 'mute', value: 'on' }, 'commit');
    expect(latency(s).world).toBe(0);
  });
});
