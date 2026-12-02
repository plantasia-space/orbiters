/**
 * What a release asks the platform to compile: each World dimension's note head by shape. The keys
 * the platform files the programs under come from that shape, and play mode asks by the keys it
 * composes from the same rack: the two must be one.
 */
import { describe, it, expect } from 'vitest';
import { buildHeadPrograms, readHeadShape } from 'entangled-worlds-orbiters-shared/faust';
import { DSP_SOURCES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { SOURCES_FINGERPRINT } from '../../../src/audio/modules/engines/faust/generated/sources-fingerprint.js';
import { releaseProgramsRequest } from '../../../src/ui/react/studio/release/releasePrograms';
import { startingRack, type Rack } from '../../../src/ui/react/studio/rack/stageRack';

/** The fixture rack with World dimension I's sound rack replaced, and II switched as asked. */
function rackWith(sound: Array<{ moduleId: string; params?: Record<string, number | string> }>, second: typeof sound | null = null): Rack {
  const rack = JSON.parse(JSON.stringify(startingRack())) as Rack;
  const [one, two] = rack.bodies.world!.dimensions;
  const slots = (id: string, list: typeof sound) => list.map((slot, i) => ({ slotId: `world.${id}.sound.${i}`, moduleVersion: null, on: true, params: {}, ...slot }));
  one.enabled = true;
  one.sound.rack = slots('I', sound) as never;
  two.enabled = second !== null;
  two.sound.rack = slots('II', second ?? []) as never;
  return rack;
}

describe('what a release asks to be compiled', () => {
  it('is each note head by shape, under this build\'s fingerprint', () => {
    const request = releaseProgramsRequest(rackWith(
      [{ moduleId: 'ps.arpeggiator' }, { moduleId: 'ps.analog', params: { polyphony: 6 } }, { moduleId: 'ps.reverb' }],
      [{ moduleId: 'ps.analog' }],
    ))!;
    expect(request.fingerprint).toBe(SOURCES_FINGERPRINT);
    expect(Object.keys(request.heads)).toEqual(['I', 'II']);
    // The note modules, then the instrument: the effects after it are not part of the head.
    expect(request.heads.I.map((slot) => slot.dspFileName)).toEqual(['arpeggiator.dsp', 'analog.dsp']);
    expect(request.heads.I[1].notes).toMatchObject({ kind: 'instrument', polyphony: 6 });
    expect(request.heads.II).toHaveLength(1);
    // What the platform reads of it is the same shape: the same keys on both sides.
    for (const shape of Object.values(request.heads)) {
      const read = readHeadShape(JSON.parse(JSON.stringify(shape)), DSP_SOURCES);
      const [sent, kept] = [buildHeadPrograms(shape), buildHeadPrograms(read)];
      expect(kept.instrument.key).toBe(sent.instrument.key);
      expect(kept.notes?.key).toBe(sent.notes?.key);
    }
  });

  it('asks for nothing when no dimension that is on plays notes', () => {
    expect(releaseProgramsRequest(rackWith([{ moduleId: 'ps.trackPlayer' }]))).toBeNull();
    expect(releaseProgramsRequest(null)).toBeNull();
    // A dimension that is off is not released as a head.
    const rack = rackWith([{ moduleId: 'ps.trackPlayer' }], [{ moduleId: 'ps.analog' }]);
    rack.bodies.world!.dimensions[1].enabled = false;
    expect(releaseProgramsRequest(rack)).toBeNull();
  });
});
