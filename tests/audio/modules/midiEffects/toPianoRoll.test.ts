// @vitest-environment node
/**
 * To piano roll: each generator's pass as a clip (what it plays, step for step, from its own model) and
 * where a sent clip lands in a dimension's clip set.
 */
import { describe, it, expect } from 'vitest';

import { listParams } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { patternKey, stepEvent, stepsClip } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import { arpClip, arpEvent } from '../../../../src/audio/modules/midi-effects/arpeggiator/v1/arp';
import { drumParams, drumProgram, drumsClip } from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { emptyClip, withSentClip, type NoteClipSet } from '../../../../src/rack/clipSet';
import { CLIP_PLACES } from '../../../../src/rack/constants';
import type { Clip, DrumHit, ParamValues } from '../../../../src/rack/types';

const defaults = (moduleId: string): ParamValues => {
  const definition = MODULE_CATALOG.get(moduleId);
  return Object.fromEntries(definition ? listParams(definition.manifest).map(({ param }) => [param.key, param.default as number | string]) : []);
};

describe('Step Sequencer to piano roll', () => {
  const values: ParamValues = { ...defaults('ps.stepSequencer'), length: 8 };
  for (let i = 0; i < 8; i += 1) {
    values[patternKey('on', i)] = i % 2 ? 0 : 1;
    values[patternKey('note', i)] = 60 + i;
  }

  it('is one pass of the Loop: the steps that play, at their beats', () => {
    const clip = stepsClip(values, 0);
    const playing = Array.from({ length: 8 }, (_, i) => stepEvent(values, i)).filter((ev) => ev.plays);
    expect(clip.notes.map((n) => n.pitch)).toEqual(playing.map((ev) => ev.key));
    expect(clip.loopStart).toBe(0);
    expect(clip.notes.every((n) => n.start >= 0 && n.start + n.length <= clip.loopLength + 1e-9)).toBe(true);
  });

  it('takes the pass that holds the step', () => {
    expect(stepsClip(values, 13)).toEqual(stepsClip(values, 8));
  });

  it('runs Pingpong there and back: 2 · Length − 2 steps', () => {
    const clip = stepsClip({ ...values, direction: 'pingpong' }, 3);
    const step = clip.loopLength / 14;
    expect(clip.notes.map((n) => Math.round(n.start / step))).toEqual([0, 2, 4, 6, 8, 10, 12]);
  });
});

describe('Arpeggiator to piano roll', () => {
  const values: ParamValues = { ...defaults('ps.arpeggiator'), order: 'up' };
  const held = [{ lane: 0, key: 60, vel: 100 }, { lane: 1, key: 64, vel: 100 }, { lane: 2, key: 67, vel: 100 }];

  it('is nothing with no key held', () => {
    expect(arpClip(values, 0, { held: [] })).toBeNull();
  });

  it('is a pass of 16 steps over the held keys, as the arpeggio plays them', () => {
    const clip = arpClip(values, 5, { held })!;
    const keys = Array.from({ length: 16 }, (_, i) => arpEvent(values, i, { held })).flatMap((ev) => (ev.rest ? [] : ev.notes.map((n) => n.key)));
    expect(clip.notes.map((n) => n.pitch)).toEqual(keys);
    expect(clip.notes.slice(0, 3).map((n) => n.pitch)).toEqual([60, 64, 67]);
  });
});

describe('Drum Sequencer to piano roll', () => {
  const hits: DrumHit[] = [[0, 0, 100, 100, 1, 0], [1, 4, 90, 100, 1, 0], [0, 8, 110, 100, 1, 0]];
  const params = drumParams(defaults('ps.drumSequencer'));
  const program = drumProgram({ v: 1, beats: [{ bars: 1, hits }] }, params.pads);

  it('is one pass of the beat playing, a note per strike', () => {
    const clip = drumsClip(program, params, 21, { seed: 1, slot: 7 });
    expect(clip.loopLength).toBe(4);
    expect(clip.notes.map((n) => [n.start, n.pitch, n.velocity])).toEqual([
      [0, params.notes[0], 100], [1, params.notes[1], 90], [2, params.notes[0], 110],
    ]);
  });
});

describe('withSentClip', () => {
  const clip: Clip = { notes: [{ id: 'a', pitch: 60, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 };
  const full = (n: number): NoteClipSet => ({ v: 1, clips: Array.from({ length: n }, () => ({ ...clip, name: 'Mine' })), playing: 1 });

  it('takes the untouched first clip', () => {
    const next = withSentClip({ v: 1, clips: [emptyClip()], playing: 0 }, clip, 'Steps');
    expect(next.clips[0]).toMatchObject({ name: 'Steps', notes: clip.notes });
    expect(next.playing).toBe(0);
  });

  it('lands in a new place and plays there, the clips before it kept', () => {
    const next = withSentClip(full(3), clip, 'Drums');
    expect(next.clips).toHaveLength(4);
    expect(next.clips[3]?.name).toBe('Drums');
    expect(next.clips.slice(0, 3).every((c) => c?.name === 'Mine')).toBe(true);
    expect(next.playing).toBe(3);
  });

  it('plays a new place from beat 0, the old launch and a waiting one gone', () => {
    const next = withSentClip({ ...full(2), next: 0, at: 8, launched: { at: 3, start: 1 } }, clip, 'Steps');
    expect(next.playing).toBe(2);
    expect(next).not.toHaveProperty('launched');
    expect(next).not.toHaveProperty('next');
    expect(next).not.toHaveProperty('at');
  });

  it('replaces the clip that plays when every place is full', () => {
    const next = withSentClip(full(CLIP_PLACES), clip, 'Latent Space');
    expect(next.clips[1]?.name).toBe('Latent Space');
    expect(next.playing).toBe(1);
  });
});
