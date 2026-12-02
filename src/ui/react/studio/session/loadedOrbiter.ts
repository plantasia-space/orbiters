/**
 * @file src/ui/react/studio/session/loadedOrbiter.ts
 * @description The Orbiter the Studio edits, and the Studio session editing it. Framework-free, and
 * made once: every session load (a preview pick, too) remounts the app's whole React tree, so the
 * session, its undo history, a pending save and the loaded Orbiter live here and the shell only
 * subscribes. The step and the history carry over a remount, and the Orbiter is not read again.
 *
 * It is the one owner of the order a load goes through: forget the previous Orbiter (its read, its
 * preview follow, its saver, then what the session knows about it), read the next one, make it the
 * session's baseline, and follow its preview picks onto the stage. Saves go through the saver it
 * holds, so with no Orbiter loaded the session refuses a save instead of failing it.
 *
 * A read the API refuses is the viewer's access lost since the boot (the boot asks the same read
 * before the Studio exists); signing in, or the host handing over a token, reads again.
 */
import { createOrbiterSaver, type OrbiterSaverApi, type RawOrbiter } from './orbiterRecord';
import { followPreview } from './previewSession';
import { releaseProgramsRequest } from '../release/releasePrograms';
import { orbiterLoad } from '../../../../audio/modules/moduleLoad';
import { createStudioSession, emptyStudioDoc } from './studioSession';
import { recalledDockSize, recalledView, rememberStudioView } from './studioViewMemory';

type OrbiterSaver = ReturnType<typeof createOrbiterSaver>;
/**
 * Where the Orbiter being edited stands: none opened, loading, ready to edit, refused, or failed.
 */
export type LoadedOrbiterState =
  | { status: 'none' | 'loading' }
  | { status: 'forbidden'; signIn: boolean }
  | { status: 'ready'; saver: OrbiterSaver }
  | { status: 'error'; error: unknown };

/** The options of {@link createLoadedOrbiter}. */
export interface LoadedOrbiterOptions {
  api: Omit<OrbiterSaverApi, 'fetchOrbiter'> & {
    fetchOrbiter: (id: string, o?: { signal?: AbortSignal }) => Promise<RawOrbiter & { orbiterId: string }>;
  };
  /** what the document is called until an Orbiter loads */
  name?: string;
  /** why a failed read means the viewer may not edit this Orbiter; null when it is another failure */
  editRefusal?: (error: unknown, orbiterId: string) => 'signin' | string | null;
  /**
   * what the stage plays now, and whether the document's preview picks replace it at once; null
   * when the stage plays no track the picks could follow
   */
  livePreview?: () => { trackId: string; worldId: string | null; applyNow: boolean } | null;
  /**
   * the picks play with no Orbiter to edit (the demo: it saves nothing, but still plays what is
   * picked)
   */
  previewWithoutOrbiter?: () => boolean;
  follow?: typeof followPreview;
}

export function createLoadedOrbiter({
  api,
  name = '',
  editRefusal = () => null,
  livePreview = () => null,
  previewWithoutOrbiter = () => false,
  follow = followPreview,
}: LoadedOrbiterOptions) {
  let saver: OrbiterSaver | null = null;
  let state: LoadedOrbiterState = { status: 'none' };
  /** The Orbiter asked for last (loaded, loading or refused). */
  let wantedId: string | null = null;
  let reading: AbortController | null = null;
  let stopPreview: (() => void) | null = null;
  /** The world the stage shows, as the app reads it now (handed in by each connect). */
  let shownWorld: () => string | null = () => null;
  const listeners = new Set<() => void>();
  const detach = new Set<() => void>();

  const rememberedSize = recalledDockSize();
  const session = createStudioSession({
    initialDoc: emptyStudioDoc(name),
    canSave: () => saver !== null,
    // The dock opens at the size the person left it, on any Orbiter.
    initialView: rememberedSize === null ? {} : { dockSize: rememberedSize },
    persist: (doc) => (saver as OrbiterSaver).persist(doc),
    release: async () => {
      if (!saver) throw new Error('No Orbiter to release');
      // What is saved is what the document holds: the Studio saves before it releases. Its load goes
      // with it, read once here: every card of the Orbiter shows it from the release.
      const { rack } = session.docStore.getSnapshot().doc;
      const { total, step } = orbiterLoad(rack);
      return saver.release(releaseProgramsRequest(rack), { total, step });
    },
  });

  // Lives as long as the session; let go with it.
  const forgetView = rememberStudioView(session.view, () => (saver ? wantedId : null));

  function set(next: LoadedOrbiterState): void {
    state = next;
    listeners.forEach((fn) => fn());
  }

  function unload(): void {
    reading?.abort();
    reading = null;
    stopPreview?.();
    stopPreview = null;
    saver = null;
    session.setOrbiter(null);
  }

  function ready(next: OrbiterSaver): void {
    // Read before anything below moves the view: opening it writes its view as it then stands.
    const { step, dockOpen } = wantedId ? recalledView(wantedId) : {};
    saver = next;
    session.hydrate(next.initialDoc);
    session.setOrbiter(next);
    // Back on the step, and with the dock shown or hidden, as this Orbiter was left in this browser.
    if (step) session.setStep(step);
    if (dockOpen !== undefined) session.setDockOpen(dockOpen);
    set({ status: 'ready', saver: next });
    followLive();
  }

  /**
   * Follow the preview picks onto the stage, once the stage plays a track they can follow: the
   * loaded Orbiter's, or in the demo (no Orbiter to read) the stage's own.
   */
  function followLive(): void {
    if (stopPreview || (!saver && !(state.status === 'none' && previewWithoutOrbiter()))) return;
    const live = livePreview();
    if (!live) return;
    stopPreview = follow({
      session,
      orbiterId: saver?.orbiterId ?? null,
      live: { trackId: live.trackId, worldId: live.worldId },
      shownWorld: () => shownWorld(),
      applyNow: live.applyNow,
    });
  }

  /**
   * Edit this Orbiter (null: none). Asking again for the one already asked for does nothing.
   * @param opts.force read again even so
   */
  function load(orbiterId: string | null, { force = false }: { force?: boolean } = {}): void {
    const id = orbiterId || null;
    if (id === wantedId && !force) return;
    unload();
    wantedId = id;
    if (!id) {
      set({ status: 'none' });
      return;
    }
    set({ status: 'loading' });
    const ctrl = new AbortController();
    reading = ctrl;
    api
      .fetchOrbiter(id, { signal: ctrl.signal })
      .then((orbiter) => {
        if (ctrl.signal.aborted) return;
        ready(createOrbiterSaver({ orbiter, api }));
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        // Also a record that could not be opened: nothing of it is kept.
        unload();
        const refusal = editRefusal(error, id);
        if (refusal) {
          set({ status: 'forbidden', signIn: refusal === 'signin' });
          return;
        }
        console.warn('[Studio] could not load the Orbiter', error);
        set({ status: 'error', error });
      });
  }

  return {
    session,
    load,
    getSnapshot: (): LoadedOrbiterState => state,
    subscribe(fn: () => void): () => boolean {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /**
     * Follow the app: load the Orbiter its session names whenever that changes (and start following
     * the preview picks once the stage plays a track).
     * `readShownWorld`: the world the stage shows now, which no preview pick keeps
     * @returns stops following the app
     */
    connect({ readOrbiterId, readShownWorld = () => null, idTarget = window }: {
      readOrbiterId: () => string | null;
      readShownWorld?: () => string | null;
      idTarget?: EventTarget;
    }): () => void {
      shownWorld = readShownWorld;
      const sync = () => {
        load(readOrbiterId());
        followLive();
      };
      idTarget.addEventListener('orbiters:state-updated', sync);
      const off = () => {
        idTarget.removeEventListener('orbiters:state-updated', sync);
        detach.delete(off);
      };
      detach.add(off);
      sync();
      return off;
    },
    dispose(): void {
      detach.forEach((off) => off());
      listeners.clear();
      unload();
      wantedId = null;
      state = { status: 'none' };
      forgetView();
      session.dispose();
    },
  };
}
