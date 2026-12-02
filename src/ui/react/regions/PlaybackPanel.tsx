/**
 * @file src/ui/react/regions/PlaybackPanel.tsx
 * @description The Playback region (strategy §5) — the instrument's surface, shown when the
 * PLAYBACK interaction panel is active: the orbiter audio waveform + loop/grid/snap/size/BPM chrome
 * for a track instrument, the piano roll for a `notes` one, and every module's own surface loaded in
 * the chain (the Arpeggiator's keys and grid, Steps, the Sampler's instrument list) as tabs beside it, the piano roll first
 * ({@link surfacesFor}): its clip plays through what follows, so it stays in reach.
 *
 * The whole panel is ONE design-lib React timeline kit composition (the piano roll's editor; over a track, trackEditor.tsx):
 * canvas waveform + playhead + scrub/seek + zoom + loop region + the loop chrome wired to the
 * engine via the `waveformData` facade. (This replaced the imperative Peaks.js view with the
 * kit; this region is now just its host.)
 *
 * Mounted lazily on first activation — the waveform JSON isn't fetched until the Playback panel is
 * opened — and the kit owns the single playhead RAF while it is mounted.
 *
 * The tab picked is per voice and shared in a room: it is what the deck shows, so a switch
 * on one player's panel switches it for everyone watching that deck, through the keyed view mirror.
 */
import * as React from 'react';

import { useActivePanel } from './useActivePanel';
import { KeysSurface, useKeysLetters } from './KeysSurface';
import { PianoRollSurface, TrackRollSurface, type Surfaces } from './PianoRollSurface';
import { SurfaceTitleRow } from 'plantasia.space-design/react/timeline';
import { ResizeHandle } from 'plantasia.space-design/react';
import { ModuleArmButton, ModuleHeaderButton, ModulePowerButton } from 'plantasia.space-design/react/module-components';
import { useStageSize } from './stageSize';
import { StepsSurface } from './StepsSurface';
import { ArpSurface } from './ArpSurface';
import { DrumsSurface } from './DrumsSurface';
import { SamplerSurface } from './SamplerSurface';
import { surfacesFor, type InstrumentSurfaceKind, type SurfaceTab } from './instrumentSurface';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { useInstrumentSurfaces, type ShownTab } from './useInstrumentSurfaces';
import { useEngineTile, useEngineVoiceId } from '../engine/EngineContext';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { useGenerator, useSlotPower } from './generatorSlot';
import { editingContext } from './editingContext';
import { useDeckView } from './deckView';
import { getT } from '../../../i18n/index';
import { useToPianoRoll } from './toPianoRoll';
import { slotArm, useArm } from './useRec';
import { PLAYBACK_TAB_KEY } from './pianoRollOpen';

/** The Latent Generator's surface, loaded when a chain first offers it (it brings the decoder's player). */
const LatentSurface = React.lazy(() => import('./LatentSurface').then((m) => ({ default: m.LatentSurface })));

const lookup = (moduleId: string) => MODULE_CATALOG.get(moduleId)?.manifest;

const tr = (key: string, defaultValue: string) => (getT()(`playback.${key}`, { defaultValue }) as string) || defaultValue;


/** A surface's shown name when its module has none (a forced surface, `?surface=`). */
const KIND_LABELS: Record<InstrumentSurfaceKind, string> = { pianoRoll: 'Piano roll', waveform: 'Audio', keys: 'Keys', sampleInstrument: 'Sampler', steps: 'Step sequencer', arpeggio: 'Arpeggiator', drums: 'Drum sequencer', latent: 'Latent Space' };
/** A tab's name as shown. */
const tabLabel = (tab: ShownTab) => tab.name ?? tr(`kind.${tab.kind}`, KIND_LABELS[tab.kind]);

/** Whether the surface draws the title row itself (the roll: title at the left, its views at the right). */
const carriesTitle = (kind: InstrumentSurfaceKind) => kind === 'pianoRoll' || kind === 'waveform';

/**
 * The surfaces that fill a box of the frame's size (the roll fits its grid to it, the Sampler's list and
 * Latent Space's loop grow into it; Keys keeps the roll's box, so going between the two never moves the
 * stage). Every other surface is as tall as its content, and so is its box
 * (`data-fill` off): the knobs sit on its title row, never over a gap left by a taller surface.
 */
const FILLS_BOX: ReadonlySet<InstrumentSurfaceKind> = new Set(['pianoRoll', 'keys', 'waveform', 'sampleInstrument', 'latent']);

/**
 * A module's power on its surface, in one place for every surface: the title row's left corner (as in
 * its panel's header and on its screen, MonitorTitle). Its name and what Off and On do, per surface.
 */
const POWER_WORDS: Partial<Record<InstrumentSurfaceKind, { label: string; off: string; on: string }>> = {
  steps: { label: 'Step Sequencer', off: 'Off: the Step Sequencer rests and the keys play through', on: 'On: the Step Sequencer plays its steps' },
  arpeggio: { label: 'Arpeggiator', off: 'Off: the Arpeggiator rests and the keys play through', on: 'On: the Arpeggiator plays the held notes' },
  drums: { label: 'Drum Sequencer', off: 'Off: the Drum Sequencer rests; a Rate that follows it plays on its note value', on: 'On: the Drum Sequencer plays its beat' },
  latent: { label: 'Latent Space', off: 'Off: the generator is Idle; the piano roll plays on its own', on: 'On: the generator plays its loop, along with the piano roll' },
  sampleInstrument: { label: 'Sampler', off: 'Off: the Sampler rests, silent', on: 'On: the Sampler plays its instrument' },
};

/**
 * The title row over a surface that does not draw its own (every one but the roll's): the module's
 * power in the left corner (then a generator's To piano roll), the surfaces after it, what is being
 * edited in the middle (the body and dimension the module plays in, its glyph first, as the roll names
 * its clip).
 */
function SurfaceHead({ tab, surfaces }: { tab: ShownTab; surfaces: NonNullable<Surfaces> }) {
  const generator = useGenerator(tab.slotId);
  const power = useSlotPower(generator?.dimensionId, generator?.slot);
  const toPianoRoll = useToPianoRoll(generator?.dimensionId, generator?.slot);
  const arm = useArm(slotArm(generator?.dimensionId, generator?.slot));
  // A surface forced by `?surface=` (no slot) finds the generator as the surface itself does, and owns
  // it only when that module draws this surface.
  const owned = generator !== null
    && (tab.slotId !== null || surfacesFor([generator.slot], lookup).some((own) => own.kind === tab.kind));
  const name = tabLabel(tab);
  const words = POWER_WORDS[tab.kind] ?? { label: name, off: `Off: ${name} rests`, on: `On: ${name} plays` };
  const context = owned ? editingContext(generator.dimensionId) : null;
  const powerButton = owned ? <ModulePowerButton on={power.on} onToggle={power.toggle} label={words.label} hint={power.on ? words.off : words.on} /> : undefined;
  // The power in the row's left corner, then a generator's To piano roll, then its Arm, as in its panel's header.
  const start = owned && (toPianoRoll || arm) ? (
    <span className="orbiters-react-ui__playback-tabs-start">
      {powerButton}
      {toPianoRoll && <ModuleHeaderButton {...toPianoRoll} />}
      {arm && <ModuleArmButton {...arm} />}
    </span>
  ) : powerButton;
  // Off, the surface under the row dims (orbitersUI.css), as one rule for every surface; it stays editable.
  return <SurfaceTitleRow className={`orbiters-react-ui__playback-tabs${owned && !power.on ? ' is-off' : ''}`} slot="playback-title" surfaces={surfaces} caption={context?.text} captionIcon={context?.icon} start={start} />;
}

/**
 * Keys' title row: whether its note letters hold the computer keyboard, so taking A S D F, W E and P
 * from the shortcuts is never silent. Its button in the left corner gives them back or takes them
 * again; Esc gives them back too. On a phone, or on an Orbiter out of focus, the letters never play,
 * and the row says nothing about them.
 */
function KeysHead({ surfaces }: { surfaces: NonNullable<Surfaces> }) {
  const tile = useEngineTile();
  useEngineSubscription(tile);
  const narrow = useStageSize().w === 'narrow';
  const letters = useKeysLetters();
  if (narrow || !tile.isPrimary()) return <SurfaceTitleRow className="orbiters-react-ui__playback-tabs" slot="playback-title" surfaces={surfaces} />;
  const caption = letters.held ? tr('keys.held', 'Letters play notes · Esc gives them back') : tr('keys.free', 'Letters are shortcuts');
  const start = (
    <ModuleHeaderButton
      icon="playback-keys"
      label={letters.held ? tr('keys.release', 'Give the letters back') : tr('keys.take', 'Play from the letters')}
      hint={letters.held ? tr('keys.releaseHint', 'The letters play notes. Esc or this gives them back to the shortcuts') : tr('keys.takeHint', 'The letters are shortcuts. This or a press on the keys plays notes from them')}
      onPress={() => letters.setHeld(!letters.held)}
    />
  );
  return <SurfaceTitleRow className="orbiters-react-ui__playback-tabs" slot="playback-title" surfaces={surfaces} caption={caption} start={start} />;
}

function Surface({ tab, surfaces }: { tab: SurfaceTab; surfaces?: Surfaces }) {
  const { kind, slotId } = tab;
  return kind === 'steps' ? <StepsSurface slotId={slotId} /> : kind === 'arpeggio' ? <ArpSurface slotId={slotId} /> : kind === 'drums' ? <DrumsSurface slotId={slotId} /> : kind === 'latent' ? <React.Suspense fallback={null}><LatentSurface slotId={slotId} /></React.Suspense> : kind === 'sampleInstrument' ? <SamplerSurface slotId={slotId} /> : kind === 'pianoRoll' ? <PianoRollSurface surfaces={surfaces} /> : kind === 'keys' ? <KeysSurface releasable /> : <TrackRollSurface surfaces={surfaces} />;
}

/**
 * How tall the player made the surface's box (its handle on the box's top edge), px, for the session;
 * null: the frame's own size (`--orb-surface-h`). One size for every surface that fills its box (the
 * piano roll, a track's editor, the Sampler, Latent Space).
 */
let surfaceHeight: number | null = null;
/** The least box a surface keeps, px, and the most of the stage it may take. */
const SURFACE_MIN = 192;
const SURFACE_MAX_OF_STAGE = 0.78;

/**
 * The surface's box, sized by the player on a tall stage: the handle writes the frame's
 * `--orb-surface-h`, so the scene and the knobs above give way as they do for the frame's own size.
 */
function useSurfaceHeight(box: React.RefObject<HTMLDivElement | null>, on: boolean) {
  const [size, setSize] = React.useState<number | null>(surfaceHeight);
  // The box as it stands (the frame's own size until the player sizes it), for the handle to start
  // from, and the stage's height, the most the box may take: both measured, never read in a render.
  const [measured, setMeasured] = React.useState(0);
  const [stageHeight, setStageHeight] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = box.current;
    const stage = el?.closest<HTMLElement>('.orbiters-react-ui');
    if (!el || !stage || !on || typeof ResizeObserver !== 'function') return;
    const read = () => {
      setMeasured(el.clientHeight);
      setStageHeight(stage.clientHeight);
    };
    const observer = new ResizeObserver(read);
    observer.observe(el);
    observer.observe(stage);
    read();
    return () => observer.disconnect();
  }, [box, on]);
  const max = Math.max(SURFACE_MIN, Math.round(stageHeight * SURFACE_MAX_OF_STAGE));
  // A size made on a taller stage gives way on a shorter one (a window made smaller).
  const shown = size === null ? null : Math.min(size, max);
  React.useLayoutEffect(() => {
    const stage = box.current?.closest<HTMLElement>('.orbiters-react-ui');
    if (!stage) return;
    if (on && shown !== null && stageHeight > 0) stage.style.setProperty('--orb-surface-h', `${shown}px`);
    else stage.style.removeProperty('--orb-surface-h');
  }, [box, on, shown, stageHeight]);
  const resize = (next: number) => {
    surfaceHeight = next;
    setSize(next);
  };
  return { size: shown ?? (measured || SURFACE_MIN), resize, max };
}

export function PlaybackPanel() {
  const active = useActivePanel()?.action === 'playback';
  const tall = useStageSize().h === 'tall';
  const boxRef = React.useRef<HTMLDivElement>(null);
  const tabs = useInstrumentSurfaces();
  const voiceId = useEngineVoiceId();
  // The tab picked, while the chain still offers it; otherwise the first. None without an instrument:
  // the panel is not offered then (useActivePanel shows Jamming), so nothing is built.
  const [picked, setPicked] = useDeckView(voiceId, PLAYBACK_TAB_KEY);
  const shown = tabs.find((tab) => tab.value === picked) ?? tabs[0];
  const fills = !!shown && FILLS_BOX.has(shown.kind);
  // Only a box of the frame's size takes the player's size: one that fits its content has nothing to give.
  const sized = active && tall && fills;
  const height = useSurfaceHeight(boxRef, sized);
  // Tabs or a dropdown is the row's own measure (FoldRow): a row of tabs while they fit the box, a
  // title with a dropdown when not, so five surfaces fold where two do not.
  const surfaces = React.useMemo<NonNullable<Surfaces>>(
    () => ({ options: tabs.map((tab) => ({ value: tab.value, label: tabLabel(tab) })), value: shown?.value ?? '', onChange: setPicked }),
    [tabs, shown?.value, setPicked],
  );

  return (
    <div
      ref={boxRef}
      className={`orbiters-react-ui__playback${active ? ' is-active' : ''}`}
      data-ui-interactive
      data-ui-react-region="playback"
      // A guided tutorial points here once the panel is open (it is mounted, hidden, while closed).
      data-tutorial="orbiter-playback"
      data-fill={fills || undefined}
      aria-hidden={!active}
    >
      {/* On a tall stage the player sizes the box: its top edge drags up into the scene (a short stage
          gives the surface all its room already). */}
      {sized && (
        <ResizeHandle
          size={height.size}
          onSizeChange={height.resize}
          min={SURFACE_MIN}
          max={height.max}
          label="Resize the editor"
        />
      )}
      {/* The surface shown is the block's title, a dropdown of the others when the chain offers more
          (Bruna, 21 Oct: a level above the surface's own views). The roll draws it in its first row; the
          other surfaces get it above them. */}
      {/* Keys edits no module: its head says who holds the letters instead of a power. */}
      {active && shown && !carriesTitle(shown.kind) && (shown.kind === 'keys'
        ? <KeysHead key={`head:${shown.value}`} surfaces={surfaces} />
        : <SurfaceHead key={`head:${shown.value}`} tab={shown} surfaces={surfaces} />)}
      {active && shown ? <Surface key={shown.value} tab={shown} surfaces={surfaces} /> : null}
    </div>
  );
}
