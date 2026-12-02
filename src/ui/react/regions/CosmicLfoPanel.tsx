/**
 * @file src/ui/react/regions/CosmicLfoPanel.tsx
 * @description The per-axis Cosmic LFO control stack: one World axis's connection to its own LFO of
 * the voice's bank, and that LFO.
 *
 * MODEL: the stack is not a separate panel box. It renders INSIDE `XYZControls`' axis column (the
 * column with the axis knob + value) while the Cosmic LFO panel is active; while the axis's LFO output
 * is on elsewhere the column keeps only its hexagon (`usePanelLayers`).
 *
 * The bank has nine LFOs, 1cX … 3cZ: one name everywhere (`lfoName`). A Cosmic column IS its LFO: an
 * axis is the direct mapping of its own (dimension II's Y reads 2cY) and has no input; only a module's
 * parameters pick an LFO. Every control here is a parameter (`lfoBankModel.ts`), followed in the
 * active dimension like the axis knob, which is the LFO's home, and learning MIDI as the column's:
 *   - this AXIS's connection: the Offset, the hexagon (its output on/off);
 *   - its LFO's own controls: Depth, Shape, the rate in, the rate (Hz knob, Beats menu, or a body's
 *     ×½ / ×2 steps). A module reading the same LFO shows and moves the same values.
 *
 * Visual order (top→bottom): [Depth | Offset] → Shape screen → [Shape | rate in] → rate slot → ƒ (the
 * rate the LFO runs at) → hexagon (the LFO's name: `1cX`, `2cY`).
 */
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react';
import {
  ActionButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from 'plantasia.space-design/react';
import { Param } from 'plantasia.space-design/react/arrow';
import { ModuleScreen } from 'plantasia.space-design/react/module-components';
import { Icon } from 'plantasia.space-design/icons';
import {
  ParameterizedKnob,
  ParameterizedKick,
  useParameter,
  useToggle,
  useStepSelect,
  useOrbiterColors,
  kickColors,
} from '../parameters';
import { useEngineLfo, useEngineParams } from '../engine/EngineContext';
import { AxisEnableToggle } from './AxisEnableToggle';
import {
  DEFAULT_LFO_VALUES,
  LFO_HINTS,
  MAX_HZ,
  MIN_HZ,
  RATE_IN_CATALOG,
  isPlanet,
  lfoHome,
  lfoName,
  lfoParam,
  type LfoDefinitionField,
  type LfoId,
  type LfoRateIn,
  type LfoValues,
} from '../../../input/lfoBankModel';
import { lfoOnParam } from '../../../input/enableParams';
import { isToggleOn } from '../../../audio/modules/toggleDriver';
import { LFO_RATES, LFO_SHAPES, LFO_SHAPE_NAMES, draw, edgeAt, lfoRateName, shapeAt } from '../../../sync/lfoClock';
import { AXIS_ROTATION_CONSTRAINTS, getPriority } from '../../../config/Constants';
import { getT } from '../../../i18n/index';
import { usePortalContainer } from '../PortalContainerProvider';
import { useStageSize } from './stageSize';
import { tutorialSignal } from '../../../utils/tutorialSignal';

type Axis = 'x' | 'y' | 'z';

/** What a hand writes the stack's parameters with: the hexagon's own press weight. */
const WRITE_PRIORITY = getPriority('webaudio-knob');

/** The rate-in options for the `ActionButtonGroup` dropdown, from the bank's one catalog. */
const RATE_IN_OPTIONS = RATE_IN_CATALOG.map((entry) => ({
  value: entry.key,
  label: entry.label,
  i18nKey: entry.i18nKey,
  kind: 'select' as const,
  icon: <Icon name={entry.libIcon} />,
}));

/** What the stack shows of the bank for one axis: its own LFO. */
interface AxisLfo {
  /** The axis's own LFO in the active dimension. */
  id: LfoId;
  values: LfoValues;
  /** The rate it runs at, Hz. */
  hz: number;
  rateIns: readonly LfoRateIn[];
  /** The World carries the body this LFO's rate in names (else it runs on its Hz). */
  bodyKnown: boolean;
}

/** Re-read on the bank's change event and a dimension switch: event-driven, never per frame. */
function useAxisLfo(axis: Axis): AxisLfo {
  const lfo = useEngineLfo();
  const read = useCallback((): AxisLfo => {
    const id = lfo.lfoOf(axis);
    const values = lfo.definition(id);
    const bodies = lfo.bodyRates();
    return {
      id,
      values,
      hz: lfo.rateHz(id),
      rateIns: lfo.rateIns(),
      bodyKnown: isPlanet(values.rateIn) && typeof bodies[values.rateIn] === 'number',
    };
  }, [lfo, axis]);
  const [state, setState] = useState(read);
  useEffect(() => {
    const update = () => setState(read());
    update();
    return lfo.subscribe(update);
  }, [lfo, read]);
  return state;
}

/** Write the LFO's fields at its home, as a hand's commit (one gesture, several values). */
function useLfoWriter(id: LfoId): (writes: ReadonlyArray<readonly [LfoDefinitionField, number]>) => void {
  const params = useEngineParams();
  const writer = useMemo(() => ({ source: `LfoPanel:${id}` }), [id]);
  return useCallback((writes) => {
    const { axis, dimensionId } = lfoHome(id);
    for (const [field, value] of writes) {
      params.setDimensionValue(lfoParam(axis, field), dimensionId, value, writer, WRITE_PRIORITY, { updateIntent: 'commit' });
    }
  }, [params, writer, id]);
}

/**
 * The rate-in selector, from the lib `ActionButtonGroup` — the same dropdown the header info/more
 * buttons use. `showSelectedAsIcon` keeps the chosen glyph in the trigger; it opens upward
 * (`placement="top"`) since the stack sits low on screen. Single-CC stepped-select MIDI on its one
 * trigger, firing the same `onChange` as a menu pick.
 */
function GlyphSelect({
  value,
  onChange,
  options,
  ariaLabel,
  midiComponentId,
}: {
  value: string;
  onChange: (next: string) => void;
  options: typeof RATE_IN_OPTIONS;
  ariaLabel: string;
  midiComponentId?: string;
}) {
  const portalContainer = usePortalContainer();
  const { triggerProps } = useStepSelect({
    componentId: midiComponentId,
    count: options.length,
    onSelectIndex: (index) => {
      const option = options[index];
      if (option) onChange(option.value);
    },
  });
  return (
    <div className="orbiters-react-ui__cosmic-glyph" title={LFO_HINTS.rateIn}>
      <ActionButtonGroup
        options={options}
        value={value}
        showSelectedAsIcon
        placement="top"
        align="center"
        aria-label={ariaLabel}
        onChange={onChange}
        triggerProps={triggerProps}
        container={portalContainer}
      />
    </div>
  );
}

type KnobName = 'depth' | 'shape' | 'offset';
/** The axis's range: the Offset is an axis value. */
const AXIS_RANGE = AXIS_ROTATION_CONSTRAINTS as { min: number; max: number; equilibrium?: number };
const AXIS_MID = (AXIS_RANGE.min + AXIS_RANGE.max) / 2;
const AXIS_HALF = (AXIS_RANGE.max - AXIS_RANGE.min) / 2;
/** The Shape knob's stops, as knob marks (0 … 1). */
const SHAPE_MARKS = LFO_SHAPES.map((_, i) => i / (LFO_SHAPES.length - 1));
/** A knob's MIDI component key, the scoped identity in `uiComponents`' blueprints. */
const KNOB_MIDI: Record<KnobName, string> = { depth: 'Depth', shape: 'Shape', offset: 'Offset' };

/**
 * Each knob's range and how it sits on the circle. A plain knob, not the axis knob's star: a ring, so
 * it reads as a knob at 0 too. Depth fills the whole turn at full. Offset is an axis value and reads
 * as the axis knob does: its middle at the top, filling from there either way. Shape leaves a gap at
 * the bottom between its first stop and its last. Offset's double-click goes back to the axis's rest
 * (its middle), not to the knob's minimum.
 */
const KNOB_RANGE: Record<KnobName, { min: number; max: number; step: number; sweep?: number; origin?: 'center'; defaultValue?: number }> = {
  depth: { min: 0, max: 1, step: 0.001 },
  offset: { min: AXIS_RANGE.min, max: AXIS_RANGE.max, step: 0.1, origin: 'center', defaultValue: AXIS_RANGE.equilibrium ?? AXIS_MID },
  shape: { min: 0, max: 1, step: 0.001, sweep: 300 },
};

/** The Shape knob's name where it sits: a stop's name on a stop, "Shape" between two. */
function shapeName(shape: number): string {
  const at = shape * (LFO_SHAPES.length - 1);
  const stop = Math.round(at);
  return Math.abs(at - stop) < 0.04 ? LFO_SHAPE_NAMES[LFO_SHAPES[stop]] : 'Shape';
}

/** One of the stack's knobs, this axis's parameter in the active dimension (its LFO's for Depth and Shape). */
function StackKnob({ axis, knob, label, marks, hint }: { axis: Axis; knob: KnobName; label: string; marks?: number[]; hint: string }) {
  const [c1] = useOrbiterColors();
  return (
    <div className="orbiters-react-ui__cosmic-cell" title={hint}>
      <ParameterizedKnob
        rootParam={lfoParam(axis, knob)}
        {...KNOB_RANGE[knob]}
        sensitivity={0.15}
        rose={false}
        marks={marks}
        colors={`${c1};rgba(255, 255, 255, 0.35);transparent;${c1};${c1}`}
        aria-label={`${axis} LFO ${KNOB_MIDI[knob].toLowerCase()}: ${label}`}
        midi={{ componentId: `${axis}Lfo${KNOB_MIDI[knob]}Knob` }}
      />
      <span className="orbiters-react-ui__cosmic-label">{label}</span>
    </div>
  );
}

const SCREEN_POINTS = 96;
/** Two cycles on the screen. */
const SCREEN_CYCLES = 2;
/** The screen's edges, as at 2.5 Hz: steep enough to read as edges, wide enough to be seen. */
const SCREEN_EDGE = edgeAt(2.5);

/**
 * The Shape screen: two cycles of what the LFO makes of the axis (its Shape at its Depth, swung around
 * this axis's Offset, clipped at the axis's ends), the width of the Shape and rate-in row it sits
 * above. The plot is the axis's range. Random draws a fixed set of values, so the picture holds still.
 */
function ShapeScreen({ axis, depth, shape, offset }: { axis: Axis; depth: number; shape: number; offset: number }) {
  const [c1] = useOrbiterColors();
  const layers = useMemo(() => {
    const center = (offset - AXIS_MID) / AXIS_HALF;
    const samples = Array.from({ length: SCREEN_POINTS + 1 }, (_, i) => {
      const u = (i / SCREEN_POINTS) * SCREEN_CYCLES;
      const cycle = Math.floor(u);
      const phase = u - cycle;
      const v = shapeAt(shape, phase, SCREEN_EDGE, draw(0, 0, cycle), draw(0, 0, cycle - 1), phase) * depth;
      return Math.max(-1, Math.min(1, center + v));
    });
    return [{ role: 'signal' as const, samples }];
  }, [depth, shape, offset]);
  return (
    <ModuleScreen
      className="orbiters-react-ui__cosmic-screen"
      layers={layers}
      range={{ min: -1, max: 1 }}
      bare
      textless
      plotHeight={40}
      colors={`${c1};${c1}`}
      aria-label={`${axis} LFO shape`}
    />
  );
}

/**
 * The trigger every menu of the stack opens from: its value at the ƒ readout's size, then a chevron.
 * The lib menu's `asChild` trigger hands it its ref and handlers.
 */
const MenuTrigger = forwardRef<HTMLButtonElement, { value: string; ariaLabel: string } & ButtonHTMLAttributes<HTMLButtonElement>>(
  function MenuTrigger({ value, ariaLabel, ...rest }, ref) {
    return (
      <button ref={ref} type="button" {...rest} className="orbiters-react-ui__cosmic-rate" aria-label={ariaLabel}>
        <span className="orbiters-react-ui__cosmic-rate-value">{value}</span>
        <svg className="orbiters-react-ui__cosmic-rate-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    );
  },
);

/** Hz: the LFO's own rate, a continuous log knob. */
function HzKnob({ axis }: { axis: Axis }) {
  return (
    <div className="orbiters-react-ui__cosmic-cell" title={LFO_HINTS.hz}>
      <ParameterizedKnob
        rootParam={lfoParam(axis, 'hz')}
        min={MIN_HZ}
        max={MAX_HZ}
        step={0.001}
        log
        sensitivity={0.15}
        aria-label={`${axis} LFO rate in Hz`}
        midi={{ componentId: `${axis}LfoHzKnob` }}
      />
      <span className="orbiters-react-ui__cosmic-label">Hz</span>
    </div>
  );
}

/** A body's rate an octave down or up (×½ / ×2): the bank steps the LFO, in every focused voice. */
function OctaveKicks({ axis, id }: { axis: Axis; id: LfoId }) {
  const lfo = useEngineLfo();
  const kick = useCallback((step: -1 | 1) => lfo.kick(id, step), [lfo, id]);
  // Kick idle = brilliant orbiter primary; the press flashes a brighter tint then settles.
  const [c1] = useOrbiterColors();
  return (
    <div className="orbiters-react-ui__cosmic-multipliers" title={LFO_HINTS.octave}>
      <ParameterizedKick
        componentId={`${axis}.lfo-octave-down`}
        onTrigger={() => kick(-1)}
        direction="left"
        colors={kickColors(c1)}
        aria-label={`${axis} LFO rate ×0.5`}
      />
      <ParameterizedKick
        componentId={`${axis}.lfo-octave-up`}
        onTrigger={() => kick(1)}
        direction="right"
        colors={kickColors(c1)}
        aria-label={`${axis} LFO rate ×2`}
      />
    </div>
  );
}

/**
 * Beats: the rate as a note value of the tempo, from the one Beats table (`LFO_RATES`). The lib
 * `DropdownMenu` with a radio group, under the stack's own trigger (the rate at the ƒ readout's size,
 * then a chevron), in the slot the Hz knob and the ×½ / ×2 steps use.
 */
function BeatsPicker({ axis, values, write }: { axis: Axis; values: LfoValues; write: (writes: ReadonlyArray<readonly [LfoDefinitionField, number]>) => void }) {
  const portalContainer = usePortalContainer();
  const current = lfoRateName(values.beats);
  return (
    <div className="orbiters-react-ui__cosmic-cell" title={LFO_HINTS.beats}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <MenuTrigger value={current} ariaLabel={`${axis} LFO rate in beats`} />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="center" container={portalContainer}>
          <DropdownMenuLabel>Rate</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={current} onValueChange={(id) => write([['beats', LFO_RATES.findIndex((rate) => rate.id === id)]])}>
            {LFO_RATES.map((rate) => (
              <DropdownMenuRadioItem key={rate.id} value={rate.id}>{rate.id}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="orbiters-react-ui__cosmic-label">Rate</span>
    </div>
  );
}

/**
 * The axis's LFO output (the hexagon): the voice's `x-lfo-on` parameter in the active dimension, so
 * MIDI, a room peer and this hexagon flip the same value, and the bank follows it. Its label is the
 * name of the axis's own LFO, the one it switches in (`1cX` on dimension I's X).
 *
 * Exported because it outlives its own panel: while the output is on the axis column keeps this
 * hexagon on screen without the rest of the stack. It carries a MIDI id, so exactly ONE of the two
 * forms may be mounted at a time; `usePanelLayers` guarantees that.
 */
export function CosmicEnableToggle({ axis }: { axis: Axis }) {
  const state = useAxisLfo(axis);
  const param = useParameter(lfoOnParam(axis), { priority: WRITE_PRIORITY });
  const on = isToggleOn(param.value);
  const flip = useCallback((next: boolean) => param.onCommit(next ? 1 : 0), [param]);
  // The World's own data starts moving the axis: the output turned on with its rate from a body the
  // World has, or the rate turned to one while it is on. Told on the change, not on mounting.
  const worldData = on && state.bodyKnown;
  const wasWorldData = useRef(worldData);
  useEffect(() => {
    if (worldData && !wasWorldData.current) tutorialSignal('orbiter-world-data-on');
    wasWorldData.current = worldData;
  }, [worldData]);
  const { midiProps } = useToggle({ componentId: `${axis}.lfo-on`, value: on, onToggle: flip });
  return (
    <AxisEnableToggle
      label={lfoName(state.id)}
      aria-label={`${axis} LFO output (${lfoName(state.id)})`}
      value={on}
      onToggle={flip}
      midiProps={midiProps}
    />
  );
}

/**
 * The per-axis stack, rendered inside `XYZControls`' axis column while the Cosmic LFO panel is
 * active. The column is bottom-anchored, so the stack grows it UPWARD: the axis knob + value rise,
 * the stack fills below them, the hexagon sits at the bottom.
 *
 * The LFO's rate in owns the rate slot: Hz → the Hz knob; Beats → the Beats menu; a body of
 * the World → its ×½ / ×2 steps (a body the World lacks runs on Hz, and shows the Hz knob).
 */
export function CosmicAxisStack({ axis }: { axis: Axis }) {
  const lfo = useEngineLfo();
  const state = useAxisLfo(axis);
  const offset = useParameter(lfoParam(axis, 'offset'), { priority: WRITE_PRIORITY });
  const write = useLfoWriter(state.id);
  const narrow = useStageSize().w === 'narrow';
  const values = state.values ?? DEFAULT_LFO_VALUES;
  const options = useMemo(() => {
    const t = getT();
    return RATE_IN_OPTIONS
      .filter((o) => state.rateIns.includes(o.value) || o.value === values.rateIn)
      .map((o) => ({ ...o, label: t(o.i18nKey, { defaultValue: o.label }) as string }));
  }, [state.rateIns, values.rateIn]);
  const setRateIn = useCallback((next: string) => lfo.setRateIn(state.id, next as LfoRateIn), [lfo, state.id]);
  const mode = values.rateIn === 'beats' ? 'beats' : state.bodyKnown ? 'body' : 'hz';

  return (
    <div className="orbiters-react-ui__cosmic-stack" data-axis={axis} data-tutorial="orbiter-world-data">
      {/* Depth (the LFO's) and Offset (this axis's), side by side. */}
      <div className="orbiters-react-ui__cosmic-pair">
        <StackKnob axis={axis} knob="depth" label="Depth" hint={LFO_HINTS.depth} />
        <StackKnob axis={axis} knob="offset" label="Offset" hint={LFO_HINTS.offset} />
      </div>

      <ShapeScreen axis={axis} depth={values.depth} shape={values.shape} offset={Number(offset.value ?? AXIS_MID)} />
      <div className="orbiters-react-ui__cosmic-glyphs">
        <StackKnob axis={axis} knob="shape" label={shapeName(values.shape)} marks={SHAPE_MARKS} hint={LFO_HINTS.shape} />
        <div className="orbiters-react-ui__cosmic-cell">
          <GlyphSelect
            value={values.rateIn}
            onChange={setRateIn}
            options={options}
            ariaLabel={`${axis} LFO rate in`}
            midiComponentId={`${axis}.lfo-rate-in`}
          />
          <span className="orbiters-react-ui__cosmic-label">Source</span>
        </div>
      </div>

      {/* The rate slot, at a CONSTANT height so every column lines up whichever mode it shows. The
          ×½ / ×2 steps stay out of Beats on purpose: a rate is picked from the list, and a ×2 on top
          of it would mean the label no longer says what is heard. */}
      <div className="orbiters-react-ui__cosmic-mode-slot">
        {mode === 'hz' && <HzKnob axis={axis} />}
        {mode === 'beats' && <BeatsPicker axis={axis} values={values} write={write} />}
        {mode === 'body' && <OctaveKicks axis={axis} id={state.id} />}
      </div>

      {/* The rate the LFO runs at: derived (its rate in, the World, the tempo), read-only. */}
      <Param
        className="orbiters-react-ui__cosmic-monitor"
        label="ƒ"
        value={state.hz}
        min={MIN_HZ}
        max={MAX_HZ}
        precision={narrow ? 3 : 4}
        readOnly
        aria-label={`${axis} LFO rate monitor`}
      />

      {/* The hexagon: this axis's output on/off. It outlives the panel: see `CosmicEnableToggle`. */}
      <CosmicEnableToggle axis={axis} />
    </div>
  );
}
