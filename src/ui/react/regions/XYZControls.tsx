/**
 * @file src/ui/react/regions/XYZControls.tsx
 * @description The XYZ axis-core region (strategy §5, reuse-map build order #2).
 *
 * Reproduces the per-axis column from index.html (`.xyz-column`): for each of
 * x / y / z, the rotation Knob + the numeric value Param. Both are clean PM
 * params ('x' | 'y' | 'z', range ±180), wired through the proven
 * `ParameterizedKnob` / `ParameterizedParam` seam → injected `EngineContext`.
 * Grouped with the design-lib `Panel` / `Section` primitives.
 *
 * SENSOR TOGGLE (`toggleSensor{X,Y,Z}`) — the voice's `x-sensor-enable` parameter, pressed through
 * the `sensors` EngineContext surface: a press also settles whose phone drives the axis (and starts
 * the device-motion listeners), which a bare `useParameter` could not say.
 * The COSMIC LFO controls are a per-axis stack (`CosmicAxisStack`) rendered inside
 * this column — mirroring the legacy `.xyz-column`, where the cosmic controls are
 * hidden children PanelManager reveals (not a separate region).
 *
 * Neither layer is tied to its own panel any more. Leaving a panel does not turn
 * anything off, so while a layer is enabled it stays on screen as its enable hexagon
 * alone and can be switched off from wherever you are. `usePanelLayers` owns that rule.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { Pencil } from 'lucide-react';
import { ParameterizedKnob, ParameterizedParam, useParameter, useToggle } from '../parameters';
import { isToggleOn, toggleParam } from '../../../audio/modules/toggleDriver';
import { getPriority } from '../../../config/Constants';
import { useStageSize } from './stageSize';
import { MonitorGrid, MonitorProvider, MonitorValue, useVoiceNames } from './CrossMonitor';
import { hasCrossMappings, toggleLabel } from './crossMonitorModel';
import { useStageSlots, type StageMapKind, type StageMapping } from './stageSlots';
import { autoAxisName, autoToggleName, nameInfo, playLabelOf } from '../../../audio/modules/axisNames';
import { mappingId } from '../../../audio/modules/axisMapping';
import { usePanelLayers, type LayerVisibility } from './usePanelLayers';
import { AxisEnableToggle } from './AxisEnableToggle';
import { CosmicAxisStack, CosmicEnableToggle } from './CosmicLfoPanel';
import { lfoOnParam, sensorName } from '../../../input/enableParams';
import { useEngineDims, useEngineSensors, useEngineTransport } from '../engine/EngineContext';
import { tutorialSignal } from '../../../utils/tutorialSignal';
import { RoomMemberAvatar } from '../../../room/RoomMemberAvatar';
import { AXIS_ROTATION_CONSTRAINTS } from '../../../config/Constants';
import { NAME_MAX_LENGTH } from '../../../rack';
import { ClipDock } from './ClipDock';
import { fixedTargetOf } from '../../../audio/modules/mappingTargets';

const AXES = ['x', 'y', 'z'] as const;
type Axis = (typeof AXES)[number];

// AXIS_ROTATION_CONSTRAINTS comes from untyped .js (typed `object`); read the
// shape we rely on, with the index.html defaults as a fallback.
const AXIS_CONSTRAINTS = (AXIS_ROTATION_CONSTRAINTS ?? {}) as {
  min?: number;
  max?: number;
  step?: number;
  equilibrium?: number;
};
const AXIS_MIN = AXIS_CONSTRAINTS.min ?? -180;
const AXIS_MAX = AXIS_CONSTRAINTS.max ?? 180;
const AXIS_STEP = AXIS_CONSTRAINTS.step ?? 0.01;

/** Device-sensor enable (on/off) for the axis' active dimension — or a Moon or Star one picked
    (`pinned`, `moon:II`) — via the `sensors` surface.
    Mirrors the cosmic enable hook: optimistic local state + re-read on the surface's change
    subscription so it tracks the legacy chrome, a remote peer (WebRTC), and dimension switches. */
function useSensorEnabled(axis: Axis, pinned?: string): [boolean, string | null, (on: boolean) => void, string | null] {
  const sensors = useEngineSensors();
  // And the dimension it is on, for its name (`2sX`): the subscription below fires on dimension changes.
  const dims = useEngineDims();
  // The enable AND the driver, read together. Tracking only the boolean silently lost a HANDOVER:
  // when a peer claims an axis that is already on, the enable does not change, React bails out of
  // the render, and the badge keeps showing whoever held it before — which is the one question the
  // badge exists to answer.
  const [state, setState] = useState<{ enabled: boolean; driver: string | null; dimension: string | null }>(
    () => ({ enabled: sensors.isEnabled(axis, pinned), driver: sensors.driver(axis, pinned), dimension: pinned ?? dims.active() }),
  );
  useEffect(() => {
    const read = () => setState((prev) => {
      const enabled = sensors.isEnabled(axis, pinned);
      const driver = sensors.driver(axis, pinned);
      const dimension = pinned ?? dims.active();
      // Same object back when nothing moved — the subscription also fires on dimension changes and
      // on every other axis's press, and a new object each time would re-render all three columns.
      return prev.enabled === enabled && prev.driver === driver && prev.dimension === dimension ? prev : { enabled, driver, dimension };
    });
    read();
    return sensors.subscribe(read);
  }, [sensors, dims, axis, pinned]);
  const toggle = useCallback(
    (on: boolean) => {
      sensors.setEnabled(axis, on, pinned);
      // Read the ANSWER back rather than assuming the press landed. The seam applies synchronously
      // and may refuse — a deck whose ownership just moved to another section of the score is not
      // yours to press — and it corrects the toggle by notifying. Setting `on` here regardless
      // overwrote that correction, leaving the hexagon lit over a press that never happened and
      // never reached the wire.
      setState((prev) => {
        const enabled = sensors.isEnabled(axis, pinned);
        const driver = sensors.driver(axis, pinned);
        return prev.enabled === enabled && prev.driver === driver ? prev : { ...prev, enabled, driver };
      });
    },
    [sensors, axis, pinned],
  );
  return [state.enabled, state.driver, toggle, state.dimension];
}

/**
 * The avatar of whoever's device is on this axis, badged on the hexagon's upper-right edge.
 *
 * A sensor is somebody's actual phone, so a shared toggle that only says "on" leaves the useful
 * half unsaid: with two players at one instrument, whose tilt is this? Everyone gets a face,
 * including the player driving it — being able to see at a glance that it is yours is the same
 * question answered.
 *
 * The face itself is the shared `RoomMemberAvatar`, which is also what a held knob and the seat
 * list draw; only the corner placement is this control's own. Nobody driving renders nothing —
 * but the WRAPPER stays (see the caller), so the hexagon never moves.
 */
function SensorDriverAvatar({ clientId }: { clientId: string | null }) {
  if (!clientId) return null;
  // A share of the hexagon, not a pixel count: on a phone the control shrinks to its clamp floor,
  // and a fixed badge ended up wider than the button it sits on. The floor is the other half of
  // that — below about 13px a face stops reading as one, and an initial stops being legible at all.
  return (
    <RoomMemberAvatar
      clientId={clientId}
      size="max(13px, 27%)"
      className="orbiters-react-ui__sensor-driver"
    />
  );
}

function SensorToggle({ axis, dimensionId }: { axis: Axis; dimensionId?: string }) {
  // The sensor enable drives the live SensorController via the `sensors` surface (the deck's
  // `x-sensor-enable` switch + who drives it → device-motion listeners). MIDI reuses the SAME toggle
  // seam as the cosmic enable: componentId `${axis}.sensor-toggle` (uiId `toggleSensor${AXIS}`)
  // resolves in metadata so a learned CC inherits + the stale WAC mapping clears; a MIDI press
  // (rising edge) FLIPS the enable via the same `setEnabled` as a click.
  const [enabled, driver, setEnabled, dimension] = useSensorEnabled(axis, dimensionId);
  // Named as the Cosmic LFO is, by the dimension it is on: `1sX`, `2sY` (the World's playing one,
  // or the Moon's or Star's picked).
  const name = sensorName(dimension, axis);
  // Pinned to a Moon or Star dimension it is not a MIDI-learn target, like the knob and the jam
  // toggle beside it: learned MIDI is scoped to the World's dimensions.
  if (dimensionId) return <SensorEnableToggle axis={axis} name={name} enabled={enabled} driver={driver} setEnabled={setEnabled} />;
  return <LearnableSensorToggle axis={axis} name={name} enabled={enabled} driver={driver} setEnabled={setEnabled} />;
}

interface SensorToggleState {
  axis: Axis;
  name: string;
  enabled: boolean;
  driver: string | null;
  setEnabled: (on: boolean) => void;
}

function LearnableSensorToggle(props: SensorToggleState) {
  const { midiProps } = useToggle({ componentId: `${props.axis}.sensor-toggle`, value: props.enabled, onToggle: props.setEnabled });
  return <SensorEnableToggle {...props} midiProps={midiProps} />;
}

/** Same control as the cosmic enable toggle (shared `AxisEnableToggle`). */
function SensorEnableToggle({ axis, name, enabled, driver, setEnabled, midiProps }: SensorToggleState & { midiProps?: Record<string, string> }) {
  return (
    <AxisEnableToggle
      label={name}
      aria-label={`${axis} sensor enable (${name})`}
      value={enabled}
      onToggle={setEnabled}
      midiProps={midiProps}
      tutorial="orbiter-sensors"
      // ALWAYS an element, even with nobody driving. Passing null here instead would take the
      // positioning wrapper out of the DOM whenever the axis is off — and the hexagon carries a
      // bottom margin that reserves room for its label, which collapses differently once it is
      // inside a wrapper. The column's height then changed on every toggle and the whole block
      // visibly jumped. The badge appearing must not move the control it is badging.
      overlay={<SensorDriverAvatar clientId={driver} />}
    />
  );
}

/**
 * The jam panel's on/off toggle under an axis (`tX`): the voice's `x-toggle` parameter, so MIDI, a room
 * peer and this hexagon all flip the same thing, and what it flips follows (the voice's toggle driver).
 * Named like the axes ("tX · Mods") where there is room; on a phone, the letter alone.
 */
function JamToggle({ axis, label, dimensionId }: { axis: Axis; label: string; dimensionId?: string }) {
  const toggle = useParameter(toggleParam(axis), { priority: getPriority('webaudio-knob'), dimensionId });
  const on = isToggleOn(toggle.value);
  const flip = useCallback((next: boolean) => toggle.onCommit(next ? 1 : 0), [toggle]);
  // Pinned to a Moon or Star dimension, its mapping is that dimension's, like the knob above it.
  return <LearnableJamToggle axis={axis} label={label} on={on} flip={flip} dimensionId={dimensionId} />;
}

function LearnableJamToggle({ axis, label, on, flip, dimensionId }: { axis: Axis; label: string; on: boolean; flip: (next: boolean) => void; dimensionId?: string }) {
  const { midiProps } = useToggle({ componentId: `${axis}.toggle`, value: on, onToggle: flip, dimensionId, param: toggleParam(axis) });
  return <AxisEnableToggle label={label} aria-label={`${label} toggle`} value={on} onToggle={flip} midiProps={midiProps} />;
}

/**
 * The layers of an axis play does not show (it drives nothing): only the ones running, as their
 * hexagon, so an LFO or a sensor left on can still be switched off.
 */
function RunningLayers({ axis, cosmic, sensors, dimensionId }: { axis: Axis; cosmic: LayerVisibility; sensors: LayerVisibility; dimensionId?: string }) {
  const lfoOn = isToggleOn(useParameter(lfoOnParam(axis), { priority: getPriority('webaudio-knob') }).value);
  const [sensorOn] = useSensorEnabled(axis, dimensionId);
  return (
    <>
      {cosmic !== 'hidden' && lfoOn && <CosmicEnableToggle axis={axis} />}
      {sensors !== 'hidden' && sensorOn && <SensorToggle axis={axis} dimensionId={dimensionId} />}
    </>
  );
}

/**
 * In the Studio's map mode a touch on an axis's knob (or on a toggle) picks it for the Mappings
 * device, as MIDI map mode makes a control a target: it doesn't turn the knob or flip the toggle.
 * The picked one wears the map mode's red. Outside map mode: nothing, the control plays.
 */
function mapPickProps(mapping: StageMapping | undefined, kind: StageMapKind, axis: Axis) {
  if (!mapping?.armed) return {};
  const stop = (event: SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const pick = (event: SyntheticEvent) => {
    stop(event);
    mapping.pick(kind, axis);
  };
  return {
    'data-map-pick': kind,
    'data-map-picked': (mapping.picked.kind === kind && mapping.picked.axis === axis) || undefined,
    onPointerDownCapture: pick,
    onClickCapture: stop,
    // A wheel over the knob picks it too, and never turns it.
    onWheelCapture: pick,
    // From the keyboard: Enter or Space on the focused knob or toggle picks it; the keys that would
    // turn or flip it do nothing. Tab still moves on.
    onKeyDownCapture: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Tab') return;
      if (event.key === 'Enter' || event.key === ' ') pick(event);
      else stop(event);
    },
  };
}

/**
 * A name as the stage shows it: the author's, or one made from what it drives (`automatic`), and its
 * letter, which it falls back to unless the control above already reads it (`lettered`: a toggle).
 */
type StageName = {
  letter: string;
  custom: string;
  automatic: string;
  /** How many it drives, and how many of them are heard (not muted for a listen). */
  count: number;
  heard: number;
  lettered?: boolean;
};

/** "2", or "2/3" while some are muted. */
const countOf = (name: StageName) => (name.heard < name.count ? `${name.heard}/${name.count}` : String(name.count));

/**
 * An axis's or a toggle's name under it, in the Studio: grey while automatic, full ink once the
 * author's. In map mode it is editable, as the device's names used to be: a pencil after it, a click
 * opens it in place; Enter or leaving keeps it, Escape leaves it as it was, and an empty name goes
 * back to the automatic one.
 */
function StageNameField({ name, editable, onRename }: { name: StageName; editable: boolean; onRename?: (name: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  // Map mode ending under an open field (MIDI learn came on, the drawer shut) keeps what was typed,
  // as leaving the field would, and closes it.
  const pending = useRef({ draft, custom: name.custom, onRename });
  pending.current = { draft, custom: name.custom, onRename };
  useEffect(() => {
    if (editable) return;
    const { draft: typed, custom, onRename: rename } = pending.current;
    if (typed !== null && typed.trim() !== custom) rename?.(typed.trim() || null);
    setDraft(null);
  }, [editable]);
  const info = nameInfo(name.custom || undefined, name.automatic);
  // Under a toggle its letter is already on the hexagon: an unnamed one reads as nothing until edited.
  const shown = name.lettered ? info.name : playLabelOf(name.letter, info.name);
  if (!editable || !onRename) {
    if (!shown) return null;
    return (
      <span className="orbiters-react-ui__axis-name" data-auto={info.auto || undefined}>
        <span className="orbiters-react-ui__axis-name-text" title={shown}>{shown}</span>
        {name.heard < name.count && <span className="orbiters-react-ui__axis-name-count">{countOf(name)}</span>}
      </span>
    );
  }
  if (draft === null) {
    return (
      <button
        type="button"
        className="orbiters-react-ui__axis-name"
        data-editable=""
        data-auto={info.auto || undefined}
        title={`Rename ${name.letter}`}
        onClick={() => setDraft(name.custom)}
      >
        <span className="orbiters-react-ui__axis-name-text">{shown || 'name'}</span>
        {/* How many it already drives, so mapping more starts from what is there. */}
        {name.count > 0 && <span className="orbiters-react-ui__axis-name-count" data-map="">{countOf(name)}</span>}
        <Pencil aria-hidden="true" size={9} strokeWidth={1.6} className="orbiters-react-ui__axis-name-pencil" />
      </button>
    );
  }
  const done = () => {
    if (!cancelled.current && draft.trim() !== name.custom) onRename(draft.trim() || null);
    cancelled.current = false;
    setDraft(null);
  };
  return (
    <input
      autoFocus
      className="orbiters-react-ui__axis-name-input"
      value={draft}
      maxLength={NAME_MAX_LENGTH}
      placeholder={name.automatic || name.letter}
      aria-label={`Rename ${name.letter}`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={done}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') event.currentTarget.blur();
        else if (event.key === 'Escape') {
          cancelled.current = true;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function AxisColumn({
  axis,
  knob,
  cosmic,
  sensors,
  toggle,
  name,
  toggleName,
  mapping,
  dimensionId,
}: {
  axis: Axis;
  /** Whether the knob shows, with its value, name and layers: in play, only while the axis drives something (else only its running layers). */
  knob: boolean;
  cosmic: LayerVisibility;
  sensors: LayerVisibility;
  /** The jam toggle's label, when the jam panel shows its toggles. */
  toggle: string | null;
  /** In the Studio: the axis's name under its knob, and "2/3" while some of what it drives is muted. */
  name: StageName | null;
  /** In the Studio's map mode: the toggle's name under it, editable like the axis's. */
  toggleName: StageName | null;
  /** The Studio's map mode: the knob and the toggle pick, and their names are editable. */
  mapping?: StageMapping;
  /**
   * A Moon or Star dimension the Studio picked (`moon:I`): the knob, its value and its toggle are
   * that dimension's, and so is what MIDI learns on them there.
   */
  dimensionId?: string;
}) {
  const transport = useEngineTransport();
  // A guided tutorial waits for a hand that moved an axis, and some for one while the Orbiter plays
  // (a click that moves nothing is not one). A touch in map mode picks the axis rather than moving it.
  const onCommitted = useCallback(() => {
    if (mapping?.armed) return;
    tutorialSignal('orbiter-axis-moved');
    if (transport.isPlaying()) tutorialSignal('orbiter-axis-played');
  }, [mapping?.armed, transport]);
  return (
    <div className="orbiters-react-ui__axis-column" data-ui-interactive data-axis={axis}>
      {knob && <>
      {/* The knob and its value: one target in map mode (a touch on either picks the axis). */}
      <div className="orbiters-react-ui__axis-pick" {...mapPickProps(mapping, 'axis', axis)}>
      <ParameterizedKnob
        rootParam={axis}
        min={AXIS_MIN}
        max={AXIS_MAX}
        step={AXIS_STEP}
        // Double-click recenters to 0 (neutral rotation), NOT the min. The lib knob falls back
        // to `min` (-180) when no `defaultValue` is given — the axis range is symmetric ±180, so
        // the nominal/reset is the center 0.
        defaultValue={0}
        sensitivity={0.15}
        aria-label={`${axis} rotation`}
        dimensionId={dimensionId}
        // componentId matches the WAC widget so persisted MIDI mappings carry over. Pinned to a Moon or
        // Star dimension, its mapping is that dimension's.
        midi={{ componentId: `${axis}.knob`, dimensionId }}
        onCommitted={onCommitted}
      />
      {/* Value only — no inline label (the legacy/reference shows just the centred
          number under each gauge; a left-label sat black-on-black and threw the
          number + the whole column off-centre). aria-label keeps it accessible. */}
      {/* Equilibrium (double-click reset) is read from the parameter's registration in
          ParameterManager (0 for the ±180 axes) — no hardcoded reset value here. */}
      <ParameterizedParam
        rootParam={axis}
        min={AXIS_MIN}
        max={AXIS_MAX}
        step={AXIS_STEP}
        precision={1}
        aria-label={`${axis} value`}
        dimensionId={dimensionId}
        // The speed lock dims + freezes this number, but the padlock belongs on the knob
        // right above it — a second glyph just overlaps the digits. Keep the lock behaviour,
        // drop the redundant icon here.
        showLockIcon={false}
      />
      </div>
      {name && (
        <div className="orbiters-react-ui__axis-caption">
          <StageNameField name={name} editable={!!mapping?.armed} onRename={mapping && ((n) => mapping.rename('axis', axis, n))} />
          {/* What the axis reads right now, next to its name ("Rate 1/16"). */}
          <MonitorValue axis={axis} />
        </div>
      )}
      {/* The per-axis layers, BELOW the knob and value — cosmic above sensors. The column is
          bottom-anchored, so a layer appearing grows it upward (knob/value rise), matching the
          reference captures.

          A layer is not tied to its own panel any more: while it is enabled it stays on screen as
          its enable hexagon alone, so a running LFO or a live sensor can be switched off without
          navigating back to the panel that started it (`usePanelLayers`). The cosmic stack already
          ends in that same hexagon, so 'full' and 'enable-only' are mutually exclusive — which is
          what keeps its MIDI id unique. Sensors has only the one control, so its panel form and
          its sticky form are the same element. */}
      {cosmic === 'full' && <CosmicAxisStack axis={axis} />}
      {cosmic === 'enable-only' && <CosmicEnableToggle axis={axis} />}
      {sensors !== 'hidden' && <SensorToggle axis={axis} dimensionId={dimensionId} />}
      </>}
      {!knob && <RunningLayers axis={axis} cosmic={cosmic} sensors={sensors} dimensionId={dimensionId} />}
      {toggle !== null && (
        <div className="orbiters-react-ui__axis-pick" {...mapPickProps(mapping, 'toggle', axis)}>
          <JamToggle axis={axis} label={toggle} dimensionId={dimensionId} />
        </div>
      )}
      {toggle !== null && toggleName && <StageNameField name={toggleName} editable onRename={mapping && ((n) => mapping.rename('toggle', axis, n))} />}
    </div>
  );
}

/**
 * The width of one axis column, on the row as `--orb-axis-col`: the Cosmic stack sizes its knobs,
 * glyphs and screen to fit it (a third of the row each, whatever the columns hold). Measured, since
 * CSS has no unit for "my column" that the stack's own width queries would not also catch.
 */
function useAxisColumnWidth() {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // The row also resizes in height (a panel's layer opening): only a new width is written.
    let last = '';
    const set = () => {
      const width = `${Math.floor(el.getBoundingClientRect().width / AXES.length)}px`;
      if (width !== last) el.style.setProperty('--orb-axis-col', (last = width));
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return row;
}

export function XYZControls() {
  // The 3 axis gauges + values are CONSTANT across every panel (the Jam base). Under each axis sit
  // the COSMIC_LFO stack and the SENSORS toggle — shown for their own panel, and kept on screen as
  // a bare enable hexagon for as long as they are actually running. `usePanelLayers` owns that
  // rule for both. No titled Panel/Section box — the gauges float bottom-centre over the canvas,
  // matching the reference jam layout.
  const narrow = useStageSize().w === 'narrow';
  const { axes, chain, driven } = useVoiceNames();
  const rowRef = useAxisColumnWidth();
  // The Studio's stage knobs carry their axis's name; in play they all do once any axis drives
  // something (all or none, so the three knobs stay on one line).
  const slots = useStageSlots();
  const studio = !!slots?.studio;
  // The jam panel's own line: an X/Y/Z on/off toggle under each axis, on every dimension. Like the
  // Cosmic LFO and the sensors, it stays on screen, as its toggles alone, while any is on, whatever
  // panel is open (`usePanelLayers` owns that rule for all three).
  const priority = getPriority('webaudio-knob');
  const toggleOn = {
    x: isToggleOn(useParameter(toggleParam('x'), { priority, dimensionId: slots?.axesDimension }).value),
    y: isToggleOn(useParameter(toggleParam('y'), { priority, dimensionId: slots?.axesDimension }).value),
    z: isToggleOn(useParameter(toggleParam('z'), { priority, dimensionId: slots?.axesDimension }).value),
  };
  const layers = usePanelLayers(AXES.some((axis) => toggleOn[axis]), slots?.axesDimension);
  // The Studio's map mode: the knobs and toggles pick for its Mappings device, so the toggles show
  // on whatever panel is open, each with its own name field under it (their label is the letter).
  const mapping = slots?.mapping;
  const mapArmed = !!mapping?.armed;
  const mapToggles = mapArmed && !!mapping?.toggles;
  // Play shows only the knobs and toggles that drive something (a toggle left on too, to switch it
  // off), once the voice has the dimension's axes; the Studio shows them all, to map them.
  const shown = studio ? null : driven;
  const knobShown = (axis: Axis) => !shown || shown.knobs[axis];
  const toggleShown = (axis: Axis) => !shown || shown.toggles[axis] || toggleOn[axis];
  const toggleOf = (axis: Axis) =>
    mapToggles ? `t${axis.toUpperCase()}` : layers.toggles === 'hidden' || !toggleShown(axis) ? null : narrow ? `t${axis.toUpperCase()}` : toggleLabel(axes, chain, axis);
  // A Moon or Star dimension picked: the axes are its, and so are the sensors (`2sX` on Moon II),
  // each axis its own switch as on the paired phone. Its Cosmic LFO is the World's alone for now,
  // so that layer stays off there.
  const pinned = slots?.axesDimension;
  const named = hasCrossMappings(axes);
  const nameOf = (axis: Axis) => {
    const mappings = axes.mappings[axis].filter((m) => chain.some((slot) => slot.slotId === m.module) || fixedTargetOf(m.module, m.parameter));
    if (!studio && !named) return null;
    const muted = mappings.filter((m) => axes.muted.includes(mappingId(m.module, m.parameter))).length;
    return {
      letter: axis.toUpperCase(),
      custom: axes.names[axis] ?? '',
      automatic: autoAxisName(mappings, chain),
      count: mappings.length,
      heard: mappings.length - muted,
    };
  };
  const toggleNameOf = (axis: Axis): StageName | null => {
    if (!mapToggles) return null;
    const switches = axes.toggles[0]?.[axis] ?? [];
    return {
      letter: `t${axis.toUpperCase()}`,
      custom: axes.toggleNames[0]?.[axis] ?? '',
      automatic: autoToggleName(switches, chain),
      count: switches.length,
      heard: switches.length,
      lettered: true,
    };
  };
  return (
    <div className="orbiters-react-ui__xyz" data-ui-interactive data-ui-react-region="xyz">
      <MonitorProvider>
      <div className="orbiters-react-ui__xyz-row" ref={rowRef} data-tutorial="orbiter-axes">
        {/* The Engine Monitor's columns stand on the knobs: laid over the scene above this row. */}
        <MonitorGrid />
        {AXES.map((axis) => (
          <AxisColumn
            key={axis}
            axis={axis}
            knob={knobShown(axis)}
            cosmic={pinned ? 'hidden' : layers.cosmic}
            sensors={layers.sensors}
            toggle={toggleOf(axis)}
            name={nameOf(axis)}
            toggleName={toggleNameOf(axis)}
            mapping={mapping}
            dimensionId={pinned}
          />
        ))}
      </div>
      </MonitorProvider>
      {/* The Clips panel under the knobs: the knobs stand on it, open or folded. */}
      <ClipDock pinned={pinned} />
    </div>
  );
}
