/**
 * @file src/ui/react/studio/shell/StudioShell.tsx
 * @description The three-step Orbiter Studio (edit mode): a header with the steps
 * Instrument · Visual · Release and the Preview menu, the stage (the live Orbiter and its play UI,
 * passed as children), and under it the bottom dock that the Instrument and Visual steps edit in.
 * Release replaces the stage with a full-page layout. On mobile the header compacts to the step
 * icons, and the dock shows while it is opened from the header; the user sizes it on both.
 *
 * All state lives in the studio session (studioSession.ts) and the Orbiter it edits
 * (loadedOrbiter.ts); this file renders them. On the stage, the play UI's World ⇄ Moon camera button
 * becomes the Studio's body switcher (StageControls.tsx); the rest of the play UI is unchanged. Release
 * names, shares and releases the Orbiter (ReleasePage.tsx); the header's Preview menu picks the world
 * and audio a preview opens with (PreviewMenu.tsx).
 *
 * Reflow: the header and the dock sit in the layout, so the stage is the room they leave. The canvas
 * is not in that layout, so their measured heights are published as the same root CSS vars the rail
 * editor uses (`--orb-studio-sheet-reserve` for the bottom, `--orb-studio-header-reserve` for the
 * top); the canvas frame reserves both and the scene controller re-fits to the new box.
 */
import { registerControlTooltips, useTooltipsEnabled } from '../../regions/useControlTooltips';
import { useLanguage } from '../session/useLanguage';
import { useHeadsBuilding } from '../sound/useHeadBuilds';
import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type ComponentType,
  type MouseEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import {
  AudioLines,
  MoreHorizontal,
  PanelBottomClose,
  PanelBottomOpen,
  Palette,
  Redo2,
  Save,
  SavePen,
  Send,
  Undo2,
} from 'lucide-react';
import {
  BottomDock,
  Alert,
  AlertDescription,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FitText,
  HeaderShell,
  StatusDot,
  StepNav,
  Tabs,
  TabsList,
  TabsTrigger,
  TooltipProvider,
  TooltipConfigProvider,
  useIsMobileNav,
  type StatusDotTone,
} from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';

import { LoadMeter } from '../load/LoadMeter';
import { getT } from '../../../../i18n/index';
import { registerActivityProbe } from '../../../../offline/appActivity';
import { useEngineInfo, useEngineViewport } from '../../engine/EngineContext';
import { infoName } from '../../engine/infoName';
import { studioChromeRef, studioChromeRefInto } from '../../../studioChromeTheme';
import { StudioAssistantButton, StudioAssistantPanel, useOrchideaAllowed, useStudioAssistant, useStudioHandoff } from '../assistant/StudioAssistant';
import { getOrbiterSession } from '../../../../session/orbiterSession';
import { studioEditRefusal } from '../../../../boot/editAccess';
import { EditForbidden } from './EditForbidden';
import { checkOrbiterName, fetchOrbiter, finalizeOrbiter, patchOrbiter } from '../session/orbiterApi';
import { createLoadedOrbiter, type LoadedOrbiterState } from '../session/loadedOrbiter';
import { PreviewMenu, StudioAudioProvider } from './PreviewMenu';
import { ReleasePage, limitReachedText } from '../release/ReleasePage';
import { releaseHandoverUrl } from '../release/releaseHandover';
import { STEP_IDS, STUDIO_STEPS, stepHasStage, type StudioStepId } from './studioSteps';
import { CHAIN_INSET, DOCK_MAX_SIZE, DOCK_MIN_SIZE, DOCK_STOPS } from 'plantasia.space-design/react/module-components';
import { isDemoReadOnly } from '../../../../offline/offlineMode';
import { PerfProfiler } from '../../../../perf/PerfProfiler';
import { PERF_BUILD, perfExpose } from '../../../../perf/perf';
import { RackVoiceSync, ModulesDock, WorldKindLine } from '../sound/ModulesDock';
import { VisualDock } from '../visuals/VisualDock';
import { LookSync } from '../stage/LookSync';
import { DimensionsDock, DimensionsViewSwitch } from '../dimensions/DimensionsDock';
import { dimensionTag } from '../../../../rack/constants';
import { DimensionFocusSync, useStudioStageSlots } from '../stage/StageControls';
import { StageSlotsContext } from '../../regions/stageSlots';
import { StageSizeProvider, useMeasuredStageSize, useStageSize } from '../../regions/stageSize';
import { PresetLibraryDialog } from '../rack/PresetLibraryDialog';
import { PresetDropUp } from '../rack/PresetDropUp';
import { PhoneStudioNote } from './PhoneStudioNote';
import { FirstOrbiterTutorial } from '../tutorial/FirstOrbiterTutorial';
import type { PresetTarget, PresetVoicesFit } from '../rack/presetTargets';
import { loadModuleDefaults } from '../../../../presets/presetLibrary';
import { onShortcut } from '../../../../input/KeyboardController';
import './studio.css';

type LoadedOrbiter = ReturnType<typeof createLoadedOrbiter>;
type Session = LoadedOrbiter['session'];

const HEADER_RESERVE_VAR = '--orb-studio-header-reserve';
const BOTTOM_RESERVE_VAR = '--orb-studio-sheet-reserve';

const STEP_ICONS: Record<StudioStepId, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  instrument: AudioLines,
  visual: Palette,
  release: Send,
};

const INSTRUMENT_TABS = ['modules', 'dimensions'] as const;

const tr = (key: string, defaultValue: string) => getT()(`studio.${key}`, { defaultValue }) as string;
/** "World presets", "Moon presets", "Star presets": the dialog's own title for that body. */
const bodyPresetsLabel = (body: string) => tr(`presets.${body}Title`, `${body[0].toUpperCase()}${body.slice(1)} presets`);

const STATUS_LABEL: Record<string, () => string> = {
  ok: () => tr('status.saved', 'All changes saved'),
  warn: () => tr('status.unsaved', 'Unsaved changes'),
  busy: () => tr('status.saving', 'Saving…'),
  error: () => tr('status.failed', 'Save failed'),
};

function stepLabel(id: StudioStepId): string {
  const fallback = STUDIO_STEPS.find((s) => s.id === id)?.label ?? id;
  return tr(`steps.${id}`, fallback);
}

/** What a step is for: its tooltip on the full-width header. */
function stepNote(id: StudioStepId): string {
  const fallback = STUDIO_STEPS.find((s) => s.id === id)?.note ?? '';
  return tr(`stepNotes.${id}`, fallback);
}

/**
 * The id of the Orbiter this Studio edits, as the app's session resolves it (null for none). The demo
 * (declared at boot, the same flag the network refuses its writes by) edits no stored Orbiter,
 * whatever the URL or the default track's session names.
 */
/** The document holds the Orbiter's own rack: read (or failed to read), or there is none to read. */
function rackKnown(status: LoadedOrbiterState['status']): boolean {
  return status === 'ready' || status === 'error' || (status === 'none' && !readOrbiterId());
}

function readOrbiterId(): string | null {
  if (isDemoReadOnly()) return null;
  const s = getOrbiterSession() as { resolved?: { orbiterId?: string | null }; requested?: { orbiterId?: string | null } };
  return s?.resolved?.orbiterId || s?.requested?.orbiterId || null;
}

/**
 * What the stage plays now, for the preview picks to follow (null: no track): its track, and the world
 * a link named (else the follower reads the one the stage shows). Opened from a track or a world link,
 * the stage keeps what the link named until a pick changes it.
 */
function readLivePreview() {
  const s = getOrbiterSession() as { requested?: { trackId?: string | null; entangledWorldId?: string | null } };
  const trackId = s?.requested?.trackId;
  if (!trackId) return null;
  const params = new URLSearchParams(window.location.search);
  const linked = ['trackId', 'entangledWorldId', 'worldId'].some((key) => params.get(key));
  return { trackId, worldId: s.requested?.entangledWorldId ?? null, applyNow: !linked };
}

/** The loaded Orbiter's name, from the engine's info rows (first row of the orbiter view). */
function useOrbiterName(): string {
  const info = useEngineInfo();
  const read = useCallback(() => infoName(info, 'orbiter'), [info]);
  return useSyncExternalStore(info.subscribe, read, read);
}

/**
 * Publish an element's height as a root CSS var for as long as `active`, re-measuring on resize,
 * and ask the scene to re-fit whenever it changes. `find` is called lazily because a surface can
 * mount a tick after this effect runs (the dock, when it is opened).
 */
function useHeightReserve(varName: string, find: () => HTMLElement | null, active: boolean) {
  const viewport = useEngineViewport();
  useEffect(() => {
    const root = document.documentElement;
    const refit = () => viewport.refit();
    const clear = () => {
      root.style.removeProperty(varName);
      refit();
    };
    if (!active) {
      clear();
      return undefined;
    }
    let ro: ResizeObserver | null = null;
    let mo: MutationObserver | null = null;
    const start = () => {
      const el = find();
      if (!el) return false;
      const measure = () => {
        root.style.setProperty(varName, `${Math.round(el.offsetHeight)}px`);
        refit();
      };
      measure();
      ro = new ResizeObserver(measure);
      ro.observe(el);
      return true;
    };
    if (!start()) {
      mo = new MutationObserver(() => {
        if (start()) {
          mo?.disconnect();
          mo = null;
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
    return () => {
      mo?.disconnect();
      ro?.disconnect();
      clear();
    };
  }, [varName, find, active, viewport]);
}

/**
 * ⌘/Ctrl+Z undo, ⌘/Ctrl+Shift+Z or Ctrl+Y redo: the Studio's own undo and redo, the keyboard
 * controller's actions while the Studio is mounted (its keys the shortcut catalogue's). Held, they step
 * again, and never while typing in a field.
 */
function useUndoShortcuts(session: Session) {
  useEffect(() => {
    const releases = [
      onShortcut('orbiters.studio.undo', () => session.undo(), { repeats: true }),
      onShortcut('orbiters.studio.redo', () => session.redo(), { repeats: true }),
    ];
    return () => releases.forEach((release) => release());
  }, [session]);
}



const ORBITER_API = { checkOrbiterName, fetchOrbiter, patchOrbiter, finalizeOrbiter };

/** Made once per page and kept across remounts (loadedOrbiter.ts); a hot reload in dev disposes it. */
let kept: LoadedOrbiter | null = null;

function keptOrbiter(name: string): LoadedOrbiter {
  kept ??= createLoadedOrbiter({
    api: ORBITER_API,
    name,
    editRefusal: studioEditRefusal,
    livePreview: readLivePreview,
    // The demo saves nothing, but plays what its Studio picks.
    previewWithoutOrbiter: isDemoReadOnly,
  });
  return kept;
}

import.meta.hot?.dispose(() => {
  kept?.dispose();
  kept = null;
});

function useLoadedOrbiter(): { session: Session; record: LoadedOrbiterState } {
  const engineName = useOrbiterName();
  const info = useEngineInfo();
  // Read from the module each render, not held in state: after a hot reload it is a new one.
  const loaded = keptOrbiter(engineName);
  const record = useSyncExternalStore(loaded.subscribe, loaded.getSnapshot);
  const { session } = loaded;
  // Follows the app while the Studio is on screen; a remount picks up where it was.
  // Each mount hands in its own engine's world reader: a session load remounts the tree.
  useEffect(() => loaded.connect({ readOrbiterId, readShownWorld: () => info.worldId() }), [loaded, info]);

  // No stored Orbiter to read: show the engine's name, which usually arrives after the Studio opens.
  useEffect(() => {
    if (record.status === 'ready' || !engineName) return;
    if (session.getDoc().name !== engineName) session.hydrate({ ...session.getDoc(), name: engineName });
  }, [record.status, engineName, session]);

  return { session, record };
}

/** The Orbiter's own presets: one target, so the open list keeps its identity. */
const RACK_TARGET: PresetTarget = { kind: 'rack' };

interface HeaderProps {
  session: Session;
  /** An Orbiter is loaded to save to. */
  canSave: boolean;
  /** The Orbiter is still loading: its read would overwrite a preview pick. */
  previewLocked: boolean;
  isMobile: boolean;
  /** The Studio is phone-sized: the narrow class of its own box (the play UI's size classes). */
  phone: boolean;
  headerRef: MutableRefObject<HTMLElement | null>;
  onPreset: (target: PresetTarget) => void;
  onPresetVoicesFit: (fit: PresetVoicesFit) => void;
  /** Orchidea's button, when the assistant is open to this person here. */
  assistantButton: ReactNode;
}

/** A header action. Takes a menu trigger's props and ref when it opens one (the presets list). */
const IconAction = forwardRef<HTMLButtonElement, {
  label: string;
  /** The catalogue action it does too: its tooltip then names the key. */
  shortcut?: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
} & Omit<ComponentPropsWithoutRef<typeof Button>, 'children' | 'variant' | 'size'>>(function IconAction({ label, onClick, disabled, pressed, shortcut, children, ...trigger }, ref) {
  return (
    <Button
      {...trigger}
      ref={ref}
      // An on/off action marks "on" with an accent glyph, no fill (the Entangled World Studio's toggles).
      variant={pressed === undefined ? 'ghost' : 'ghostToggle'}
      size="icon"
      className="orb-studio__icon-button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-shortcut={shortcut}
      onClick={onClick}
    >
      {children}
    </Button>
  );
});

function StudioShellHeader({ session, canSave, previewLocked, isMobile, phone, headerRef, onPreset, onPresetVoicesFit, assistantButton }: HeaderProps) {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  // Only the name is watched: the header doesn't re-render each time a knob writes the rack.
  const docName = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.name);
  const tone = (view.status?.tone ?? 'default') as StatusDotTone;
  const statusLabel = STATUS_LABEL[tone]?.();
  const name = docName || tr('untitled', 'Untitled Orbiter');
  const stage = stepHasStage(view.step);
  const demo = isDemoReadOnly();

  const setRefs = useMemo(() => studioChromeRefInto(headerRef), [headerRef]);

  const steps = (
    <StepNav<StudioStepId>
      aria-label={tr('stepsLabel', 'Studio steps')}
      data-tutorial="orbiter-studio-steps"
      compact={isMobile}
      // On a phone the steps fold into one button saying where you are ("Step 2 of 3 · Visuals"),
      // the steps in its menu, as the Entangled World Builder's do.
      collapsed={isMobile}
      positionLabel={({ index, count }) => getT()('studio.stepOf', { index, count, defaultValue: 'Step {{index}} of {{count}}' }) as string}
      menuClassName="dark orb-studio__portal-surface"
      className="orb-studio__steps"
      value={view.step}
      onValueChange={session.setStep}
      tooltipClassName="dark orb-studio__portal-surface"
      steps={STUDIO_STEPS.map(({ id }) => {
        const StepIcon = STEP_ICONS[id];
        return {
          value: id,
          label: stepLabel(id),
          icon: <StepIcon aria-hidden />,
          description: stepNote(id),
          // The demo has no Orbiter of its own to name or release.
          disabled: demo && !stepHasStage(id),
        };
      })}
    />
  );

  // The Orbiter's own presets replace every body (a body's are in the dock, by its rack).
  // The header's button opens the quick list; on a phone (no button) the full library does.
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presets = () => (phone ? onPreset({ kind: 'rack' }) : setPresetsOpen(true));
  // The header's actions by key too (the shortcut catalogue's): Save, Presets, the dock, the steps.
  // Each does what its button does, and nothing where its button is not there.
  const keyed = useRef({ canSave, presets, view, stage, demo });
  keyed.current = { canSave, presets, view, stage, demo };
  useEffect(() => {
    const stepBy = (delta: -1 | 1) => {
      const { view: now, demo: demoOnly } = keyed.current;
      const at = STEP_IDS.indexOf(now.step);
      const next = STEP_IDS[at + delta];
      // The demo has no Orbiter of its own to name or release.
      if (next && !(demoOnly && !stepHasStage(next))) session.setStep(next);
    };
    const releases = [
      // Always the Studio's, so ⌘S never opens the browser's Save Page; it saves when there is something to save.
      onShortcut('orbiters.studio.save', () => { if (keyed.current.canSave) void session.save({ manual: true }); }),
      onShortcut('orbiters.studio.presets', () => keyed.current.presets()),
      onShortcut('orbiters.studio.dock', () => session.setDockOpen(!keyed.current.view.dockOpen), { enabled: () => keyed.current.stage }),
      onShortcut('orbiters.studio.step.previous', () => stepBy(-1)),
      onShortcut('orbiters.studio.step.next', () => stepBy(1)),
    ];
    return () => releases.forEach((release) => release());
  }, [session]);
  // Only on a phone: Presets and Save, which the row has no room for there.
  const more = phone ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="orb-studio__icon-button"
          aria-label={tr('more', 'More')}
          title={tr('more', 'More')}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="dark orb-studio__portal-surface">
        <DropdownMenuItem onSelect={presets}>
          <SavePen aria-hidden />
          {tr('orbiterPresets', 'Orbiter presets…')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canSave} onSelect={() => void session.save({ manual: true })}>
          <Save aria-hidden />
          {tr('save', 'Save')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  // One row on every width, as the Entangled World Studio: on a phone the title, the name and the
  // step labels drop out and only the icons stay.
  return (
    <div
      ref={setRefs}
      className="orb-studio__header dark"
      data-mobile={isMobile ? '' : undefined}
      data-roomy={phone ? undefined : ''}
    >
      <HeaderShell
        surface="solid"
        left={
          <div className="orb-studio__header-cluster orb-studio__header-cluster--lead">
            {/* On a phone the folded steps take the brand mark's room. */}
            {!isMobile && <Icon name="orbiter" aria-hidden className="orb-studio__glyph" />}
            {!isMobile && <span className="orb-studio__title">{tr('title', 'Orbiter Studio')}</span>}
            {/* Above phone width, shown while the header has room for it. */}
            {!phone && <FitText className="orb-studio__name">{name}</FitText>}
            {/* The panel toggle sits by the title and shows or hides the dock, as in the Entangled World
                Studio. */}
            {stage && (
              <IconAction
                label={tr('toggleStudio', 'Studio')}
                shortcut="orbiters.studio.dock"
                pressed={view.dockOpen}
                onClick={() => session.setDockOpen(!view.dockOpen)}
              >
                {view.dockOpen ? <PanelBottomClose aria-hidden /> : <PanelBottomOpen aria-hidden />}
              </IconAction>
            )}
            <IconAction label={tr('undo', 'Undo')} shortcut="orbiters.studio.undo" disabled={!view.undoRedo.canUndo} onClick={session.undo}>
              <Undo2 aria-hidden />
            </IconAction>
            <IconAction label={tr('redo', 'Redo')} shortcut="orbiters.studio.redo" disabled={!view.undoRedo.canRedo} onClick={session.redo}>
              <Redo2 aria-hidden />
            </IconAction>
          </div>
        }
        brand={steps}
        right={
          <div className="orb-studio__header-cluster">
            {/* Orchidea, the assistant: first in the cluster, before the load flask. */}
            {assistantButton}
            <LoadMeter session={session} />
            {/* On every width: on a phone it keeps the room the fourth step had. */}
            <PreviewMenu session={session} disabled={previewLocked} phone={phone} />
            {!phone && (
              <PresetDropUp session={session} target={RACK_TARGET} onManage={onPreset} onVoicesFit={onPresetVoicesFit} side="bottom" align="end" open={presetsOpen} onOpenChange={setPresetsOpen}>
                <IconAction label={tr('orbiterPresets', 'Orbiter presets…')} shortcut="orbiters.studio.presets">
                  <SavePen aria-hidden />
                </IconAction>
              </PresetDropUp>
            )}
            {!phone && (
              <IconAction label={tr('save', 'Save')} shortcut="orbiters.studio.save" disabled={!canSave} onClick={() => void session.save({ manual: true })}>
                <Save aria-hidden />
              </IconAction>
            )}
            {/* The save status sits right of Save, where it belongs. */}
            <StatusDot tone={tone} label={statusLabel} />
            {more}
          </div>
        }
      />
    </div>
  );
}

function DockBar({ session, step, onPreset, onPresetVoicesFit }: { session: Session; step: StudioStepId; onPreset: (target: PresetTarget) => void; onPresetVoicesFit: (fit: PresetVoicesFit) => void }) {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  // On a phone the tabs and the Dimensions view switch share one row: the tabs pad tighter and the
  // Dimensions tab reads "Dim".
  const phone = useStageSize().w === 'narrow';
  const trigger = phone ? { paddingInline: 8 } : undefined;
  return (
    <div className="orb-studio__dock-bar">
      {step === 'instrument' ? (
        <Tabs value={view.dockTab} onValueChange={session.setDockTab}>
          <TabsList>
            {INSTRUMENT_TABS.map((tab) => (
              <TabsTrigger key={tab} value={tab} style={trigger} title={phone && tab === 'dimensions' ? tr('dock.dimensions', 'Dimensions') : undefined}>
                {/* The rack names the dimension it shows: "Rack EW:II". */}
                {tab === 'modules'
                  ? `${tr('dock.modules', 'Rack')} ${dimensionTag(view.stage.body, view.stage.dimension[view.stage.body])}`
                  : phone
                    ? tr('dock.dimensionsShort', 'Dim')
                    : tr('dock.dimensions', 'Dimensions')}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : (
        // The visual rack names the dimension it shows, as the Instrument step's rack does: "Visual EW:II".
        <span className="orb-studio__dock-title">
          {`${tr('dock.visual', 'Visuals')} ${dimensionTag(view.stage.body, view.stage.dimension[view.stage.body])}`}
        </span>
      )}
      {step === 'instrument' && view.dockTab === 'dimensions' && <DimensionsViewSwitch session={session} compact={phone} />}
      {step === 'instrument' && view.dockTab === 'modules' && <WorldKindLine session={session} />}
      {/* By the rack: the presets of the body on stage (its dimensions, racks, axes and visuals). */}
      {step === 'instrument' && view.dockTab === 'modules' && (
        <PresetDropUp session={session} target={{ kind: 'body', body: view.stage.body }} onManage={onPreset} onVoicesFit={onPresetVoicesFit} tooltip={bodyPresetsLabel(view.stage.body)}>
          <Button
            variant="ghost"
            size="icon"
            className="orb-studio__icon-button"
            aria-label={bodyPresetsLabel(view.stage.body)}
          >
            <SavePen aria-hidden />
          </Button>
        </PresetDropUp>
      )}
    </div>
  );
}

/** The dock body for a step: the Instrument step's module chain or its dimensions' wiring, or the Visual step's visual rack. */
function DockBody({ step, tab, drawerRoom, session, onPreset, onPresetVoicesFit, presetVoicesFit, ready, audioLocked }: { step: StudioStepId; tab: string; drawerRoom: number; session: Session; onPreset: (target: PresetTarget) => void; onPresetVoicesFit: (fit: PresetVoicesFit) => void; presetVoicesFit: PresetVoicesFit | null; ready: boolean; audioLocked: boolean }) {
  // Until the Orbiter's own rack is read the document holds a stand-in: it is never drawn.
  const instrument = step === 'instrument' && ready;
  const visual = step === 'visual' && ready;
  return (
    <div className="orb-studio__dock-body" data-step={step} data-tab={step === 'instrument' ? tab : undefined}>
      {instrument && tab === 'modules' && <ModulesDock drawerRoom={drawerRoom} session={session} onPreset={onPreset} onPresetVoicesFit={onPresetVoicesFit} presetVoicesFit={presetVoicesFit} audioLocked={audioLocked} />}
      {instrument && tab === 'dimensions' && <DimensionsDock session={session} />}
      {visual && <VisualDock drawerRoom={drawerRoom} session={session} />}
    </div>
  );
}

export interface StudioShellProps {
  /** The stage: the live Orbiter's play UI. Stays mounted on every step. */
  children: ReactNode;
}

export function StudioShell({ children }: StudioShellProps) {
  const { session, record } = useLoadedOrbiter();
  const orchidea = useStudioAssistant({ session, orbiterId: record.status === 'ready' ? record.saver.orbiterId : null });
  const [orchideaOpen, setOrchideaOpen] = useState(false);
  const openOrchidea = useCallback(() => setOrchideaOpen(true), []);
  const orchideaAllowed = useOrchideaAllowed(orchidea);
  // A request from the page (the Release checklist's "Fix with Orchidea"): in the input box, unsent.
  const askOrchidea = useCallback((prompt: string) => {
    orchidea.chat.setDraft(prompt);
    setOrchideaOpen(true);
  }, [orchidea]);
  useStudioHandoff(orchidea, record.status === 'ready' ? record.saver.orbiterId : null, openOrchidea);
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const isMobile = useIsMobileNav();
  // One size source: the play UI's size classes, each part measured on the box it spans. The dock is as
  // wide as the stage, so it reads the stage's measure, the one the play UI reads; the header spans the
  // whole Studio, so it reads the Studio's (the Orchidea panel narrows the stage, never the header).
  const [stageBox, setStageBox] = useState<HTMLDivElement | null>(null);
  const stageSize = useMeasuredStageSize(stageBox);
  const [studioBox, setStudioBox] = useState<HTMLDivElement | null>(null);
  const studioSize = useMeasuredStageSize(studioBox);
  const stageSlots = useStudioStageSlots(session);
  const [presetTarget, setPresetTarget] = useState<PresetTarget | null>(null);
  // The Voices the last module preset's load lowered to fit, for the dock to say (a new object each time).
  const [presetVoicesFit, setPresetVoicesFit] = useState<PresetVoicesFit | null>(null);
  useLanguage();
  useUndoShortcuts(session);
  // `?perf=`: scenarios open the dock, pick a step and size it through the session.
  useEffect(() => (PERF_BUILD ? perfExpose('studio.session', session) : undefined), [session]);

  const headerSlot = useRef<HTMLElement | null>(null);
  const dockSlot = useRef<HTMLElement | null>(null);
  // The dock wears the Studio's chrome theme and joins the app's control tooltips (the More menu's
  // switch): its buttons show their hint on hover, as the play UI's do.
  const dockChrome = useMemo(() => {
    const theme = studioChromeRefInto(dockSlot);
    return (el: HTMLElement | null) => {
      const stopTheme = theme(el);
      if (!el) return stopTheme;
      const stopTips = registerControlTooltips(el);
      return () => {
        stopTips();
        if (typeof stopTheme === 'function') stopTheme();
      };
    };
  }, []);

  const stage = stepHasStage(view.step);

  // The preset each module opens with, read ahead (adding a module never waits for it), and again
  // on coming back to the Studio: a library published meanwhile is then the one in use.
  useEffect(() => {
    const read = () => { if (!document.hidden) void loadModuleDefaults(); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);

  // Orchidea's panel takes its room on the right: the stage and the dock give it back as a margin
  // (`--orb-studio-side-reserve`, written straight to the root so a drag re-renders nothing here) and
  // the Orbiter centres in what is left, re-fitted once a frame at most. On a phone it lies over the
  // stage, which has no width to spare.
  const studioRoot = useRef<HTMLDivElement | null>(null);
  const setStudioRoot = useCallback((el: HTMLDivElement | null) => {
    studioRoot.current = el;
    setStudioBox(el);
  }, []);
  const viewport = useEngineViewport();
  const insetFrame = useRef(0);
  const reserveSide = useCallback((px: number) => {
    studioRoot.current?.style.setProperty('--orb-studio-side-reserve', `${px}px`);
    cancelAnimationFrame(insetFrame.current);
    insetFrame.current = requestAnimationFrame(() => viewport.setInset(px));
  }, [viewport]);
  useEffect(() => () => {
    cancelAnimationFrame(insetFrame.current);
    viewport.setInset(0);
  }, [viewport]);

  const findHeader = useCallback(() => headerSlot.current, []);
  const findBottom = useCallback(() => dockSlot.current, []);
  useHeightReserve(HEADER_RESERVE_VAR, findHeader, true);
  // The dock stays on screen while folded, as its handle alone, so it opens and closes from its own
  // handle as well as from the header toggle.
  const dockShown = stage;
  useHeightReserve(BOTTOM_RESERVE_VAR, findBottom, dockShown);

  const hintsEnabled = useTooltipsEnabled();

  // A release is the platform's from here: the Studio is read only while it is on its way, and once
  // it lands the Orbiter's own page takes over (it shows what the release is still waiting for).
  const handoverUrl = view.release === 'released' && record.status === 'ready'
    ? releaseHandoverUrl(record.saver.orbiterId)
    : null;
  useEffect(() => {
    if (handoverUrl) window.location.assign(handoverUrl);
  }, [handoverUrl]);
  const releaseLocked = view.release === 'releasing' || handoverUrl !== null;
  // A note head compiling (the first time a chain is used): the cursor says the Studio is working.
  const headsBuilding = useHeadsBuilding();

  // Autosave waits a moment after an edit. The page going out of sight saves at once (a phone may
  // close a hidden tab without another word), and leaving it with an edit unsaved (waiting, being
  // saved, or a save that failed) asks first, as a browser does for any unsaved form.
  const canSave = record.status === 'ready';
  useEffect(() => {
    if (!canSave) return;
    const flush = () => {
      if (document.visibilityState === 'hidden' && session.hasUnsavedChanges()) void session.save({ manual: false });
    };
    const guard = (e: BeforeUnloadEvent) => {
      if (!session.hasUnsavedChanges()) return;
      void session.save({ manual: false });
      e.preventDefault();
      e.returnValue = '';
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('beforeunload', guard);
    // A new build's reload would meet the guard above as a dialog: it waits for the save instead.
    const unregisterProbe = registerActivityProbe(() => session.hasUnsavedChanges());
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('beforeunload', guard);
      unregisterProbe();
    };
  }, [canSave, session]);

  if (record.status === 'forbidden') return <EditForbidden signIn={record.signIn} />;

  const header = (
    <PerfProfiler id="studio.header">
      <StudioShellHeader
        session={session}
        canSave={canSave}
        // Loading (its read would overwrite a pick) or failed (a pick would neither play nor save).
        previewLocked={record.status === 'loading' || record.status === 'error'}
        isMobile={isMobile}
        // On a phone the header drops the Orbiter name, and Presets and Save go into More, so the
        // three steps always stay tappable.
        phone={studioSize.w === 'narrow'}
        headerRef={headerSlot}
        onPreset={setPresetTarget}
        onPresetVoicesFit={setPresetVoicesFit}
        assistantButton={<StudioAssistantButton wiring={orchidea} open={orchideaOpen} onToggle={() => setOrchideaOpen((v) => !v)} />}
      />
    </PerfProfiler>
  );

  return (
    <StageSizeProvider value={stageSize}>
    <TooltipConfigProvider enabled={hintsEnabled}>
      <TooltipProvider>
        <div
          className="orb-studio"
          data-step={view.step}
          data-mobile={isMobile ? '' : undefined}
          data-releasing={releaseLocked ? '' : undefined}
          aria-busy={releaseLocked || undefined}
          inert={releaseLocked || undefined}
          data-heads-building={headsBuilding ? '' : undefined}
          ref={setStudioRoot}
        >
        {header}
        <PresetLibraryDialog
          open={presetTarget !== null}
          onOpenChange={(open) => !open && setPresetTarget(null)}
          session={session}
          target={presetTarget}
          onVoicesFit={setPresetVoicesFit}
        />
        {/* On a phone: a calm note that the Studio works best on a computer, until hidden. Shown once
            there is an Orbiter to edit (a saved one loaded, or a new one), never over a release leaving. */}
        <PhoneStudioNote editable={rackKnown(record.status) && record.status !== 'error' && !releaseLocked} />
        {/* The rack's mappings reach the voice with the Studio open, whatever the dock shows. */}
        <RackVoiceSync session={session} rackKnown={rackKnown(record.status)} orbiterId={record.status === 'ready' ? record.saver.orbiterId : record.status === 'none' ? null : undefined} />
        <DimensionFocusSync session={session} />
        {/* The stage shows the look of the body and dimension picked, and every look edit live. */}
        <LookSync session={session} rackKnown={rackKnown(record.status)} />
        {/* Over every step: a new Orbiter opens on Instrument, and nothing saves past the plan's limit. */}
        {view.saveError === 'orbiterLimitReached' && (
          <Alert variant="destructive" className="orb-studio__save-alert dark">
            <AlertDescription>{limitReachedText()}</AlertDescription>
          </Alert>
        )}
        <div className="orb-studio__body">
          {/* The stage stays mounted on every step so switching back is instant. When a full-page step
              covers it, it is hidden as a whole (every play-UI layer, whatever its z-index) and made
              inert, so nothing under the page can be seen, focused or clicked. Visibility, not
              display, so its layout — and the canvas fit — do not change. */}
          <div ref={setStageBox} className="orb-studio__stage" data-covered={stage ? undefined : ''} inert={!stage || undefined}>
            <StageSlotsContext.Provider value={stageSlots}>
              <PerfProfiler id="studio.stage">
                {/* The play UI's top bar picks the Orbiter's audio too, the same pick as the module's. */}
                <StudioAudioProvider session={session} locked={record.status === 'error'}>{children}</StudioAudioProvider>
              </PerfProfiler>
            </StageSlotsContext.Provider>
          </div>
          {!stage && (
            <section ref={studioChromeRef} className="orb-studio__page dark" aria-label={stepLabel(view.step)}>
              <div className="orb-studio__page-inner">
                <ReleasePage session={session} record={record} onAskOrchidea={orchideaAllowed ? askOrchidea : undefined} />
              </div>
            </section>
          )}
        </div>
        {/* The user sizes the dock, on a phone too, up to the library's maximum share of the screen. */}
        {dockShown && (
          <BottomDock
            ref={dockChrome}
            className="orb-studio__dock dark"
            aria-label={stepLabel(view.step)}
            surface="frosted"
            open={view.dockOpen}
            // The handle opens and closes it too: a tap, or a drag well past the smallest size.
            onOpenChange={session.setDockOpen}
            // Folded, only the handle stays at the bottom.
            barWhenClosed={false}
            size={view.dockSize}
            onSizeChange={session.setDockSize}
            // One module height for the whole chain, 240–400 px, resting on Compact / Medium / Full.
            minSize={DOCK_MIN_SIZE}
            maxSize={DOCK_MAX_SIZE}
            stops={DOCK_STOPS}
            resizeLabel={tr('resizeDock', 'Resize the studio panel')}
            bar={<DockBar session={session} step={view.step} onPreset={setPresetTarget} onPresetVoicesFit={setPresetVoicesFit} />}
          >
            {/* Folded, the body is not mounted: nothing in the rack keeps drawing while hidden. */}
            {view.dockOpen && (
            <PerfProfiler id="studio.dock">
            <DockBody
              step={view.step}
              tab={view.dockTab}
              session={session}
              drawerRoom={view.dockSize - CHAIN_INSET}
              onPreset={setPresetTarget}
              onPresetVoicesFit={setPresetVoicesFit}
              presetVoicesFit={presetVoicesFit}
              ready={rackKnown(record.status)}
              // An Orbiter that failed to load: a pick would neither play nor save. The demo picks freely.
              audioLocked={record.status === 'error'}
            />
            </PerfProfiler>
            )}
          </BottomDock>
        )}
        {/* The quickstart's guided tutorial, when the address asks for it (`runTutorial`, or `tutorial` to preview). */}
        <FirstOrbiterTutorial session={session} ready={rackKnown(record.status)} />
        {/* Beside the stage and the dock, and over a full-page step, so a question waiting for an OK is always reachable. */}
        {orchideaOpen && (
          <StudioAssistantPanel wiring={orchidea} onClose={() => setOrchideaOpen(false)} onReserve={isMobile ? undefined : reserveSide} sheet={isMobile} />
        )}
        </div>
      </TooltipProvider>
    </TooltipConfigProvider>
    </StageSizeProvider>
  );
}
