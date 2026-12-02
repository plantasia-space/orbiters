/**
 * @file src/ui/react/regions/CrossMonitor.tsx
 * @description Play's monitor for a dimension. Two parts, each where the hand looks for it:
 *
 * - Next to each knob's name, the axis's one value ("Rate 1/16"), in every view (`MonitorValue`).
 * - In the Engine Monitor view, a grid over the knobs (`MonitorGrid`): the Panels that are on in the
 *   Studio's Visual step, in their order, row by row in three columns and up to two rows, each as it
 *   says, its screen or a range line per mapped parameter. Where three would be cramped, one column
 *   at a time, larger, swiped between. What stands where and how large is `monitorLayout.ts`'s, with every number it is
 *   tuned by; this file measures the room and draws the plan.
 *   A toggle's flip writes what changed over the grid's foot ("LFO on · Envelope off").
 *   The generator at the head of the chain (the Ephemeris's Orbit, the Arpeggiator's staff, a Drum
 *   Sequencer's editor), set to Screen, shows its own picture in its place: a tap on it writes as its
 *   lanes do.
 *
 * What it reads is the voice's own (`modules.getAxes`, `modules.getChains`, the axes and toggles in the
 * parameter manager), so it shows the same whether a hand, the LFO, MIDI or a room peer moves them.
 */
import { PERF_BUILD, perfCount } from '../../../perf/perf';
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { screenTakesInput } from '../../../audio/modules/screenControls';
import { Button, Carousel, CarouselContent, CarouselDots, CarouselItem } from 'plantasia.space-design/react';
import { ModuleArmButton, ModuleHeaderButton, ModulePowerButton, ModuleRangeLine, ModuleScreen, type ModuleScreenProps } from 'plantasia.space-design/react/module-components';
import { slotArm, useArm, type ArmControl } from './useRec';
import { useToPianoRoll, type PianoRollAction } from './toPianoRoll';
import { AXIS_KEYS, MAX_TOGGLE_LINES, STAR_MIXER, type AxisKey } from '../../../rack';
import { isChannel } from '../../../rack/constants';
import { NO_VOICE_AXES, type VoiceAxes } from '../../../audio/modules/axisNames';
import { drivenControls, type DrivenControls } from '../../../audio/modules/drivenControls';
import { isToggleOn, toggleParam } from '../../../audio/modules/toggleDriver';
import { useEngineModules, useEngineParams, useEngineTransport, useEngineVoiceId } from '../engine/EngineContext';
import type { ParamValues } from '../../../rack/types';
import { playNote } from '../../../input/notes/notePlayer';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import type { EngineModuleSlot } from '../engine/engineTypes';
import type { NamedSlot } from '../../../audio/modules/mappingTargets';
import { usePictureFrameMs } from '../engine/useSpectrum';
import { getT } from '../../../i18n/index';
import { moduleScreenProps } from '../../../audio/modules/panel';
import { bodyOfDimension } from '../../../audio/mainBus';
import { crossMonitor, hasCrossMappings, toggleWords, type CrossMonitor, type MonitorModule, type MonitorScreen as MonitorScreenItem } from './crossMonitorModel';
import { MONITOR_LIMITS, layoutMonitor, monitorShape, type MonitorLayout, type MonitorPlace, type MonitorRoom } from './monitorLayout';
import { KIT_AUDITION_SECONDS, isDrumsPlayerDefinition, type ModuleDefinition } from '../../../audio/modules/schema';
import { DrumsScreen } from './DrumsSurface';
import { screenOptions, useNoteChains, useScreenFeeds } from './screenFeeds';
import { useSlotPatternsWrite } from './PatternLaunches';
import { isStepPatterns, type StepPatterns } from '../../../rack/stepPatterns';
import { rememberPatterns } from './stepPatternsEditor';
import { stepsUiKey } from './stepsUi';
import type { NoteStep } from '../../../audio/notes/keyNames';
import { useVoiceDimension } from './voiceDimension';
import { surfaceGenerator } from './instrumentSurface';
import { GeneratorScreen } from './StepsSurface';
import { useMixerWrite, useSlotPower, useSlotPreset, useSlotWrite, type Generator } from './generatorSlot';
import { PresetMenu } from '../studio/rack/PresetDropUp';
import { officialPresets } from '../../../presets/presetLibrary';
import { usePortalContainer } from '../PortalContainerProvider';
import { SavePen } from 'lucide-react';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { useInfoPanelStore } from './InfoPanelStoreContext';
import { sampleAssetOf, useAssetView } from '../studio/sound/SamplerInstrument';
import { slotIsSilent } from '../../../audio/modules/power';

const tr = (key: string, defaultValue: string) => getT()(`monitor.${key}`, { defaultValue }) as string;

/** An axis's knob and what sits under it: a pointer held there is a hand on the axes. */
const AXIS_COLUMN = '.orbiters-react-ui__axis-column';
/** A toggle's words stay this long under its row. */
const FLASH_MS = 3500;

type Listener = { onParameterChanged: (name: string, value: number, changed?: string | null, meta?: { reason?: string }) => void };

/**
 * A notice that is not a move: the current value replayed to a new subscriber, or the one a
 * dimension switch shows. It updates what is shown, never opens the monitor or flashes a toggle.
 */
const isReplay = (meta?: { reason?: string }) => meta?.reason === 'subscribe' || meta?.reason === 'active-dimension-change';

const NO_CHAIN: readonly EngineModuleSlot[] = Object.freeze([]);

/** What every screen of the monitor reads alike. */
type MonitorFeeds = { dimensionId: string | undefined; playing: boolean; notes: ReturnType<typeof useNoteChains> };

/**
 * The active dimension's axes and its chain's modules by name: what the knobs' row reads. It changes
 * when a module comes, goes or is mapped, never as the axes move its values. `driven`: which knobs and
 * toggles drive something, for play to show (null while the voice holds none of the dimension's axes).
 */
export function useVoiceNames(): { dimensionId: string | null; axes: VoiceAxes; driven: DrivenControls | null; chain: readonly NamedSlot[] } {
  const modules = useEngineModules();
  const dimensionId = useVoiceDimension();
  const named = useRef<{ key: string; chain: readonly NamedSlot[] }>({ key: '', chain: NO_CHAIN });
  const readNames = useCallback(() => {
    const slots = (dimensionId && modules.getChains()[dimensionId]) || NO_CHAIN;
    const key = slots.map((slot) => `${slot.slotId}:${slot.moduleId}`).join('|');
    if (key !== named.current.key) named.current = { key, chain: slots.map(({ slotId, moduleId }) => ({ slotId, moduleId })) };
    return named.current.chain;
  }, [modules, dimensionId]);
  const all = useSyncExternalStore(modules.subscribe, modules.getAxes);
  const chain = useSyncExternalStore(modules.subscribe, readNames);
  const axes = (dimensionId && all[dimensionId]) || NO_VOICE_AXES;
  return { dimensionId, axes, driven: drivenControls(axes), chain };
}

interface MonitorFrame {
  axes: VoiceAxes;
  chain: readonly EngineModuleSlot[];
  degrees: Record<AxisKey, number>;
  /** The toggle that flipped last, and when. */
  flash: AxisKey | null;
  /** Which line of toggles it is on. */
  flashLine: number;
  flashAt: number;
}

/**
 * The dimension's axes and chain as the voice runs them, where the axes are and which toggle flipped
 * last: all of it taken in one update, so the monitor draws once however many
 * of them moved. Every frame while a hand holds an axis's knob; at the screens' frame rate while
 * anything else moves them (an LFO, MIDI, a snapshot's glide). The axes are listened
 * to only while they drive something. Re-renders when a toggle's words fade.
 */
function useMonitorFrame(dimensionId: string | null): MonitorFrame {
  const modules = useEngineModules();
  const params = useEngineParams();
  const frameMs = useRef(0);
  frameMs.current = usePictureFrameMs();
  const voice = () => ({
    axes: (dimensionId && modules.getAxes()[dimensionId]) || NO_VOICE_AXES,
    chain: (dimensionId && modules.getChains()[dimensionId]) || NO_CHAIN,
  });
  const read = (): Record<AxisKey, number> => ({
    x: Number(params.get('x', dimensionId) ?? 0),
    y: Number(params.get('y', dimensionId) ?? 0),
    z: Number(params.get('z', dimensionId) ?? 0),
  });
  const fresh = (): MonitorFrame => ({ ...voice(), degrees: read(), flash: null, flashLine: 0, flashAt: 0 });
  const [frame, setFrame] = useState<MonitorFrame>(fresh);
  const driven = hasCrossMappings(frame.axes);
  useEffect(() => {
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | 0 = 0;
    let lastAt = 0;
    let pending: Partial<MonitorFrame> | null = null;
    let voiceMoved = false;
    // The pointers holding an axis's knob.
    const held = new Set<number>();
    const hand = () => held.size > 0;
    const flush = () => {
      raf = 0;
      timer = 0;
      lastAt = performance.now();
      const next = pending;
      const now = voiceMoved ? voice() : null;
      pending = null;
      voiceMoved = false;
      setFrame((prev) => {
        let out = prev;
        if (now && (now.axes !== prev.axes || now.chain !== prev.chain)) out = { ...out, ...now };
        if (next) out = { ...out, ...next, degrees: { ...prev.degrees, ...next.degrees } };
        return out;
      });
    };
    const schedule = () => {
      if (raf || timer) return;
      if (hand()) raf = requestAnimationFrame(flush);
      else timer = setTimeout(flush, Math.max(0, lastAt + frameMs.current - performance.now()));
    };
    const queue = (next: Partial<MonitorFrame>) => {
      pending = { ...pending, ...next, degrees: { ...pending?.degrees, ...next.degrees } as Record<AxisKey, number> };
      schedule();
    };
    const offVoice = modules.subscribe(() => {
      voiceMoved = true;
      schedule();
    });
    const down = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(AXIS_COLUMN)) held.add(event.pointerId);
    };
    const up = (event: PointerEvent) => held.delete(event.pointerId);
    // A release the page never hears (outside an embed's frame, a lost window) lets go of them all.
    const lost = () => held.clear();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('lostpointercapture', up, true);
    window.addEventListener('blur', lost);
    const moved: Record<string, Listener> = {};
    const flipped: Record<string, Listener> = {};
    if (driven) {
      for (const axis of AXIS_KEYS) {
        moved[axis] = {
          onParameterChanged: (_name, value, changed) => {
            if (changed != null && changed !== dimensionId) return;
            queue({ degrees: { [axis]: Number(value) } as Record<AxisKey, number> });
          },
        };
        params.subscribe(moved[axis], axis, 100, dimensionId);
      }
      // Every line of toggles: a flip on any of them says what it changed, over the grid.
      const was: Record<string, boolean> = {};
      for (let line = 0; line < MAX_TOGGLE_LINES; line++) {
        for (const axis of AXIS_KEYS) {
          const name = toggleParam(axis, line);
          was[name] = isToggleOn(params.get(name, dimensionId));
          flipped[name] = {
            onParameterChanged: (_name, value, changed, meta) => {
              if (changed != null && changed !== dimensionId) return;
              const on = isToggleOn(value);
              if (on === was[name]) return;
              was[name] = on;
              if (!isReplay(meta)) queue({ flash: axis, flashLine: line, flashAt: performance.now() });
            },
          };
          params.subscribe(flipped[name], name, 100, dimensionId);
        }
      }
    }
    // A new dimension starts clean: nothing played or flipped there yet, nothing queued from the last.
    setFrame(fresh());
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
      offVoice();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('lostpointercapture', up, true);
      window.removeEventListener('blur', lost);
      for (const [name, listener] of Object.entries(moved)) params.unsubscribe(listener, name);
      for (const [name, listener] of Object.entries(flipped)) params.unsubscribe(listener, name);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modules, params, dimensionId, driven]);
  // Re-render once when a toggle's words should fade.
  const [, tick] = useState(0);
  useRerenderAt(frame.flashAt ? frame.flashAt + FLASH_MS : 0, tick);
  return frame;
}

/** Re-render once at `at` (a `performance.now()` time), if it is still ahead. */
function useRerenderAt(at: number, tick: (update: (n: number) => number) => void) {
  useEffect(() => {
    const wait = at - performance.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => tick((n) => n + 1), wait + 20);
    return () => clearTimeout(timer);
  }, [at, tick]);
}

/**
 * A module's screen over the scene, moving with the voice as in the Studio. The spectrum, readings
 * and track are probes of the edit runtime (the Studio's stage); in play the voice runs composed and
 * they read nothing, while a MIDI effect's notes come from the head in both. Rebuilt when its slot changes (the voice hands the same slot copy
 * back until its values or bypass do) or a feed moves: the axes moving redraw only the screens whose
 * module moved.
 */
const MonitorScreen = memo(function MonitorScreen({ slot, definition, title, dimensionId, playing, notesBefore, compact, plotHeight, textless, pair }: {
  slot: EngineModuleSlot;
  /** A screen of its definition's (a Drum Sequencer's editor is drawn by the fit, `FittedScreen`). */
  definition: ModuleDefinition;
  /** Its name, the row over it says. */
  title: string;
  dimensionId: string | undefined;
  playing: boolean;
  notesBefore: readonly NoteStep[] | null | undefined;
  compact: boolean;
  /** Its plot's height, px. */
  plotHeight: number;
  /** The plot alone, without its label and readouts. */
  textless: boolean;
  /** Wide enough for the module's second picture beside the first. */
  pair: boolean;
}) {
  const feeds = useScreenFeeds(definition, dimensionId, slot, playing, notesBefore);
  const bypassed = slotIsSilent(slot);
  // The screen's own controls write as a surface does: what plays now in play, the rack under the
  // Studio's stage. The Main mix is no slot: it writes the Star's mixer, as its drawer panel does.
  const target = useMemo(() => (dimensionId ? { dimensionId, slot } : null), [dimensionId, slot]);
  const writeSlot = useSlotWrite(target);
  const writeMixer = useMixerWrite();
  const write = slot.slotId === STAR_MIXER ? writeMixer : writeSlot;
  // A kit's pad tapped on its screen sounds in this dimension, briefly, as in the drawer.
  const voiceId = useEngineVoiceId();
  const onAudition = useCallback((key: number, velocity: number) => {
    if (dimensionId) playNote({ voice: voiceId, dimension: dimensionId, pitch: key, velocity, duration: KIT_AUDITION_SECONDS, audition: true });
  }, [voiceId, dimensionId]);
  // A step sequencer's patterns stored from its screen (Ctrl or ⌘ on a pattern) with no editor mounted to do it.
  const writePatterns = useSlotPatternsWrite();
  // A Channel is named for its body and draws one send per Moon dimension that is on, as in the
  // drawer; only a Channel listens for them.
  const modules = useEngineModules();
  const channel = isChannel(slot);
  const moons = useSyncExternalStore(channel ? modules.subscribe : noSubscribe, channel ? modules.getMoonDimensions : noMoons);
  const body = dimensionId ? bodyOfDimension(dimensionId) : undefined;
  // The page a screen picks (Axis Notes' voice, by a tap on its column), kept by this monitor.
  const [pages, setPages] = useState<Readonly<Record<string, number>>>({});
  const onPageChange = useCallback((groupId: string, index: number) => setPages((was) => (was[groupId] === index ? was : { ...was, [groupId]: index })), []);
  // A Sampler's screen draws its instrument once it is in on this device, as in the drawer.
  const assetView = useAssetView(dimensionId, slot.slotId, !!sampleAssetOf(definition, undefined));
  const built = useMemo(() => {
    if (PERF_BUILD) perfCount('monitor.screen.build');
    const base = screenOptions(definition, feeds, bypassed, playing);
    const patterns = base.context?.patterns;
    const options = {
      ...base,
      ...(channel ? { context: { ...base.context, ...(body ? { body } : {}), moonDimensions: moons } } : {}),
      ...(patterns && dimensionId ? {
        context: {
          ...base.context,
          patterns: {
            ...patterns,
            // One Undo step, as the editor's own store keeps.
            onStore: (set: StepPatterns) => {
              rememberPatterns(stepsUiKey(voiceId, dimensionId, slot.slotId), isStepPatterns(slot.pattern) ? slot.pattern : null, (slot.params ?? {}) as ParamValues);
              writePatterns(dimensionId, slot.slotId, set, {});
            },
          },
        },
      } : {}),
      onParamChange: (key: string, value: number | string) => write({ [key]: value }, false),
      onParamCommit: (key: string, value: number | string) => write({ [key]: value }, true),
      onParamsCommit: (changes: Readonly<Record<string, number | string>>) => write({ ...changes }, true),
      onAudition,
      pages,
      onPageChange,
      ...(assetView ? { asset: assetView } : {}),
    };
    const { side, sideRatio, plotHeight: _height, ...main } = moduleScreenProps(definition, slot.params ?? {}, options) ?? {};
    return { main: { ...main, label: main.label ?? definition.manifest.type } as ModuleScreenProps, side: side as ModuleScreenProps | undefined, ratio: sideRatio ?? 0.36 };
  }, [definition, slot.params, slot.slotId, slot.pattern, dimensionId, voiceId, feeds, bypassed, playing, write, onAudition, writePatterns, channel, moons, body, pages, onPageChange, assetView]);
  // Only a screen with its own controls takes input, and only on them: the rest stays the Orbiter's.
  // The Main mix writes no dimension's slot: it needs none.
  const controlled = (!!target || slot.slotId === STAR_MIXER) && screenTakesInput(built.main);
  // A generator's picture shows alone: what it plays is the picture.
  // `data-controls`: its taps take the touch too (the lib marks live only a tap that plays).
  const shared = { size: compact ? 's' : 'm', plotHeight, bare: true, readOnly: !controlled, textless: textless || definition.kind === 'generator', 'data-controls': controlled ? '' : undefined } as const;
  // Its name is the row over it (`MonitorTitle`): a header that would only say it again doesn't; one
  // that says what it does now ("Semitones", "Orbit · 3") still does.
  const main = { ...built.main, ...(built.main.label === title ? { label: '' } : {}), 'aria-label': title };
  if (!pair || !built.side) return <ModuleScreen {...main} {...shared} />;
  return (
    <>
      <ModuleScreen {...main} {...shared} />
      {/* The side picture takes the touch only if it has controls of its own. */}
      <ModuleScreen {...built.side} {...shared} data-controls={controlled && screenTakesInput(built.side) ? '' : undefined} data-side style={{ flex: 'none', width: `${built.ratio * 100}%` }} />
    </>
  );
});

const NO_MOONS: readonly string[] = Object.freeze([]);
const noSubscribe = () => () => {};
const noMoons = () => NO_MOONS;

/** The modules whose screen carries its power on its name row (every input surface's module). */
const POWERED_SCREENS = new Set(['ps.stepSequencer', 'ps.drumSequencer', 'ps.arpeggiator', 'ps.axisNotes', 'ps.latentGenerator', 'ps.sampler']);

/**
 * The row over a picture that says which module it is, as its panel names it (the Channel: "World
 * channel"); with `power`, the module's power in its left corner (the library's ModulePowerButton).
 */
function MonitorTitle({ name, power, action, arm, preset }: { name: string; power?: { on: boolean; toggle: () => void }; action?: PianoRollAction | null; arm?: ArmControl | null; preset?: ReactNode }) {
  // The name stays centred: it keeps clear of the wider corner, the left's buttons or the right's preset.
  const corner = Math.max(power ? 1 + (action ? 1 : 0) + (arm ? 1 : 0) : 0, preset ? 1 : 0);
  return (
    <div className="orbiters-react-ui__monitor-screen-title" data-power={corner ? (['one', 'two', 'three'] as const)[corner - 1] : undefined} style={{ height: MONITOR_LIMITS.titleHeight, lineHeight: `${MONITOR_LIMITS.titleHeight}px` }}>
      <span className="orbiters-react-ui__monitor-screen-name">{name}</span>
      {power && (
        <span data-ui-interactive className="orbiters-react-ui__monitor-screen-power">
          <ModulePowerButton small on={power.on} onToggle={power.toggle} label={name} hint={power.on ? `Off: ${name} rests` : `On: ${name} plays`} />
          {/* A generator's To piano roll right after its power, as in its panel's header. */}
          {action && <ModuleHeaderButton small {...action} />}
          {/* Its Arm next, as in its panel's header. */}
          {arm && <ModuleArmButton small {...arm} />}
        </span>
      )}
      {preset && <span data-ui-interactive className="orbiters-react-ui__monitor-screen-preset">{preset}</span>}
    </div>
  );
}

/**
 * A module's presets on its screen's name row, in the right corner: the menu the Studio's preset button
 * opens, its own presets only (never a body's or the Orbiter's), loaded for the session as the screen's
 * other controls write. A Channel has none, as in the Studio.
 */
function ScreenPresets({ dimensionId, slot, name }: { dimensionId: string; slot: EngineModuleSlot; name: string }) {
  const pick = useSlotPreset(dimensionId, slot);
  const container = usePortalContainer();
  const query = useMemo(() => ({ kind: 'module' as const, moduleId: slot.moduleId }), [slot.moduleId]);
  const label = getT()('monitor.screenPresets', { defaultValue: '{{name}} presets', name }) as string;
  return (
    <PresetMenu query={query} onPick={pick} surfaceClassName="dark" container={container} quiet side="bottom" align="end">
      <Button variant="ghost" size="icon" aria-label={label} data-hint={label} className="orbiters-react-ui__monitor-preset-button">
        <SavePen aria-hidden />
      </Button>
    </PresetMenu>
  );
}

/**
 * Whether a published library lists presets for this module: a screen offers its menu only then (a
 * one-knob module, the Audio player have none). The index is read once and kept, so every screen asking
 * costs one read. Unread (offline, the library down): no button, as for none.
 */
function useHasPresets(moduleId: string, offered: boolean): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!offered) return undefined;
    let live = true;
    void officialPresets({ kind: 'module', moduleId }).then((groups) => { if (live) setHas(groups.length > 0); }, () => {});
    return () => { live = false; };
  }, [moduleId, offered]);
  return offered && has;
}

/** A module's presets on its screen, when it has any: never a Channel's (the rack's, as in the Studio). */
function useScreenPresets(dimensionId: string | undefined, slot: EngineModuleSlot, name: string): ReactNode {
  const offered = !!dimensionId && !isChannel(slot);
  const has = useHasPresets(slot.moduleId, offered);
  return has && dimensionId ? <ScreenPresets dimensionId={dimensionId} slot={slot} name={name} /> : undefined;
}

/** A screen's power on its name row, for the modules that carry it there. */
function useScreenPower(dimensionId: string | undefined, slot: EngineModuleSlot) {
  const power = useSlotPower(dimensionId, slot);
  return POWERED_SCREENS.has(slot.moduleId) && dimensionId ? power : undefined;
}

/**
 * A module's screen in a box `width` × `height` px, under its name: its plot gives way to its words
 * above and below (measured as drawn); with too little room for both, the plot alone, still named.
 */
function FittedScreen({ item, name, feeds, width, height, compact, pair }: { item: MonitorScreenItem; name: string; feeds: MonitorFeeds; width: number; height: number; compact: boolean; pair: boolean }) {
  const inner = useRef<HTMLDivElement | null>(null);
  // Its label and readouts, px: what the screen takes beside its plot.
  const [words, setWords] = useState(40);
  const room = height - MONITOR_LIMITS.titleHeight;
  const textless = room - words < MONITOR_LIMITS.plotWithWords;
  const plot = textless ? room : room - words;
  // Measured again whenever the screen's height moves (a state word or a readout coming and going):
  // the plot is set, so only its words change it.
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || textless) return undefined;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().height - plot);
      if (next > 0) setWords((was) => (Math.abs(next - was) > 1 ? next : was));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [plot, textless, item.definition]);
  const power = useScreenPower(feeds.dimensionId, item.slot);
  const presets = useScreenPresets(feeds.dimensionId, item.slot, name);
  const toPianoRoll = useToPianoRoll(feeds.dimensionId, item.slot);
  const arm = useArm(slotArm(feeds.dimensionId, item.slot));
  // A Drum Sequencer's screen fills the box it is given: the room under its name.
  if (isDrumsPlayerDefinition(item.definition)) {
    return (
      <div className="orbiters-react-ui__monitor-screen" style={{ width, height }}>
        <MonitorTitle name={name} power={power} action={toPianoRoll} arm={arm} preset={presets} />
        <div style={{ height: room }}><DrumsScreen slot={item.slot} dimensionId={feeds.dimensionId} bare /></div>
      </div>
    );
  }
  return (
    <div className="orbiters-react-ui__monitor-screen" style={{ width, height }}>
      <MonitorTitle name={name} power={power} action={toPianoRoll} arm={arm} preset={presets} />
      <div ref={inner} className="orbiters-react-ui__monitor-screen-fit">
        <MonitorScreen
          slot={item.slot}
          definition={item.definition}
          title={name}
          dimensionId={feeds.dimensionId}
          playing={feeds.playing}
          notesBefore={feeds.notes.before[item.slotId]}
          // Sized by the room under its name, not the cell's.
          compact={compact || room < MONITOR_LIMITS.compactUnder}
          plotHeight={plot}
          textless={textless}
          pair={pair}
        />
      </div>
    </div>
  );
}
/** A range line: redrawn only when what it reads changes. */
const RangeLine = memo(ModuleRangeLine);

/** The generator at the head of the chain whose Panel shows its screen in play, or none. */
function useGeneratorSlot(axes: VoiceAxes, chain: readonly EngineModuleSlot[]): EngineModuleSlot | null {
  return useMemo(() => {
    const slot = surfaceGenerator(chain, (id) => MODULE_CATALOG.get(id)?.manifest);
    const panel = slot ? axes.panels.find((p) => p.slotId === slot.slotId) : undefined;
    return slot && panel?.on && panel.show === 'screen' ? slot : null;
  }, [chain, axes.panels]);
}

/**
 * The generator's own screen in a box `width` × `height` px: it fills the cell as on its module panel
 * (the picture in the middle, the rails at the sides), taking taps as its lanes do.
 */
function GeneratorTile({ generator, name, width, height }: { generator: Generator; name: string; width: number; height: number }) {
  const definition = MODULE_CATALOG.get(generator.slot.moduleId);
  const power = useScreenPower(generator.dimensionId, generator.slot);
  const presets = useScreenPresets(generator.dimensionId, generator.slot, name);
  const toPianoRoll = useToPianoRoll(generator.dimensionId, generator.slot);
  const arm = useArm(slotArm(generator.dimensionId, generator.slot));
  return (
    <div className="orbiters-react-ui__monitor-screen" data-generator="" style={{ width, height }}>
      <MonitorTitle name={name} power={power} action={toPianoRoll} arm={arm} preset={presets} />
      <div className="orbiters-react-ui__monitor-generator">
        {definition && isDrumsPlayerDefinition(definition)
          ? <div className="orbiters-react-ui__monitor-fill"><DrumsScreen slot={generator.slot} dimensionId={generator.dimensionId} editable bare /></div>
          : <GeneratorScreen generator={generator} size={height - MONITOR_LIMITS.titleHeight} width={width} />}
      </div>
    </div>
  );
}

/** What the knobs' row reads of the monitor: null while the axes drive nothing and no Panel is on. */
interface MonitorState {
  monitor: CrossMonitor;
  /** The axes drive something: each knob names its value. */
  driven: boolean;
  /** The toggle that just flipped, and what it changed, in words. */
  flashAxis: AxisKey | null;
  words: string;
  feeds: MonitorFeeds;
  /** The generator at the head of the chain: in its place, its screen is its own picture. */
  generator: Generator | null;
  /** The Engine Monitor view is open: the grid shows. */
  open: boolean;
}

const MonitorContext = createContext<MonitorState | null>(null);

/**
 * Holds the monitor for the knobs' row under it. It follows the voice at most once a frame, and only
 * what reads it redraws (`MonitorValue`, `MonitorGrid`): the knobs passed as `children` do not.
 */
export function MonitorProvider({ children }: { children: ReactNode }) {
  if (PERF_BUILD) perfCount('monitor.render');
  const dimensionId = useVoiceDimension();
  const activity = useMonitorFrame(dimensionId);
  const { axes, chain } = activity;
  const driven = hasCrossMappings(axes);
  const infoStore = useInfoPanelStore();
  useEngineSubscription(infoStore);
  const open = infoStore.getMode() === 'monitor';
  // What the screens read of the voice: whether it plays, and the notes reaching each MIDI effect.
  const transport = useEngineTransport();
  const sounding = useSyncExternalStore(transport.subscribe, transport.isPlaying);
  const notes = useNoteChains(chain);
  const feeds = useMemo<MonitorFeeds>(() => ({ dimensionId: dimensionId ?? undefined, playing: sounding, notes }), [dimensionId, sounding, notes]);
  const muted = tr('muted', 'muted');
  // The Main mix as it runs: its Panel's screen, and its switches as they are.
  const modules = useEngineModules();
  const mixer = useSyncExternalStore(modules.subscribe, modules.getMixer) as unknown as ParamValues;
  const shown = axes.panels.some((panel) => panel.on) || driven;
  const body = dimensionId ? bodyOfDimension(dimensionId) : undefined;
  const monitor = useMemo(() => (shown ? crossMonitor(axes, chain, activity.degrees, muted, mixer, body) : null), [shown, axes, chain, activity.degrees, muted, mixer, body]);
  const generatorSlot = useGeneratorSlot(axes, chain);
  // One object while nothing it names changes: the screen's writer and its picture key on it.
  const generator = useMemo<Generator | null>(() => (dimensionId && generatorSlot ? { dimensionId, slot: generatorSlot } : null), [dimensionId, generatorSlot]);
  const flashAxis = activity.flash && performance.now() - activity.flashAt < FLASH_MS ? activity.flash : null;
  const words = flashAxis ? toggleWords(axes, chain, flashAxis, activity.flashLine) : '';
  const state = useMemo<MonitorState | null>(
    () => (monitor ? { monitor, driven, flashAxis, words, feeds, generator, open } : null),
    [monitor, driven, flashAxis, words, feeds, generator, open],
  );
  return <MonitorContext.Provider value={state}>{children}</MonitorContext.Provider>;
}

/** An axis's one value, next to its name under the knob: nothing while it drives nothing. */
export function MonitorValue({ axis }: { axis: AxisKey }) {
  const state = useContext(MonitorContext);
  const value = state?.driven ? state.monitor.values[axis] : null;
  // While the monitor drives, always a row: the caption keeps its two lines and the column never
  // jumps as a value comes and goes. A stage nothing drives (the Studio) keeps its shorter caption.
  if (!state?.driven) return null;
  const shown = !value || value === '—' ? null : value;
  return <span className="orbiters-react-ui__axis-value" title={shown ?? undefined}>{shown ?? '\u00a0'}</span>;
}

/** What sits between the header and the grid, when it shows: it starts under it. */
const ABOVE = '[data-ui-react-region="header"], [data-ui-react-region="midi-learn-header"]';

/**
 * The room above the knobs' row for the grid. Measured when the stage or one of its regions
 * changes size or comes or goes (a panel opening lifts the knobs without resizing them), never per frame.
 */
function useGridRoom(grid: RefObject<HTMLDivElement | null>, enabled: boolean): MonitorRoom | null {
  const [room, setRoom] = useState<MonitorRoom | null>(null);
  useEffect(() => {
    const row = grid.current?.parentElement;
    const root = row?.closest('.orbiters-react-ui');
    if (!enabled || !row || !root || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const stage = root.getBoundingClientRect();
      const own = row.getBoundingClientRect();
      let top = stage.top;
      root.querySelectorAll(ABOVE).forEach((part) => {
        const r = part.getBoundingClientRect();
        if (r.height > 0 && r.bottom < own.top) top = Math.max(top, r.bottom);
      });
      const next = { rowWidth: Math.floor(own.width), stageHeight: Math.floor(stage.height), reach: Math.floor(own.top - top) };
      setRoom((was) => (was && was.rowWidth === next.rowWidth && was.stageHeight === next.stageHeight && was.reach === next.reach ? was : next));
    };
    const ro = new ResizeObserver(measure);
    const watch = () => {
      ro.observe(root);
      ro.observe(row);
      root.querySelectorAll('[data-ui-react-region]').forEach((part) => ro.observe(part));
    };
    watch();
    measure();
    // A region mounting or leaving (the MIDI learn row, a panel): watched from then on, and measured.
    const regions = new MutationObserver(() => {
      watch();
      measure();
    });
    regions.observe(root, { childList: true });
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      regions.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [grid, enabled]);
  return enabled ? room : null;
}

const NO_PLACES: readonly MonitorModule[] = Object.freeze([]);

/**
 * What a hand plays on a screen: a drag that starts on one moves it, never the carousel's page. A handle
 * is marked (`data-live`, a knob, the drum grid) or says it takes its own drag (`touch-action: none`: a
 * crosshair's line, a plot's markers).
 */
const HANDLES = '[data-live], [data-slot="knob"], [data-slot="drum-sequencer-surface"], [role="slider"], button, input';
function startsOnHandle(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(HANDLES)) return true;
  for (let el: Element | null = target; el && !el.classList.contains('orbiters-react-ui__monitor-pages'); el = el.parentElement) {
    if (getComputedStyle(el).touchAction === 'none') return true;
  }
  return false;
}
const CAROUSEL_OPTS = { watchDrag: (_api: unknown, event: MouseEvent | TouchEvent) => !startsOnHandle(event.target) };

/** A Panel in its place: its screen (the generator's own picture), or its range lines, or its name when nothing is mapped. */
function MonitorCell({ module, place, layout, state }: { module: MonitorModule; place: MonitorPlace; layout: MonitorLayout; state: MonitorState }) {
  const { width, height } = layout.cell;
  const { generator, feeds } = state;
  if (place.picture && generator && module.id === generator.slot.slotId) return <GeneratorTile generator={generator} name={module.name} width={width} height={height} />;
  if (place.picture && module.screen) return <FittedScreen item={module.screen} name={module.name} feeds={feeds} width={width} height={height} compact={layout.compact} pair={layout.pair} />;
  // Lines in a box a screen's size, so switching a Panel between them moves nothing.
  return (
    <div className="orbiters-react-ui__monitor-cell" style={{ width, height }}>
      {place.lines > 0
        ? module.lines.slice(0, place.lines).map((line) => (
          <RangeLine key={line.id} label={line.label} value={line.value} position={line.position} rest={line.rest} muted={line.muted} size={layout.single ? 's' : 'm'} />
        ))
        : <p className="orbiters-react-ui__monitor-note">{module.name}</p>}
    </div>
  );
}

/**
 * The grid over the knobs, in the Engine Monitor view: a child of the knobs' row, laid over the
 * scene above it, so each column is centred on its knob. Where three would be cramped, one column at a time: a
 * swipe picks which.
 */
export function MonitorGrid() {
  const state = useContext(MonitorContext);
  const grid = useRef<HTMLDivElement | null>(null);
  const open = !!state?.open;
  const room = useGridRoom(grid, open);
  const places = state?.monitor.places ?? NO_PLACES;
  const generatorId = state?.generator?.slot.slotId ?? null;
  const items = places.map((module) => ({ id: module.id, picture: !!module.screen || module.id === generatorId, lines: module.lines.length }));
  // Laid out again only when a Panel comes, goes or moves or the room changes, never as a value moves.
  const shape = monitorShape(items);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => (room ? layoutMonitor(items, room) : null), [shape, room]);
  if (!state || !open) return null;
  const { flashAxis, words } = state;
  const { gap, lineHeight, from } = MONITOR_LIMITS;
  // The stylesheet spaces and sizes the cells by the numbers the layout counted with.
  const style = { '--monitor-gap': `${gap}px`, '--monitor-line': `${lineHeight}px`, height: from === 'top' && room ? room.reach : undefined } as CSSProperties;
  // Each column holds its places top to bottom; across three columns, an empty cell above the last row keeps the rows level.
  const rows = layout ? Math.max(0, ...layout.places.map((place) => place.row + 1)) : 0;
  const column = (at: number) => layout && (
    <div key={at} className="orbiters-react-ui__monitor-column" data-column={at}>
      <div className="orbiters-react-ui__monitor-stack" style={{ width: layout.columnWidth }}>
        {[...Array(rows).keys()].map((row) => {
          const place = layout.places.find((p) => p.column === at && p.row === row);
          const module = place && places[place.index];
          if (module) return <MonitorCell key={module.id} module={module} place={place} layout={layout} state={state} />;
          // One page at a time holds only its own rows: nothing of it stands over the scene where it has no screen.
          return layout.single ? null : <div key={`empty-${row}`} style={{ width: layout.cell.width, height: layout.cell.height }} aria-hidden />;
        })}
      </div>
    </div>
  );
  return (
    <div ref={grid} className="orbiters-react-ui__monitor-grid" data-from={from} style={style}>
      {layout && !layout.single && layout.columns.map(column)}
      {layout?.single && layout.pages > 0 && (
        <div className="orbiters-react-ui__monitor-pages">
          <Carousel opts={CAROUSEL_OPTS} style={{ width: layout.columnWidth }}>
            <CarouselContent>
              {[...Array(layout.pages).keys()].map((at) => <CarouselItem key={at}>{column(at)}</CarouselItem>)}
            </CarouselContent>
            {/* Which page, only while a hand swipes or the page changes: nothing at rest. */}
            <CarouselDots reveal="moving" style={{ height: MONITOR_LIMITS.dotsHeight, padding: 0 }} />
          </Carousel>
        </div>
      )}
      {flashAxis && words && <p className="orbiters-react-ui__monitor-flash">{`${flashAxis.toUpperCase()} · ${words}`}</p>}
    </div>
  );
}
