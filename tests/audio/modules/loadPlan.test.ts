import { describe, it, expect } from 'vitest';
import { loadPlan, planVoice, rackPlaysNoTrack, trackPlan, type PlanLookup } from '../../../src/audio/modules/loadPlan';
import type { RackRecord } from '../../../src/rack';

const MODULES: Record<string, ReturnType<PlanLookup>> = {
  steps: { kind: 'generator' },
  synth: { kind: 'instrument', plays: 'notes' },
  // A track instrument wants the whole track once its speed goes below 0 (as the Audio player does).
  track: { kind: 'instrument', plays: 'track', requirement: (values) => (typeof values.speed === 'number' && values.speed < 0 ? 'buffered' : 'none') },
  gain: { kind: 'effect' },
};
const lookup: PlanLookup = (id) => MODULES[id];
const chain = (...ids: string[]) => ids.map((moduleId) => ({ moduleId }));

type Dim = { id: 'I' | 'II' | 'III'; enabled?: boolean; sound?: string[] };
const rack = (...world: Dim[]) => ({
  bodies: { world: { dimensions: world.map((d) => ({ id: d.id, enabled: d.enabled ?? true, sound: { rack: chain(...(d.sound ?? [])) } })) } },
}) as unknown as RackRecord;

describe('the voice plan', () => {
  it('streams the track for a track instrument at its neutral values, and decodes it whole when its values need that', () => {
    expect(planVoice({ I: chain('track', 'gain') }, lookup)).toEqual({ heads: { I: 'track' }, track: 'stream' });
    expect(planVoice({ I: [{ moduleId: 'track', params: { speed: -1 } }] }, lookup).track).toBe('buffered');
  });

  it('plays the track in I beside notes instruments in II and III', () => {
    expect(planVoice({ I: chain('track'), II: chain('steps', 'synth'), III: chain('synth') }, lookup))
      .toEqual({ heads: { I: 'track', II: 'notes', III: 'notes' }, track: 'stream' });
  });

  it('loads no track for notes only, nor for an empty rack', () => {
    expect(planVoice({ I: chain('steps', 'synth', 'gain') }, lookup)).toEqual({ heads: { I: 'notes' }, track: 'none' });
    expect(planVoice({ I: [] }, lookup)).toEqual({ heads: { I: null }, track: 'none' });
  });
});

describe('the load plan of a rack', () => {
  it('loads nothing a switched-off dimension holds', () => {
    expect(loadPlan(rack({ id: 'I', sound: ['track'], enabled: false }), { lookup }).track).toBe('none');
    expect(loadPlan(rack({ id: 'I', sound: ['steps', 'synth'] }, { id: 'II', enabled: false, sound: ['synth'] }), { lookup }).heads).toEqual({ I: 'notes' });
  });

  it('plays the track alone for an Orbiter with no rack', () => {
    expect(loadPlan(null, { lookup })).toEqual({ heads: {}, track: 'stream' });
  });
});

describe('a rack from before the one-track rule', () => {
  it('loads the whole track when any of its track instruments needs it', () => {
    expect(planVoice({ I: [{ moduleId: 'track', params: { speed: -1 } }], II: chain('track') }, lookup).track).toBe('buffered');
  });
});

describe('a rack that plays no track', () => {
  it('is notes only, or holds no track instrument at all; no rack plays the track alone', () => {
    expect(rackPlaysNoTrack(rack({ id: 'I', sound: ['steps', 'synth'] }), { lookup })).toBe(true);
    expect(rackPlaysNoTrack(rack({ id: 'I', sound: ['gain'] }), { lookup })).toBe(true);
    expect(rackPlaysNoTrack(rack({ id: 'I', sound: ['track'] }), { lookup })).toBe(false);
    expect(rackPlaysNoTrack(null, { lookup })).toBe(false);
  });
});

describe('what a voice does with its track as it is built', () => {
  const notesRack = rack({ id: 'I', sound: ['steps', 'synth'] });
  const trackRack = rack({ id: 'I', sound: ['track', 'gain'] });
  it.each([
    ['an Orbiter on its own (no track)', null, notesRack, 'none', true],
    ['a track under a rack that plays it', { trackId: 't1' }, trackRack, 'load', false],
    ['a track under a notes rack', { trackId: 't1' }, notesRack, 'held', true],
    ['a track under an Orbiter saved before racks', { trackId: 't1' }, null, 'load', false],
    ['a track whose rack comes later (the Studio)', { trackId: 't1' }, 'later', 'held', false],
  ] as const)('%s', (_name, track, plan, load, playsNoTrack) => {
    expect(trackPlan(track, plan, { lookup })).toEqual({ load, playsNoTrack });
  });
});
