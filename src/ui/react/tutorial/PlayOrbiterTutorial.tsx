/**
 * @file src/ui/react/tutorial/PlayOrbiterTutorial.tsx
 * @description "Play an Orbiter" (id `play-orbiter`): the guided tutorial of playing one, on the play
 * page with the default Orbiter (the platform opens this page with no Orbiter named). Play it, move an
 * axis while it plays, the Playback panel (the waveform, or a notes Orbiter's piano roll), the
 * dimensions, tilt a phone (phones only), a MIDI controller (only with one connected), the world's
 * exoplanet in the Cosmic LFO, and the bodies.
 *
 * Every step runs here, so the tutorial's first step is this app's. A step goes on when the person
 * does the thing (`tutorialSignal`, said by the control that does it); where it is already done (the
 * Orbiter already playing as the card opens) it shows Next. Two steps are done, then read: the Playback panel and the
 * bodies wait for the person to open it or pick one, then keep their card with Next, so the words are
 * read beside what they describe. The steps that may have nothing to do offer their own Next while
 * they wait: a tilt that never moves, a MIDI learn not wanted, a world with no value, an Orbiter with
 * only its World. Whether the Playback and MIDI steps are there is decided once they are known (a
 * MIDI controller connects after the page opens) and then kept, so no step vanishes under the card.
 *
 * The words are the Interact page's own (`tutorials.playOrbiter.*`), cut to the card's size; the
 * bodies are the For DAW users page's.
 */
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, TUTORIAL_EVENT, TutorialRunner, emitTutorialEvent, type TutorialStep } from 'plantasia.space-design/react';
import { getCurrentLanguage, getT } from '../../../i18n/index';
import { interactDocsUrl } from '../../../audio/modules/docsLinks';
import { INTERNAL_SENSORS_USABLE, MIDI_SUPPORTED } from '../../../config/Constants';
import { connectedMidiInputs } from '../../../input/notes/noteInputs';
import { useEngineTransport } from '../engine/EngineContext';
import { usePortalContainer } from '../PortalContainerProvider';
import { useActivePanel, usePanelsOffered } from '../regions/useActivePanel';
import { useInstrumentSurface } from '../regions/useInstrumentSurfaces';
import { useLanguage } from '../studio/session/useLanguage';
import { useTutorialRun } from './useTutorialRun';

const TUTORIAL_ID = 'play-orbiter';
const FIRST_STEP = 1;
const STEP_COUNT = 8;
/** The own Next of the steps that may have nothing to do. */
const SKIP_STEP = 'play-orbiter:next';
/** The bodies step's place (1-based): a body picked before it doesn't count. */
const BODIES_STEP = 8;
/** Never said: the Playback step waits, as "Your turn", until the panel is open, then shows Next. */
const PLAYBACK_OPEN = 'play-orbiter:playback-open';

const t = (key: string) => getT()(`tutorials.${key}`) as string;

/** The page's bold UI names (`**Playback**`) as bold. */
function rich(text: string): ReactNode {
  return text.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

export function PlayOrbiterTutorial() {
  const run = useTutorialRun(TUTORIAL_ID, FIRST_STEP, STEP_COUNT);
  if (!run.session) return null;
  return <PlayOrbiterRunner key={run.session.key} run={run} />;
}

function PlayOrbiterRunner({ run }: { run: ReturnType<typeof useTutorialRun> }) {
  useLanguage();
  const container = usePortalContainer();
  const transport = useEngineTransport();
  const playing = useSyncExternalStore(transport.subscribe, transport.isPlaying);
  // Already playing as the card opened: the Play step has Next. Read once: a start while it waits is
  // what moves it on.
  const [playingAtOpen] = useState(playing);
  const panel = useActivePanel()?.action;
  const offered = usePanelsOffered();
  const surface = useInstrumentSurface();
  // Once there, kept: a MIDI controller found (its store may come after the card), a Playback panel
  // offered (another dimension may have none).
  const known = useRef({ midi: false, playback: false });
  known.current.midi ||= MIDI_SUPPORTED && connectedMidiInputs().length > 0;
  known.current.playback ||= offered.surface;
  const initialStep = run.session?.initialStep ?? FIRST_STEP;
  // The step on the card and the furthest one reached: a step's own Next only while it waits (after
  // Back, the runner's Next is there).
  const [place, setPlace] = useState({ step: initialStep, reached: initialStep });
  const onStep = useCallback((step: number) => {
    setPlace((now) => ({ step, reached: Math.max(now.reached, step) }));
    run.onStep(step);
  }, [run]);
  const waiting = (step: number) => place.step === step && place.reached === step;
  // A body picked on the bodies step: it then shows Finish beside the body it went to.
  const [bodyPicked, setBodyPicked] = useState(false);
  const onBodies = place.step === BODIES_STEP;
  useEffect(() => {
    if (!onBodies) return undefined;
    const onEvent = (event: Event) => {
      if ((event as CustomEvent<{ name?: string }>).detail?.name === 'orbiter-body-picked') setBodyPicked(true);
    };
    window.addEventListener(TUTORIAL_EVENT, onEvent);
    return () => window.removeEventListener(TUTORIAL_EVENT, onEvent);
  }, [onBodies]);

  const playbackOpen = panel === 'playback';
  const surfaceWords = surface === 'waveform' ? 'waveform' : surface === 'pianoRoll' ? 'pianoRoll' : 'playSurface';
  /** A waiting step's own way on, labelled as the runner's would be. */
  const ownNext = (step: number, label: string) =>
    waiting(step) ? (
      <Button size="sm" variant="outline" onClick={() => emitTutorialEvent(SKIP_STEP)}>
        {t(label)}
      </Button>
    ) : null;

  const steps: TutorialStep[] = [
    {
      id: 'play',
      target: 'orbiter-play',
      side: 'top',
      title: t('playOrbiter.play.title'),
      body: rich(t('playOrbiter.play.body')),
      waitFor: playingAtOpen ? undefined : 'orbiter-played',
    },
    {
      id: 'axes',
      // Paused since: Play first, then the axes.
      target: playing ? 'orbiter-axes' : 'orbiter-play',
      side: 'top',
      title: t('playOrbiter.axes.title'),
      body: rich(t('playOrbiter.axes.body')),
      waitFor: 'orbiter-axis-played',
    },
    {
      id: 'playback',
      // A dimension without an instrument has no Playback panel.
      hidden: !known.current.playback,
      target: playbackOpen ? 'orbiter-playback' : 'orbiter-panels',
      side: playbackOpen ? 'top' : 'left',
      title: t(`playOrbiter.${surfaceWords}.title`),
      body: rich(t(`playOrbiter.${surfaceWords}.body`)),
      waitFor: playbackOpen ? undefined : PLAYBACK_OPEN,
    },
    {
      id: 'dimensions',
      target: 'orbiter-dimensions',
      side: 'right',
      title: t('playOrbiter.dimensions.title'),
      body: rich(t('playOrbiter.dimensions.body')),
    },
    {
      id: 'tilt',
      hidden: !INTERNAL_SENSORS_USABLE,
      target: panel === 'sensors' ? 'orbiter-sensors' : 'orbiter-panels',
      side: panel === 'sensors' ? 'top' : 'left',
      title: t('playOrbiter.tilt.title'),
      body: rich(t('playOrbiter.tilt.body')),
      waitFor: ['orbiter-tilted', SKIP_STEP],
      extra: ownNext(5, 'runner.next'),
    },
    {
      id: 'midi',
      hidden: !known.current.midi,
      target: 'orbiter-midi',
      side: 'bottom',
      title: t('playOrbiter.midi.title'),
      body: rich(t('playOrbiter.midi.body')),
      waitFor: ['orbiter-midi-learned', SKIP_STEP],
      extra: ownNext(6, 'runner.next'),
    },
    {
      id: 'world',
      target: panel === 'cosmic-lfo' ? 'orbiter-world-data' : 'orbiter-panels',
      side: panel === 'cosmic-lfo' ? 'top' : 'left',
      title: t('playOrbiter.world.title'),
      body: rich(t('playOrbiter.world.body')),
      waitFor: ['orbiter-world-data-on', SKIP_STEP],
      extra: ownNext(7, 'runner.next'),
    },
    {
      id: 'bodies',
      target: 'orbiter-bodies',
      side: 'right',
      title: t('playOrbiter.bodies.title'),
      body: rich(t('playOrbiter.bodies.body')),
      waitFor: bodyPicked ? undefined : SKIP_STEP,
      extra: (
        <>
          {!bodyPicked && ownNext(BODIES_STEP, 'runner.finish')}
          <Button size="sm" variant="link" asChild>
            <a href={interactDocsUrl(getCurrentLanguage())} target="_blank" rel="noopener noreferrer">
              {t('guide')}
            </a>
          </Button>
        </>
      ),
    },
  ];

  return (
    <TutorialRunner
      tutorial={{ id: TUTORIAL_ID, title: t('playOrbiter.title'), steps }}
      initialStep={initialStep}
      labels={{
        next: t('runner.next'),
        back: t('runner.back'),
        finish: t('runner.finish'),
        skip: t('runner.skip'),
        close: t('runner.close'),
        yourTurn: t('runner.yourTurn'),
      }}
      // The Orbiter's own themed portal scope, as its menus and dialogs use.
      container={container}
      onStep={onStep}
      onFinish={run.onFinish}
      onSkip={run.onSkip}
      onClose={run.onClose}
    />
  );
}
