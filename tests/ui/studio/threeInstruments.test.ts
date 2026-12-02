/**
 * World I's instrument makes an Orbiter Audio or Notes. A Notes Orbiter plays up to three notes
 * instruments, one per World dimension, each in its own place: side by side in the first stage, none
 * through another's effects, each loaded only while on, and kept together as one World preset. An
 * Audio Orbiter plays its track in I alone: II and III hold effects. Built the way the Studio builds
 * it, through its rack capabilities.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { loadPlan } from '../../../src/audio/modules/loadPlan';
import { applyBodyPreset, createBodyPreset, parsePreset, serializePreset } from '../../../src/presets';
import { CHANNEL_SLOT, RACK_ERRORS } from '../../../src/rack';
import { createStageCapabilities, rackReleaseIssues } from '../../../src/ui/react/studio/stage/stageCapabilities';
import { addProblemAt, worldPlays } from '../../../src/ui/react/studio/rack/rackKinds';
import { emptyStudioDoc, releaseBlockers } from '../../../src/ui/react/studio/session/studioSession';
import { DEFAULT_STAGE_SELECTION, newOrbiterRack, withRack, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { mapEveryKnob } from '../../fixtures/mappedRack';

type Args = Record<string, unknown>;

/** The Studio's rack capabilities over a rack held here: `run` prechecks a call, then executes it. */
function studio(start: Rack = newOrbiterRack()) {
  let rack = start;
  let stage = DEFAULT_STAGE_SELECTION;
  let muted: readonly string[] = [];
  const { descriptors } = createStageCapabilities({
    getRack: () => rack,
    setRack: (next) => { rack = next; },
    getStage: () => stage,
    setStage: (next) => { stage = next; },
    markDirty: () => {},
    getMuted: () => muted,
    setMuted: (next) => { muted = next; },
  });
  const find = (name: string) => {
    const descriptor = descriptors.find((d: { name: string }) => d.name === name);
    if (!descriptor) throw new Error(`no capability ${name}`);
    return descriptor as unknown as { precheck: (args: Args) => { ok: boolean; reason?: string }; execute: (args: Args) => unknown };
  };
  const s = {
    get rack() { return rack; },
    check: (name: string, args: Args) => find(name).precheck(args),
    run(name: string, args: Args) {
      const verdict = find(name).precheck(args);
      if (!verdict.ok) throw new Error(`${name} refused: ${verdict.reason}`);
      return find(name).execute(args);
    },
    add: (dimension: string, moduleId: string) => s.run('rack.addModule', { body: 'world', dimension, moduleId }),
    on: (dimension: string) => s.run('rack.setDimensionEnabled', { body: 'world', dimension, enabled: true }),
    off: (dimension: string) => s.run('rack.setDimensionEnabled', { body: 'world', dimension, enabled: false }),
  };
  return s;
}

/** A Notes Orbiter of two: Ephemeris into a Sheaf in I, the Arpeggiator into a Sheaf in II. */
function duo() {
  const s = studio();
  s.add('I', 'ps.subtractive');
  s.add('I', 'ps.stepSequencer');
  s.on('II');
  s.add('II', 'ps.subtractive');
  s.add('II', 'ps.arpeggiator');
  return s;
}

/** The same with a third Sheaf, alone, in III. */
function trio() {
  const s = duo();
  s.on('III');
  s.add('III', 'ps.subtractive');
  return s;
}

/** An Audio Orbiter: the Audio player in I, II on with an effect. */
function audio() {
  const s = studio();
  s.add('I', 'ps.trackPlayer');
  s.on('II');
  s.add('II', 'ps.filters');
  return s;
}

const world = (rack: Rack) => rack.bodies.world;
/** Each switched-on World dimension's modules, as the author put them (every one also ends with its Channel). */
const modulesOf = (rack: Rack) => Object.fromEntries(world(rack).dimensions.filter((d) => d.enabled).map((d) => {
  expect(d.sound.rack.at(-1)?.moduleId).toBe(CHANNEL_SLOT.moduleId);
  return [d.id, d.sound.rack.slice(0, -1).map((slot) => slot.moduleId)];
}));

describe('a Notes Orbiter plays up to three notes instruments', () => {
  it('two or three, each chain in its own dimension, notes before the synth', () => {
    expect(modulesOf(duo().rack)).toEqual({
      I: ['ps.stepSequencer', 'ps.subtractive'],
      II: ['ps.arpeggiator', 'ps.subtractive'],
    });
    expect(modulesOf(trio().rack)).toMatchObject({ III: ['ps.subtractive'] });
  });

  it('side by side in the first stage, so no instrument is heard through another dimension', () => {
    expect(world(duo().rack).routing.stages).toEqual([['I', 'II']]);
    expect(world(trio().rack).routing.stages).toEqual([['I', 'II', 'III']]);
  });

  it('as a rack the Orbiter can be released with', () => {
    expect(rackReleaseIssues(duo().rack)).toEqual([]);
    expect(rackReleaseIssues(trio().rack)).toEqual([]);
  });

  it('never with the track in II or III', () => {
    const s = trio();
    expect(s.check('rack.addModule', { body: 'world', dimension: 'II', moduleId: 'ps.trackPlayer' })).toMatchObject({ ok: false, reason: 'trackInFirstOnly' });
    const synth = world(s.rack).dimensions[2].sound.rack[0].slotId;
    expect(s.check('rack.replaceModule', { body: 'world', dimension: 'III', slotId: synth, moduleId: 'ps.granular' })).toMatchObject({ ok: false, reason: 'trackInFirstOnly' });
  });

  it('loads a notes head for each dimension on, and nothing for one switched off', () => {
    const s = trio();
    expect(loadPlan(s.rack)).toEqual({ heads: { I: 'notes', II: 'notes', III: 'notes' }, track: 'none' });
    s.off('III');
    expect(loadPlan(s.rack)).toEqual({ heads: { I: 'notes', II: 'notes' }, track: 'none' });
  });

  it('stays Notes with World I emptied while II still plays: nothing asks again, III still takes a synth', () => {
    const s = duo();
    const synth = world(s.rack).dimensions[0].sound.rack.find((slot) => slot.moduleId === 'ps.subtractive')!.slotId;
    s.run('rack.removeModule', { body: 'world', dimension: 'I', slotId: synth, dropNotes: true });
    expect(worldPlays(s.rack)).toBe(true);
    s.on('III');
    s.add('III', 'ps.subtractive');
    // World I takes a notes instrument back as it is; the track would make it Audio, so it asks.
    expect(addProblemAt(s.rack, 'world', 'I', 'ps.subtractive')).toBeNull();
    expect(addProblemAt(s.rack, 'world', 'I', 'ps.trackPlayer')).toBe('dropsBand');
    // Not released until World I has its instrument again, and said so.
    const all = { canManageRoles: true, canManageGeneralAccess: true, canPublish: true };
    expect(releaseBlockers({ ...emptyStudioDoc('Band'), rack: mapEveryKnob(s.rack) }, { permissions: all, released: true })).toEqual(['firstInstrument']);
    s.add('I', 'ps.subtractive');
    expect(releaseBlockers({ ...emptyStudioDoc('Band'), rack: mapEveryKnob(s.rack) }, { permissions: all, released: true })).toEqual([]);
  });

  it('saves and loads as one World preset: the chains, the dimensions on and their wiring come back', () => {
    for (const source of [duo().rack, trio().rack]) {
      const file = serializePreset(createBodyPreset('Band', 'world', world(source)));
      const loaded = applyBodyPreset(newOrbiterRack(), 'world', parsePreset(file), MODULE_CATALOG);
      expect(modulesOf(loaded)).toEqual(modulesOf(source));
      expect(world(loaded).routing.stages).toEqual(world(source).routing.stages);
      expect(rackReleaseIssues(loaded)).toEqual([]);
    }
  });
});

describe('an Audio Orbiter plays its track in I alone', () => {
  it('II and III take effects, never an instrument', () => {
    const s = audio();
    expect(s.check('rack.addModule', { body: 'world', dimension: 'II', moduleId: 'ps.subtractive' })).toMatchObject({ ok: false, reason: 'notesOrbiterOnly' });
    s.on('III');
    expect(s.check('rack.addModule', { body: 'world', dimension: 'III', moduleId: 'ps.subtractive' })).toMatchObject({ ok: false, reason: 'notesOrbiterOnly' });
    expect(world(s.rack).routing.stages).toEqual([['I'], ['II'], ['III']]);
    expect(loadPlan(s.rack).heads).toEqual({ I: 'track', II: null, III: null });
  });

  it('II and III take no instrument either before World I has one', () => {
    const s = studio();
    s.on('II');
    expect(s.check('rack.addModule', { body: 'world', dimension: 'II', moduleId: 'ps.subtractive' })).toMatchObject({ ok: false, reason: 'notesOrbiterOnly' });
  });

  it('switching World I to the track asks first, then takes II and III back to their effects in one step', () => {
    const s = trio();
    s.add('II', 'ps.filters');
    const synth = world(s.rack).dimensions[0].sound.rack[1].slotId;
    const swap = { body: 'world', dimension: 'I', slotId: synth, moduleId: 'ps.trackPlayer' };
    expect(s.check('rack.replaceModule', swap)).toMatchObject({ ok: false, reason: 'dropsBand' });
    s.run('rack.replaceModule', { ...swap, dropNotes: true });
    expect(modulesOf(s.rack)).toEqual({ I: ['ps.trackPlayer'], II: ['ps.filters'], III: [] });
    expect(world(s.rack).routing.stages.map((stage) => stage.length)).toEqual([1, 1, 1]);
    expect(loadPlan(s.rack).heads).toEqual({ I: 'track', II: null, III: null });
  });

  it('adding the track to an empty World I asks first too, then takes II and III back to their effects', () => {
    const s = duo();
    s.add('II', 'ps.filters');
    const synth = world(s.rack).dimensions[0].sound.rack.find((slot) => slot.moduleId === 'ps.subtractive')!.slotId;
    s.run('rack.removeModule', { body: 'world', dimension: 'I', slotId: synth, dropNotes: true });
    const add = { body: 'world', dimension: 'I', moduleId: 'ps.trackPlayer' };
    expect(s.check('rack.addModule', add)).toMatchObject({ ok: false, reason: 'dropsBand' });
    s.run('rack.addModule', { ...add, dropNotes: true });
    expect(modulesOf(s.rack)).toEqual({ I: ['ps.trackPlayer'], II: ['ps.filters'] });
    expect(rackReleaseIssues(s.rack)).toEqual([]);
  });

  it('loads no rack or preset that mixes them', () => {
    const mixed = withRack(audio().rack, 'world', 'II', [
      { slotId: 'world.II.sound.9', moduleId: 'ps.subtractive', moduleVersion: MODULE_CATALOG.get('ps.subtractive')!.version, params: {} },
    ]);
    expect(studio().check('rack.replace', { rack: mixed })).toMatchObject({ ok: false, reason: 'mixedKinds' });
  });

  it('is not released with a synth left in II from before the rule', () => {
    const mixed = withRack(audio().rack, 'world', 'II', [
      { slotId: 'world.II.sound.9', moduleId: 'ps.subtractive', moduleVersion: MODULE_CATALOG.get('ps.subtractive')!.version, params: {} },
    ]);
    expect(rackReleaseIssues(mixed).map((issue) => issue.code)).toContain(RACK_ERRORS.AUDIO_ORBITER_INSTRUMENT);
  });
});
