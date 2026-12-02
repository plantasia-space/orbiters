/**
 * @file src/ui/react/studio/tutorial/FirstOrbiterTutorial.tsx
 * @description "Release an Orbiter" (id `first-orbiter`): the guided tutorial of the Orbiters
 * quickstart, over the real Studio. Ten steps; the first (New Orbiter) runs on the platform, which
 * opens the Studio for the rest: choose what it plays, add an effect, map it to an axis (the axis, the
 * parameter, its range), play it, open the Visuals step, add a visual module, release it. Step 1 is
 * passed as a hidden placeholder, so a saved step number means the same step everywhere.
 *
 * Each step goes on when the person does the thing (`tutorialSignal`, said by the code that does it);
 * where a step's thing is already done (an instrument already in the rack, the Visuals step already
 * open, an Orbiter already released) it shows Next instead. A step points at what to press now: the
 * question, then the Instrument slot; Map, then Mapping… to leave; Play, then the axes.
 *
 * The rack scrolls sideways: a step's target there is kept in its view (`useInRackView`).
 *
 * The words are the quickstart's own (`tutorials.firstOrbiter.*`), cut to the card's size; the visual
 * module step's are the Visual modules page's.
 */
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, TutorialOffer, TutorialRunner, emitTutorialEvent, type TutorialStep } from 'plantasia.space-design/react';
import { getCurrentLanguage, getT } from '../../../../i18n/index';
import { quickstartDocsUrl } from '../../../../audio/modules/docsLinks';
import { MAX_VISUAL_RACK_LENGTH, isBodyAxes, isChannel } from '../../../../rack/constants';
import { useEngineTransport } from '../../engine/EngineContext';
import { useLanguage } from '../session/useLanguage';
import { kindOf, worldPlays } from '../rack/rackKinds';
import { axisMappingsOf, ownVisualSlots, rackOf, visualRackOf, type Rack } from '../rack/stageRack';
import type { createLoadedOrbiter } from '../session/loadedOrbiter';
import { useTutorialRun } from '../../tutorial/useTutorialRun';

type Session = ReturnType<typeof createLoadedOrbiter>['session'];

const TUTORIAL_ID = 'first-orbiter';
/** The first step that runs here: step 1 (New Orbiter) is the platform's. */
const FIRST_STEP = 2;
const STEP_COUNT = 10;
/** The last step that happens on the Sound step (Play it). */
const STEPS_ON_SOUND = 7;
/** The effect the quickstart adds, and the parameter it maps. */
const ONE_REVERB = 'ps.oneReverb';
const AMOUNT = 'amount';
/** The range step's own Next: the defaults work, so moving on without a change is fine. */
const RANGE_NEXT = 'first-orbiter:range-next';
/** The steps whose targets are in the dock: it opens for them. */
const DOCK_STEPS: ReadonlySet<string> = new Set(['instrument', 'effect', 'map-axis', 'map-parameter', 'map-range', 'visual-module']);

const t = (key: string) => getT()(`tutorials.${key}`) as string;

/** The quickstart's bold UI names (`**Map**`) as bold. */
function rich(text: string): ReactNode {
  return text.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

/**
 * Keep the element marked `data-tutorial="<name>"` in view while it sits in the rack's sideways
 * scroller: when it appears, and whenever the rack's modules change size or a module mounts (a module
 * that has just loaded grows and pushes it out). It scrolls only while the element is out of the rack's
 * view, so a person's own scrolling is left alone otherwise.
 *
 * Until the element is there, one lookup a frame at most as the page changes; once found, only its
 * scroller is watched: its size, its modules' sizes, and modules joining it.
 */
function useInRackView(name: string | undefined) {
  useEffect(() => {
    if (!name) return undefined;
    const selector = `[data-tutorial="${CSS.escape(name)}"]`;
    let el: HTMLElement | null = null;
    let scroller: HTMLElement | null = null;
    let frame = 0;
    let lookup = 0;
    const ensure = () => {
      frame = 0;
      if (!el?.isConnected || !scroller) return;
      const box = el.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      if (box.left < view.left || box.right > view.right) el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(ensure);
    };
    const sizes = new ResizeObserver(soon);
    // The scroller's modules: a row of them, sometimes inside one wrapper (the visual rack). Only the
    // row's own children are watched, not what changes inside a module (its meters, its values).
    const watchModules = () => {
      if (!scroller) return;
      sizes.disconnect();
      joins.disconnect();
      sizes.observe(scroller);
      joins.observe(scroller, { childList: true });
      for (const child of scroller.children) {
        sizes.observe(child);
        joins.observe(child, { childList: true });
        for (const module of child.children) sizes.observe(module);
      }
    };
    const joins = new MutationObserver(() => {
      // The target itself may have been replaced (a re-render): look again.
      if (!el?.isConnected) find();
      watchModules();
      soon();
    });
    function find() {
      lookup = 0;
      const next = document.querySelector<HTMLElement>(selector);
      const nextScroller = next?.closest<HTMLElement>('[data-slot="module-chain"]') ?? null;
      el = next;
      if (nextScroller === scroller) return;
      scroller = nextScroller;
      if (!scroller) {
        sizes.disconnect();
        joins.disconnect();
        return;
      }
      watchModules();
      soon();
    }
    // Only while the target is missing: the page is watched for it, one lookup a frame at most.
    const page = new MutationObserver(() => {
      if (el?.isConnected) return;
      if (!lookup) lookup = requestAnimationFrame(find);
    });
    find();
    page.observe(document.body, { childList: true, subtree: true });
    return () => {
      page.disconnect();
      joins.disconnect();
      sizes.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(lookup);
    };
  }, [name]);
}

/** `ready`: the Orbiter's own rack is read; until then the document holds a stand-in, which no step may read. */
export function FirstOrbiterTutorial({ session, ready }: { session: Session; ready: boolean }) {
  const run = useTutorialRun(TUTORIAL_ID, FIRST_STEP, STEP_COUNT);
  if (!ready) return null;
  if (!run.session) return <Offer run={run} session={session} />;
  return <FirstOrbiterRunner key={run.session.key} run={run} session={session} />;
}

/** Whether this page has offered the tutorial already: one offer per page. */
let offered = false;

/**
 * The offer on a new Orbiter (nothing playing yet, never released), while the person has never
 * finished or skipped the tutorial: Start begins it here, Not now asks again on the next new Orbiter,
 * and Not now with "Don't ask me again" saves it as skipped.
 */
function Offer({ run, session }: { run: ReturnType<typeof useTutorialRun>; session: Session }) {
  useLanguage();
  const t = getT();
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const rack = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.rack as Rack | undefined);
  const fresh = !view.released && !worldPlays(rack);
  const [open, setOpen] = useState(false);
  const { asked, shouldOffer, start, optOut } = run;
  useEffect(() => {
    if (!fresh || asked || offered) return undefined;
    let live = true;
    void shouldOffer().then((yes) => {
      if (!live || !yes || offered) return;
      offered = true;
      setOpen(true);
    });
    return () => {
      live = false;
    };
  }, [fresh, asked, shouldOffer]);
  return (
    <TutorialOffer
      open={open}
      labels={{
        title: t('tutorials.offer.title'),
        never: t('tutorials.offer.never'),
        later: t('tutorials.offer.later'),
        start: t('tutorials.offer.start'),
      }}
      onStart={() => {
        setOpen(false);
        start();
      }}
      onDecline={(never) => {
        setOpen(false);
        if (never) optOut();
      }}
    />
  );
}

function FirstOrbiterRunner({ run, session }: { run: ReturnType<typeof useTutorialRun>; session: Session }) {
  useLanguage();
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const rack = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.rack as Rack | undefined);
  const transport = useEngineTransport();
  const playing = useSyncExternalStore(transport.subscribe, transport.isPlaying);
  const initialStep = run.session?.initialStep ?? FIRST_STEP;
  // The step on the card (1-based, hidden steps counted), as the runner reports it.
  const [position, setPosition] = useState(initialStep);
  const onStep = useCallback((step: number) => {
    setPosition(step);
    run.onStep(step);
  }, [run]);

  // Once, as the run opens on a Sound step: that step's rack on screen, where its targets are.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const now = session.view.getSnapshot();
    if (now.step === 'release' || initialStep > STEPS_ON_SOUND) return;
    if (now.step !== 'instrument') session.setStep('instrument');
    if (now.dockTab !== 'modules') session.setDockTab('modules');
  }, [initialStep, session]);

  const plays = worldPlays(rack);
  // The body and dimension the stage has picked: the one the dock shows and the steps act on.
  const body = view.stage.body;
  const dimension = view.stage.dimension[body];
  const slots = rackOf(rack, body, dimension);
  const hasEffect = slots.some((slot) => kindOf(slot.moduleId) === 'effect' && !isChannel(slot) && !isBodyAxes(slot));
  const reverbSlot = slots.find((slot) => slot.moduleId === ONE_REVERB)?.slotId;
  const maps = axisMappingsOf(rack, body, dimension);
  const amountMapped = !!reverbSlot && Object.values(maps).some((list) => list.some((m) => m.module === reverbSlot && m.parameter === AMOUNT));
  const visualFull = ownVisualSlots(visualRackOf(rack, body, dimension)).length >= MAX_VISUAL_RACK_LENGTH;
  const mapping = !!view.mapMode?.armed;
  const lang = getCurrentLanguage();

  const steps: TutorialStep[] = [
    { id: 'start', hidden: true, title: t('firstOrbiter.start.title') },
    {
      id: 'instrument',
      // The rack asks first; once answered (or already playing), the Instrument slot.
      target: view.worldKind || plays ? 'orbiter-add-instrument' : 'orbiter-first-choice',
      side: 'top',
      title: t('firstOrbiter.instrument.title'),
      body: rich(t(view.worldKind || plays ? 'firstOrbiter.instrument.bodySlot' : 'firstOrbiter.instrument.body')),
      waitFor: plays ? undefined : 'orbiter-instrument-added',
    },
    {
      id: 'effect',
      target: 'orbiter-add-effect',
      side: 'top',
      title: t('firstOrbiter.effect.title'),
      body: rich(t('firstOrbiter.effect.body')),
      // One already there (or all three places filled): Next.
      waitFor: hasEffect ? undefined : 'orbiter-effect-added',
    },
    {
      id: 'map-axis',
      target: 'orbiter-map',
      side: 'top',
      title: t('firstOrbiter.mapAxis.title'),
      body: rich(t('firstOrbiter.mapAxis.body')),
      waitFor: mapping ? undefined : 'orbiter-map-on',
    },
    {
      id: 'map-parameter',
      // The One Reverb, whose Amount badge maps it (any mapping, when the rack holds no One Reverb).
      target: reverbSlot ? `orbiter-module-${ONE_REVERB}` : undefined,
      side: 'top',
      title: t('firstOrbiter.mapParameter.title'),
      body: rich(t('firstOrbiter.mapParameter.body')),
      waitFor: amountMapped ? undefined : reverbSlot ? `orbiter-mapped:${ONE_REVERB}.${AMOUNT}` : 'orbiter-mapping-added',
    },
    {
      id: 'map-range',
      target: 'orbiter-mappings-list',
      side: 'top',
      title: t('firstOrbiter.mapRange.title'),
      body: rich(t('firstOrbiter.mapRange.body')),
      // A change to the range moves on, and so does its own Next: the values it starts with work.
      waitFor: ['orbiter-mapping-edited', RANGE_NEXT],
      extra: (
        <Button size="sm" variant="outline" onClick={() => emitTutorialEvent(RANGE_NEXT)}>
          {t('runner.next')}
        </Button>
      ),
    },
    {
      id: 'play',
      // Map mode on: Play can't be pressed there (a click maps it), so the card first asks only to
      // leave Map mode, under its own title, on Mapping…. Then Play, then X.
      target: mapping ? 'orbiter-map' : playing ? 'orbiter-axes' : 'orbiter-play',
      side: mapping || playing ? 'top' : 'bottom',
      title: t(mapping ? 'firstOrbiter.play.leaveMapTitle' : 'firstOrbiter.play.title'),
      body: rich(mapping ? t('firstOrbiter.play.leaveMap') : t('firstOrbiter.play.body')),
      waitFor: 'orbiter-axis-played',
    },
    {
      id: 'visual',
      target: 'orbiter-studio-steps',
      side: 'bottom',
      title: t('firstOrbiter.visual.title'),
      body: rich(t('firstOrbiter.visual.body')),
      waitFor: view.step === 'visual' ? undefined : 'orbiter-visuals-opened',
    },
    {
      id: 'visual-module',
      // Off the Visuals step, its step button first.
      target: view.step === 'visual' ? 'orbiter-add-visual' : 'orbiter-studio-steps',
      side: view.step === 'visual' ? 'top' : 'bottom',
      title: t('firstOrbiter.visualModule.title'),
      body: rich(t('firstOrbiter.visualModule.body')),
      waitFor: visualFull ? undefined : 'orbiter-visual-added',
    },
    {
      id: 'release',
      target: view.step === 'release' ? 'orbiter-release' : 'orbiter-studio-steps',
      side: view.step === 'release' ? 'top' : 'bottom',
      title: t('firstOrbiter.release.title'),
      body: rich(t('firstOrbiter.release.body')),
      waitFor: view.released ? undefined : 'orbiter-released',
      extra: (
        <Button size="sm" variant="link" asChild>
          <a href={quickstartDocsUrl(lang)} target="_blank" rel="noopener noreferrer">
            {t('guide')}
          </a>
        </Button>
      ),
    },
  ];

  const current = steps[position - 1];
  // A step in the dock opens it (it may have been folded since), and its target is kept in the rack's view.
  const inDock = !!current && DOCK_STEPS.has(current.id);
  useEffect(() => {
    if (inDock && !session.view.getSnapshot().dockOpen) session.setDockOpen(true);
  }, [inDock, current?.id, session]);
  // The dock's steps each point at one element.
  useInRackView(inDock && typeof current?.target === 'string' ? current.target : undefined);

  return (
    <TutorialRunner
      tutorial={{ id: TUTORIAL_ID, title: t('firstOrbiter.title'), steps }}
      initialStep={initialStep}
      labels={{
        next: t('runner.next'),
        back: t('runner.back'),
        finish: t('runner.finish'),
        skip: t('runner.skip'),
        close: t('runner.close'),
        yourTurn: t('runner.yourTurn'),
      }}
      // The Studio's portalled surfaces wear its dark chrome.
      className="dark orb-studio__portal-surface"
      onStep={onStep}
      onFinish={run.onFinish}
      onSkip={run.onSkip}
      onClose={run.onClose}
    />
  );
}
