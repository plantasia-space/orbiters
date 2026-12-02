import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLoadedOrbiter, type LoadedOrbiterOptions } from '../../../src/ui/react/studio/session/loadedOrbiter';
import type { RawOrbiter } from '../../../src/ui/react/studio/session/orbiterRecord';
import type { FollowPreviewOptions } from '../../../src/ui/react/studio/session/previewSession';
import { startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { mapEveryKnob } from '../../fixtures/mappedRack';

/** An Orbiter as a read answers it. */
type Read = RawOrbiter & { orbiterId: string };

/** A rack already saved with the Orbiter (every Orbiter but a new one has one), every knob mapped. */
const STORED_RACK = mapEveryKnob(startingRack());

const CAN_ALL = { permissionsPayload: { capabilities: { canManageRoles: true, canManageGeneralAccess: true, canPublish: true } } };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** An API whose reads answer when the test says so, one pending read per id. */
function fakeApi() {
  const reads = new Map<string, ReturnType<typeof deferred<Read>>>();
  const api = {
    fetchOrbiter: vi.fn((id: string) => {
      const d = deferred<Read>();
      reads.set(id, d);
      return d.promise;
    }),
    patchOrbiter: vi.fn().mockResolvedValue({}),
    checkOrbiterName: vi.fn().mockResolvedValue({ available: true, reason: null }),
    finalizeOrbiter: vi.fn().mockResolvedValue({}),
  };
  const answer = async (id: string, orbiter?: Partial<RawOrbiter>) => {
    reads.get(id)!.resolve({ orbiterId: id, entitiesPreview: { trackId: 't1' }, images: { 'square-cover': { original: 'orbiters/covers/moss.jpg' } }, orbiterSession: STORED_RACK, ...orbiter });
    await Promise.resolve();
  };
  const refuse = async (id: string, error: unknown) => {
    reads.get(id)!.reject(error);
    await Promise.resolve();
  };
  return { api, answer, refuse };
}

function make(over: Partial<LoadedOrbiterOptions> = {}) {
  const { api, answer, refuse } = fakeApi();
  const loaded = createLoadedOrbiter({ api, name: 'Engine name', ...over });
  const { session } = loaded;
  return { loaded, session, api, answer, refuse, view: () => session.view.getSnapshot() };
}

describe('the loaded Orbiter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads the Orbiter and makes it what the session edits', async () => {
    const { loaded, session, api, answer, view } = make();
    expect(loaded.getSnapshot()).toEqual({ status: 'none' });
    loaded.load('o1');
    expect(loaded.getSnapshot()).toEqual({ status: 'loading' });
    expect(api.fetchOrbiter).toHaveBeenCalledWith('o1', { signal: expect.any(AbortSignal) });
    await answer('o1', { orbiterName: 'Moss', ownerId: 'me', ...CAN_ALL });
    expect(loaded.getSnapshot()).toMatchObject({ status: 'ready', saver: { orbiterId: 'o1' } });
    expect(session.getDoc().name).toBe('Moss');
    expect(view()).toMatchObject({ ownerId: 'me', permissions: { canPublish: true }, released: false, step: 'instrument' });
    expect(view().undoRedo.canUndo).toBe(false);
  });

  it('a placeholder opens on Instrument (its first choice is there), and a released Orbiter reads as released', async () => {
    const { loaded, answer, view } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: '', status: 'placeholder' });
    expect(view().step).toBe('instrument');
    loaded.load('o2');
    await answer('o2', { orbiterName: 'Moss', status: 'complete', released: true });
    expect(view().released).toBe(true);
  });

  it('asking again for the Orbiter already asked for does not read it again', async () => {
    const { loaded, api, answer } = make();
    loaded.load('o1');
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss' });
    loaded.load('o1');
    expect(api.fetchOrbiter).toHaveBeenCalledTimes(1);
  });

  it('a late answer for an Orbiter no longer wanted is dropped', async () => {
    const { loaded, session, answer } = make();
    loaded.load('o1');
    loaded.load('o2');
    await answer('o1', { orbiterName: 'Old' });
    expect(loaded.getSnapshot()).toEqual({ status: 'loading' });
    await answer('o2', { orbiterName: 'New' });
    expect(loaded.getSnapshot()).toMatchObject({ status: 'ready', saver: { orbiterId: 'o2' } });
    expect(session.getDoc().name).toBe('New');
  });

  it('opening another Orbiter forgets what the session knew about the last one', async () => {
    const { loaded, answer, view } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ownerId: 'me', status: 'complete', released: true, ...CAN_ALL });
    loaded.load('o2');
    expect(view()).toMatchObject({ ownerId: null, released: false, permissions: { canPublish: false } });
    loaded.load(null);
    expect(loaded.getSnapshot()).toEqual({ status: 'none' });
  });

  it('a refused read is forbidden', async () => {
    const editRefusal = vi.fn((error) => (error.status === 401 ? 'signin' : null));
    const { loaded, refuse } = make({ editRefusal });
    loaded.load('o1');
    await refuse('o1', { status: 401 });
    expect(editRefusal).toHaveBeenCalledWith({ status: 401 }, 'o1');
    expect(loaded.getSnapshot()).toEqual({ status: 'forbidden', signIn: true });
  });

  it('any other failed read is an error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { loaded, refuse } = make();
    loaded.load('o1');
    const error = new Error('offline');
    await refuse('o1', error);
    expect(loaded.getSnapshot()).toEqual({ status: 'error', error });
    warn.mockRestore();
  });

  it('a record that cannot be opened is an error, and nothing of it is kept', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const follow = vi.fn(() => {
      throw new Error('stage gone');
    });
    const { loaded, answer, view } = make({ follow, livePreview: () => ({ trackId: 't1', worldId: null, applyNow: true }) });
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ownerId: 'me', ...CAN_ALL });
    await Promise.resolve();
    expect(loaded.getSnapshot().status).toBe('error');
    expect(view()).toMatchObject({ ownerId: null, permissions: { canPublish: false } });
    warn.mockRestore();
  });

  it('a release that lands after another Orbiter opened does not mark that one released', async () => {
    const { loaded, session, api, answer, view } = make();
    let finish!: (value?: unknown) => void;
    api.finalizeOrbiter.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ...CAN_ALL });
    const releasing = session.release();
    await vi.waitFor(() => expect(api.finalizeOrbiter).toHaveBeenCalled());
    loaded.load('o2');
    finish();
    await releasing;
    expect(view()).toMatchObject({ release: 'idle', released: false });
  });

  it('with no Orbiter loaded a save is refused, not failed', async () => {
    const { loaded, session, api, view } = make();
    loaded.load('o1');
    expect(await session.save({ manual: true })).toBe(false);
    expect(view().status?.tone).not.toBe('error');
    expect(view().saveError).toBeNull();
    expect(api.patchOrbiter).not.toHaveBeenCalled();
  });

  it('saves go to the loaded Orbiter', async () => {
    const { loaded, session, api, answer } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss' });
    session.rename('Lichen');
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.patchOrbiter).toHaveBeenCalledWith('o1', { artisticName: 'Lichen' });
    expect(session.view.getSnapshot().status).toEqual({ tone: 'ok' });
  });

  it('the description is read with the Orbiter and saved when it changes, an empty one too', async () => {
    const { loaded, session, api, answer } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', description: 'Slow chords.' });
    expect(session.docStore.getSnapshot().doc.description).toBe('Slow chords.');
    session.describe('Slow chords, then rain.');
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.patchOrbiter).toHaveBeenLastCalledWith('o1', { description: 'Slow chords, then rain.' });
    session.describe('');
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.patchOrbiter).toHaveBeenLastCalledWith('o1', { description: '' });
    expect(() => session.describe('x'.repeat(281))).toThrow();
    session.describe('One.\n \n\n\r\n  Two.');
    expect(session.docStore.getSnapshot().doc.description).toBe('One.\n\n  Two.');
  });

  it('nothing changes under a release on its way: no edit, no undo', async () => {
    const { loaded, session, api, answer } = make();
    let finish!: (value?: unknown) => void;
    api.finalizeOrbiter.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ...CAN_ALL });
    session.rename('Lichen');
    const releasing = session.release();
    await vi.waitFor(() => expect(api.finalizeOrbiter).toHaveBeenCalled());
    session.undo();
    expect(() => session.rename('Fern')).toThrow(/releasing/);
    expect(session.getDoc().name).toBe('Lichen');
    finish();
    await releasing;
    // Once it has landed the Studio is editable again (where it does not hand over).
    session.undo();
    expect(session.getDoc().name).toBe('Moss');
  });

  it('a first release without a cover is refused before it is sent, a release of changes is not', async () => {
    const { loaded, session, api, answer } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ownerId: 'me', images: {}, ...CAN_ALL });
    await expect(session.release()).rejects.toMatchObject({ reason: 'cover' });
    expect(api.finalizeOrbiter).not.toHaveBeenCalled();
    loaded.load('o2');
    await answer('o2', { orbiterName: 'Moss', ownerId: 'me', images: {}, released: true, ...CAN_ALL });
    await session.release();
    expect(api.finalizeOrbiter).toHaveBeenCalledTimes(1);
  });

  it('the server\'s cover refusal reaches the page as its code', async () => {
    const { loaded, session, api, answer, view } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ownerId: 'me', ...CAN_ALL });
    api.finalizeOrbiter.mockRejectedValueOnce(Object.assign(new Error('409'), { body: { message: 'orbiterCoverRequiredForFinalize' } }));
    await session.release().catch(() => {});
    expect(view()).toMatchObject({ release: 'failed', releaseError: 'orbiterCoverRequiredForFinalize' });
  });

  it('a release marks it released', async () => {
    const { loaded, session, api, answer, view } = make();
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss', ...CAN_ALL });
    await session.release();
    // With the note heads its rack holds, to compile for play (this one has none), and its load
    // meter reading, which the release keeps for the Orbiter's cards.
    expect(api.finalizeOrbiter).toHaveBeenCalledWith('o1', null, { total: expect.any(Number), step: 'light' });
    expect(view()).toMatchObject({ release: 'released', released: true });
  });

  it('follows the preview picks while an Orbiter is open, and stops when it is not', async () => {
    const stop = vi.fn();
    const follow = vi.fn(() => stop);
    const livePreview = () => ({ trackId: 't1', worldId: null, applyNow: true });
    const { loaded, session, answer } = make({ follow, livePreview });
    loaded.load('o1');
    await answer('o1', { orbiterName: 'Moss' });
    expect(follow).toHaveBeenCalledWith({
      session,
      orbiterId: 'o1',
      live: { trackId: 't1', worldId: null },
      shownWorld: expect.any(Function),
      applyNow: true,
    });
    loaded.load('o2');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('with no Orbiter to read, follows the picks only where that is allowed (the demo)', () => {
    const livePreview = () => ({ trackId: 't1', worldId: null, applyNow: false });
    const env = { readOrbiterId: () => null, readShownWorld: () => 'w1', idTarget: new EventTarget() };
    const elsewhere = vi.fn(() => () => {});
    make({ follow: elsewhere, livePreview }).loaded.connect(env);
    expect(elsewhere).not.toHaveBeenCalled();
    const demo = vi.fn((_opts: FollowPreviewOptions) => () => {});
    make({ follow: demo, livePreview, previewWithoutOrbiter: () => true }).loaded.connect(env);
    expect(demo).toHaveBeenCalledWith(expect.objectContaining({ orbiterId: null }));
    expect(demo.mock.calls[0][0].shownWorld!()).toBe('w1');
  });

  it('starts following the preview picks once the stage plays a track', async () => {
    const idTarget = new EventTarget();
    const follow = vi.fn(() => () => {});
    let live: { trackId: string; worldId: string | null; applyNow: boolean } | null = null;
    const { loaded, answer } = make({ follow, livePreview: () => live });
    loaded.connect({ readOrbiterId: () => 'o1', idTarget });
    await answer('o1', { orbiterName: 'Moss' });
    expect(follow).not.toHaveBeenCalled();
    live = { trackId: 't1', worldId: null, applyNow: false };
    idTarget.dispatchEvent(new Event('orbiters:state-updated'));
    idTarget.dispatchEvent(new Event('orbiters:state-updated'));
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it('connected, it follows the app until disposed', async () => {
    const idTarget = new EventTarget();
    let id = 'o1';
    const { loaded, api } = make({});
    const stop = loaded.connect({ readOrbiterId: () => id, idTarget });
    expect(typeof stop).toBe('function');
    expect(api.fetchOrbiter).toHaveBeenLastCalledWith('o1', expect.anything());
    id = 'o2';
    idTarget.dispatchEvent(new Event('orbiters:state-updated'));
    expect(api.fetchOrbiter).toHaveBeenLastCalledWith('o2', expect.anything());
    loaded.dispose();
    expect(loaded.getSnapshot()).toEqual({ status: 'none' });
    id = 'o3';
    idTarget.dispatchEvent(new Event('orbiters:state-updated'));
    expect(api.fetchOrbiter).toHaveBeenCalledTimes(2);
  });
});
