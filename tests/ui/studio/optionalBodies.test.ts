/**
 * Adding and removing the Moon and the Star in the Studio: a new Orbiter is the
 * World alone; dimension I's switch (and a Channel's menu) adds a body, and removing it takes what it
 * held along, the World's sends to the Moon too, in one undo step.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession, emptyStudioDoc, rackAsReleased, releaseBlockers } from '../../../src/ui/react/studio/session/studioSession';
import { applyOrbiterSessionHydration } from '../../../src/api/dataManager/assembler';
import { switchDimension } from '../../../src/ui/react/studio/dimensions/dimensionSwitch';
import { axisMappingsOf, listUnmappedKnobs, rackSwitches } from '../../../src/ui/react/studio/rack/stageRack';
import { readStoredSession } from '../../../src/ui/react/studio/session/orbiterRecord';


const session = () => createStudioSession({ initialDoc: emptyStudioDoc('Test'), persist: vi.fn() });
const rack = (s: ReturnType<typeof session>) => s.getDoc().rack;
const worldChannel = (s: ReturnType<typeof session>) =>
  rack(s).bodies.world.dimensions[0].sound.rack.find((slot: { moduleId: string }) => slot.moduleId === 'ps.channel')!;

describe('the Moon and the Star in the Studio', () => {
  it('starts as the World alone', () => {
    const s = session();
    expect(rack(s).bodies.moon).toBeNull();
    expect(rack(s).bodies.star).toBeNull();
    // The Main mix is the Orbiter's: the World's switch is there with no Star; no Moon, no Moon switch.
    expect(rackSwitches(rack(s), 'solo').filter((sw) => !sw.dimension).map((sw) => sw.body)).toEqual(['world']);
  });

  it("dimension I's switch adds the body and picks it; switched off again, the body goes", () => {
    const s = session();
    s.setDimensionsView('moon');
    switchDimension(s, 'moon', 'I', true);
    expect(rack(s).bodies.moon!.dimensions.filter((d: { enabled: boolean }) => d.enabled).map((d: { id: string }) => d.id)).toEqual(['I']);
    expect(s.view.getSnapshot().stage.body).toBe('moon');
    expect(s.view.getSnapshot().dimensionsView).toBe('body');
    switchDimension(s, 'moon', 'I', false);
    expect(rack(s).bodies.moon).toBeNull();
    expect(s.view.getSnapshot().stage.body).toBe('world');
    expect(s.view.getSnapshot().dimensionsView).toBe('moon');
  });

  it('removing the Moon takes its modules, the Star\'s mappings onto it and the World\'s sends, in one undo step', () => {
    const s = session();
    s.setBody({ body: 'moon', present: true });
    s.setBody({ body: 'star', present: true });
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.reverb' });
    const channel = worldChannel(s);
    s.setModuleParam({ body: 'world', dimension: 'I', slotId: channel.slotId, key: 'sendI', value: -6 }, 'commit');
    s.addModule({ body: 'star', dimension: 'I', moduleId: 'ps.bodyAxes' });
    s.addAxisMapping({ body: 'star', dimension: 'I', axis: 'x', mapping: { module: 'moon.I', parameter: 'y' } });
    expect(axisMappingsOf(rack(s), 'star', 'I').x).toHaveLength(1);
    expect(worldChannel(s).params.sendI).toBe(-6);

    s.setBody({ body: 'moon', present: false });
    expect(rack(s).bodies.moon).toBeNull();
    expect(axisMappingsOf(rack(s), 'star', 'I').x).toEqual([]);
    expect(worldChannel(s).params.sendI).toBeUndefined();

    s.undo();
    expect(rack(s).bodies.moon!.dimensions[0].sound.rack.some((slot: { moduleId: string }) => slot.moduleId === 'ps.reverb')).toBe(true);
    expect(axisMappingsOf(rack(s), 'star', 'I').x).toHaveLength(1);
    expect(worldChannel(s).params.sendI).toBe(-6);
  });

  it('the Main mix is the Orbiter\'s: set with no Star, kept when the Star comes and goes', () => {
    const s = session();
    s.setMixerParam({ key: 'worldLevel', value: -6 }, 'commit');
    expect(rack(s).mixer.params.worldLevel).toBe(-6);
    // The Moon's values wait for a Moon.
    expect(() => s.setMixerParam({ key: 'moonLevel', value: -3 }, 'commit')).toThrow(/noMoon/);
    s.setBody({ body: 'star', present: true });
    expect(rack(s).mixer.params.worldLevel).toBe(-6);
    s.setBody({ body: 'star', present: false });
    expect(rack(s).bodies.star).toBeNull();
    expect(rack(s).mixer.params.worldLevel).toBe(-6);
    // The Moon's values go with the Moon: a Solo left on would silence the World.
    s.setBody({ body: 'moon', present: true });
    s.setMixerParam({ key: 'moonSolo', value: 'on' }, 'commit');
    s.setBody({ body: 'moon', present: false });
    expect(rack(s).mixer.params).toEqual({ worldLevel: -6 });
    // Saved and read back: it comes back.
    expect(readStoredSession(JSON.parse(JSON.stringify(rack(s)))).rack?.mixer.params.worldLevel).toBe(-6);
  });

  it('an empty Moon the author added stays in the Studio, and play leaves it out', () => {
    const stored = JSON.parse(JSON.stringify(rack(session())));
    stored.bodies.moon = { dimensions: [{ id: 'I' }] };
    expect(readStoredSession(stored).rack?.bodies.moon).not.toBeNull();
    const orbiter: { rack?: { bodies: { moon: unknown } } } = {};
    applyOrbiterSessionHydration(orbiter, stored);
    expect(orbiter.rack?.bodies.moon).toBeNull();
  });

  it("the release gate checks what goes out: a Star knob onto an empty Moon's axis drives nothing then", () => {
    const s = session();
    s.setBody({ body: 'moon', present: true });
    s.setBody({ body: 'star', present: true });
    s.addModule({ body: 'star', dimension: 'I', moduleId: 'ps.bodyAxes' });
    s.addAxisMapping({ body: 'star', dimension: 'I', axis: 'x', mapping: { module: 'moon.I', parameter: 'y' } });
    const out = rackAsReleased(rack(s));
    expect(out.bodies.moon).toBeNull();
    expect(listUnmappedKnobs(out).some((k) => k.body === 'star' && k.axis === 'x')).toBe(true);
    expect(releaseBlockers(s.getDoc(), { permissions: { canPublish: true, canManageRoles: false, canManageGeneralAccess: false }, released: true })).toContain('unmapped');
  });

  it('an empty body added and left so holds no release back', () => {
    const s = session();
    s.setBody({ body: 'moon', present: true });
    s.setBody({ body: 'star', present: true });
    expect(listUnmappedKnobs(rack(s)).filter((k) => k.body !== 'world')).toEqual([]);
  });
});
