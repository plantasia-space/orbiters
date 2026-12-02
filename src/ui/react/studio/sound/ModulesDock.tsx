/**
 * @file src/ui/react/studio/sound/ModulesDock.tsx
 * @description The Instrument step's Rack tab: the active dimension's module chain, one design
 * library `ModulePanel` per slot inside a `ModuleChain`, built from each module's definition alone.
 *
 * The chain is the rack's: every edit (add, move, replace, remove, a knob) is a rack capability, one undo
 * step, and the voice plays what the rack then holds (RackVoiceSync), the World's, the Moon's and the
 * Star's alike, each slot a compiled unit spliced into its dimension's stage. The axes and toggles
 * are the voice's parameters (the parameter manager), for every body; what they drive is the voice's
 * own and is read from it. The rack is saved with the Orbiter (orbiterRecord.ts).
 *
 * What World I's instrument plays is what the Orbiter is: a track (Audio) or notes (Notes). It is
 * never stored apart from the rack. While World I is empty its rack asks which (FirstChoice): the
 * answer adds nothing, it narrows the picker to that kind's instruments for this session, and the
 * dock bar says it with a way back (WorldKindLine).
 * An instrument swap there that changes what the Orbiter plays asks first (the kind-change dialogs).
 */
import { useStageSize } from '../../regions/stageSize';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { MoreHorizontal, MoreVertical, SavePen } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  FourCornerCard,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  BODY_GLYPH,
} from 'plantasia.space-design/react';
import { DRAWER_MAX_HEIGHT, DRAWER_MIN_HEIGHT, DrumSequencerModule, ModuleChain, ModuleChainAdd, ModuleGlyph, ModuleMeter, ModuleMidiMeter, ModuleOneBadge, ModuleOneIcon, ModulePanel, ModulePanelTile, type DrumSequencerProps } from 'plantasia.space-design/react/module-components';
import { PerfProfiler } from '../../../../perf/PerfProfiler';
import { PERF_BUILD, PERF_ON, perfCount, perfExpose } from '../../../../perf/perf';
import { usePictureRate } from '../../engine/useSpectrum';
import { getCurrentLanguage, getT } from '../../../../i18n/index';
import { useEngineDeck, useEngineDims, useEngineLfo, useEngineModules, useEngineTransport, useEngineVoiceId } from '../../engine/EngineContext';
import { worldDimensionOf } from '../../../../rack/constants';
import { playNote } from '../../../../input/notes/notePlayer';
import { useEngineSubscription } from '../../engine/useEngineSubscription';
import type { EngineModuleSlot } from '../../engine/engineTypes';
import { noteName } from '../../../../audio/notes/noteNames';
import { useToPianoRoll } from '../../regions/toPianoRoll';
import { slotArm, useArm } from '../../regions/useRec';
import { isInstrument, screenOptions, useDeckTonality, useHeldCapture, useNoteChains, useScreenFeeds } from '../../regions/screenFeeds';
import { useLfoBankSink } from './lfoBankPanel';
import { routeThrough, velocityOf, type NoteStep } from '../../../../audio/notes/keyNames';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { slotLatencyMs } from '../../../../audio/modules/latency';
import { moduleDocsUrl } from '../../../../audio/modules/docsLinks';
import { createPanelMemo, moduleScreenProps, modulePanelProps, withGroupReadings, type ModulePanelOptions, INSTRUMENT_ICON } from '../../../../audio/modules/panel';
import { laneContexts } from '../../../../audio/modules/laneBudget';
import { KIT_AUDITION_SECONDS, KIT_PAD_PAGE, listParams, offeredOn, type ModuleDefinition, type PanelContext, type TrackWindow } from '../../../../audio/modules/schema';
import { AXIS_KEYS, MAX_MIDI_EFFECTS, MAX_NOTE_LANES, MODULE_BYPASS, STAR_MIXER, isBodyAxes, isChannel } from '../../../../rack/constants';
import { markOneGroupSeen, readOneGroupSeen } from '../session/studioViewMemory';
import { channelOf, channelOptions, channelValue, useInputOptions, useNoteInput, type MidiFromOption } from '../../regions/midiFromOptions';
import { noteDestinationAt } from '../../../../input/notes/notePlayer';
import { Cable, Hash } from 'lucide-react';
import { byName, focusFilterOnOpen } from '../shell/picker';
import { PresetDropUp } from '../rack/PresetDropUp';
import type { PresetTarget, PresetVoicesFit } from '../rack/presetTargets';
import { dropMarkAt, headerDragStart, type DragRow, type HeaderDrag } from '../shell/headerDrag';
import { addProblemAt, fittedLaneShares, fitVoices, insertPoints, isRackFull, kindOf, noteChainOf, notesBand, placeProblem, playsTrack, removeProblem, replaceProblem, worldPlays, type InsertPoint } from '../rack/rackKinds';
import { AxesModule } from '../mappings/AxesModule';
import { switchBody, switchDimension } from '../dimensions/dimensionSwitch';
import type { OptionalBody } from '../../../../rack/bodies';
import { bodyMenuOf, type BodiesOn, type BodyMenuItem } from './bodyMenu';
import {
  NO_MAPPINGS,
  addMapping,
  isFlipMapping,
  mappingId,
  mappingTravel,
  ownerOf,
} from '../../../../audio/modules/axisMapping';
import { captionOf, moduleNameOf } from '../../../../audio/modules/mappingTargets';
import { switchValues } from '../../../../audio/modules/schema';
import { findParam, isMappable, isDrumsPlayerDefinition, type NumberParam } from '../../../../audio/modules/schema';
import type { ParamValue, SlotPattern } from '../../../../rack/types';
import { drumPatternOf } from '../../../../rack/slotPattern';
import { STEP_SEQUENCER_ID } from '../../../../rack/stepPatterns';
import { LATENT_GENERATOR_ID } from '../../regions/latentSpots';
import { LatentModelMenu, LatentVoiceRoutes } from '../../regions/LatentModelMenu';
import { StepPatternsTile } from './StepPatternsTile';
import { useDrumsEditor } from '../../regions/DrumsSurface';
import { KitModuleBody } from './KitModuleBody';
import { DIMENSIONS, dimensionOf, isFolded, mappingKey, moonDimensionsOf, rackOf, starHolderOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import { dimensionTag } from '../../../../rack/constants';
import { busDimensionId } from '../../../../audio/mainBus';
import { STAR_MIXER_DEFINITION, isMixerSwitch, mixerParam } from '../../../../audio/modules/starMixer';
import { isMixSwitchKind, mixerSwitchOf } from '../../../../audio/mixSwitches';
import { surfaceStore } from '../../regions/surfaceShift';
import { axesLayoutFor, bodyAxesPanel, parseBodyAxisKey } from '../../../../audio/modules/audio-effects/bodyAxes/latest';
import { BODY_AXIS_PARAM } from '../../../../audio/modules/axisMapping';
import { enabledOf } from '../dimensions/routingPresets';
import { useBodyAxes } from '../mappings/useBodyAxes';
import { createRackHandOff, runningParams } from '../rack/rackVoice';
import type { createStudioSession } from '../session/studioSession';
import { axisLetter, claimBy, toggleLetter, useKnobMenu, MapBadge, type ClaimOf, type Driver } from '../mappings/mappableCard';
import { useMappingsDevice } from '../mappings/useMappingsDevice';
import { BODY_ROLE_ONE } from '../../regions/BodySwitcher';
import { ModuleAudioPicker, noAudioRequirement, useOrbiterAudio, type PreviewTrack } from '../shell/PreviewMenu';
import { searchMyTracks } from '../session/orbiterApi';
import { SamplerInstrumentPicker, panelAsset, sampleAssetOf, useAssetView } from './SamplerInstrument';
import { retryInstrument } from '../../../../audio/samples/instrumentLoads';
import { useHeadBuilding } from './useHeadBuilds';
import { Icon } from 'plantasia.space-design/icons';
import { getLaunchGridBars } from '../../../../sync/launchGrid';
import { isLaunchGridName, launchGridBarsOf, launchGridNameOf } from '../../../../sync/launchGridNames';
import { RatePicker } from '../../regions/RateClock';
import type { ClockSource } from '../../../../audio/notes/clock';
import { slotIsSilent } from '../../../../audio/modules/power';

type Session = ReturnType<typeof createStudioSession>;
/** How long a tempo rests before it is kept as the Orbiter's (one undo step per change, not per step). */
const TEMPO_SETTLE_MS = 400;
/** What `?perf=` scenarios may ask of the drawer (see `perfExpose` below). */
type PerfModules = {
  add: (moduleId: string) => void;
  mapMany: (count: number) => number;
  clearMappings: () => void;
  chainLength: () => number;
  mappingCount: () => number;
};

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.modules.${key}`, { defaultValue, ...options }) as string;

type Chains = Record<string, EngineModuleSlot[]>;

/**
 * The voice's module chains, by dimension, as the voice runs them: read from its `modules` surface,
 * for what only the voice knows (where the axes put a driven parameter, a slot's power). What the
 * axes drive arrives here once a frame.
 */
function useModuleChains() {
  const modules = useEngineModules();
  const chains = useSyncExternalStore(modules.subscribe, modules.getChains) as Chains;
  const setBypass = useCallback((dim: string, slotId: string, bypass: number) => modules.setBypass(dim, slotId, bypass), [modules]);
  return { chains, setBypass };
}

/** The picker's order, the rack's: a generator, the MIDI effects, an instrument (where one fits), then the effects. */
/** A module's monitor controls (MDS §3), once per module. */
const MONITOR_KEYS = new Map<string, readonly string[]>();
const monitorKeysOf = (moduleId: string): readonly string[] => {
  let keys = MONITOR_KEYS.get(moduleId);
  if (!keys) {
    keys = listParams(MODULE_CATALOG.get(moduleId)?.manifest).filter(({ param }) => param.monitor).map(({ param }) => param.key);
    MONITOR_KEYS.set(moduleId, keys);
  }
  return keys;
};

const PICKABLE = (['generator', 'midi', 'instrument', 'effect'] as const).flatMap((kind) => MODULE_CATALOG.list({ kind }));

const GLYPH = { generator: 'midi-effect', midi: 'midi-effect', instrument: 'instrument', effect: 'audio-effect' } as const;

/** A module's name in a list, with its category's badge after it (One: a one-knob module). */
const moduleName = (definition: ModuleDefinition) => (
  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
    <span className="font-bold">{definition.manifest.type}</span>
    {definition.manifest.category === 'one' && <ModuleOneBadge />}
  </span>
);

const KIND_WORD = { generator: 'Generator', midi: 'MIDI effect', instrument: 'Instrument', effect: 'Effect' } as const;

/** A module the picker lists: what it says under the name (none: its kind and size), and whether it can be picked. */
type PickerOffer = { definition: ModuleDefinition; note: string | null; disabled: boolean };



/**
 * The one list modules are picked from, to add one at a place or to replace one: each module with
 * its glyph (an instrument wears what it plays), its name, and under it its kind and size or why it
 * can't go there; the one-knob modules in their own group. Typing filters it by name; arrows and
 * Enter pick from what is left. Every key stays in the list: the menu around it would otherwise read
 * a letter as a jump to an item, and an arrow as leaving it. Escape still closes the menu.
 */
function ModulePicker({ title, offers, oneLabel, onPick }: { title: string; offers: PickerOffer[]; oneLabel: string; onPick: (moduleId: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Keys reach the list from its filter (a mouse) or from the list itself (touch, where focusing
  // the filter would raise the keyboard): the menu around it has no items of its own to move through.
  const takeFocus = useCallback(() => (focusFilterOnOpen() ? input.current : root.current)?.focus(), []);
  useEffect(() => {
    // After the menu has focused itself on opening.
    const frame = requestAnimationFrame(takeFocus);
    return () => cancelAnimationFrame(frame);
  }, [takeFocus]);
  const item = ({ definition, note, disabled }: PickerOffer) => (
    <CommandItem key={definition.id} value={definition.id} keywords={[definition.manifest.type]} disabled={disabled} onSelect={() => onPick(definition.id)}>
      {definition.kind === 'instrument'
        ? <Icon name={INSTRUMENT_ICON[kindOfInstrument(definition.id) === 'audio' ? 'track' : 'notes']} aria-hidden style={{ width: 16, height: 11 }} className="flex-none" />
        : isBodyAxes({ moduleId: definition.id }) ? <BodyGlyphIcon body="star" />
        : <ModuleGlyph name={GLYPH[definition.kind]} width={16} height={11} />}
      <span className="flex flex-col">
        {moduleName(definition)}
        <span className="text-muted-foreground text-xs">
          {note ?? (isBodyAxes({ moduleId: definition.id }) ? tr('bodyAxesHint', "The World's and Moon's axes, for this dimension's to drive")
            : `${tr(definition.kind, KIND_WORD[definition.kind])} · ${tr('parameters', '{{count}} parameters', { count: listParams(definition.manifest).length })}`)}
        </span>
      </span>
    </CommandItem>
  );
  const one = offers.filter(({ definition }) => definition.manifest.category === 'one');
  const rest = offers.filter((offer) => !one.includes(offer));
  return (
    <Command
      ref={root}
      tabIndex={-1}
      filter={byName}
      loop
      // A submenu's trigger takes focus back while the pointer crosses it; coming into the list gives it back.
      // Not a finger: one landing to scroll the list is a gesture, and focusing the filter in one
      // raises the phone's keyboard.
      onPointerEnter={(event) => event.pointerType !== 'touch' && !root.current?.contains(document.activeElement) && takeFocus()}
      onKeyDown={(event) => {
        // Escape closes the menu; ArrowLeft with nothing typed leaves a submenu for its menu.
        const leaves = event.key === 'Escape' || (event.key === 'ArrowLeft' && !input.current?.value);
        if (!leaves) event.stopPropagation();
      }}
    >
      {offers.length > 0 && <CommandInput ref={input} placeholder={tr('filter', 'Filter modules')} aria-label={tr('filter', 'Filter modules')} />}
      <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{title}</div>
      <CommandList>
        {offers.length > 0 ? <CommandEmpty>{tr('noMatch', 'No module matches')}</CommandEmpty>
          : <div className="px-2 py-1.5 text-sm text-muted-foreground">{tr('noneFit', 'No other module fits here')}</div>}
        {rest.length > 0 && <CommandGroup>{rest.map(item)}</CommandGroup>}
        {one.length > 0 && (
          <>
            {rest.length > 0 && <CommandSeparator />}
            <CommandGroup heading={<span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ModuleOneIcon size={12} />{oneLabel}</span>}>
              {one.map(item)}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  );
}

/** A generator or MIDI effect: notes leave it, not sound. */
const isNoteModule = (slot: { moduleId: string }) => {
  const kind = MODULE_CATALOG.get(slot.moduleId)?.kind;
  return kind === 'midi' || kind === 'generator';
};

/** A rack edit from a click: one the rack refuses (it changed meanwhile) is dropped and logged, not thrown out of the handler. */
function rackEdit(edit: () => unknown) {
  try {
    edit();
  } catch (error) {
    console.warn('[modules] the rack refused an edit', error);
  }
}

/** A module's latency, in its title's hint. */
const latencyText = (ms: number) => (ms >= 0.5 ? tr('latency', 'Adds ≈ {{ms}} ms', { ms: Math.round(ms) }) : tr('latencyNone', 'No added delay'));

/**
 * What swapping World I's instrument for `moduleId` makes the Orbiter, when it changes what it plays:
 * `notes` (an audio player for a notes instrument), `audio` (the other way), or null.
 */
function kindChange(body: BodyKey, dimension: DimensionId, fromId: string | undefined, moduleId: string): 'notes' | 'audio' | null {
  if (body !== 'world' || dimension !== 'I' || !fromId || kindOf(fromId) !== 'instrument' || kindOf(moduleId) !== 'instrument') return null;
  if (playsTrack(fromId) === playsTrack(moduleId)) return null;
  return playsTrack(moduleId) ? 'audio' : 'notes';
}

type WorldKind = 'audio' | 'notes';
/** What an instrument makes the Orbiter: a track instrument Audio, a notes one Notes. */
const kindOfInstrument = (moduleId: string): WorldKind => (playsTrack(moduleId) ? 'audio' : 'notes');

const CHOICES: ReadonlyArray<{ kind: WorldKind; glyph: string; entity: 'track' | 'orbiter'; title: () => string; text: () => string }> = [
  { kind: 'audio', glyph: 'track', entity: 'track', title: () => tr('firstChoice.audio', 'Audio'), text: () => tr('firstChoice.audioText', 'Plays an audio you choose and shapes it as it orbits.') },
  { kind: 'notes', glyph: 'module-keys', entity: 'orbiter', title: () => tr('firstChoice.notes', 'Notes'), text: () => tr('firstChoice.notesText', 'A digital instrument played by note generators or MIDI.') },
];

/** What World I was said to play, while it holds no instrument to say so itself; null otherwise. */
function pendingWorldKind(rack: Rack | undefined, worldKind: WorldKind | null): WorldKind | null {
  return worldKind && !worldPlays(rack) ? worldKind : null;
}

/**
 * The dock bar's line while World I's answer stands with nothing in it yet: what it plays, and Change
 * to ask again. Shown on World I only.
 */
export function WorldKindLine({ session }: { session: Session }) {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  // Only the kind is watched: a knob writing a value doesn't redraw the line.
  const kind = useSyncExternalStore(session.docStore.subscribe, () => pendingWorldKind(session.docStore.getSnapshot().doc.rack as Rack | undefined, view.worldKind));
  if (!kind || view.stage.body !== 'world' || view.stage.dimension.world !== 'I') return null;
  return (
    <span className="orb-studio__kind-line">
      {kind === 'audio' ? tr('playsAudio', 'Plays Audio') : tr('playsNotes', 'Plays Notes')}
      <Button variant="link" size="sm" className="orb-studio__kind-change" onClick={() => session.setWorldKind(null)}>
        {tr('changeKind', 'Change')}
      </Button>
    </span>
  );
}

/**
 * The empty World I's question: what does this Orbiter play? The answer adds nothing: the rack opens
 * as always, its picker offering only that kind's instruments. Each answer is framed as the platform
 * frames its cards (the library's corner card, in the accent of what it plays).
 */
function FirstChoice({ onChoose }: { onChoose: (kind: WorldKind) => void }) {
  return (
    <div className="orb-studio__first-choice">
      <h2 className="orb-studio__section-title">{tr('firstChoice.title', 'What does this Orbiter play?')}</h2>
      <div className="orb-studio__first-choice-cards" data-tutorial="orbiter-first-choice">
        {CHOICES.map(({ kind, glyph, entity, title, text }) => (
          <FourCornerCard key={kind} entity={entity} className="orb-studio__choice-card">
            <button type="button" className="orb-studio__choice" data-kind={kind} onClick={() => onChoose(kind)}>
              <Icon name={glyph} aria-hidden className="orb-studio__choice-glyph" />
              <span className="orb-studio__choice-title">{title()}</span>
              <span className="orb-studio__choice-text">{text()}</span>
            </button>
          </FourCornerCard>
        ))}
      </div>
    </div>
  );
}

/** Refusals the picker shows on the module, greyed, with the reason (its default copy); any other misfit is left out. */
const SHOWN_PROBLEMS: Readonly<Record<string, string>> = {
  laneBudget: 'More notes than the instrument has voices ({{max}})',
  midiFull: '{{max}} MIDI effects already',
  generatorThere: 'One generator already',
};
/** Why the Replace menu greys a module (its default copy); any other misfit is left out. */
const REPLACE_PROBLEMS: Readonly<Record<string, string>> = {
  laneBudget: SHOWN_PROBLEMS.laneBudget,
  trackInFirstOnly: 'Plays the track: World I only',
};
const PROBLEM_LIMITS: Readonly<Record<string, number>> = { laneBudget: MAX_NOTE_LANES, midiFull: MAX_MIDI_EFFECTS };

/**
 * Makes the voice play the rack, whatever the drawer shows (open, shut or on another step): each
 * dimension's chain (`createRackVoice`: only what changed, at the cost of what changed), then what
 * its axes and toggles drive (`modules.setAxes`: the voice's drivers follow the parameter manager),
 * then how the dimensions are wired. Once per rack change, never per axis move. The World, the Moon
 * and the Star go the same way: the ladder's first dimension is the rack's World I, and so on; the
 * Moon's and the Star's are `moon:I` … on the same surface.
 *
 * It follows the rack from the store, in the same tick as the change, not from an effect after a
 * render: the voice's echo of a knob move then lands in the same commit as the move itself, so the
 * dock renders once per move, not twice.
 *
 * `orbiterId` says whose draft this is, for the deck's start values: null for a new Orbiter with no id
 * yet, left out when it isn't known (after a failed load).
 */
export function RackVoiceSync({ session, rackKnown = true, orbiterId }: { session: Session; rackKnown?: boolean; orbiterId?: string | null }) {
  const modules = useEngineModules();
  const dims = useEngineDims();
  const lfo = useEngineLfo();
  useEngineSubscription(dims);
  const handOff = useMemo(() => createRackHandOff({ modules, dims, lfo }), [modules, dims, lfo]);
  // An edit made on the voice's LFO bank (a knob of the Cosmic LFO stack, a MIDI sweep once it settles,
  // a snapshot recall) is an edit of the Orbiter: it goes into the draft and the draft hands it back.
  // The bank hands one gesture on once per LFO (or connection), so a gesture is one undo step.
  useEffect(() => {
    if (!rackKnown) return undefined;
    return lfo.subscribeEdits((edit) => {
      if (edit.kind === 'lfo') {
        session.setLfo({ lfo: edit.id, ...edit.definition });
        return;
      }
      const dimension = worldDimensionOf(edit.dimensionId);
      if (dimension) session.setAxisLfo({ dimension, axis: edit.axis, ...edit.connection });
    });
  }, [lfo, session, rackKnown]);
  // What the Orbiter plays in (its key, tempo and launch grid) goes to the deck: the first hand-off is
  // a load (the player starts from it where its audio says nothing), each change after it an edit
  // that plays at once (an undo too).
  const deck = useEngineDeck();
  useEffect(() => {
    if (!rackKnown) return undefined;
    let handed: Rack['play'] | null | undefined;
    let tempoTimer: ReturnType<typeof setTimeout> | null = null;
    const follow = () => {
      const play = (session.docStore.getSnapshot().doc.rack as Rack | undefined)?.play ?? null;
      if (play === handed) return;
      // A tempo still settling is older than this one (an undo, the assistant's edit): it is not kept.
      if (tempoTimer && play?.tempo !== handed?.tempo) {
        clearTimeout(tempoTimer);
        tempoTimer = null;
      }
      // The draft's first hand-off is a load: this Orbiter's values.
      deck.setOrbiterPlay(play, handed === undefined ? { orbiterId } : { edit: true });
      handed = play;
    };
    follow();
    const stopDoc = session.docStore.subscribe(follow);
    // And the other way: a launch grid picked on the stage (the header, a surface, MIDI) is the
    // Orbiter's. Only a change away from what the rack plays is one; a seed lands on it.
    // A tempo a person set (the number, its keypad, MIDI) the same way, once it settles: a wheel or
    // a drag moves it many times.
    // The value is taken when it is chosen, and kept once it rests.
    const stopDeck = deck.subscribe((reason) => {
      if (reason === 'tempo-chosen') {
        const { tempo } = deck.read();
        if (tempoTimer) clearTimeout(tempoTimer);
        tempoTimer = setTimeout(() => {
          tempoTimer = null;
          const kept = (session.docStore.getSnapshot().doc.rack as Rack | undefined)?.play?.tempo;
          if (tempo != null && tempo !== kept) session.setPlay({ tempo });
        }, TEMPO_SETTLE_MS);
        return;
      }
      if (reason !== 'launch-grid') return;
      // A change only when the deck plays another grid than the rack's name plays here (a name this
      // build doesn't know plays the default, and is not written over by it).
      const { launchGridBars, meter } = deck.read();
      const kept = (session.docStore.getSnapshot().doc.rack as Rack | undefined)?.play?.launchGrid;
      const keptBars = isLaunchGridName(kept) ? launchGridBarsOf(kept, meter) : getLaunchGridBars();
      if (keptBars == null || Math.abs(launchGridBars - keptBars) > 1e-9) session.setPlay({ launchGrid: launchGridNameOf(launchGridBars, meter) });
    });
    return () => {
      stopDoc();
      stopDeck();
      // Not written while the Studio leaves this Orbiter: its draft may already be another's.
      if (tempoTimer) clearTimeout(tempoTimer);
    };
  }, [session, deck, rackKnown, orbiterId]);
  const key = dims.list().map((d) => d.id).join('|');
  useEffect(() => {
    // Until the Orbiter's own rack is here the document holds a stand-in: handing it over would
    // build its chain (and load a track it may not play) only to replace it.
    if (!rackKnown) return;
    const ids = key ? key.split('|') : [];
    // Once per rack (or per mute): the document also changes for the name, the cover…
    let followed: Rack | undefined | null = null;
    let followedMuted: readonly string[] | null = null;
    const follow = () => {
      const rack = session.docStore.getSnapshot().doc.rack as Rack | undefined;
      const muted = session.view.getSnapshot().mutedMappings;
      if (rack === followed && muted === followedMuted) return;
      followed = rack;
      followedMuted = muted;
      handOff.hand(rack, ids, muted);
    };
    follow();
    const stopDoc = session.docStore.subscribe(follow);
    const stopView = session.view.subscribe(follow);
    return () => {
      stopDoc();
      stopView();
    };
  }, [session, key, handOff, rackKnown]);
  // Closing the Studio takes its (unsaved) mappings with it (nothing drives what no one can see); the
  // chains keep sounding, as the Orbiter was left. Outside the Studio every dimension is offered
  // again, as before it opened.
  useEffect(() => () => handOff.release(), [handOff]);
  return null;
}

/** A module in a chain the drawer shows. */
type ChainSlot = {
  slotId: string; moduleId: string; params: Record<string, number | string>; bypass?: number; folded?: true; pattern?: SlotPattern; assets?: Record<string, string>;
  /** The name of the preset its values were loaded from. */
  presetName?: string;
};

/** The picked body's glyph, as the stage's switcher draws it, sized for a module header. */
function BodyGlyphIcon({ body }: { body: BodyKey }) {
  const Glyph = BODY_GLYPH[body];
  return <Glyph size={13} />;
}

/**
 * The level after a World module, left and right: the voice's probe on the slot's output, read by
 * the meter every frame (painted straight to the DOM, so nothing re-renders).
 */
const SlotMeter = memo(function SlotMeter({ dimensionId, slotId }: { dimensionId: string; slotId: string }) {
  const modules = useEngineModules();
  const tap = useMemo(() => modules.level(dimensionId, slotId), [modules, dimensionId, slotId]);
  useEffect(() => () => tap.dispose(), [tap]);
  const source = useCallback(() => tap.read() ?? 0, [tap]);
  return <ModuleMeter source={source} label={tr('meter', 'Level')} />;
});

/**
 * Select the chain's module at `index`: it becomes the focused module and its header takes the
 * keyboard. After a removal the chain re-renders first, so the header is found on the next frame.
 */
function selectModule(from: Element, index: number, handlers: ChainHandlers, slotId?: string | null) {
  const chain = from.closest('.orb-studio__modules');
  if (!chain || index < 0) return;
  // After a removal the chain the handlers read is still the old one: select by id, not by place.
  if (slotId) handlers.focus(slotId);
  else handlers.select(index);
  requestAnimationFrame(() => {
    // An open module takes focus on its header; a folded one is all header.
    chain.querySelector<HTMLElement>(`[data-chain-index="${index}"] [data-slot="module-panel-header"], [data-chain-index="${index}"][data-folded]`)?.focus();
  });
}

/** The chain's modules, as a header drag reads their places. */
const CHAIN_ROW: DragRow = { row: '.orb-studio__modules', place: 'data-chain-index' };

/**
 * A driven parameter as its knob shows it: the axis's letter by the caption, its range on the track (none
 * while muted). A toggle's number has its letter and no range: it sets one value.
 */
type Mapped = { axis: string; range?: [number, number]; muted?: boolean };
const NOT_MAPPED: Record<string, Mapped> = Object.freeze({});
const sameMapped = (a: Record<string, Mapped>, b: Record<string, Mapped>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => {
    const x = a[k];
    const y = b[k];
    return !!y && x.axis === y.axis && x.range?.[0] === y.range?.[0] && x.range?.[1] === y.range?.[1] && !!x.muted === !!y.muted;
  });
};
/** What drives each of a slot's switches: its toggle ("tX") or its axis ("X"), by key (`bypass` for its power). */
const NOT_SWITCHED: Record<string, string> = Object.freeze({});

/** What a module in the chain asks of the dock: the same functions for the dock's whole life. */
type ChainHandlers = {
  /** `commit` ends a turn (a knob let go); the moves before it are its preview. */
  param: (slotId: string, key: string, value: number | string, commit: boolean) => void;
  /** Several values of one module at once (a drum beat switch with its anchors): one gesture. */
  params: (slotId: string, values: Record<string, number | string>, commit: boolean) => void;
  /** A sequencer's content (a Drum Sequencer's beats, a Step Sequencer's patterns), with `values` of the same module when given: one commit, one undo step. */
  pattern: (slotId: string, pattern: SlotPattern, values?: Record<string, number | string>) => void;
  /** What a module plays besides its values (a Sampler's instrument): one undo step. */
  asset: (slotId: string, key: string, ref: string) => void;
  bypass: (slotId: string, bypass: number) => void;
  move: (from: number, to: number) => void;
  /** Asks first when the note chain in front would go with it (the instrument under it). */
  remove: (slotId: string) => void;
  /** Another module in the slot, at its defaults, in the same place; asks first when the note chain would go. */
  replace: (slotId: string, moduleId: string) => void;
  /** Why the Replace menu's module can't take the slot, or null (the capability's own question). */
  replaceProblem: (slotId: string, moduleId: string) => ReturnType<typeof replaceProblem>;
  /** The module's preset button, in its preset menu. */
  presetMenu: (slotId: string, label: string, button: ReactNode) => ReactNode;
  map: (slotId: string, param: NumberParam) => void;
  unmap: (slotId: string, key: string) => void;
  /** Add a switch (a key, `bypass` for its power) to the picked toggle, or take it off. */
  mapSwitch: (slotId: string, key: string) => void;
  unmapSwitch: (slotId: string, key: string) => void;
  /** A header drag in progress (null when it ends): which module, how far, where it would land. */
  drag: (drag: HeaderDrag | null) => void;
  /** Select the module at a place in the chain (the keyboard's ← / →). */
  select: (index: number) => void;
  /** The slot id at a place in the chain, if any. */
  slotAt: (index: number) => string | null;
  /** Select only this module (the keyboard, after a removal). */
  focus: (slotId: string) => void;
  /** Fold a module (a slot id, or AXES_MODULE) to its column, or open it: the view only, the sound never changes. */
  fold: (module: string) => void;
  /** A right-click on a control: the mapping menu, when an axis drives it. */
  menu: (slotId: string, key: string, event: React.MouseEvent<HTMLElement>) => void;
  /** A Moon dimension switched on, as its own switch does: the World channel's menu adds its send so. */
  /** Switch a body's dimension on or off (a Channel's menu: its own body's, and the World's sends to the Moon's). */
  dimensionSwitch: (body: BodyKey, dimension: DimensionId, on: boolean) => void;
  /** Add the Moon or the Star, or remove it with everything in it (a Channel's or the Main mix's menu). */
  bodySwitch: (body: OptionalBody, present: boolean) => void;
};

/**
 * The Replace menu's modules, in the picker the Add menu uses: another of the slot's kind (an effect for an effect, an instrument for an
 * instrument). Asked of the rack when the menu opens (it mounts then), never on a knob's render. One
 * that can't take the slot stays listed, greyed, saying why; one that takes the note chain with it
 * says so (and asks first).
 */
function ReplacePicker({ slotId, moduleId, kind, handlers, onPicked }: { slotId: string; moduleId: string; kind: string | undefined; handlers: ChainHandlers; onPicked: () => void }) {
  const offers = PICKABLE.filter((other) => other.id !== moduleId && other.kind === kind).flatMap((other): PickerOffer[] => {
    const why = handlers.replaceProblem(slotId, other.id);
    const asks = why === 'needsNotes' || why === 'dropsBand';
    const note = why === 'needsNotes' ? tr('dropsNotes', 'Removes the MIDI modules in front')
      : why === 'dropsBand' ? tr('dropsBand', 'Makes the Orbiter Audio: removes the instruments in II and III')
      : why && REPLACE_PROBLEMS[why] ? tr(why, REPLACE_PROBLEMS[why], { max: PROBLEM_LIMITS[why] }) : null;
    if (why && !note) return [];
    return [{ definition: other, note, disabled: !!why && !asks }];
  });
  return (
    <ModulePicker
      title={tr('replaceTitle', 'Modules that fit this slot')}
      offers={offers}
      oneLabel={tr('oneGroup', 'One')}
      onPick={(other) => {
        onPicked();
        handlers.replace(slotId, other);
      }}
    />
  );
}

type ChainModuleProps = {
  slot: ChainSlot;
  index: number;
  count: number;
  /** Its actions and power: a World module's always, a Moon or Star module's while its dimension runs. */
  live: boolean;
  /** The voice dimension whose chain runs this slot (none while it is off: no audio to probe). */
  dimensionId?: string;
  /** The values its controls show. */
  shown: Record<string, number | string>;
  mapped: Record<string, Mapped>;
  /** While map mode offers: each parameter's claim (held by an axis or a toggle). */
  claims?: ClaimOf;
  /** While map mode offers: each switch's claim, by key (`bypass` for its power). */
  switchClaims?: ClaimOf;
  focused: boolean;
  folded: boolean;
  playing?: boolean;
  drawerHeight: number;
  handlers: ChainHandlers;
  /** The toggle flipping each of its switches, by key. */
  switched: Record<string, string>;
  /** While this module is dragged: how far it has moved along the chain. */
  dragOffset?: number;
  /** While another module is dragged: the edge of this one it would land on. */
  dropMark?: 'before' | 'after';
  /**
   * A MIDI effect's: the note modules before it, as set, so its screen shows the notes that reach it;
   * null when a generator before them makes notes the main thread doesn't see.
   */
  notesBefore?: readonly NoteStep[] | null;
  /** A note module's lanes, for its screen: Voices, the multiplier before it, Voices before fitting. */
  lanes?: NonNullable<PanelContext['lanes']>;
  /** Drawn on a phone-sized screen (a screen draws fewer keys). */
  phone?: boolean;
  /** A Channel's: the Moon's dimensions that are on, where its sends go ([] with no Moon). */
  moonDimensions?: readonly string[];
  /** A Channel's: its dimension, as the drawer names it ("EW:I"), after its type in the header ("Channel EW:I"). */
  tag?: string;
  /** A Channel's right-click menu: what to add or remove (`bodyMenuOf`). */
  bodyMenu?: readonly BodyMenuItem[][];
  /** A note module that adds lanes: what the rest of the head makes of each (see `laneShare`). */
  laneShare?: number;
  /**
   * A module that plays the track: the session its header's audio picker sets the audio through, and
   * the audio (null: none picked yet: the header asks for one), named under its type.
   */
  audioSession?: Session;
  audioTrack?: PreviewTrack | null;
  /** The Orbiter is still loading (its read would overwrite a pick): the picker is off and asks nothing. */
  audioLocked?: boolean;
};

/**
 * The notes at a point of the note chain, in the level meter's place: after the entry (`in`) or after
 * a generator or MIDI effect (its chain index). The newest note the program's tap there reports,
 * painted every frame by the meter (no re-render). Where the program has no tap (no head yet), the
 * head's newest note through the MIDI effects up to here, worked out on this thread.
 */
const MidiSlotMeter = memo(function MidiSlotMeter({ dimensionId, place, steps }: { dimensionId: string; place: 'in' | number; steps: readonly NoteStep[] | null }) {
  const modules = useEngineModules();
  const tonality = useDeckTonality(true);
  const latest = useRef({ steps, tonality });
  latest.current = { steps, tonality };
  const source = useCallback(() => {
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    const hop = modules.hopNotes(dimensionId, place);
    if (hop) {
      for (let i = hop.recent.length - 1; i >= 0; i -= 1) {
        const note = hop.recent[i];
        if (note.at <= now) return { text: noteName(note.key), velocity: note.velocity, ageMs: now - note.at };
      }
      return null;
    }
    const { steps: through } = latest.current;
    // After a generator, without a tap, the main thread doesn't know the notes.
    if (!through) return null;
    const context: PanelContext = { tonality: latest.current.tonality };
    const sounding = modules.recentNotes(dimensionId).filter(({ at }) => at <= now);
    for (let i = sounding.length - 1; i >= 0; i -= 1) {
      const out = routeThrough(through, context, { key: sounding[i].key, vel: velocityOf(sounding[i].velocity) });
      if (out !== null) return { text: noteName(out.key), velocity: (out.vel ?? 127) / 127, ageMs: now - sounding[i].at };
    }
    return null;
  }, [modules, dimensionId, place]);
  return <ModuleMidiMeter source={source} label={tr('midiMeter', 'Notes')} />;
});

/**
 * Where a notes head begins, before its first module: what plays into it (MIDI in, the keys, the
 * piano roll's clip), as a folded column. Its meter follows it. Pressed, it opens the dimension's
 * MIDI From, Input over Channel: the same setting as MIDI learn's header, kept with the Orbiter's
 * MIDI bindings, so it is set here without going into MIDI learn. Hovered, it shows what is set.
 * A dimension the voice plays no notes into (none yet) keeps the bare column.
 */
const NotesIn = memo(function NotesIn({ dimensionId, drawerHeight }: { dimensionId: string; drawerHeight?: number }) {
  const t = getT();
  const destination = useCallback(() => noteDestinationAt(dimensionId), [dimensionId]);
  const [from, change] = useNoteInput(destination);
  const inputs = useInputOptions(from.input);
  const channels = channelOptions();
  const name = tr('notesIn', 'MIDI in · Piano roll');
  const labelOf = (options: MidiFromOption[], value: string) => options.find((o) => o.value === value)?.label ?? value;
  const inputLabel = labelOf(inputs, from.input);
  const channelLabel = labelOf(channels, channelValue(from.channel));
  const panel = { name, sub: `${inputLabel} · ${channelLabel}`, kind: 'midi-effect', groups: NO_GROUPS, fold: FOLDED, drawerHeight } as const;
  if (!destination()) return <ModulePanel {...panel} />;
  const setting = (icon: ReactNode, label: string, shown: string, value: string, options: MidiFromOption[], onChange: (next: string) => void) => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        {icon}
        <span className="flex flex-col">
          {label}
          <span className="text-muted-foreground text-xs">{shown}</span>
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="dark orb-studio__portal-surface">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((o) => <DropdownMenuRadioItem key={o.value} value={o.value}>{o.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ModulePanel {...panel} tabIndex={0} style={{ cursor: 'pointer' }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="dark orb-studio__portal-surface" side="right" align="start">
        <DropdownMenuLabel>{tr('notesInFrom', 'MIDI in')}</DropdownMenuLabel>
        {setting(<Cable aria-hidden />, t('midiFrom.input.label'), inputLabel, from.input, inputs, (input) => change({ input }))}
        {setting(<Hash aria-hidden />, t('midiFrom.channel.label'), channelLabel, channelValue(from.channel), channels, (value) => change({ channel: channelOf(value) }))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
const NO_STEPS: readonly NoteStep[] = Object.freeze([]);
/** A slot that runs a player (the Drum Sequencer): outside the note program. */
const isPlayerSlot = (slot: { moduleId: string }): boolean => {
  const definition = MODULE_CATALOG.get(slot.moduleId);
  return !!definition && isDrumsPlayerDefinition(definition);
};
const NO_GROUPS: ComponentProps<typeof ModulePanel>['groups'] = [];
const FOLDED = { folded: true } as const;

/**
 * "Load full track" on a running instrument's panel: the deck unlocks the speed, then its state is
 * read again. Nothing for an effect.
 */
function useUnlock(instrument: boolean, refresh: () => void): Pick<ModulePanelOptions, 'onUnlock' | 'unlocking' | 'unlockWords'> {
  const deck = useEngineDeck();
  const [unlocking, setUnlocking] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const onUnlock = useCallback(() => {
    if (!deck.canUnlockSpeed()) return;
    setUnlocking(true);
    void deck.unlockSpeed().finally(() => {
      if (!mounted.current) return;
      setUnlocking(false);
      refresh();
    });
  }, [deck, refresh]);
  const unlockWords = useMemo(() => ({
    reason: tr('unlockReason', 'Streamed'),
    action: tr('unlockAction', 'Load full track'),
    busy: tr('unlockBusy', 'Loading…'),
  }), []);
  return useMemo(() => (instrument ? { onUnlock, unlocking, unlockWords } : {}), [instrument, onUnlock, unlocking, unlockWords]);
}



/**
 * The feeds with what only the dock knows added to their contexts: a note module's lanes, the device,
 * and for a Channel the Moon's dimensions (its sends).
 */
function useWithScreenExtras<F extends { panelContext?: PanelContext | null; context?: PanelContext | null }>(
  feeds: F, lanes: PanelContext['lanes'], phone: boolean, moonDimensions?: readonly string[],
): F {
  const lanesKey = lanes ? `${lanes.voices}:${lanes.upstream}:${lanes.was ?? ''}` : '';
  const dimensionsKey = moonDimensions?.join(' ');
  const extra = useMemo<Partial<PanelContext>>(() => ({
    ...(lanes ? { lanes } : {}),
    device: phone ? 'phone' : 'desktop',
    ...(dimensionsKey !== undefined ? { moonDimensions: dimensionsKey ? dimensionsKey.split(' ') : [] } : {}),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [lanesKey, phone, dimensionsKey]);
  const panelContext = useMemo(() => (feeds.panelContext ? { ...feeds.panelContext, ...extra } : feeds.panelContext), [feeds.panelContext, extra]);
  const context = useMemo(() => (feeds.context === feeds.panelContext ? panelContext : feeds.context ? { ...feeds.context, ...extra } : feeds.context), [feeds.context, feeds.panelContext, panelContext, extra]);
  return useMemo(() => ({ ...feeds, panelContext, context }), [feeds, panelContext, context]);
}

const NO_CLOCK_SOURCES: readonly ClockSource[] = Object.freeze([]);

/** The Latent Generator's own Model group: its panel draws the models' menu in its place. */
const LATENT_SOURCE_GROUP = 'source';

/**
 * One module of the chain, as its panel. Re-renders only when its own slot, its mappings or the
 * dock's shared state (focus, map mode, height) change: an axis moving a parameter of another
 * module, or the axes module itself, leaves it alone.
 */
type PanelProps = ComponentProps<typeof ModulePanel>;

const ChainModule = memo(function ChainModule({ slot, index, count, live, dimensionId, shown, mapped, switched, claims, switchClaims, focused, folded, playing, drawerHeight, handlers, dragOffset, dropMark, notesBefore, laneShare: share, lanes, phone, moonDimensions, tag, bodyMenu, audioSession, audioTrack, audioLocked }: ChainModuleProps) {
  const definition = MODULE_CATALOG.get(slot.moduleId);
  // Held here so a pick in the Replace list closes the whole menu.
  const [actionsOpen, setActionsOpen] = useState(false);
  const docsUrl = moduleDocsUrl(slot.moduleId, definition?.kind, getCurrentLanguage());
  // The selected page of each strip group (an EQ's band), kept here so the strip and the screen agree.
  // A kit with a body keeps its picked pad here from the start (pad 1), shared by its screen and body.
  const [pages, setPages] = useState<Record<string, number>>((): Record<string, number> => (definition?.kitBody ? { [KIT_PAD_PAGE]: 0 } : {}));
  const onPageChange = useCallback((groupId: string, i: number) => setPages((p) => (p[groupId] === i ? p : { ...p, [groupId]: i })), []);
  // A kit's pad tapped on its screen sounds in this dimension, briefly.
  const voiceId = useEngineVoiceId();
  const onAudition = useCallback((key: number, velocity: number) => {
    if (dimensionId) playNote({ voice: voiceId, dimension: dimensionId, pitch: key, velocity, duration: KIT_AUDITION_SECONDS, audition: true });
  }, [voiceId, dimensionId]);
  // The feed reads values the way the screen does: as shown, with a toggle's or an axis' live value over the saved one.
  const shownSlot = useMemo(() => ({ ...slot, params: shown }), [slot, shown]);
  const raw = useScreenFeeds(definition, dimensionId, shownSlot, !!playing, notesBefore);
  // A note module's screen also reads its lanes and the device (a phone draws fewer keys). A module on
  // the Orbiter's LFO bank reads the bank from its feeds; its bank controls write it.
  const bankSink = useLfoBankSink(definition?.manifest, shown, raw.panelContext?.lfoBank);
  // A Rate that can follow another dimension lists the dimensions that can lead.
  const clockable = !!definition && !!findParam(definition.manifest, 'clock');
  const feeds = useWithScreenExtras(raw, isNoteModule(slot) ? lanes : undefined, !!phone, moonDimensions);
  const sources = feeds.panelContext?.clockSources ?? NO_CLOCK_SOURCES;
  const rateMenu = useCallback((values: Readonly<Record<string, ParamValue>>) => (
    <RatePicker rate={Math.round(Number(values.rate))} clock={values.clock} sources={sources} onPick={(changes) => handlers.params(slot.slotId, changes, true)} />
  ), [sources, handlers, slot.slotId]);
  // What moves on every read (a beat, a playing note, a spectrum) reaches the screen, not the controls.
  const { readings, wave, panelContext, note, locks } = feeds;
  const drawsTrack = !!definition?.track;
  // The screen's zoom: the view only, never saved.
  const [trackWindow, setTrackWindow] = useState<TrackWindow | null>(null);
  // A new track opens whole.
  useEffect(() => { setTrackWindow(null); }, [wave]);
  const track = useMemo(
    () => (drawsTrack ? { wave, reading: feeds.trackReading, window: trackWindow, onWindow: setTrackWindow } : null),
    [drawsTrack, wave, feeds.trackReading, trackWindow],
  );
  const unlock = useUnlock(!!dimensionId && isInstrument(definition), feeds.refresh);
  // Capture armed (Chord): the next chord held lands in the module's values, one undo step.
  const capture = definition?.capture;
  useHeldCapture(!!capture && capture.armed(shown), dimensionId, (keys) => {
    if (capture) handlers.params(slot.slotId, capture.take(shown, keys), true);
  });
  const bypassed = slotIsSilent(slot);
  // A generator's To piano roll, beside its power in the header.
  const toPianoRoll = useToPianoRoll(dimensionId, slot);
  // A sequencer's Arm, right after its To piano roll, as in every header it shows in.
  const arm = useArm(slotArm(dimensionId, slot));
  // How late an audio effect (one with a sound of its own: not the Channel, not Body axes) plays its
  // input, with the values it plays now, in its title's hint. Another module that declares a delay (the
  // Audio player's time stretch) says so only while it adds one.
  const latency = useMemo(() => {
    if (!definition) return undefined;
    const effect = definition.kind === 'effect' && !!definition.dsp;
    if (!effect && !definition.latency) return undefined;
    const ms = slotLatencyMs(slot, panelContext?.body ?? 'world', shown, panelContext);
    return effect || ms >= 0.5 ? latencyText(ms) : undefined;
  }, [definition, slot, shown, panelContext]);
  // A sample instrument (the Sampler's): its load on this device feeds the header and the screen.
  const sample = sampleAssetOf(definition ?? undefined, slot.assets);
  const assetView = useAssetView(dimensionId, slot.slotId, !!sample);
  // Its note head compiling (the first time this chain is used): the panel shows it is getting ready.
  const building = useHeadBuilding(dimensionId, slot.slotId);
  const [instrumentOpen, setInstrumentOpen] = useState(false);
  // The panel keeps what didn't change between builds: a knob's move redraws that knob alone.
  const [memo] = useState(createPanelMemo);
  const options = useMemo<ModulePanelOptions>(() => ({
    memo,
    ...unlock,
    ...(assetView ? { asset: assetView } : {}),
    ...(locks ? { locks } : {}),
    ...(panelContext ? { context: panelContext } : {}),
    bypassed,
    mappings: mapped,
    switches: switched,
    pages,
    onPageChange,
    onAudition,
    playing: !!playing,
    // The screen is made apart, below, from the values at the screens' frame rate.
    skipScreen: true,
    onParamChange: (key, value) => { if (!bankSink(key, value, false)) handlers.param(slot.slotId, key, value, false); },
    onParamCommit: (key, value) => { if (!bankSink(key, value, true)) handlers.param(slot.slotId, key, value, true); },
    onParamsCommit: (values) => handlers.params(slot.slotId, { ...values }, true),
    // This host follows held notes for a module that captures them (useHeldCapture above).
    captures: true,
    ...(share ? { laneShare: share } : {}),
    ...(clockable ? { rateMenu } : {}),
  }), [memo, unlock, assetView, locks, panelContext, bypassed, mapped, switched, pages, onPageChange, onAudition, playing, handlers, slot.slotId, share, bankSink, clockable, rateMenu]);
  // The panel without the probes, so a spectrum or a reading redraws the screen and nothing else.
  const base = useMemo(() => {
    if (PERF_BUILD) perfCount('studio.panel.build');
    return definition ? modulePanelProps(definition, shown, options) : null;
  }, [definition, shown, options]);
  const [audioOpen, setAudioOpen] = useState(false);
  // The screen: a curve the axes move is redrawn at the screens' frame rate, a hand's turn at once.
  const screenValues = usePictureRate(shown, slot.params);
  const screen = useMemo(() => {
    if (PERF_BUILD) perfCount('studio.screen.build');
    return definition ? moduleScreenProps(definition, screenValues, { ...options, ...screenOptions(definition, feeds, bypassed, !!playing, track) }) : undefined;
  }, [definition, screenValues, options, feeds, bypassed, playing, track]);
  // A group reading in its title row (the smallest drawer hides the screen), and the playing note's
  // dot on an envelope: only those groups change.
  const groups = useMemo(() => {
    const read = definition && base && readings ? withGroupReadings(definition, base.groups, shown, readings) : base?.groups;
    return read && playing && note ? read.map((group) => (group.envelope ? { ...group, envelope: { ...group.envelope, note } } : group)) : read;
  }, [definition, base, shown, readings, playing, note]);
  // Kept while what they read is: the controls' groups are memoized on them.
  const onControlMenu = useCallback<NonNullable<PanelProps['onControlMenu']>>((control, event) => {
    if (!mapped[control.id]) return;
    event.preventDefault();
    handlers.menu(slot.slotId, control.id, event);
  }, [mapped, handlers, slot.slotId]);
  const controlOverlay = useMemo<PanelProps['controlOverlay']>(() => (claims && definition ? (control) => {
    const param = findParam(definition.manifest, control.id);
    if (!isMappable(param)) return null;
    const { claim, letter, label, by, cross } = claims(param.key);
    return <MapBadge toggle={by === 'toggle'} cross={cross} claim={claim} letter={letter} label={label} onMap={() => handlers.map(slot.slotId, param)} onUnmap={() => handlers.unmap(slot.slotId, param.key)} />;
  } : undefined), [claims, definition, handlers, slot.slotId]);
  const switchOverlay = useMemo<PanelProps['switchOverlay']>(() => (switchClaims && definition ? (target) => {
    const key = target.kind === 'power' ? MODULE_BYPASS : target.modes.id;
    if (!key || !switchValues(definition.manifest, key)) return null;
    const { claim, letter, label, by, cross } = switchClaims(key);
    return <MapBadge toggle={by === 'toggle'} cross={cross} claim={claim} letter={letter} label={label} onMap={() => handlers.mapSwitch(slot.slotId, key)} onUnmap={() => handlers.unmapSwitch(slot.slotId, key)} />;
  } : undefined), [switchClaims, definition, handlers, slot.slotId]);
  if (!definition || !base || !groups) return null;
  // A Drum Sequencer is drawn whole by its editor: the panel keeps its header, the editor is its body.
  const drums = isDrumsPlayerDefinition(definition);
  // The editor draws its own controls: it takes the same badges, menu, and what the axes and toggles drive.
  // A kit with its own body (its pads, Kit and Sound): the panel keeps its header, the body lays out the panel's controls.
  const kitBody = definition.kitBody;
  const panel = drums ? {
    ...base, screen: undefined, groups: undefined,
    children: <DrumsModuleBody slot={slot} values={shown} dimensionId={dimensionId} drawerHeight={drawerHeight} handlers={handlers} bypassed={bypassed}
      controlOverlay={controlOverlay} switchOverlay={switchOverlay} onControlMenu={onControlMenu} driven={[...Object.keys(mapped), ...Object.keys(switched)]} />,
  } : kitBody ? {
    ...base, screen: undefined, groups: undefined,
    children: <KitModuleBody body={kitBody} manifest={definition.manifest} values={shown} groups={groups} context={feeds.context} drawerHeight={drawerHeight}
      playing={!!playing} bypassed={bypassed} onParam={(key, value) => handlers.param(slot.slotId, key, value, true)}
      controlOverlay={controlOverlay} onControlMenu={onControlMenu}
      // A kit with a screen: its rings in place of the pad buttons, the picked pad shared with them.
      {...(screen ? { screen, selected: pages[KIT_PAD_PAGE] ?? 0, onSelect: (i: number) => onPageChange(KIT_PAD_PAGE, i) } : {})} />,
  } : {
    ...base, screen, groups, ...(audioSession && audioTrack ? { sub: audioTrack.title } : {}), ...(tag ? { name: `${base.name} ${tag}` } : {}),
    // A Latent Generator's model: one menu of the libraries' models under their kind, in place of its Model group.
    ...(slot.moduleId === LATENT_GENERATOR_ID ? {
      groups: groups.filter((group) => group.id !== LATENT_SOURCE_GROUP),
      // The model, then a voices model's voices, each with where it plays.
      lead: (
        <ModulePanelTile title={tr('model', 'Model')} lead width={184}>
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6, width: '100%', minWidth: 0 }}>
            <LatentModelMenu values={shown as Record<string, number | string>} side="bottom" disabled={!live}
              onPick={(changes) => handlers.params(slot.slotId, changes, true)} />
            <LatentVoiceRoutes dimensionId={dimensionId} side="bottom" disabled={!live}
              onPick={(changes) => handlers.params(slot.slotId, changes, true)} />
          </span>
        </ModulePanelTile>
      ),
    } : {}),
    // A Step Sequencer's patterns: its own tile before its groups (the screen's mode, Store, Copy, Paste, Clear, Undo).
    ...(slot.moduleId === STEP_SEQUENCER_ID ? {
      lead: <StepPatternsTile voiceId={voiceId} dimensionId={dimensionId} slot={slot} values={shown} disabled={bypassed || !live}
        writeValues={(values, commit) => handlers.params(slot.slotId, values, commit)}
        writePatterns={(patterns, values) => handlers.pattern(slot.slotId, patterns, values)} />,
    } : {}),
  };
  // No audio yet: the header says so, and its action opens the picker (a notice the unit raised
  // itself, about the audio it has, comes second to having one).
  const asksAudio = !!audioSession && !audioTrack && !audioLocked;
  const presetLabel = tr('presetsOf', '{{name}} presets', { name: panel.name }) || `${panel.name} presets`;
  // The preset its values were loaded from, under its name (the audio it plays comes first where there is one).
  const sub = panel.sub ?? slot.presetName;
  // A World dimension's Channel is the rack's: no power, no move, no replace, no remove, no preset.
  const fixed = isChannel(slot);
  // A driven parameter belongs to its axis: modulePanelProps locks it wherever its control sits.
  const card = (
      <ModulePanel
        {...panel}
        // Named by the module it holds, for a guided tutorial to point at ("the One Reverb").
        data-tutorial={`orbiter-module-${slot.moduleId}`}
        sub={sub}
        hint={latency}
        // Its "Choose audio" breathes, as the transport's play does on a fresh Orbiter, until the picker is open.
        {...(asksAudio ? { requirement: noAudioRequirement(), onRequirement: () => setAudioOpen(true), 'data-asks-audio': audioOpen ? undefined : '' } : {})}
        {...(sample ? {
          asset: panelAsset(sample.caption, sample.ref, assetView, instrumentOpen),
          onAssetOpen: live ? () => setInstrumentOpen((open) => !open) : undefined,
          onAssetRetry: () => { if (dimensionId) retryInstrument(dimensionId, slot.slotId); },
        } : {})}
        loading={building}
        drawerHeight={drawerHeight}
        focused={focused}
        power={fixed ? undefined : {
          on: !bypassed,
          label: tr('power', 'Power'),
          onToggle: live ? () => handlers.bypass(slot.slotId, bypassed ? 0 : 1) : undefined,
          // A toggle that flips its bypass owns it.
          ...(switched[MODULE_BYPASS] ? { lockedBy: switched[MODULE_BYPASS] } : {}),
        }}
        powerAction={toPianoRoll && !fixed ? { ...toPianoRoll, disabled: toPianoRoll.disabled || !live } : undefined}
        arm={arm && !fixed ? arm : undefined}
        // A driven knob's menu: mute, move to another axis, remove.
        onControlMenu={onControlMenu}
        // A double-click on the header (or the folded column) folds or opens it.
        fold={{ folded, onToggle: () => handlers.fold(slot.slotId) }}
        controlOverlay={controlOverlay}
        // The same badge over each switch a toggle can flip (an enable, a mode toggle, the power).
        switchOverlay={switchOverlay}
        // The chain selects it: a press alone, Shift + its header to add or remove.
        selectionId={slot.slotId}
        data-chain-index={index}
        // The whole header moves the module when dragged along the chain; a drag starts after a few
        // pixels, so a click on the header still just selects the module. From the keyboard, ← / →
        // select the neighbouring module and Delete removes this one (the ⋯ menu moves it).
        headerDrag={live && !fixed ? {
          label: `${panel.sub ? `${panel.name} · ${panel.sub}` : panel.name} · ${tr('reorder', 'Drag to reorder')}`,
          keys: 'ArrowLeft ArrowRight Delete Backspace',
          onKeyDown: (event) => {
            const header = event.currentTarget;
            if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              // The selection passes to the module that takes its place (or the one before the last).
              const next = handlers.slotAt(index + 1) ?? handlers.slotAt(index - 1);
              handlers.remove(slot.slotId);
              selectModule(header, Math.min(index, count - 2), handlers, next);
              return;
            }
            const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
            if (!step || index + step < 0 || index + step >= count) return;
            event.preventDefault();
            selectModule(header, index + step, handlers);
          },
          onPointerDown: headerDragStart({ id: slot.slotId, index, row: CHAIN_ROW, drag: handlers.drag, move: handlers.move }),
        } : undefined}
        dragging={dragOffset !== undefined ? { offset: dragOffset } : undefined}
        dropMark={dropMark}
        // Presets work on every chain; moving and removing Moon / Star modules comes with their chains' editing.
        actions={(
          <>
            {sample && (
              <SamplerInstrumentPicker
                open={instrumentOpen}
                onOpenChange={setInstrumentOpen}
                current={sample.ref}
                view={assetView}
                dimensionId={dimensionId}
                slotId={slot.slotId}
                onPick={(ref) => {
                  handlers.asset(slot.slotId, sample.key, ref);
                  setInstrumentOpen(false);
                }}
              />
            )}
            {audioSession && <ModuleAudioPicker onPick={audioSession.setPreviewTrack} search={searchMyTracks} track={audioTrack ?? null} disabled={!!audioLocked} open={audioOpen} onOpenChange={setAudioOpen} className={folded ? 'orb-studio__module-action h-7 w-full' : 'orb-studio__module-action'} />}
            {!fixed && handlers.presetMenu(slot.slotId, presetLabel, (
              <Button
                variant="ghost"
                size="icon"
                aria-label={presetLabel}
                className={folded ? 'orb-studio__module-action h-7 w-full' : 'orb-studio__module-action'}
              >
                <SavePen aria-hidden />
              </Button>
            ))}
            {live && (
            <DropdownMenu open={actionsOpen} onOpenChange={setActionsOpen}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={tr('actions', 'Module actions')} className={folded ? 'orb-studio__module-action h-7 w-full' : 'orb-studio__module-action'}>
                  {folded ? <MoreVertical /> : <MoreHorizontal />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="dark orb-studio__portal-surface" align={folded ? 'start' : 'end'} side={folded ? 'right' : undefined}>
                <DropdownMenuItem onSelect={() => handlers.fold(slot.slotId)}>{folded ? tr('open', 'Open') : tr('fold', 'Fold')}</DropdownMenuItem>
                {!fixed && (
                <>
                <DropdownMenuItem disabled={index === 0} onSelect={() => handlers.move(index, index - 1)}>{tr('moveEarlier', 'Move earlier')}</DropdownMenuItem>
                <DropdownMenuItem disabled={index === count - 1} onSelect={() => handlers.move(index, index + 1)}>{tr('moveLater', 'Move later')}</DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{tr('replace', 'Replace with')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="dark orb-studio__portal-surface p-0">
                    <ReplacePicker slotId={slot.slotId} moduleId={slot.moduleId} kind={definition?.kind} handlers={handlers} onPicked={() => setActionsOpen(false)} />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                </>
                )}
                {docsUrl && (
                  <DropdownMenuItem asChild>
                    <a href={docsUrl} target="_blank" rel="noopener noreferrer">
                      {tr('docs', 'Docs')}
                      <Icon name="square-arrow-out-up-right" aria-hidden style={{ marginLeft: 'auto', width: 14, height: 14 }} />
                    </a>
                  </DropdownMenuItem>
                )}
                {!fixed && (
                <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => handlers.remove(slot.slotId)}>{tr('remove', 'Remove module')}</DropdownMenuItem>
                </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </>
        )}
      />
  );
  // A Channel's right-click (a long press on touch): what to add or remove (`bodyMenu.ts`). Always wrapped on a
  // Channel, so the panel never remounts when a dimension comes or goes. A driven knob's own menu comes
  // first (it prevents this one).
  return (
    <PerfProfiler id="module.panel">
      {bodyMenu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
          <BodyMenuContent groups={bodyMenu} handlers={handlers} />
        </ContextMenu>
      ) : card}
    </PerfProfiler>
  );
});

/** A menu item's role word (`BodyMenuContent`): at its end, small and quiet. */
const ROLE_HINT_STYLE = { marginLeft: 'auto', paddingLeft: 18, fontSize: 11, opacity: 0.5 } as const;

/**
 * The add / remove menu's items (`bodyMenuOf`), a group per body in the rail's order. Each wears its
 * body's rail glyph, a removal the destructive colour; an addition says what it adds in a DAW's words
 * (track, return track, main bus).
 */
function BodyMenuContent({ groups, handlers }: { groups: readonly BodyMenuItem[][]; handlers: ChainHandlers }) {
  const name = (body: BodyKey) => (body === 'star' ? tr('star', 'Star') : body === 'moon' ? tr('moon', 'Moon') : tr('world', 'World'));
  const label = ({ body, action, dimension: id }: BodyMenuItem) => {
    if (action === 'addBody') return body === 'moon' ? tr('addMoon', 'Add Moon') : tr('addStar', 'Add Star');
    if (action === 'removeBody') return body === 'moon' ? tr('removeMoon', 'Remove Moon') : tr('removeStar', 'Remove Star');
    return action === 'addDimension'
      ? tr('addDimension', 'Add dimension · {{body}} {{id}}', { body: name(body), id })
      : tr('removeDimension', 'Remove dimension · {{body}} {{id}}', { body: name(body), id });
  };
  const run = ({ body, action, dimension }: BodyMenuItem) => {
    if (action === 'addBody' || action === 'removeBody') handlers.bodySwitch(body as OptionalBody, action === 'addBody');
    else handlers.dimensionSwitch(body, dimension!, action === 'addDimension');
  };
  return (
    <ContextMenuContent className="dark orb-studio__portal-surface">
      {groups.map((group, i) => [
        i > 0 && <ContextMenuSeparator key={`sep-${i}`} />,
        ...group.map((item) => (
          <ContextMenuItem
            key={`${item.action}:${item.body}:${item.dimension ?? ''}`}
            {...(item.action.startsWith('remove') ? { variant: 'destructive' as const } : {})}
            onSelect={() => run(item)}
          >
            <BodyGlyphIcon body={item.body} />{label(item)}
            {/* A quiet word, not the library's shortcut keycap: it names the role, it is no key to press. */}
            {item.action.startsWith('add') && <span style={ROLE_HINT_STYLE}>{BODY_ROLE_ONE[item.body]()}</span>}
          </ContextMenuItem>
        )),
      ])}
    </ContextMenuContent>
  );
}

/** A Drum Sequencer's editor as its module's body in the drawer, writing into the rack through the dock. */
function DrumsModuleBody({ slot, values, dimensionId, drawerHeight, handlers, bypassed, controlOverlay, switchOverlay, onControlMenu, driven }: {
  slot: ChainSlot;
  /** The slot's values as shown: what the axes drive, live. */
  values: Record<string, number | string>;
  dimensionId?: string;
  drawerHeight: number;
  handlers: ChainHandlers;
  bypassed: boolean;
} & Pick<DrumSequencerProps, 'controlOverlay' | 'switchOverlay' | 'onControlMenu' | 'driven'>) {
  const props = useDrumsEditor({
    dimensionId,
    slotId: slot.slotId,
    moduleId: slot.moduleId,
    params: values,
    pattern: drumPatternOf(slot.pattern),
    writeValues: (values, commit) => handlers.params(slot.slotId, values, commit),
    writePattern: (pattern) => handlers.pattern(slot.slotId, pattern),
  });
  return <DrumSequencerModule {...props} drawerHeight={drawerHeight} disabled={bypassed} controlOverlay={controlOverlay} switchOverlay={switchOverlay} onControlMenu={onControlMenu} driven={driven} />;
}

/**
 * @param drawerHeight every module's height in the drawer, 240–400 px: the dock sets it, modules never
 *   size themselves.
 */
/**
 * The Star's mixer, first in Star I (there is one per Orbiter, ahead of every Star dimension): the Main mix panel,
 * fixed, so it has no power, no move and no menu. Each body's level, Solo and Mute; every knob maps to
 * the Star's axes like a module's, and each switch takes a toggle.
 */
/** The bodies' glyphs as the rail draws them, for the Main mix's screen. */
const MIX_GLYPHS = { glyphs: { world: <BodyGlyphIcon body="world" />, moon: <BodyGlyphIcon body="moon" /> } };

const MixerModule = memo(function MixerModule({ values, mapped, switched, claims, drawerHeight, handlers, onParam, bodyMenu }: {
  values: Record<string, number | string>;
  /** How each of the mixer's parameters is mapped. */
  mapped: Record<string, Mapped>;
  /** What drives each of the mixer's switches (a body's Mute or Solo): its toggle's letter. */
  switched: Record<string, string>;
  /** While an axis maps: the mixer's claims. */
  claims?: ClaimOf;
  drawerHeight: number;
  handlers: ChainHandlers;
  onParam: (key: string, value: number | string, commit: boolean) => void;
  /** Its right-click: the Channels' menu (the Star has no Channel, so it is here). */
  bodyMenu?: readonly BodyMenuItem[][];
}) {
  const options = useMemo<ModulePanelOptions>(() => ({
    mappings: mapped,
    switches: switched,
    // The screen names each body with the rail's glyph.
    context: MIX_GLYPHS,
    onParamChange: (key, value) => onParam(key, value, false),
    onParamCommit: (key, value) => onParam(key, value, true),
  }), [mapped, switched, onParam]);
  // The module under the Star's glyph.
  const panel = useMemo(() => ({ ...modulePanelProps(STAR_MIXER_DEFINITION, values, options), icon: <BodyGlyphIcon body="star" /> }), [values, options]);
  const card = (
      <ModulePanel
        {...panel}
        drawerHeight={drawerHeight}
        onControlMenu={(control, event) => {
          if (!mapped[control.id]) return;
          event.preventDefault();
          handlers.menu(STAR_MIXER, control.id, event);
        }}
        controlOverlay={claims ? (control) => {
          const param = mixerParam(control.id);
          if (!param) return null;
          const { claim, letter, label, by, cross } = claims(param.key);
          return <MapBadge toggle={by === 'toggle'} cross={cross} claim={claim} letter={letter} label={label} onMap={() => handlers.map(STAR_MIXER, param)} onUnmap={() => handlers.unmap(STAR_MIXER, param.key)} />;
        } : undefined}
        // A body's Mute and Solo take a toggle, as any module's switch.
        switchOverlay={claims ? (target) => {
          const key = target.kind === 'power' ? null : target.modes.id;
          if (!key || !isMixerSwitch(key)) return null;
          const { claim, letter, label, by, cross } = claims(key);
          return <MapBadge toggle={by === 'toggle'} cross={cross} claim={claim} letter={letter} label={label} onMap={() => handlers.mapSwitch(STAR_MIXER, key)} onUnmap={() => handlers.unmapSwitch(STAR_MIXER, key)} />;
        } : undefined}
      />
  );
  return (
    <PerfProfiler id="module.mixer">
      {bodyMenu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
          <BodyMenuContent groups={bodyMenu} handlers={handlers} />
        </ContextMenu>
      ) : card}
    </PerfProfiler>
  );
});

/**
 * A Star dimension's Body axes: a knob for each axis of every World and Moon dimension that is on (the
 * axes themselves, turned as the stage turns them), so this dimension's axes can drive them. Each knob
 * maps like a module's: the mapping names the body axis (`world.I`, parameter `x`). It makes no sound:
 * no power, no meter, no preset; it can be folded and taken out (its mappings go with it).
 */
const BodyAxesModule = memo(function BodyAxesModule({ slot, world, moon, mapped, claims, folded, live, drawerHeight, handlers }: {
  slot: ChainSlot;
  /** The World's and the Moon's dimensions that are on, in order. */
  world: readonly DimensionId[];
  moon: readonly DimensionId[];
  /** How each target is mapped, by the target the mapping names (`world.I` …). */
  mapped: Record<string, Record<string, Mapped>>;
  /** While an axis maps: each target's claims, by the target the mapping names. */
  claims?: Record<string, ClaimOf> | null;
  folded: boolean;
  live: boolean;
  drawerHeight: number;
  handlers: ChainHandlers;
}) {
  // The biggest knob its rows fit: 64 px, or the 38 px trim in a drawer too short for them; rows that
  // don't fit even then go at the right of the others, in the same group.
  const definition = bodyAxesPanel(world, moon, axesLayoutFor(drawerHeight, Math.max(world.length, moon.length)));
  const axes = useBodyAxes(world, moon);
  // The panel reads one key per knob: `world_I_x`.
  const panelMapped = useMemo(() => {
    const out: Record<string, Mapped> = {};
    for (const key of axes.keys) {
      const target = parseBodyAxisKey(key);
      const m = target && mapped[target.ref]?.[target.axis];
      if (m) out[key] = m;
    }
    return out;
  }, [mapped, axes.keys]);
  const { set } = axes;
  const options = useMemo<ModulePanelOptions>(() => ({
    mappings: panelMapped,
    onParamChange: (key, value) => set(key, Number(value), false),
    onParamCommit: (key, value) => set(key, Number(value), true),
  }), [panelMapped, set]);
  const panel = useMemo(() => {
    const props = modulePanelProps(definition, axes.values, options);
    // Each body's axes under its glyph.
    return {
      ...props,
      groups: props.groups.map((group) => (group.id === 'world-axes' ? { ...group, icon: <BodyGlyphIcon body="world" /> }
        : group.id === 'moon-axes' ? { ...group, icon: <BodyGlyphIcon body="moon" /> } : group)),
    };
  }, [definition, axes.values, options]);
  return (
    <PerfProfiler id="module.bodyAxes">
      <ModulePanel
        {...panel}
        drawerHeight={drawerHeight}
        fold={{ folded, onToggle: () => handlers.fold(slot.slotId) }}
        // The chain selects it: a press alone, Shift + its header to add or remove.
        selectionId={slot.slotId}
        onControlMenu={(control, event) => {
          const target = parseBodyAxisKey(control.id);
          if (!target || !panelMapped[control.id]) return;
          event.preventDefault();
          handlers.menu(target.ref, target.axis, event);
        }}
        controlOverlay={claims ? (control) => {
          const target = parseBodyAxisKey(control.id);
          const claimOf = target && claims[target.ref];
          if (!target || !claimOf) return null;
          const { claim, letter, label, by, cross } = claimOf(target.axis);
          return <MapBadge toggle={by === 'toggle'} cross={cross} claim={claim} letter={letter} label={label} onMap={() => handlers.map(target.ref, { ...BODY_AXIS_PARAM, key: target.axis })} onUnmap={() => handlers.unmap(target.ref, target.axis)} />;
        } : undefined}
        actions={live ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={tr('actions', 'Module actions')} className={folded ? 'orb-studio__module-action h-7 w-full' : 'orb-studio__module-action'}>
                {folded ? <MoreVertical /> : <MoreHorizontal />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="dark orb-studio__portal-surface" align={folded ? 'start' : 'end'} side={folded ? 'right' : undefined}>
              <DropdownMenuItem onSelect={() => handlers.fold(slot.slotId)}>{folded ? tr('open', 'Open') : tr('fold', 'Fold')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => handlers.remove(slot.slotId)}>{tr('remove', 'Remove module')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : undefined}
      />
    </PerfProfiler>
  );
});

/**
 * @param drawerRoom the height the dock leaves its modules (the dock's size less the chain's inset).
 */
export function ModulesDock({ drawerRoom, session, onPreset, onPresetVoicesFit, presetVoicesFit = null, audioLocked = false }: {
  drawerRoom: number;
  session: Session;
  /** The full preset library for a module (its menu's last item). */
  onPreset?: (target: PresetTarget) => void;
  onPresetVoicesFit?: (fit: PresetVoicesFit) => void;
  /** The Voices a module preset's load lowered to fit the lane budget: said as an edit's fit is. */
  presetVoicesFit?: { slotId: string; from: number; to: number } | null;
  /** The Orbiter is still loading: its audio picker waits. */
  audioLocked?: boolean;
}) {
  // Every module's height, 240–400 px; the chain's sideways scrollbar comes off it first, so the
  // drawer needs no vertical one (at the smallest dock, by the scrollbar's height below 240).
  const [scrollbar, setScrollbar] = useState(0);
  const drawerHeight = Math.min(DRAWER_MAX_HEIGHT, Math.max(DRAWER_MIN_HEIGHT - scrollbar, drawerRoom - scrollbar));
  const state = useModuleChains();
  const modules = useEngineModules();
  const dims = useEngineDims();
  useEngineSubscription(dims);
  // Leaving the modules (the Studio closed, another step) turns every monitor off: nothing listens on.
  useEffect(() => () => modules.clearMonitors(), [modules]);
  // Whether the voice plays, for the screens that draw what a running unit reports (a spectrum, a
  // modulated cutoff). The dock re-renders when playing starts or stops, not on every transport change.
  const transport = useEngineTransport();
  const playing = useSyncExternalStore(transport.subscribe, transport.isPlaying);
  // Only the fields read here: the rest of the view (the autosave status above all) changing must not
  // redraw the dock on every save after a knob move.
  const stage = useSyncExternalStore(session.view.subscribe, () => session.view.getSnapshot().stage);
  const worldKind = useSyncExternalStore(session.view.subscribe, () => session.view.getSnapshot().worldKind);
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const audio = useOrbiterAudio(session);
  const rack = doc.rack as Rack | undefined;
  // Where the World dimensions' sends go: the same array while the Moon's dimensions are.
  const dimensionsKey = moonDimensionsOf(rack).join(' ');
  const moonDimensions = useMemo(() => (dimensionsKey ? dimensionsKey.split(' ') : []), [dimensionsKey]);
  // The drawer edits the body and the dimension picked in the Studio (on the stage or in the
  // Dimensions tab: one selection). `dim` is the voice's dimension at the same place — its running
  // chain, its meters: the World's engine dimension, or the Moon's and the Star's `moon:I` — and null
  // for one switched off (it runs nothing).
  const body: BodyKey = stage.body;
  const world = body === 'world';
  const dimension: DimensionId = stage.dimension[body];
  const dimIndex = DIMENSIONS.indexOf(dimension);
  const dim = world
    ? dims.list()[dimIndex]?.id ?? null
    : dimensionOf(rack, body, dimension) ? busDimensionId(body, dimension) : null;
  // The selected modules (the chain's own gestures), the last the one the keyboard is on.
  const [selection, setSelection] = useState<string[]>([]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const setFocused = useCallback((slotId: string | null) => setSelection(slotId ? [slotId] : []), []);
  // The last lane fitting the dock asked for: the module it was for, and Voices before and after.
  const [voicesFit, setVoicesFit] = useState<{ slotId: string; from: number; to: number } | null>(null);
  // Another rack: its lanes say nothing of the last one's fit.
  useEffect(() => setVoicesFit(null), [body, dimension]);
  // A module preset's load fitted Voices the same way: the instrument's screen says "Voices 8 → 5" too.
  useEffect(() => { if (presetVoicesFit) setVoicesFit(presetVoicesFit); }, [presetVoicesFit]);
  // A phone: the stage's narrow class, the one size source the play UI and the Studio read.
  const phone = useStageSize().w === 'narrow';
  // The picker's One label: in full until seen once (see ONE_GROUP_SEEN).
  const [oneGroupSeen, setOneGroupSeen] = useState(readOneGroupSeen);
  // The Add picker open, by the place it adds at (one at a time); a pick closes it.
  const [openPicker, setOpenPicker] = useState<number | null>(null);
  const [drag, setDrag] = useState<HeaderDrag | null>(null);
  // A replace or remove that takes the note chain with it, or changes what the Orbiter plays, waiting
  // for the author's yes.
  // A remove or replace names its slot; an add (`adding`) names the place it would take.
  const [confirmDrop, setConfirmDrop] = useState<{ slotId: string; moduleId?: string; adding?: { index: number } } | null>(null);
  // Every body's dimensions are the rack's, where one can be off (the World's voice then runs nothing there).
  const dimensionOn = !!dimensionOf(rack, body, dimension);

  // The chain shown is the dimension's sound rack: each slot at its module's defaults and the rack's
  // values, with its power from the running voice. A slot keeps its object while its rack slot and power are the same,
  // so a module re-renders only when its own slot changes.
  const soundRack = rackOf(rack, body, dimension);
  const running = dim ? state.chains[dim] : undefined;
  const slotCache = useRef(new Map<string, { source: object; bypass: number | undefined; monitors: string; slot: ChainSlot }>());
  const chain: readonly ChainSlot[] = useMemo(() => soundRack.flatMap((source) => {
    if (!MODULE_CATALOG.get(source.moduleId)) return [];
    const live = running?.find((s) => s.slotId === source.slotId && s.moduleId === source.moduleId);
    // Monitor controls (an Audition, a solo) are the voice's, never the rack's: shown as it runs them.
    const monitorKeys = monitorKeysOf(source.moduleId);
    const monitored = Object.fromEntries(monitorKeys.flatMap((key) => (live?.params?.[key] !== undefined ? [[key, live.params[key]]] : [])));
    const monitorsKey = JSON.stringify(monitored);
    const cached = slotCache.current.get(source.slotId);
    if (cached && cached.source === source && cached.bypass === live?.bypass && cached.monitors === monitorsKey) return [cached.slot];
    const slot: ChainSlot = {
      slotId: source.slotId, moduleId: source.moduleId, params: { ...runningParams(source), ...monitored }, bypass: live?.bypass, folded: source.folded,
      ...(source.pattern ? { pattern: source.pattern } : {}),
      ...(source.assets ? { assets: source.assets } : {}),
      ...(source.preset ? { presetName: source.preset.name } : {}),
    };
    slotCache.current.set(source.slotId, { source, bypass: live?.bypass, monitors: monitorsKey, slot });
    return [slot];
  }), [soundRack, running]);
  /**
   * A knob's move (preview) or its let-go (commit), into the rack: the voice follows. A value the rack
   * refuses (a slot undone mid-drag, a step past its range) is dropped, not thrown out of a pointer handler.
   */
  const setChainParam = (slotId: string, key: string, value: number | string, commit: boolean) => {
    // A monitor control goes to the running voice only: never the rack, never an undo step.
    const moduleId = soundRack.find((s) => s.slotId === slotId)?.moduleId;
    const param = moduleId ? findParam(MODULE_CATALOG.get(moduleId)?.manifest, key) : null;
    if (param?.monitor) {
      if (dim) modules.setMonitor(dim, slotId, key, value, param.default);
      else console.warn('[modules] nothing runs this dimension yet: press play to listen');
      return;
    }
    // A Channel's Solo or Mute is the mix's: ⌘ on the press clears the others of its kind.
    if (commit && body !== 'star' && moduleId && isChannel({ moduleId }) && isMixSwitchKind(key)) {
      try {
        session.setMixSwitch({ kind: key, body, dimension, on: value === 'on', only: surfaceStore() });
      } catch (error) {
        console.warn('[modules] the rack refused a switch', error);
      }
      return;
    }
    try {
      // Notes or Repeats past the budget: the capability lowers Voices in the same step and says how.
      const done = session.setModuleParam({ body, dimension, slotId, key, value }, commit ? 'commit' : 'preview') as { voices?: { from: number; to: number } } | undefined;
      if (done?.voices) setVoicesFit({ slotId, ...done.voices });
    } catch (error) {
      console.warn('[modules] the rack refused a parameter', error);
    }
  };
  // The Star's mixer as the voice runs it: the stored values, with what the Star's axes drive over them.
  const runningMixer = useSyncExternalStore(modules.subscribe, modules.getMixer) as Record<string, number | string>;
  // The Main mix is the Star's inputs, one per Orbiter: shown once, at the head of Star I.
  const mixerShown = body === 'star' && dimension === 'I' ? runningMixer : null;
  // The World's and Moon's dimensions that are on: the Main mix's axis knobs, and the targets they name.
  const worldKey = enabledOf(rack, 'world').join(',');
  const moonKey = rack?.bodies.moon ? enabledOf(rack, 'moon').join(',') : '';
  const worldOn = useMemo(() => (worldKey ? worldKey.split(',') as DimensionId[] : []), [worldKey]);
  const moonOn = useMemo(() => (moonKey ? moonKey.split(',') as DimensionId[] : []), [moonKey]);
  // A Channel's menu: its body and that body's dimensions that are on (kept while they are).
  // The add / remove menu (`bodyMenuOf`): the same on every Channel and the Main mix.
  const starKey = rack?.bodies.star ? enabledOf(rack, 'star').join(',') : null;
  const hasMoon = !!rack?.bodies.moon;
  const bodiesOn = useMemo<BodiesOn>(() => ({
    world: worldOn,
    moon: hasMoon ? moonOn : null,
    star: starKey === null ? null : starKey ? starKey.split(',') as DimensionId[] : [],
  }), [worldOn, moonOn, hasMoon, starKey]);
  const bodyMenu = useMemo(() => bodyMenuOf(bodiesOn), [bodiesOn]);
  const bodyAxisRefs = useMemo(() => [...worldOn.map((d) => `world.${d}`), ...moonOn.map((d) => `moon.${d}`)], [worldOn, moonOn]);
  // The Mappings device: Map, the pick, the list (shared with the Visual step's drawer).
  const {
    axesProps, map, stored, maps, mutedKeys, isMuted, axisLabelOf, axisLabels, toggleLine, toggleOwnerOf, toggleLabels,
    pickedAxis, pickedToggle, mappingArmed, toggleArmed, setMappings, mapTo, unmap,
  } = useMappingsDevice({
    list: 'sound',
    session, rack, body, dimension, drawerHeight, slots: chain, running, dim, mixerShown, dimensionOn,
    // Its key arms only what its button could: not for a dimension switched off, nor with no voice.
    keysEnabled: dimensionOn && dims.list().length > 0,
    icon: <BodyGlyphIcon body={body} />,
  });
  // A mapped knob's right-click: mute, move to another axis, remove (the same menu in every card).
  const knobMenu = useKnobMenu({
    session, where: { body, dimension }, mapping: { isMuted, axisLabelOf },
    ownerOf: (module, parameter) => ownerOf(maps, module, parameter),
    titleOf: (module, parameter, axis) => `${moduleNameOf(chain, module)} · ${captionOf(chain, module, parameter)} · ${axisLetter(axis)}`,
    unmap: (module, parameter) => unmap(mappingId(module, parameter)),
  });
  const slotIds = chain.map((slot) => slot.slotId).join('|');
  /** A toggle's target that is a number (set to a value), not a switch (flipped). */
  const isNumberTarget = (module: string, parameter: string) => {
    // The mixer's levels are numbers a toggle sets; its Mute and Solo are switches it flips.
    if (module === STAR_MIXER) return !isMixerSwitch(parameter);
    const slot = chain.find((s) => s.slotId === module);
    const manifest = slot && MODULE_CATALOG.get(slot.moduleId)?.manifest;
    return !!manifest && !switchValues(manifest, parameter);
  };
  // The switches the voice moves: one a toggle flips (a number a toggle sets is a mapped knob below), or
  // one an axis flips past its point. Each is locked on its panel and wears its driver's letter.
  /** An axis mapping that flips a switch, by what the slot's module says it names. */
  const isFlip = (m: { module: string; parameter: string }) => {
    if (m.module === STAR_MIXER) return isMixerSwitch(m.parameter);
    const slot = chain.find((s) => s.slotId === m.module);
    return isFlipMapping(m, slot && MODULE_CATALOG.get(slot.moduleId)?.manifest);
  };
  const lastSwitched = useRef<Record<string, Record<string, string>>>({});
  const switchedBySlot = useMemo(() => {
    const out: Record<string, Record<string, string>> = {};
    for (const axis of AXIS_KEYS) {
      for (const m of toggleLine?.[axis].mappings ?? []) {
        if (isNumberTarget(m.module, m.parameter)) continue;
        (out[m.module] ??= {})[m.parameter] = toggleLetter(axis);
      }
      for (const m of maps[axis]) if (isFlip(m)) (out[m.module] ??= {})[m.parameter] = axisLetter(axis);
    }
    // A slot whose switches read the same keeps last time's object: a handle drag, which changes
    // `maps` on every step, redraws only the module it moves.
    for (const [slotId, keys] of Object.entries(out)) {
      const before = lastSwitched.current[slotId];
      if (before && Object.keys(before).length === Object.keys(keys).length && Object.entries(keys).every(([k, v]) => before[k] === v)) out[slotId] = before;
    }
    lastSwitched.current = out;
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggleLine, maps.x, maps.y, maps.z, slotIds]);
  // `?perf=`: scenarios build a chain and its mappings through the same calls the drawer makes.
  const perf = useRef<PerfModules | null>(null);
  useEffect(() => (PERF_BUILD ? perfExpose('studio.modules', {
    // Nothing to drive until the dock has a dimension to show.
    ready: () => perf.current !== null,
    add: (moduleId: string) => perf.current?.add(moduleId),
    mapMany: (count: number) => perf.current?.mapMany(count) ?? 0,
    clearMappings: () => perf.current?.clearMappings(),
    chainLength: () => perf.current?.chainLength() ?? 0,
    mappingCount: () => perf.current?.mappingCount() ?? 0,
  }) : undefined), []);
  // What the chain's modules call, the same functions on every render, so a module only re-renders
  // when its own slot (or how it is mapped) changes.
  const latest = useRef({ body, dimension, dim, chain, setChainParam, state, mapTo, unmap, picked: map.pick.axis, pickedToggle: map.pick.toggle, toggleArmed, maps, toggleOwnerOf, setFocused, setDrag, openMenu: knobMenu.open, setConfirmDrop, rack, onPreset, onPresetVoicesFit });
  latest.current = { body, dimension, dim, chain, setChainParam, state, mapTo, unmap, picked: map.pick.axis, pickedToggle: map.pick.toggle, toggleArmed, maps, toggleOwnerOf, setFocused, setDrag, openMenu: knobMenu.open, setConfirmDrop, rack, onPreset, onPresetVoicesFit };
  const handlers = useMemo<ChainHandlers>(() => ({
    param: (slotId, key, value, commit) => latest.current.setChainParam(slotId, key, value, commit),
    params: (slotId, values, commit) => {
      const { body: b, dimension: d } = latest.current;
      try {
        session.setModuleParams({ body: b, dimension: d, slotId, values }, commit ? 'commit' : 'preview');
      } catch (error) {
        console.warn('[modules] the rack refused the values', error);
      }
    },
    pattern: (slotId, pattern, values) => {
      const { body: b, dimension: d } = latest.current;
      try {
        session.setPattern({ body: b, dimension: d, slotId, pattern, ...(values && Object.keys(values).length ? { values } : {}) }, 'commit');
      } catch (error) {
        console.warn('[modules] the rack refused the beats', error);
      }
    },
    asset: (slotId, key, ref) => {
      const { body: b, dimension: d } = latest.current;
      try {
        session.setAsset({ body: b, dimension: d, slotId, key, ref });
      } catch (error) {
        console.warn('[modules] the rack refused the instrument', error);
      }
    },
    bypass: (slotId, bypass) => {
      const { dim: current, state: chains, body: b, chain: list } = latest.current;
      // A module this body doesn't take (a stored rack had one there) stays bypassed.
      const moduleId = list.find((slot) => slot.slotId === slotId)?.moduleId;
      if (moduleId && !offeredOn(MODULE_CATALOG.get(moduleId)?.manifest, b)) return;
      if (current) chains.setBypass(current, slotId, bypass);
    },
    move: (from, to) => {
      const { body: b, dimension: d, chain: list } = latest.current;
      const slot = list[from];
      if (slot) session.moveModule({ body: b, dimension: d, slotId: slot.slotId, index: to });
    },
    // Its mappings go with it, in the same undo step. The instrument under a note chain asks first.
    remove: (slotId) => {
      const { body: b, dimension: d, rack: r } = latest.current;
      if (removeProblem(r, b, d, slotId) === 'needsNotes') latest.current.setConfirmDrop({ slotId });
      else rackEdit(() => session.removeModule({ body: b, dimension: d, slotId }));
    },
    // Same place and id; the old module's mappings go (its parameters are not the new one's). A swap
    // in World I that changes what the Orbiter plays asks first, as does a track instrument in the
    // place of a notes one under a note chain.
    replace: (slotId, moduleId) => {
      const { body: b, dimension: d, rack: r, chain: list } = latest.current;
      const from = list.find((slot) => slot.slotId === slotId)?.moduleId;
      const problem = replaceProblem(r, b, d, slotId, moduleId);
      // Asked only of a swap that can go through (any other refusal is the rack's to report).
      if (problem === 'needsNotes' || problem === 'dropsBand' || (!problem && kindChange(b, d, from, moduleId))) latest.current.setConfirmDrop({ slotId, moduleId });
      else rackEdit(() => session.replaceModule({ body: b, dimension: d, slotId, moduleId }));
    },
    replaceProblem: (slotId, moduleId) => replaceProblem(latest.current.rack, latest.current.body, latest.current.dimension, slotId, moduleId),
    presetMenu: (slotId, label, button) => {
      const { body: b, dimension: d, onPreset: manage, onPresetVoicesFit: fitted } = latest.current;
      return (
        <PresetDropUp session={session} target={{ kind: 'module', body: b, dimension: d, slotId }} onManage={manage} onVoicesFit={fitted} tooltip={label}>
          {button}
        </PresetDropUp>
      );
    },
    // A knob goes to the picked axis (over a range) or the picked toggle (set to a value).
    map: (slotId, param) => {
      const { body: b, dimension: d, toggleArmed: toggling, pickedToggle } = latest.current;
      if (toggling) session.addToggleMapping({ body: b, dimension: d, axis: pickedToggle, mapping: { module: slotId, parameter: param.key } });
      else latest.current.mapTo(latest.current.picked, slotId, param);
    },
    // Whichever kind holds it lets go.
    unmap: (slotId, key) => {
      const { body: b, dimension: d, toggleOwnerOf: toggled } = latest.current;
      if (toggled(slotId, key)) session.removeToggleMapping({ body: b, dimension: d, module: slotId, parameter: key });
      else latest.current.unmap(mappingId(slotId, key));
    },
    // A switch goes to the picked toggle (flipped) or the picked axis (flipped past a point).
    mapSwitch: (slotId, key) => {
      const { body: b, dimension: d, pickedToggle, picked: pickedAxisKey, toggleArmed: toggling } = latest.current;
      if (toggling) session.addToggleMapping({ body: b, dimension: d, axis: pickedToggle, mapping: { module: slotId, parameter: key } });
      else session.addAxisMapping({ body: b, dimension: d, axis: pickedAxisKey, mapping: { module: slotId, parameter: key } });
    },
    unmapSwitch: (slotId, key) => {
      const { body: b, dimension: d, maps: held } = latest.current;
      if (ownerOf(held, slotId, key)) latest.current.unmap(mappingId(slotId, key));
      else session.removeToggleMapping({ body: b, dimension: d, module: slotId, parameter: key });
    },
    drag: (next) => latest.current.setDrag(next),
    select: (index) => {
      const slot = latest.current.chain[index];
      if (slot) latest.current.setFocused(slot.slotId);
    },
    focus: (slotId) => latest.current.setFocused(slotId),
    slotAt: (index) => latest.current.chain[index]?.slotId ?? null,
    menu: (slotId, key, event) => latest.current.openMenu(slotId, key, event),
    dimensionSwitch: (target, dimension, on) => switchDimension(session, target, dimension, on),
    bodySwitch: (target, present) => switchBody(session, target, present),
    // Kept in the rack, so the Orbiter opens the drawer as it was left.
    fold: (module) => {
      const { body: b, dimension: d, rack: r } = latest.current;
      session.foldModule({ body: b, dimension: d, module, folded: !isFolded(r, b, d, module) });
    },
  }), [session]);
  // How each module's parameters are mapped (the axis letter and range on the knob), and, while an
  // axis is mapping, each parameter's claim: rebuilt when the mappings change, not per render.
  // A slot whose own mappings read the same keeps last time's object, so dragging one mapping's
  // handle redraws only its module, not every mapped one.
  const lastMapped = useRef<Record<string, Record<string, Mapped>>>({});
  const mappedBySlot = useMemo(() => {
    const out: Record<string, Record<string, Mapped>> = {};
    for (const axis of AXIS_KEYS) {
      for (const m of maps[axis]) {
        // A switch an axis flips has no range to show: it is locked by its letter (`switchedBySlot`).
        if (isFlip(m)) continue;
        const muted = mutedKeys.includes(mappingKey({ body, dimension, module: m.module, parameter: m.parameter }));
        (out[m.module] ??= {})[m.parameter] = { axis: axisLetter(axis), range: mappingTravel(m), ...(muted ? { muted } : {}) };
      }
      // A number a toggle sets: locked by its letter, with no range.
      for (const m of toggleLine?.[axis].mappings ?? []) {
        if (isNumberTarget(m.module, m.parameter)) (out[m.module] ??= {})[m.parameter] = { axis: toggleLetter(axis) };
      }
    }
    for (const [slotId, params] of Object.entries(out)) {
      const before = lastMapped.current[slotId];
      if (before && sameMapped(before, params)) out[slotId] = before;
    }
    lastMapped.current = out;
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maps.x, maps.y, maps.z, mutedKeys, body, dimension, toggleLine, slotIds]);
  // While map mode offers (an axis or a toggle picked), each control's and each switch's claim: held by an
  // axis or a toggle, one driver of either kind.
  const picked: Driver | null = mappingArmed ? { kind: 'axis', axis: pickedAxis } : toggleArmed ? { kind: 'toggle', axis: pickedToggle } : null;
  const claimsFor = (slotId: string): ClaimOf => (key) => {
    const axisOwner = ownerOf(maps, slotId, key);
    const toggleOwner = toggleOwnerOf(slotId, key);
    const owner: Driver | null = axisOwner ? { kind: 'axis', axis: axisOwner } : toggleOwner ? { kind: 'toggle', axis: toggleOwner } : null;
    // The Star's fixed targets (a World or Moon axis, the Main mix) take one Star mapping in all: one
    // another Star dimension holds is locked here (the rack refuses a second claim, `doubleClaim`).
    const elsewhere = !owner && body === 'star' && (slotId === STAR_MIXER || bodyAxisRefs.includes(slotId)) ? starHolderOf(rack, dimension, slotId, key) : null;
    if (elsewhere) {
      const holder = elsewhere.by === 'toggle' ? toggleLetter(elsewhere.axis) : axisLetter(elsewhere.axis);
      return { claim: 'taken', letter: `${holder} · ${elsewhere.dimension}`, label: `${tr('starDimension', 'Star {{dimension}}', { dimension: elsewhere.dimension })} · ${holder}`, by: elsewhere.by, cross: elsewhere.by !== picked!.kind };
    }
    return claimBy(owner, picked!, { axis: (axis) => axisLabels[axis], toggle: (axis) => toggleLabels[axis] });
  };
  const claimsBySlot = useMemo(() => {
    if (!picked) return null;
    const out: Record<string, ClaimOf> = {};
    // The Star's also reach its mixer and the World's and Moon's axes (the Main mix's knobs).
    for (const slotId of [...slotIds.split('|'), ...(body === 'star' ? [STAR_MIXER, ...bodyAxisRefs] : [])]) out[slotId] = claimsFor(slotId);
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappingArmed, toggleArmed, pickedAxis, pickedToggle, slotIds, bodyAxisRefs, body, dimension, rack, maps.x, maps.y, maps.z, toggleLine, axisLabels.x, axisLabels.y, axisLabels.z, toggleLabels.x, toggleLabels.y, toggleLabels.z]);
  // The voice drives them: a parameter an axis drives, or a switch a toggle holds, shows where the
  // voice has it. A slot nothing drives shows its own values (the same object), so the axes moving
  // leave it alone.
  const shownCache = useRef(new Map<string, { slot: ChainSlot; live: object | undefined; shown: Record<string, number | string> }>());
  const shown = useMemo(() => {
    const out: Record<string, Record<string, number | string>> = {};
    for (const slot of chain) {
      // What the voice moves on its own: parameters an axis drives, and switches a toggle holds.
      const keys = [...Object.keys(mappedBySlot[slot.slotId] ?? {}), ...Object.keys(switchedBySlot[slot.slotId] ?? {})];
      const live = keys.length ? running?.find((s) => s.slotId === slot.slotId)?.params : undefined;
      const cached = shownCache.current.get(slot.slotId);
      if (cached && cached.slot === slot && cached.live === live) {
        out[slot.slotId] = cached.shown;
        continue;
      }
      const shown = live ? { ...slot.params, ...Object.fromEntries(keys.filter((key) => key in live).map((key) => [key, live[key]])) } : slot.params;
      shownCache.current.set(slot.slotId, { slot, live, shown });
      out[slot.slotId] = shown;
    }
    return out;
  }, [chain, running, mappedBySlot, switchedBySlot]);
  // What reaches each MIDI effect, and what leaves it (its meter, where the program has no tap).
  const noteChains = useNoteChains(chain, shown);
  // What the rest of the head makes of each note module's lanes, at the values shown: a lanes-out
  // parameter (an echo's Repeats) is limited to the voices this leaves.
  // Lane fitting lowers Voices to make room, so the limit is what one voice leaves (MIDI standard §2).
  const laneShares = useMemo(() => fittedLaneShares(chain.map((slot) => ({ ...slot, params: shown[slot.slotId] ?? slot.params }))), [chain, shown]);
  // Each note module's lanes for its screen; `was` while the Voices lane fitting lowered for it stand.
  const lanesBySlot = useMemo(() => {
    const out: Record<string, NonNullable<PanelContext['lanes']>> = laneContexts(chain);
    if (voicesFit && out[voicesFit.slotId]?.voices === voicesFit.to) out[voicesFit.slotId] = { ...out[voicesFit.slotId], was: voicesFit.from };
    return out;
  }, [chain, voicesFit]);
  // A head that plays notes, and where each slot sits in the chain the program was composed from.
  const notesHead = chain.some((slot) => {
    const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
    return manifest?.kind === 'instrument' && manifest.plays === 'notes';
  });
  const chainIndex = (slotId: string) => chain.findIndex((s) => s.slotId === slotId);
  // The same function on every render, so the Main mix panel re-renders only when its values or mappings do.
  const setMixerParam = useCallback((key: string, value: number | string, commit: boolean) => {
    try {
      // A body's Solo or Mute is the mix's: ⌘ on the press clears the others of its kind.
      const pressed = commit ? mixerSwitchOf(key) : null;
      if (pressed) session.setMixSwitch({ ...pressed, on: value === 'on', only: surfaceStore() });
      else session.setMixerParam({ key, value }, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused a mixer value', error);
    }
  }, [session]);
  // No voice dimensions at all (not in the edit runtime): nothing to edit.
  if (!dims.list().length) {
    perf.current = null;
    return null;
  }

  const slots = chain;
  // What fits at each place the chain offers (insertPoints): in front of a notes instrument, its note
  // chain; after the last module, the effects (or an instrument while there is none). A note module
  // that doesn't fit its budget stays listed, greyed, saying why; a place where nothing fits is not shown.
  // The add capability's own question, of the rack this render shows, once per module; then, per
  // place, only whether its kind's place meets it.
  const fits = PICKABLE.flatMap((definition) => {
    const problem = addProblemAt(rack, body, dimension, definition.id);
    return !problem || problem === 'dropsBand' || SHOWN_PROBLEMS[problem] ? [{ definition, why: problem }] : [];
  });
  // World I with nothing in it: the Orbiter has not said what it plays yet.
  // World I with no instrument: what it was said to play narrows its instruments to that kind, and
  // with nothing in it at all and nothing said, the rack asks.
  const worldHead = world && dimension === 'I' && dimensionOn && !worldPlays(rack);
  const onlyKind = worldHead ? worldKind : null;
  const points = insertPoints(slots).map((point) => ({
    point,
    offers: fits.filter(({ definition }) => !placeProblem(slots, definition.id, point)
      && (!onlyKind || definition.kind !== 'instrument' || kindOfInstrument(definition.id) === onlyKind)),
  }));
  const add = (moduleId: string, point?: InsertPoint) => {
    // Past the lane budget the add lowers Voices in the same step; the new module's screen says so.
    const fit = fitVoices([...soundRack, { moduleId, params: {} }]);
    const slotId = session.addModule({ body, dimension, moduleId, index: point?.at });
    if (fit && typeof slotId === 'string') setVoicesFit({ slotId, from: fit.from, to: fit.to });
    setFocused(slotId);
  };
  const onPickerOpen = (open: boolean, hasOne: boolean) => {
    if (open || oneGroupSeen || !hasOne) return;
    markOneGroupSeen();
    setOneGroupSeen(true);
  };
  // One picker per place; the last one still says so when the three effects are in and nothing else fits.
  const picker = ({ point, offers }: (typeof points)[number]) => {
    const atEnd = point.at === slots.length;
    if (!offers.length && !(atEnd && isRackFull(slots))) return null;
    // Body axes makes no sound: it is no audio effect.
    const kinds = new Set(offers.map(({ definition }) => (isBodyAxes({ moduleId: definition.id }) ? 'axes' : definition.kind)));
    // Only greyed modules here (a budget, a limit): it still opens, to say why.
    // Said by what it adds, short: the tile stands upright, leaving the width to the modules.
    const label = !offers.length ? tr('full', 'All three slots filled')
      : [...kinds].every((kind) => kind === 'axes') ? tr('addBodyAxes', 'Body axes')
      : [...kinds].every((kind) => kind === 'generator' || kind === 'midi') ? tr('addMidi', 'MIDI module')
        : [...kinds].every((kind) => kind === 'effect') ? tr('addAudioEffect', 'Audio effect')
          : [...kinds].every((kind) => kind === 'instrument') ? tr('addInstrument', 'Instrument')
            : [...kinds].every((kind) => kind === 'effect' || kind === 'instrument') ? tr('addSource', 'Instrument or effect')
            : tr('add', 'Add module');
    const pick = (moduleId: string) => {
      // A pick closes the menu without asking it to: the One group was seen all the same.
      setOpenPicker(null);
      onPickerOpen(false, offers.some(({ definition }) => definition.manifest.category === 'one'));
      // A track instrument into an empty World I that would take II's and III's instruments asks first.
      if (offers.find(({ definition }) => definition.id === moduleId)?.why === 'dropsBand') setConfirmDrop({ slotId: '', moduleId, adding: { index: point.at } });
      else add(moduleId, point);
    };
    return (
      <DropdownMenu
        key={`add:${point.at}`}
        open={openPicker === point.at}
        onOpenChange={(open) => {
          setOpenPicker(open ? point.at : null);
          onPickerOpen(open, offers.some(({ definition }) => definition.manifest.category === 'one'));
        }}
      >
        <DropdownMenuTrigger asChild disabled={!offers.length}>
          {/* Named by what it adds, for a guided tutorial to point at. */}
          <ModuleChainAdd
            orientation="vertical"
            label={label}
            data-tutorial={!offers.length ? undefined : kinds.has('instrument') ? 'orbiter-add-instrument' : [...kinds].every((kind) => kind === 'effect') ? 'orbiter-add-effect' : undefined}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="dark orb-studio__portal-surface p-0">
          <ModulePicker
            title={tr('pickerTitle', 'Modules that fit here')}
            offers={offers.map(({ definition, why }) => ({
              definition,
              disabled: !!why && why !== 'dropsBand',
              note: why === 'dropsBand' ? tr('dropsBand', 'Makes the Orbiter Audio: removes the instruments in II and III')
                : why ? tr(why, SHOWN_PROBLEMS[why], { max: PROBLEM_LIMITS[why] }) : null,
            }))}
            oneLabel={oneGroupSeen ? tr('oneGroup', 'One') : tr('oneGroupFirst', 'One — one-knob modules')}
            onPick={pick}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };
  // The place in front of a module (the instrument's), and the one after the last.
  const pickerBefore = (index: number) => points.filter(({ point }) => point.at === index && index < slots.length).map(picker);
  const lastPicker = points.filter(({ point }) => point.at === slots.length).map(picker);
  if (PERF_BUILD && PERF_ON) perf.current = {
    add: (moduleId: string) => add(moduleId),
    // The chain's mappable parameters, in order, onto X, Y, Z in turn: `count` of them at most.
    mapMany: (count) => {
      let next = stored;
      let mapped = 0;
      for (const slot of slots) {
        const definition = MODULE_CATALOG.get(slot.moduleId);
        for (const { param } of definition ? listParams(definition.manifest) : []) {
          if (mapped >= count || !isMappable(param)) continue;
          next = addMapping(next, AXIS_KEYS[mapped % 3], slot.slotId, param);
          mapped += 1;
        }
      }
      setMappings(next);
      return mapped;
    },
    clearMappings: () => setMappings(NO_MAPPINGS),
    chainLength: () => slots.length,
    mappingCount: () => maps.x.length + maps.y.length + maps.z.length,
  };

  if (worldHead && slots.every(isChannel) && !worldKind) return <FirstChoice onChoose={session.setWorldKind} />;

  return (
    <ModuleChain className="orb-studio__modules" inLabel={tr('in', 'in')} outLabel={tr('out', 'out')} onScrollbarHeight={setScrollbar} overview selectable selection={selection} onSelectionChange={setSelection}>
      <PerfProfiler key="axes" id="module.axes">
        <AxesModule {...axesProps} />
      </PerfProfiler>
      {mixerShown && (
        <MixerModule
          key="mixer"
          values={mixerShown}
          mapped={mappedBySlot[STAR_MIXER] ?? NOT_MAPPED}
          switched={switchedBySlot[STAR_MIXER] ?? NOT_SWITCHED}
          claims={claimsBySlot?.[STAR_MIXER]}
          drawerHeight={drawerHeight}
          handlers={handlers}
          onParam={setMixerParam}
          bodyMenu={bodyMenu}
        />
      )}
      {/* A notes head: what plays into it first, then its modules. */}
      {dim && notesHead && [
        <NotesIn key="notes-in" dimensionId={dim} drawerHeight={drawerHeight} />,
        <MidiSlotMeter key="notes-in:meter" dimensionId={dim} place="in" steps={NO_STEPS} />,
      ]}
      {slots.flatMap((slot, i) => (isBodyAxes(slot) ? [
        ...pickerBefore(i),
        <BodyAxesModule
          key={slot.slotId}
          slot={slot}
          world={worldOn}
          moon={moonOn}
          mapped={mappedBySlot}
          claims={claimsBySlot}
          folded={!!slot.folded}
          live={world || !!dim}
          drawerHeight={drawerHeight}
          handlers={handlers}
        />,
      ] : [
        ...pickerBefore(i),
        <ChainModule
          key={slot.slotId}
          slot={slot}
          index={i}
          count={slots.length}
          live={world || !!dim}
          dimensionId={dim ?? undefined}
          shown={shown[slot.slotId] ?? slot.params}
          mapped={mappedBySlot[slot.slotId] ?? NOT_MAPPED}
          switched={switchedBySlot[slot.slotId] ?? NOT_SWITCHED}
          claims={claimsBySlot?.[slot.slotId]}
          switchClaims={claimsBySlot?.[slot.slotId]}
          focused={selected.has(slot.slotId)}
          folded={!!slot.folded}
          playing={playing}
          drawerHeight={drawerHeight}
          handlers={handlers}
          dragOffset={drag?.id === slot.slotId ? drag.offset : undefined}
          // Dropped before a module to its left, after one to its right (the others close up).
          dropMark={dropMarkAt(drag, slot.slotId, i)}
          notesBefore={noteChains.before[slot.slotId]}
          laneShare={laneShares[slot.slotId] ?? undefined}
          lanes={lanesBySlot[slot.slotId]}
          phone={phone}
          {...(isChannel(slot) ? { moonDimensions, tag: dimensionTag(body, dimension), bodyMenu } : {})}
          // The module that plays the track picks the audio it plays.
          {...(playsTrack(slot.moduleId) ? { audioSession: session, audioTrack: audio, audioLocked } : {})}
        />,
        // The level after each module (a dimension switched off has nothing to measure).
        // After a generator or MIDI effect, the notes leaving it (a level means nothing there).
        ...(dim ? [isNoteModule(slot)
          // A player (the Drum Sequencer) runs outside the note program: no tap after it, and what it
          // plays is struck on the head as it is, so the head's notes are what leaves it.
          ? <MidiSlotMeter key={`${slot.slotId}:meter`} dimensionId={dim} place={chainIndex(slot.slotId)} steps={isPlayerSlot(slot) ? NO_STEPS : noteChains.after[slot.slotId] ?? null} />
          : <SlotMeter key={`${slot.slotId}:meter`} dimensionId={dim} slotId={slot.slotId} />] : []),
      ]))}
      {lastPicker}
      {/* A replace or remove that takes the note chain with it: said, then done in one undo step. */}
      <AlertDialog open={!!confirmDrop} onOpenChange={(open) => !open && setConfirmDrop(null)}>
        {confirmDrop && (() => {
          const from = moduleNameOf(slots, confirmDrop.slotId);
          const to = confirmDrop.moduleId ? MODULE_CATALOG.get(confirmDrop.moduleId)?.manifest.type ?? confirmDrop.moduleId : null;
          const notes = noteChainOf(slots).map((s) => moduleNameOf(slots, s.slotId)).join(', ');
          // A replace asks only when it changes what the Orbiter plays: a track instrument taking a notes
          // one's place under a note chain is one (it can only be World I's).
          const switching = confirmDrop.adding ? 'audio' : confirmDrop.moduleId
            ? kindChange(body, dimension, slots.find((s) => s.slotId === confirmDrop.slotId)?.moduleId, confirmDrop.moduleId) ?? 'audio'
            : null;
          const confirm = () => {
            // The rack may have changed under the dialog (the assistant's edit): a refusal is dropped, not thrown.
            rackEdit(() => (confirmDrop.adding
              ? setFocused(session.addModule({ body, dimension, moduleId: confirmDrop.moduleId!, index: confirmDrop.adding.index, dropNotes: true }))
              : confirmDrop.moduleId
              ? session.replaceModule({ body, dimension, slotId: confirmDrop.slotId, moduleId: confirmDrop.moduleId, dropNotes: true })
              : session.removeModule({ body, dimension, slotId: confirmDrop.slotId, dropNotes: true })));
            setConfirmDrop(null);
          };
          // Audio → Notes: the instrument swaps, everything else stays (no note chain to drop).
          if (switching === 'notes') return (
            <AlertDialogContent className="dark orb-studio__portal-surface">
              <AlertDialogHeader>
                <AlertDialogTitle>{tr('switchNotesTitle', 'Switch to Notes?')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {tr('switchNotesBody', '{{from}} leaves World I and {{to}} takes its place. Your effects, axes and the other bodies stay as they are. The preview audio is kept for when you switch back.', { from, to })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
                <Button onClick={confirm}>{tr('switchNotes', 'Switch to Notes')}</Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          );
          // Notes → Audio: named, everything that only plays an instrument leaves the World with it, World
          // II's and III's instruments and note chains too (an Audio Orbiter's II and III hold effects).
          const band = switching === 'audio'
            ? notesBand(rack).map(({ dimension: other, slot }) => `${moduleNameOf(rackOf(rack, 'world', other), slot.slotId)} (${other})`)
            : [];
          if (switching === 'audio') return (
            <AlertDialogContent className="dark orb-studio__portal-surface">
              <AlertDialogHeader>
                <AlertDialogTitle>{tr('switchAudioTitle', 'Switch to Audio?')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {tr('switchAudioBody', 'These leave the World, because they only play an instrument: {{leaving}}. Effects, axes and the other bodies stay. Undo brings them back.', { leaving: [...(confirmDrop.adding ? [] : [from]), ...(notes ? [notes] : []), ...band].join(', ') })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={confirm}>{tr('switchAudio', 'Remove and switch')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          );
          return (
            <AlertDialogContent className="dark orb-studio__portal-surface">
              <AlertDialogHeader>
                <AlertDialogTitle>{tr('dropRemoveTitle', 'Remove {{from}}?', { from })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {tr('dropRemoveBody', 'The MIDI modules in front of it play into it, so they are removed too: {{notes}}. Undo brings them back.', { notes })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={confirm}>{tr('dropRemove', 'Remove all')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          );
        })()}
      </AlertDialog>
      {knobMenu.element}
    </ModuleChain>
  );
}
