// @vitest-environment node
/**
 * The Latent Generator: its definition is sound, it is no drum kit to the note layer, its screen draws
 * the decoder's loop (or says why nothing plays) for both kinds, and its loop becomes the clip the note
 * layer plays and the piano roll keeps.
 */
import { describe, it, expect } from 'vitest';
import latentGeneratorModule from '../../../../src/audio/modules/midi-effects/latentGenerator/latest';
import { fixtureAt, latentOf, modelOf, stepOf } from '../../../../src/audio/modules/midi-effects/latentGenerator/v1/loop';
import { clipOf, latentClips } from '../../../../src/audio/models/latentPlayer';
import { noteValueIndex } from '../../../../src/audio/notes/timing';
import { FIXTURE_LOOPS } from '../../../../src/audio/modules/midi-effects/latentGenerator/v1/fixtures';
import { isDrumsPlayerDefinition, listParams, validateDefinition, type ModuleDefinition } from '../../../../src/audio/modules/schema';
import { moduleScreenProps } from '../../../../src/audio/modules/panel';

const definition = latentGeneratorModule as unknown as ModuleDefinition;
const defaults = Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default]));

describe('Latent Generator', () => {
  it('validates, and is not taken for a Drum Sequencer', () => {
    expect(validateDefinition(latentGeneratorModule).errors).toEqual([]);
    expect(isDrumsPlayerDefinition(definition)).toBe(false);
  });

  it('finds the harness\'s fixture nearest a position; without a reading the model is loading', () => {
    const spot = FIXTURE_LOOPS[FIXTURE_LOOPS.length - 1];
    expect(fixtureAt(spot.x, spot.y, spot.z)).toBe(spot);
    expect(fixtureAt(0.8, 0.8, 0)).toBe(FIXTURE_LOOPS[24]);
    expect(latentOf(defaults, undefined).state).toBe('loading');
    // No library in hand (a test has no API): no model, whatever the slot names.
    expect(modelOf({ ...defaults, model: 'model:builtin/x/y' })).toBeNull();
  });

  it('starts with its model written (a release pins what the rack names): percussion before a kit, else a melody', () => {
    const start = (definition as { startValues?: (rack: { kit: boolean }) => Record<string, unknown> }).startValues;
    expect(start?.({ kit: true })).toEqual({ kind: 'drums', model: 'model:builtin/ps-rhythm/drummers-nebula' });
    expect(start?.({ kit: false })).toEqual({ kind: 'melody', model: 'model:builtin/ps-harmony-melody/fugue-star' });
  });

  it('counts the step from beat 0, 16ths over 32 steps', () => {
    expect(stepOf({ beats: 8.3, running: true })).toBe(1);
    expect(stepOf({ beats: 8.3, running: false })).toBe(-1);
  });

  const loops = {
    drums: { kind: 'drums' as const, hits: FIXTURE_LOOPS[12].drums },
    melody: { kind: 'melody' as const, notes: FIXTURE_LOOPS[12].melody.map(([s, len, k]) => [s, len, 48 + k] as const) },
  };
  for (const kind of ['drums', 'melody'] as const) {
    it(`draws a ${kind} loop, with its rails and crosshair`, () => {
      const latent = { state: 'ready' as const, loop: loops[kind] };
      const screen = moduleScreenProps(definition, { ...defaults, kind }, { context: { latent, transport: { beats: 1, running: true, bar: { n: 4, d: 4 } } } });
      expect(screen?.label).toBe(kind === 'drums' ? 'Percussion' : 'Melody');
      expect(screen?.stateLabel).toBe('Playing');
      expect(screen?.crosshairs?.length).toBe(1);
      expect(screen?.corners?.topRight).toBeTruthy();
      const scene = typeof screen?.scene === 'function' ? screen.scene({ half: 0.75, unit: 300 }) : [];
      // The steps' lines, the playhead, the loop, the number and the meter.
      expect(scene.length).toBeGreaterThan(20);
    });
  }

  it('says why nothing plays while the model is not ready', () => {
    const screen = moduleScreenProps(definition, defaults, { context: { latent: { state: 'offline', loop: null } } });
    expect(screen?.stateLabel).toBe('Silent');
    expect(screen?.children).toBeTruthy();
  });
});

describe('Latent Generator · Length', () => {
  it('plays the loop\'s start, cut to its Length, and counts steps within it', () => {
    const melody = { state: 'ready' as const, loop: { kind: 'melody' as const, notes: [[0, 4, 60, 90], [12, 8, 62, 100], [20, 4, 64, 80]] as const } };
    const one = latentOf({ ...defaults, length: 2 }, melody);
    expect(one.loop).toEqual({ kind: 'melody', notes: [[0, 4, 60, 90], [12, 4, 62, 100]] });
    const drums = { state: 'ready' as const, loop: { kind: 'drums' as const, hits: [[0, 0, 100, 0], [3, 1, 90, 0.1], [4, 2, 80, 0]] as const } };
    const beat = latentOf({ ...defaults, length: 0 }, drums);
    expect(beat.loop?.kind === 'drums' && beat.loop.hits.map(([s]) => s)).toEqual([0, 3]);
    expect(stepOf({ beats: 1.5, running: true }, 4)).toBe(2);
    expect(stepOf({ beats: 5, running: true }, 16)).toBe(4);
  });
});

describe('Latent Generator · Spots', () => {
  it('stores like a pattern (Store, then a pad; or Ctrl) and goes back on a tap', async () => {
    const { LATENT_GENERATOR_ID, SPOT_COUNT, armSpotStore, pickSpot, spotAt } = await import('../../../../src/ui/react/regions/latentSpots');
    expect(SPOT_COUNT).toBe(16);
    expect(LATENT_GENERATOR_ID).toBe(definition.manifest.id); // the screen's Spots corner finds the module by it
    const key = 'test-spots';
    const here = { x: 24, y: -16, z: 8 };
    expect(pickSpot(key, 0, here, false)).toBeNull(); // an empty pad, not storing: nothing
    armSpotStore(key);
    expect(pickSpot(key, 0, here, false)).toBeNull(); // Store waiting: kept
    expect(pickSpot(key, 1, { x: 0, y: 0, z: 0 }, true)).toBeNull(); // Ctrl: kept at once
    expect(pickSpot(key, 0, { x: 0, y: 0, z: 0 }, false)).toEqual(here); // a stored pad: go there
    expect(spotAt([null, { x: 0, y: 0, z: 0 }], { x: 0, y: 0, z: 0 })).toBe(1);
  });

  it('shows the Spots as the screen\'s corner tiles', () => {
    const screen = moduleScreenProps(definition, defaults, { onParamsCommit: () => {}, context: { spots: { at: [{ x: 0, y: 0, z: 0 }, null], onPick: () => null } } });
    expect(screen?.corners?.bottomRight?.control).toMatchObject({ kind: 'tiles', count: 2, playing: 0 });
  });
});

describe('Latent Generator · what the note layer plays', () => {
  it('plays drum hits on each lane\'s key, timed within the step, early first hits wrapping to the loop\'s end', () => {
    const loop = { kind: 'drums' as const, hits: [[0, 0, 127, -0.25], [4, 1, 64, 0.25], [8, 2, 100, 0]] as const };
    const clip = clipOf(loop, { ...defaults, length: 1, note02: 40 }, null, 'I');
    expect(clip).toMatchObject({ loopStart: 0, loopLength: 2, looping: true, dimension: 'I' });
    // Length 2 beats = 8 steps: the hit on step 8 is past it.
    expect(clip!.notes.map((n) => [n.pitch, n.start, n.velocity])).toEqual([[40, 1.0625, 64 / 127], [36, 1.9375, 1]]);
  });

  it('plays melody notes as decoded, cut at the loop\'s end', () => {
    const loop = { kind: 'melody' as const, notes: [[0, 4, 60, 90], [28, 8, 67, 120]] as const };
    const clip = clipOf(loop, defaults, null);
    expect(clip!.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([[60, 0, 1], [67, 7, 1]]);
  });

  it('plays the loop at its Rate: 1/16 as made, 1/8 at half speed', () => {
    const loop = { kind: 'melody' as const, notes: [[0, 4, 60, 90], [28, 8, 67, 120]] as const };
    const half = clipOf(loop, { ...defaults, rate: noteValueIndex('1/8') }, null);
    expect(half!.loopLength).toBe(16);
    expect(half!.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([[60, 0, 2], [67, 14, 2]]);
    expect(clipOf(loop, defaults, null)!.loopLength).toBe(8);
  });

  it('writes the same notes into the piano roll, velocities 1 … 127', () => {
    const loop = { kind: 'melody' as const, notes: [[0, 2, 60, 90], [4, 2, 62, 0]] as const };
    expect(latentClips({ state: 'ready', loop }, defaults, null, 'I').get('I')).toEqual({
      loopStart: 0, loopLength: 8,
      notes: [{ id: 'latent-1', pitch: 60, start: 0, length: 0.5, velocity: 90 }, { id: 'latent-2', pitch: 62, start: 1, length: 0.5, velocity: 1 }],
    });
    expect(latentClips({ state: 'ready', loop: null }, defaults, null, 'I').size).toBe(0);
  });
});

describe('Latent Generator · release pins', () => {
  it('points a release\'s rack at its pins by version, so two releases of one model each play their own', async () => {
    const { pinModels, pinnedModel } = await import('../../../../src/audio/models/modelPins');
    const ref = 'model:builtin/ps-rhythm/drummers-nebula';
    const pin = (version: number, hash: string) => ({ library: 'ps-rhythm', version, model: { ref, id: 'drummers-nebula', file: { hash, bytes: 1 } } });
    const a = pinModels({ rack: [{ params: { model: ref } }] }, { [ref]: pin(1, 'aaa') });
    const b = pinModels({ rack: [{ params: { model: ref } }] }, { [ref]: pin(3, 'bbb') });
    expect(a.rack[0].params.model).toBe(`${ref}@1`);
    expect(b.rack[0].params.model).toBe(`${ref}@3`);
    expect(pinnedModel(`${ref}@1`)?.model.file.hash).toBe('aaa');
    expect(pinnedModel(`${ref}@3`)?.model.file.hash).toBe('bbb');
    // A draft names the model without a version: never a pin.
    expect(pinnedModel(ref)).toBeUndefined();
  });

  it('keeps the runtime on the device under the version package.json installs', async () => {
    const { MODEL_RUNTIME_VERSION } = await import('../../../../src/audio/models/modelRuntime');
    const pkg = await import('../../../../package.json');
    expect(pkg.default.dependencies['onnxruntime-web']).toBe(MODEL_RUNTIME_VERSION);
  });
});
