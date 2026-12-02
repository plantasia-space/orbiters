/**
 * @file src/ui/react/tutorial/useTutorialRun.ts
 * @description Starts, resumes and saves a guided tutorial that runs in this app, for the design
 * library's `TutorialRunner`, in the Studio or on the play page. The platform starts a tutorial and
 * opens this app for the steps that happen here, with the tutorial on the address:
 *
 * - `?runTutorial=<id>` is a real run. The account's entry (`/me/users/profile` → `tutorials[id]`)
 *   says where it is: in progress with a run → resume at its step (never before this app's first);
 *   no entry, or one that ended → a new run from this app's first step. When the account can't be
 *   read (twice), nothing starts: a new run would replace the one in progress. The parameter then
 *   leaves the address, so a reload doesn't start it again.
 * - `?tutorial=<id>` previews it from this app's first step, on any account, and saves nothing.
 * - Neither: the Studio may offer it (a new Orbiter, the tutorial never finished or skipped);
 *   `start` then begins a new run at this app's first step, and `optOut` saves it as skipped.
 *
 * Progress lives only on the account: each step save is a `PATCH /me/users/tutorials/<id>`, sent in
 * order (one queue), with the run it belongs to. Finish and Skip go at once, outside the queue, with
 * the credential already in hand: they may be the page's last word (a release hands the page over),
 * and a step save still on its way after them is refused as stale, which is harmless. A 409 means
 * this run is stale (it moved on, or ended, in another tab), so the card goes away. The same rules as
 * the platform's own tutorials.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { readTutorialPreviewParam } from 'plantasia.space-design/react';
import { fetchJsonFromApi } from '../../../api/httpClient';
import { resolveViewerAuth } from '../../../auth/viewerAuth';
import notifications from '../../../core/AppNotifications';
import { getT } from '../../../i18n/index';

/** The parameter a real run arrives with (a preview's is the library's `tutorial`). */
export const TUTORIAL_RUN_PARAM = 'runTutorial';

/** How long before the one second try at reading the account. */
const READ_RETRY_MS = 1500;

type TutorialStatus = 'inProgress' | 'finished' | 'skipped';

/** The account's entry for one tutorial, as mycelium answers it. */
interface TutorialEntry {
  status: TutorialStatus;
  step: number | null;
  run: string | null;
}

/** The account as read: its entry (null: none yet), or that it couldn't be read. */
type EntryRead = { read: true; entry: TutorialEntry | null } | { read: false };

export interface TutorialSession {
  /** `preview` (`?tutorial=<id>`) saves nothing. */
  mode: 'run' | 'preview';
  /** Step to open at (1-based, hidden steps counted). */
  initialStep: number;
  /** Changes with each run, so a new run remounts the runner. */
  key: string;
}

type SavePatch = { step: number; status: TutorialStatus; start?: boolean };

/**
 * @param tutorialId the tutorial's id, the same everywhere (the account's entry, the address)
 * @param firstStep the first step that runs in this app (the steps before it run on the platform)
 * @param steps the tutorial's full step count, hidden steps included
 */
export function useTutorialRun(tutorialId: string, firstStep: number, steps: number) {
  const [session, setSession] = useState<TutorialSession | null>(null);
  const begun = useRef(false);
  const stale = useRef(false);
  const run = useRef<string | null>(null);
  /** The last step sent (not answered): a quick Next then Back must still save the step it shows. */
  const lastSent = useRef<number | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** The latest credential, for a last save that can't wait for one. Renewed by every other request. */
  const token = useRef<string | null>(null);

  const request = useCallback(async (path: string, init: { method?: string; body?: unknown; keepalive?: boolean } = {}) => {
    const auth = await resolveViewerAuth().catch(() => null);
    token.current = auth?.authToken ?? token.current;
    return fetchJsonFromApi(path, { ...init, authToken: auth?.authToken ?? null }).catch(() => null);
  }, []);

  const readEntry = useCallback(async (): Promise<EntryRead> => {
    const res = await request('/me/users/profile');
    if (!res?.ok) return { read: false };
    const profile = (await res.json().catch(() => null)) as { tutorials?: Record<string, TutorialEntry> } | null;
    if (!profile) return { read: false };
    return { read: true, entry: profile.tutorials?.[tutorialId] ?? null };
  }, [request, tutorialId]);

  /** What a save answers: the entry it left, or nothing; a 409 ends this run here. */
  const answer = useCallback(async (res: Response | null): Promise<TutorialEntry | null> => {
    if (res?.status === 409) {
      stale.current = true;
      setSession(null);
      return null;
    }
    if (!res?.ok) return null;
    const data = (await res.json().catch(() => null)) as { tutorial?: TutorialEntry | null } | null;
    const entry = data?.tutorial ?? null;
    if (entry?.run) run.current = entry.run;
    return entry;
  }, []);

  const path = `/me/users/tutorials/${encodeURIComponent(tutorialId)}`;

  /** A start or a step: in order, behind the saves before it. */
  const save = useCallback(
    (patch: SavePatch): Promise<TutorialEntry | null> => {
      lastSent.current = patch.step;
      const next = queue.current.then(async () => {
        if (stale.current) return null;
        const body = patch.start
          ? { ...patch, surface: 'orbiter' }
          : { ...patch, surface: 'orbiter', run: run.current };
        return answer(await request(path, { method: 'PATCH', body }));
      });
      queue.current = next.catch(() => null);
      return next;
    },
    [answer, request, path],
  );

  /** Finish or Skip: sent now, with the credential in hand, outliving the page. */
  const end = useCallback(
    (step: number, status: Exclude<TutorialStatus, 'inProgress'>) => {
      if (stale.current) return;
      lastSent.current = step;
      void fetchJsonFromApi(path, {
        method: 'PATCH',
        body: { step, status, surface: 'orbiter', run: run.current },
        authToken: token.current,
        keepalive: true,
      }).catch(() => null).then(answer);
    },
    [answer, path],
  );

  /** A real run: resumes the account's run in progress, else starts a new one at this app's first step. */
  const begin = useCallback(async () => {
    let saved = await readEntry();
    if (!saved.read) {
      await new Promise((resolve) => setTimeout(resolve, READ_RETRY_MS));
      saved = await readEntry();
    }
    // Still unread: starting would replace a run that may be in progress. Nothing shows.
    if (!saved.read) return;
    const entry = saved.entry;
    if (entry?.status === 'inProgress' && entry.run) {
      run.current = entry.run;
      const step = Math.min(Math.max(entry.step ?? firstStep, firstStep), steps);
      lastSent.current = entry.step ?? null;
      setSession({ mode: 'run', initialStep: step, key: entry.run });
      return;
    }
    const started = await save({ start: true, step: firstStep, status: 'inProgress' });
    if (started) setSession({ mode: 'run', initialStep: firstStep, key: started.run ?? 'run' });
    else notifications.showToast(getT()('tutorials.runner.startFailed'), 'error');
  }, [readEntry, save, firstStep, steps]);

  useEffect(() => {
    if (begun.current) return;
    const params = new URLSearchParams(window.location.search);
    const preview = readTutorialPreviewParam(window.location.search) === tutorialId;
    const asked = params.get(TUTORIAL_RUN_PARAM) === tutorialId;
    if (!preview && !asked) return;
    begun.current = true;

    if (preview) {
      setSession({ mode: 'preview', initialStep: firstStep, key: 'preview' });
      return;
    }

    params.delete(TUTORIAL_RUN_PARAM);
    const left = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${left ? `?${left}` : ''}${window.location.hash}`);

    void begin();
  }, [tutorialId, firstStep, begin]);

  const live = session?.mode === 'run';

  const onStep = useCallback(
    (step: number) => {
      if (!live || step === lastSent.current) return;
      void save({ step, status: 'inProgress' });
    },
    [live, save],
  );
  const onFinish = useCallback((step: number) => {
    if (live) end(step, 'finished');
  }, [live, end]);
  const onSkip = useCallback((step: number) => {
    if (live) end(step, 'skipped');
  }, [live, end]);

  /** Whether the address asked for this tutorial (a run or a preview): then nothing is offered. */
  const [asked] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get(TUTORIAL_RUN_PARAM) === tutorialId || readTutorialPreviewParam(window.location.search) === tutorialId;
  });
  /** Whether to offer the tutorial: never finished or skipped (null while unknown or unread). */
  const shouldOffer = useCallback(async () => {
    const saved = await readEntry();
    return saved.read && saved.entry?.status !== 'finished' && saved.entry?.status !== 'skipped';
  }, [readEntry]);
  /**
   * Start a run the person said yes to (the Studio's offer on a new Orbiter): always a new run at this
   * app's first step. A run left in progress belongs to another Orbiter, so it is not resumed here.
   */
  const start = useCallback(() => {
    if (begun.current) return;
    begun.current = true;
    void save({ start: true, step: firstStep, status: 'inProgress' }).then((started) => {
      if (started) setSession({ mode: 'run', initialStep: firstStep, key: started.run ?? 'run' });
      else notifications.showToast(getT()('tutorials.runner.startFailed'), 'error');
    });
  }, [save, firstStep]);
  /** "Don't ask me again": the tutorial is saved as skipped, so no offer comes back. */
  const optOut = useCallback(() => {
    void save({ start: true, step: firstStep, status: 'skipped' });
  }, [save, firstStep]);

  return { session, onStep, onClose: onStep, onFinish, onSkip, asked, shouldOffer, start, optOut };
}
