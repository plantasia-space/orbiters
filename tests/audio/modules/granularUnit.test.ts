// @vitest-environment node
// Granular's unit: an included audio player plays the track (one rate writer, its speed and level),
// and the grains are only settings sent to the time-stretch engine.
import { describe, it, expect } from 'vitest';
import { createGranularUnit, grainSettings } from '../../../src/audio/modules/instruments/granular/v1/unit';
import { GRAIN_KEYS, granularLocks, requirement } from '../../../src/audio/modules/instruments/granular/v1/host';
import granularModule from '../../../src/audio/modules/instruments/granular/latest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { validateManifest, listParams } from '../../../src/audio/modules/schema';
import { fakePorts } from './instrumentPorts';

describe('the granular module', () => {
  it('is a valid host instrument in the catalogue, beside the audio player', () => {
    expect(validateManifest(granularModule.manifest).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.granular')?.kind).toBe('instrument');
    expect(MODULE_CATALOG.list({ kind: 'instrument' }).map((definition) => definition.id)).toContain('ps.granular');
  });

  it('carries the player\'s own keys, and every grain key has the grain prefix', () => {
    const keys = listParams(granularModule.manifest).map(({ param }) => param.key);
    expect(keys).toEqual(expect.arrayContaining(['speed', 'stretch', 'quantize', 'pitch', 'formant', 'formantKeep', 'tonality', 'level']));
    expect(GRAIN_KEYS).toEqual(['grainDensity', 'grainSize', 'grainPitch', 'grainShape', 'grainSpread', 'grainHold', 'grainPosition', 'grainSpray', 'grainSeek', 'grainReverse', 'mix']);
    expect(granularModule.manifest.groups.map((group) => group.id)).toEqual(['player', 'grain', 'position', 'output']);
  });

  it('always asks for the buffered player: the grains read the whole track', () => {
    expect(requirement()).toBe('buffered');
    expect(granularModule.host.requirement({})).toBe('buffered');
  });

  it('reads stored values in the renderer\'s units', () => {
    expect(grainSettings({ mix: 50, grainSize: 200, grainHold: 'hold', grainPosition: 25, grainSpray: 500, grainReverse: 30, grainSpread: 80, grainShape: 10 }))
      .toEqual({ mix: 0.5, density: 12, sizeSec: 0.2, semitones: 0, shape: 0.1, hold: 1, position: 0.25, spraySec: 0.5, seek: 0, reverse: 0.3, spread: 0.8 });
  });
});

describe('the grains follow the player\'s pitch', () => {
  it('Grain Pitch adds on top of the player\'s Pitch, and of the pitch Tape speed makes', () => {
    expect(grainSettings({ pitch: 7, grainPitch: 5 }).semitones).toBeCloseTo(12);
    expect(grainSettings({ stretch: 'tape', speed: 200, grainPitch: -12 }).semitones).toBeCloseTo(0);
  });

  it('a player pitch move sends the grains again; a speed under Stretch changes nothing of theirs', () => {
    const { p, log, last } = fakePorts();
    const unit = createGranularUnit(p, { mix: 50 });
    unit.setParam('pitch', 3);
    expect(last(log.grains)).toMatchObject({ semitones: 3 });
    const sent = log.grains.length;
    unit.setParam('formant', 2);
    expect(log.grains.length).toBe(sent);
  });
});

describe('the granular unit', () => {
  it('builds as a restore: the player routes the track, the grains start at 0 %, no tempo moves', () => {
    const { p, log, last, moveTransport } = fakePorts();
    moveTransport({ following: true, tempo: 120 });
    const unit = createGranularUnit(p, { speed: 150 });
    expect(log.routed).toEqual([unit.output]);
    expect(log.proposed).toEqual([]);
    expect(last(log.grains)).toMatchObject({ mix: 0.75, density: 12, hold: 0 });
  });

  it('a grain write sends the grains and leaves the player alone; a replayed value is nothing', () => {
    const { p, log } = fakePorts();
    const unit = createGranularUnit(p, {});
    const rates = log.rate.length;
    unit.setParam('mix', 60);
    unit.setParam('mix', 60);
    expect(log.grains.length).toBe(2);
    expect(log.grains[1]).toMatchObject({ mix: 0.6 });
    expect(log.rate.length).toBe(rates);
  });

  it('the player\'s keys go to the included player: Speed under warp proposes the tempo once', () => {
    const { p, log, moveTransport } = fakePorts();
    moveTransport({ following: true, tempo: 120 });
    const unit = createGranularUnit(p, {});
    const grains = log.grains.length;
    unit.setParam('speed', 150);
    expect(log.proposed).toEqual([180]);
    expect(log.grains.length).toBe(grains);
  });

  it('restores stored values into the player and the grains, proposing nothing', () => {
    const { p, log, last, moveTransport } = fakePorts();
    moveTransport({ following: true, tempo: 120 });
    const unit = createGranularUnit(p, { mix: 40 });
    unit.restore({ mix: 70, speed: 80, grainHold: 'hold' });
    expect(log.proposed).toEqual([]);
    expect(last(log.grains)).toMatchObject({ mix: 0.7, hold: 1 });
    // A key left out of the restore goes back to its default.
    unit.restore({});
    expect(last(log.grains)).toMatchObject({ mix: 0.75, hold: 0 });
  });

  it('sends the grains again when the backend changes', () => {
    const { p, log, setBackend } = fakePorts();
    const unit = createGranularUnit(p, { mix: 30 });
    const before = log.grains.length;
    setBackend('stretch');
    expect(log.grains.length).toBe(before + 1);
    unit.dispose();
  });

  it('power and level are the player\'s, after the crossfade', () => {
    const { p, log, last } = fakePorts();
    const unit = createGranularUnit(p, {});
    unit.setParam('level', -6);
    expect(last(log.gain)).toBeCloseTo(10 ** (-6 / 20));
    unit.setBypass(1);
    expect(last(log.gain)).toBe(0);
  });

  it('dispose leaves no grains and gives the track back to the voice', () => {
    const { p, log, last } = fakePorts();
    const unit = createGranularUnit(p, { mix: 50 });
    unit.dispose();
    expect(last(log.grains)).toBeNull();
    expect(last(log.routed)).toBeNull();
  });

  it('reads its locks from the backend that runs', () => {
    const streamed = fakePorts({ backend: 'stream' });
    const locks = createGranularUnit(streamed.p, {}).locks();
    // Everything but Level locks, the player's controls as the Audio player's do (Speed live forward),
    // all lifted by loading the track.
    expect(Object.keys(locks).sort()).toEqual([...GRAIN_KEYS, 'formant', 'formantKeep', 'pitch', 'quantize', 'speed', 'stretch', 'tonality'].sort());
    expect(Object.values(locks).every((lock) => lock.unlock === 'load-full-track')).toBe(true);
    expect(locks.speed.range?.[0]).toBe(0);
    expect(locks.level).toBeUndefined();
    expect(granularLocks('stretch')).toEqual({});
    const buffer = granularLocks('buffer');
    expect(buffer.mix?.unlock).toBeUndefined();
    expect(buffer.speed).toBeUndefined();
    expect(buffer.pitch).toBeDefined();
  });
});
