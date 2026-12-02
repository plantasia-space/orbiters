import { describe, expect, it, vi } from 'vitest';

import { RACK_SCHEMA_VERSION, RING_SLOT, normalizeRack } from '../../../src/rack';
import {
  createOrbiterSaver,
  readStoredSession,
  SessionUnreadableError,
  toStudioDoc,
} from '../../../src/ui/react/studio/session/orbiterRecord';
import { createStudioSession, emptyStudioDoc, releaseBlockers } from '../../../src/ui/react/studio/session/studioSession';
import { rackReleaseIssues } from '../../../src/ui/react/studio/stage/stageCapabilities';
import { newOrbiterRack, rackOf, startingRack, withRack, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { mapEveryKnob } from '../../fixtures/mappedRack';

const ORBITER = { orbiterId: 'o1', orbiterName: 'Moss', entitiesPreview: { trackId: 't1' } };
const ALL = { canManageRoles: true, canManageGeneralAccess: true, canPublish: true };

/** An API that stores what is PATCHed the way the backend does (as JSON), and reads it back. */
function backend(orbiterSession?: unknown) {
  const stored: Record<string, unknown> = { ...ORBITER, ...(orbiterSession === undefined ? {} : { orbiterSession }) };
  const api = {
    patchOrbiter: vi.fn(async (_id: string, patch: Record<string, unknown>) => {
      Object.assign(stored, JSON.parse(JSON.stringify(patch)));
      return { success: true };
    }),
    fetchOrbiter: vi.fn(async () => JSON.parse(JSON.stringify(stored))),
    checkOrbiterName: vi.fn(async () => ({ available: true, reason: null })),
    finalizeOrbiter: vi.fn(async () => ({})),
  };
  return { api, stored, open: () => createOrbiterSaver({ orbiter: JSON.parse(JSON.stringify(stored)), api }) };
}

/** The fixture with a Ring in World I. */
const ringed = (): Rack => {
  const rack = startingRack();
  const world = rack.bodies.world;
  const dimensions = world.dimensions.map((d) => (d.id === 'I' ? { ...d, visual: { ...d.visual, rack: [{ slotId: 'world.I.visual.1', ...RING_SLOT, on: true, params: {} }] } } : d));
  return normalizeRack({ ...rack, bodies: { ...rack.bodies, world: { ...world, dimensions } } })!;
};
const edited = (rack: Rack, name = 'Cuts'): Rack => {
  const world = rack.bodies.world;
  const dimensions = world.dimensions.map((d) => (d.id === 'I' ? { ...d, axes: { ...d.axes, x: { ...d.axes.x, name } } } : d));
  return { ...rack, bodies: { ...rack.bodies, world: { ...world, dimensions } } };
};
/** An own look, World I's Ring tilted, and its audio player shown as its mapping line. */
const withLook = (rack: Rack): Rack => {
  const look = { ...rack.look, panel: { ...rack.look.panel, theme: 'th-004', colors: { primary: '#ff00aa' } } };
  const world = rack.bodies.world;
  const dimensions = world.dimensions.map((d) => (d.id === 'I'
    ? { ...d, visual: { rack: d.visual.rack.map((slot) => ({ ...slot, params: { tilt: -20 } })), panels: [{ slotId: 'world.I.sound.1', on: true, show: 'mapping' as const }] } }
    : d));
  return { ...rack, look, bodies: { ...rack.bodies, world: { ...world, dimensions } } };
};

describe('the rack record saved with the Orbiter', () => {
  it('saves an edited rack as the Orbiter’s session and opens it again as it was left', async () => {
    const { api, stored, open } = backend();
    const saver = open();
    const rack = edited(saver.initialDoc.rack);
    await saver.persist({ ...saver.initialDoc, rack });

    expect(api.patchOrbiter).toHaveBeenCalledWith('o1', { orbiterSession: normalizeRack(rack) });
    expect(stored.orbiterSession).toMatchObject({ schemaVersion: RACK_SCHEMA_VERSION });
    // Reloaded: the Studio shows the rack that was saved, not the fixture.
    expect(open().initialDoc.rack).toEqual(normalizeRack(rack));
  });

  it('keeps the look and each device\'s Panel through a save', async () => {
    const { open } = backend(normalizeRack(withLook(ringed())));
    const saver = open();
    await saver.persist({ ...saver.initialDoc, rack: edited(saver.initialDoc.rack) });
    const { rack } = open().initialDoc;
    const world = rack.bodies.world.dimensions[0];
    expect(rack.look.panel).toEqual({ theme: 'th-004', colors: { primary: '#ff00aa' }, fonts: {} });
    expect(world.visual.rack).toMatchObject([{ moduleId: 'ps.ring', params: { tilt: -20 } }]);
    expect(world.visual.panels.map((panel) => [panel.slotId, panel.on, panel.show])).toEqual([['world.I.sound.1', true, 'mapping'], [world.sound.rack[1].slotId, true, 'screen']]);
    expect(world.sound.rack).toMatchObject([{ moduleId: 'ps.trackPlayer' }, { moduleId: 'ps.channel' }]);
    expect(world.axes.x.name).toBe('Cuts');
  });
  it('writes nothing while the rack is as it was opened', async () => {
    const { api, open } = backend(normalizeRack(edited(startingRack())));
    const saver = open();
    await saver.persist(saver.initialDoc);
    expect(api.patchOrbiter).not.toHaveBeenCalled();
  });

  it('writes the rack once, not again on the next save', async () => {
    const { api, open } = backend();
    const saver = open();
    const doc = { ...saver.initialDoc, rack: edited(saver.initialDoc.rack) };
    await saver.persist(doc);
    await saver.persist(doc);
    expect(api.patchOrbiter).toHaveBeenCalledTimes(1);
  });

  it('opens an Orbiter that plays a track and has no rack yet on the fixture\'s audio player', () => {
    for (const orbiterSession of [undefined, {}]) expect(toStudioDoc({ ...ORBITER, orbiterSession }).rack).toEqual(startingRack());
  });

  it('never writes over a session that is no rack record (one the backfill has not converted yet)', async () => {
    const old = { schemaVersion: 1, stacks: { 'deck-i': {} } };
    expect(readStoredSession(old)).toEqual({ rack: null, readable: false });
    const { api, stored, open } = backend(old);
    const saver = open();
    // A rename saves as it is; an edited rack is refused.
    await saver.persist({ ...saver.initialDoc, name: 'Lichen' });
    expect(api.patchOrbiter).toHaveBeenCalledWith('o1', { artisticName: 'Lichen' });
    await expect(saver.persist({ ...saver.initialDoc, rack: edited(saver.initialDoc.rack) })).rejects.toMatchObject({ name: 'SessionUnreadableError' });
    expect(stored.orbiterSession).toEqual(old);
  });
  it('refuses a stored rack of no or a newer schema version, and never writes over it', async () => {
    const { schemaVersion: _drop, ...unversioned } = normalizeRack(edited(startingRack()))!;
    expect(readStoredSession(unversioned)).toEqual({ rack: null, readable: false });
    expect(readStoredSession({ ...unversioned, schemaVersion: RACK_SCHEMA_VERSION + 1 })).toEqual({ rack: null, readable: false });

    const { api, stored, open } = backend(unversioned);
    const saver = open();
    expect(saver.initialDoc.rack).toEqual(startingRack());

    // The rest of the save still lands; the rack is refused after it.
    const doc = { ...saver.initialDoc, name: 'Lichen', rack: edited(saver.initialDoc.rack, 'Sweep') };
    await expect(saver.persist(doc)).rejects.toMatchObject({
      name: 'SessionUnreadableError',
      message: 'The saved session cannot be read',
      schemaVersion: null,
    });
    expect(api.patchOrbiter).toHaveBeenCalledWith('o1', { artisticName: 'Lichen' });
    expect(stored.orbiterSession).toEqual(unversioned);
  });

  it('reports a refused rack as its own save error', async () => {
    const studio = createStudioSession({
      initialDoc: emptyStudioDoc('Moss'),
      persist: () => {
        throw new SessionUnreadableError();
      },
    });
    await studio.save({ manual: true });
    expect(studio.view.getSnapshot().saveError).toBe('session:unreadable');
  });

  it('names an unsupported stored rack schema in the error', async () => {
    const newer = RACK_SCHEMA_VERSION + 1;
    const { open } = backend({ ...normalizeRack(startingRack()), schemaVersion: newer });
    const saver = open();
    await expect(saver.persist({ ...saver.initialDoc, rack: edited(saver.initialDoc.rack) })).rejects.toMatchObject({
      message: `The saved session cannot be read (rack schema ${newer})`,
      schemaVersion: newer,
    });
  });
});

describe('a just-created Orbiter', () => {
  it('stores its empty rack with its first save, so it opens empty again once no longer a placeholder', async () => {
    const { stored, open } = backend();
    stored.status = 'placeholder';
    const saver = open();
    expect(saver.initialDoc.rack).toEqual(newOrbiterRack());
    // Only a rename: the backend takes it out of placeholder on any save.
    await saver.persist({ ...saver.initialDoc, name: 'Fern' });
    stored.status = 'draft';
    expect(open().initialDoc.rack).toEqual(newOrbiterRack());
  });
});

describe('the rack release gate', () => {
  it('lets the fixture through once its controls are mapped: the World’s instrument rules wait for an instrument to ship', () => {
    expect(rackReleaseIssues(startingRack())).toEqual([]);
    expect(releaseBlockers(emptyStudioDoc('Moss'), { permissions: ALL, released: true })).toEqual(['unmapped']);
    expect(releaseBlockers({ ...emptyStudioDoc('Moss'), rack: mapEveryKnob(startingRack()) }, { permissions: ALL, released: true })).toEqual([]);
  });

  it('holds a release back while a knob of a dimension that is on drives nothing, until it is mapped or the dimension is off', () => {
    const mapped = mapEveryKnob(startingRack());
    const unmapped = structuredClone(mapped);
    unmapped.bodies.world.dimensions[0].axes.y.mappings = [];
    expect(releaseBlockers({ ...emptyStudioDoc('Moss'), rack: unmapped }, { permissions: ALL, released: true })).toEqual(['unmapped']);
    // World I is always on; II switched off leaves its knobs out.
    const second = structuredClone(mapped);
    second.bodies.world.dimensions[1] = { ...second.bodies.world.dimensions[0], id: 'II', enabled: false, axes: { ...second.bodies.world.dimensions[0].axes, y: { mappings: [] } } };
    expect(releaseBlockers({ ...emptyStudioDoc('Moss'), rack: second }, { permissions: ALL, released: true })).not.toContain('unmapped');
  });

  it('asks for a cover on the first release only', () => {
    const ready = { ...emptyStudioDoc('Moss'), rack: mapEveryKnob(startingRack()) };
    expect(releaseBlockers(ready, { permissions: ALL, released: false })).toEqual(['cover']);
    expect(releaseBlockers(ready, { permissions: ALL, released: true })).toEqual([]);
    const covered = { ...ready, cover: { entry: { original: 'orbiters/covers/moss.jpg' }, url: null } };
    expect(releaseBlockers(covered, { permissions: ALL, released: false })).toEqual([]);
  });

  it('holds a release back while World I has no instrument, and says so', () => {
    const rack = newOrbiterRack();
    expect(rackReleaseIssues(rack).map((e) => e.code)).toContain('RACK_TOO_SHORT');
    expect(releaseBlockers({ ...emptyStudioDoc('Moss'), rack: mapEveryKnob(rack) }, { permissions: ALL, released: true })).toEqual(['firstInstrument']);
  });

  it('says where the audio player goes when one sits outside World I', () => {
    let rack = startingRack();
    rack = { ...rack, bodies: { ...rack.bodies, world: { ...rack.bodies.world, dimensions: rack.bodies.world.dimensions.map((d) => (d.id === 'II' ? { ...d, enabled: true } : d)), routing: { stages: [['I', 'II']] } } } };
    rack = withRack(rack, 'world', 'II', [{ slotId: 'world.II.track', moduleId: 'ps.trackPlayer', moduleVersion: '1.0.0', params: {} }, ...rackOf(rack, 'world', 'II')]);
    expect(releaseBlockers({ ...emptyStudioDoc('Moss'), rack: mapEveryKnob(rack) }, { permissions: ALL, released: true })).toEqual(['trackPlace']);
  });
});
