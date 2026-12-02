import { describe, expect, it } from 'vitest';

import { followPreview } from '../../../src/ui/react/studio/session/previewSession';
import { createStudioSession, emptyStudioDoc, type StudioDoc } from '../../../src/ui/react/studio/session/studioSession';

const track = { id: 'track-2', title: 'Track 2', imageUrl: null };
const world = { id: 'world-9', title: 'World 9', imageUrl: null };

/** A session load the voice is asked for. */
type Load = { trackId: string; orbiterId?: string; entangledWorldId: string | null };
/** The session load an event carries. */
const loadOf = (e: Event) => (e as CustomEvent<{ session: Load }>).detail.session;

function setup({ doc = {}, applyNow = false, liveWorld = null }: { doc?: Partial<StudioDoc>; applyNow?: boolean; liveWorld?: string | null } = {}) {
  const session = createStudioSession({
    initialDoc: { ...emptyStudioDoc('Orb'), ...doc },
    persist: async () => {},
    release: async () => {},
  });
  const target = new EventTarget();
  const loads: Load[] = [];
  target.addEventListener('orbiters:session-load', (e) => loads.push(loadOf(e)));
  const stop = followPreview({
    session,
    orbiterId: 'orb-1',
    live: { trackId: 'boot-track', worldId: liveWorld },
    applyNow,
    target,
  });
  return { session, loads, stop };
}

describe('followPreview', () => {
  it('loads the picked audio and world with the Orbiter being edited', () => {
    const { session, loads } = setup();
    session.setPreviewTrack(track);
    session.setPreviewWorld(world);
    expect(loads.map(({ trackId, orbiterId, entangledWorldId }) => ({ trackId, orbiterId, entangledWorldId }))).toEqual([
      { trackId: 'track-2', orbiterId: 'orb-1', entangledWorldId: null },
      { trackId: 'track-2', orbiterId: 'orb-1', entangledWorldId: 'world-9' },
    ]);
  });

  it('a world with no audio picked keeps the track the editor opened with', () => {
    const { session, loads } = setup();
    session.setPreviewWorld(world);
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ trackId: 'boot-track', entangledWorldId: 'world-9' });
  });

  it('another audio keeps the world the stage shows: the two are picked apart', () => {
    const { session, loads } = setup({ liveWorld: 'shown-world' });
    session.setPreviewTrack(track);
    expect(loads.at(-1)).toMatchObject({ trackId: 'track-2', entangledWorldId: 'shown-world' });
    session.setPreviewWorld(world);
    expect(loads.at(-1)).toMatchObject({ trackId: 'track-2', entangledWorldId: 'world-9' });
    session.setPreviewWorld(null);
    expect(loads.at(-1)).toMatchObject({ trackId: 'track-2', entangledWorldId: 'shown-world' });
  });

  it('names no Orbiter when there is none (the demo), and learns the world the stage shows late', () => {
    const session = createStudioSession({ initialDoc: emptyStudioDoc('Orb'), persist: async () => {}, release: async () => {} });
    const target = new EventTarget();
    const loads: Load[] = [];
    target.addEventListener('orbiters:session-load', (e) => loads.push(loadOf(e)));
    let shown: string | null = null;
    followPreview({ session, orbiterId: null, live: { trackId: 'boot-track', worldId: null }, shownWorld: () => shown, target });
    // The stage's world arrives after following starts: a rename asks for nothing.
    shown = 'shown-world';
    session.rename('Another');
    expect(loads).toHaveLength(0);
    session.setPreviewTrack(track);
    expect(loads[0]).toMatchObject({ trackId: 'track-2', entangledWorldId: 'shown-world' });
    expect('orbiterId' in loads[0]).toBe(false);
  });

  it('other edits reload nothing', () => {
    const { session, loads } = setup();
    session.rename('Another');
    expect(loads).toHaveLength(0);
  });

  it('undo goes back to what played before', () => {
    const { session, loads } = setup();
    session.setPreviewTrack(track);
    session.undo();
    expect(loads.at(-1)).toMatchObject({ trackId: 'boot-track', entangledWorldId: null });
  });

  it('opens on the saved picks when asked to, and not again for the same picks', () => {
    const { loads } = setup({ doc: { previewTrack: track, previewWorld: world }, applyNow: true });
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ trackId: 'track-2', entangledWorldId: 'world-9' });
    const empty = setup({ applyNow: true });
    expect(empty.loads).toHaveLength(0);
  });

  it('stops following once stopped', () => {
    const { session, loads, stop } = setup();
    stop();
    session.setPreviewTrack(track);
    expect(loads).toHaveLength(0);
  });
});

describe('a save the plan refuses', () => {
  it('is kept as its code until a save lands', async () => {
    const refusal = Object.assign(new Error('Orbiter creation limit reached for your plan.'), {
      body: { code: 'orbiterLimitReached' },
    });
    let refuse = true;
    const session = createStudioSession({
      initialDoc: emptyStudioDoc('Orb'),
      persist: async () => {
        if (refuse) throw refusal;
      },
      release: async () => {},
    });
    session.rename('Another');
    expect(await session.save({ manual: true })).toBe(false);
    expect(session.view.getSnapshot().saveError).toBe('orbiterLimitReached');
    refuse = false;
    session.rename('Third');
    expect(await session.save({ manual: true })).toBe(true);
    expect(session.view.getSnapshot().saveError).toBeNull();
  });
});
