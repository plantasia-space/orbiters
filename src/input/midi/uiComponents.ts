/**
 * @file src/input/midi/uiComponents.ts
 * @description The UI components MIDI can learn (their ids, scopes and defaults), the scoped state
 * they keep (once for the voice or per dimension), finding a control's entry, and the layered key a
 * control is bound under.
 */

export const UI_COMPONENT_SCOPES = Object.freeze({
  UNIQUE: 'unique',
  DIMENSION: 'dimension',
} as const);

export type UiComponentScope = (typeof UI_COMPONENT_SCOPES)[keyof typeof UI_COMPONENT_SCOPES];

/** A learnable component, as the catalog lists it. */
export interface UiComponent {
  id: string;
  scope: UiComponentScope;
  rootParam: string;
  uiIds: readonly string[];
  defaultValue: unknown;
  description: string;
  /** A dimension component's axis and blueprint key. */
  axis?: string;
  key?: string;
}

interface AxisBlueprint {
  key: string;
  rootParamFactory: (axis: string) => string;
  uiIdsFactory: (axis: string) => readonly string[];
  defaultValue: unknown;
  description: (axis: string) => string;
}

type ComponentState = Record<string, unknown>;

interface DimensionRecord {
  dimensionId: string;
  dimensionLabel: string;
  components: ComponentState;
}

interface StackEntry {
  stackId: string;
  uniqueState: ComponentState;
  dimensions: Map<string, DimensionRecord>;
  activeDimensionId: string | null;
}

const AXES = Object.freeze(['x', 'y', 'z']);

const UNIQUE_COMPONENTS: readonly UiComponent[] = Object.freeze([
  Object.freeze({
    id: 'input-gain-deck-i',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'input-gain-deck-i',
    uiIds: Object.freeze(['inputGainSlider', 'input-gain-deck-i-display']),
    defaultValue: 0,
    description: 'Deck I input trim, ahead of processing, shared across all dimensions.',
  }),
  Object.freeze({
    id: 'premix-deck-i',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'premix-deck-i',
    uiIds: Object.freeze(['gSlider', 'premix-deck-i-display']),
    defaultValue: 0,
    description: 'Premix Deck I gain shared across all dimensions.',
  }),
  Object.freeze({
    id: 'transport-control',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'transportMenuButton',
    uiIds: Object.freeze(['transportMenuButton']),
    defaultValue: 'stop',
    description: 'Play/pause, stop, and capture transport controls.',
  }),
  // Per-OPTION transport actions, so the React transport buttons are MIDI-learn
  // targets that inherit + clear the legacy per-item mappings (the legacy ButtonGroup
  // registered each item under its bare action key, e.g. `play-toggle`). GLOBAL (UNIQUE)
  // momentary actions — a flat scoped key equal to the componentId.
  Object.freeze({
    id: 'play-toggle',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'play-toggle',
    uiIds: Object.freeze(['play-toggle']),
    defaultValue: false,
    description: 'Transport play / pause toggle.',
  }),
  Object.freeze({
    id: 'stop',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'stop',
    uiIds: Object.freeze(['stop']),
    defaultValue: false,
    description: 'Transport stop.',
  }),
  Object.freeze({
    id: 'record',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'record',
    uiIds: Object.freeze(['record']),
    defaultValue: false,
    description: 'Transport record (capture).',
  }),
  // The React calibrate button (header, Sensors panel) is a MIDI-learn target, the
  // same GLOBAL momentary-action pattern as play-toggle/stop above. Reuse the legacy WAC element
  // id `sensor-calibration` as the uiId so that `_clearLegacyWidgetMappingsForComponent` can
  // inherit/clear a persisted legacy mapping IF one exists (the old calibrate button was a plain
  // click, so usually none — this is just defensive, matching the sibling entries).
  Object.freeze({
    id: 'sensor-calibration',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'sensor-calibration',
    uiIds: Object.freeze(['sensor-calibration']),
    defaultValue: false,
    description: 'Re-zero the device-orientation sensor baseline (calibrate).',
  }),
  // Per-OPTION interaction-panel switches, so each React panel button is a MIDI-learn
  // target that inherits + clears the legacy menu-item mapping (the legacy ButtonGroup
  // registered each panel item under its bare `data-action` token). GLOBAL momentary actions.
  Object.freeze({
    id: 'sensors',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'sensors',
    uiIds: Object.freeze(['sensors']),
    defaultValue: false,
    description: 'Activate the Sensors interaction panel.',
  }),
  Object.freeze({
    id: 'cosmic-lfo',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'cosmic-lfo',
    uiIds: Object.freeze(['cosmic-lfo']),
    defaultValue: false,
    description: 'Activate the Cosmic LFO interaction panel.',
  }),
  Object.freeze({
    id: 'playback',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'playback',
    uiIds: Object.freeze(['playback']),
    defaultValue: false,
    description: 'Activate the Playback interaction panel.',
  }),
  Object.freeze({
    id: 'jamming',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'jamming',
    uiIds: Object.freeze(['jamming']),
    defaultValue: false,
    description: 'Activate the Jamming interaction panel.',
  }),
  Object.freeze({
    id: 'loop-toggle',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'loop-toggle',
    uiIds: Object.freeze(['loop-toggle']),
    defaultValue: false,
    description: 'Enable or disable loop playback.',
  }),
  Object.freeze({
    id: 'rec-toggle',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'rec-toggle',
    uiIds: Object.freeze(['rec-toggle']),
    defaultValue: false,
    description: 'Turn REC on or off: the armed modules record notes and control moves (never sound).',
  }),
  Object.freeze({
    id: 'interaction-panel',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'interactionMenuButton',
    uiIds: Object.freeze(['interactionMenuButton']),
    defaultValue: 'midi',
    description: 'Interaction mode selector (MIDI, Sensors, Cosmic LFO, Playback, Jamming).',
  }),
  Object.freeze({
    id: 'information-menu',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'informationMenuButton',
    uiIds: Object.freeze(['informationMenuButton']),
    defaultValue: 'control-monitor',
    description: 'Information dropdown selector.',
  }),
  Object.freeze({
    id: 'waveform-visualization',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'waveform-container',
    uiIds: Object.freeze(['waveform-container']),
    defaultValue: null,
    description: 'Audio waveform display + time code (read-only).',
  }),
  Object.freeze({
    id: 'zoom-control',
    scope: UI_COMPONENT_SCOPES.UNIQUE,
    rootParam: 'zoom-container',
    uiIds: Object.freeze(['zoom-container']),
    defaultValue: 1,
    description: 'Waveform zoom slider.',
  }),
]);

function makeAxisComponent(axis: string, config: Omit<UiComponent, 'id' | 'axis' | 'scope'>): UiComponent {
  return Object.freeze({
    ...config,
    id: `${axis}.${config.key}`,
    axis,
    scope: UI_COMPONENT_SCOPES.DIMENSION,
  });
}

const AXIS_CONTROL_BLUEPRINTS: readonly AxisBlueprint[] = Object.freeze([
  Object.freeze({
    key: 'param',
    rootParamFactory: (axis: string) => axis,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}-param-input`]),
    defaultValue: 0,
    description: (axis: string) => `Numeric input for the ${axis.toUpperCase()} axis.`,
  }),
  Object.freeze({
    key: 'knob',
    rootParamFactory: (axis: string) => `${axis}KnobContainer`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}KnobContainer`]),
    defaultValue: Object.freeze({
      value: 0,
      normalized: 0,
    }),
    description: (axis: string) => `Rotary knob control for ${axis.toUpperCase()}.`,
  }),
  // The MIDI-learn identity of the sensor toggle only. The switch itself is per deck per dimension
  // and lives in `src/input/sensorSwitches.ts`; nothing reads or writes it through the registry.
  Object.freeze({
    key: 'sensor-toggle',
    rootParamFactory: (axis: string) => `${axis}`,
    uiIdsFactory: (axis: string) => Object.freeze([`toggleSensor${axis.toUpperCase()}`]),
    defaultValue: false,
    description: (axis: string) => `Enable device sensor input on ${axis.toUpperCase()}.`,
  }),
  // The axis's LFO output (the hexagon) and its Offset: the column's controls, per dimension.
  Object.freeze({
    key: 'lfo-on',
    rootParamFactory: (axis: string) => `${axis}-lfo-on`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoOn`]),
    defaultValue: false,
    description: (axis: string) => `Let ${axis.toUpperCase()}'s LFO move it, or hand the axis back.`,
  }),
  Object.freeze({
    key: 'lfo-offset',
    rootParamFactory: (axis: string) => `${axis}-lfo-offset`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoOffsetKnob`]),
    defaultValue: 0,
    description: (axis: string) => `The value the LFO on ${axis.toUpperCase()} swings around: 0 the middle, lower or higher to modulate the lower or upper values.`,
  }),
  // The LFO's own controls, as the column shows them: its own LFO (dimension n's nc of this axis).
  Object.freeze({
    key: 'lfo-rate-in',
    rootParamFactory: (axis: string) => `${axis}-lfo-rate-in`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoRateIn`]),
    defaultValue: 2,
    description: (axis: string) => `Where ${axis.toUpperCase()}'s LFO takes its rate from: a body of the World, Hz, or the tempo.`,
  }),
  Object.freeze({
    key: 'lfo-hz',
    rootParamFactory: (axis: string) => `${axis}-lfo-hz`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoHzKnob`]),
    defaultValue: 0.01,
    description: (axis: string) => `${axis.toUpperCase()}'s LFO rate in Hz.`,
  }),
  Object.freeze({
    key: 'lfo-depth',
    rootParamFactory: (axis: string) => `${axis}-lfo-depth`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoDepthKnob`]),
    defaultValue: 1,
    description: (axis: string) => `${axis.toUpperCase()}'s LFO depth.`,
  }),
  Object.freeze({
    key: 'lfo-shape',
    rootParamFactory: (axis: string) => `${axis}-lfo-shape`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoShapeKnob`]),
    defaultValue: 0,
    description: (axis: string) => `${axis.toUpperCase()}'s LFO shape: sine, triangle, ramp up, square, ramp down, random, and the blends between.`,
  }),
  Object.freeze({
    key: 'lfo-octave-down',
    rootParamFactory: (axis: string) => `${axis}LfoOctaveDown`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoOctaveDown`]),
    defaultValue: false,
    description: (axis: string) => `${axis.toUpperCase()}'s LFO rate ×0.5.`,
  }),
  Object.freeze({
    key: 'lfo-octave-up',
    rootParamFactory: (axis: string) => `${axis}LfoOctaveUp`,
    uiIdsFactory: (axis: string) => Object.freeze([`${axis}LfoOctaveUp`]),
    defaultValue: false,
    description: (axis: string) => `${axis.toUpperCase()}'s LFO rate ×2.`,
  }),
]);

const DIMENSION_COMPONENTS = Object.freeze(
  AXES.flatMap((axis) =>
    AXIS_CONTROL_BLUEPRINTS.map((blueprint) =>
      makeAxisComponent(axis, {
        key: blueprint.key,
        rootParam: blueprint.rootParamFactory(axis),
        uiIds: blueprint.uiIdsFactory(axis),
        defaultValue: blueprint.defaultValue,
        description: blueprint.description(axis),
      }),
    ),
  ),
);

const UI_COMPONENTS: readonly UiComponent[] = Object.freeze([...UNIQUE_COMPONENTS, ...DIMENSION_COMPONENTS]);

const UI_COMPONENTS_BY_ID = new Map(UI_COMPONENTS.map((component) => [component.id, component]));

const STACK_REGISTRY = new Map<string, StackEntry>();

function cloneDefaultValue(defaultValue: unknown): unknown {
  if (Array.isArray(defaultValue)) {
    return defaultValue.map((item) => cloneDefaultValue(item));
  }
  if (defaultValue && typeof defaultValue === 'object') {
    const source = defaultValue as Record<string, unknown>;
    return Object.keys(source).reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = cloneDefaultValue(source[key]);
      return acc;
    }, {});
  }
  return defaultValue;
}

function createDefaultUniqueState(): ComponentState {
  const uniqueState: ComponentState = {};
  UNIQUE_COMPONENTS.forEach((component) => {
    uniqueState[component.id] = cloneDefaultValue(component.defaultValue);
  });
  return uniqueState;
}

function createDefaultDimensionComponentState(): ComponentState {
  const dimensionState: ComponentState = {};
  DIMENSION_COMPONENTS.forEach((component) => {
    dimensionState[component.id] = cloneDefaultValue(component.defaultValue);
  });
  return dimensionState;
}

function createRegistryDimensionRecord(dimensionId: string, dimensionLabel: string | null = null): DimensionRecord {
  return {
    dimensionId,
    dimensionLabel: dimensionLabel ?? dimensionId,
    components: createDefaultDimensionComponentState(),
  };
}

function ensureStackRegistryEntry(stackId: string | null | undefined): StackEntry | null {
  if (!stackId || !isStackEnabled(stackId)) {
    if (stackId && STACK_REGISTRY.has(stackId)) {
      STACK_REGISTRY.delete(stackId);
    }
    return null;
  }
  if (!STACK_REGISTRY.has(stackId)) {
    STACK_REGISTRY.set(stackId, {
      stackId,
      uniqueState: createDefaultUniqueState(),
      dimensions: new Map(),
      activeDimensionId: null,
    });
  }
  return STACK_REGISTRY.get(stackId) ?? null;
}

function ensureDimensionRegistry(entry: StackEntry, dimensionId: string, dimensionLabel: string | null = null): DimensionRecord {
  let record = entry.dimensions.get(dimensionId);
  if (!record) {
    record = createRegistryDimensionRecord(dimensionId, dimensionLabel);
    entry.dimensions.set(dimensionId, record);
  } else if (dimensionLabel && !record.dimensionLabel) {
    record.dimensionLabel = dimensionLabel;
  }
  return record;
}

export function listUiComponents({ scope = null, axis = null }: { scope?: string | null; axis?: string | null } = {}): UiComponent[] {
  return UI_COMPONENTS.filter((component) => {
    if (scope && component.scope !== scope) return false;
    if (axis && component.axis !== axis) return false;
    return true;
  }).map((component) => ({ ...component }));
}

export function getUiComponentMetadata(componentId: string): UiComponent | null {
  const component = UI_COMPONENTS_BY_ID.get(componentId);
  if (!component) return null;
  return { ...component };
}

export function getScopedState(stackId: string | null | undefined, componentId: string, { dimensionId = null }: { dimensionId?: string | null } = {}): unknown {
  const entry = ensureStackRegistryEntry(stackId);
  const component = UI_COMPONENTS_BY_ID.get(componentId);
  if (!component || !entry) return undefined;
  if (component.scope === UI_COMPONENT_SCOPES.UNIQUE) {
    return cloneDefaultValue(entry.uniqueState[componentId]);
  }
  const targetDimensionId = dimensionId ?? entry.activeDimensionId;
  if (!targetDimensionId) return undefined;
  const dimension = entry.dimensions.get(targetDimensionId);
  if (!dimension) return undefined;
  return cloneDefaultValue(dimension.components[componentId]);
}

export function setScopedState(stackId: string | null | undefined, componentId: string, value: unknown, { dimensionId = null }: { dimensionId?: string | null } = {}): boolean {
  const entry = ensureStackRegistryEntry(stackId);
  const component = UI_COMPONENTS_BY_ID.get(componentId);
  if (!component || !entry) return false;
  if (component.scope === UI_COMPONENT_SCOPES.UNIQUE) {
    entry.uniqueState[componentId] = cloneDefaultValue(value);
    return true;
  }
  const targetDimensionId = dimensionId ?? entry.activeDimensionId;
  if (!targetDimensionId) return false;
  const dimension = ensureDimensionRegistry(entry, targetDimensionId, null);
  dimension.components[componentId] = cloneDefaultValue(value);
  return true;
}

export const DEFAULT_STACK_SPECS = Object.freeze([
  Object.freeze({ id: 'deck-i', kind: 'deck', label: 'Deck I', enabled: true }),
  Object.freeze({ id: 'deck-ii', kind: 'deck', label: 'Deck II', enabled: false }),
  Object.freeze({ id: 'send-i', kind: 'send', label: 'Send I', enabled: false }),
  Object.freeze({ id: 'main', kind: 'output', label: 'Main', enabled: false }),
]);

const ENABLED_STACK_IDS = new Set<string>(DEFAULT_STACK_SPECS.filter((spec) => spec.enabled).map((spec) => spec.id));

export function isStackEnabled(stackId: string | null | undefined): boolean {
  return stackId != null && ENABLED_STACK_IDS.has(stackId);
}

// Finding a control's entry

export const LAYERED_KEY_PREFIX = 'layered:';
export const DEFAULT_STACK_ID = 'deck-i';
export const DEFAULT_DIMENSION_ID = 'default';

const midiComponentLookup = (() => {
  const byRoot = new Map<string, UiComponent>();
  const byUiId = new Map<string, UiComponent>();
  const byId = new Map<string, UiComponent>();
  listUiComponents().forEach((component) => {
    if (!component || typeof component !== 'object') return;
    if (component.id) byId.set(component.id, component);
    if (component.rootParam) byRoot.set(component.rootParam, component);
    if (Array.isArray(component.uiIds)) {
      component.uiIds.forEach((uiId) => {
        if (uiId) byUiId.set(uiId, component);
      });
    }
  });
  return Object.freeze({ byRoot, byUiId, byId });
})();

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function lookupComponentMetadataByKey(key: unknown): UiComponent | null {
  if (!key) return null;
  const normalized = safeDecode(String(key).trim());
  if (!normalized) return null;
  return midiComponentLookup.byRoot.get(normalized) ?? midiComponentLookup.byUiId.get(normalized) ?? midiComponentLookup.byId.get(normalized) ?? null;
}

// The layered key: `layered:<componentKey>|<stack>|<dimension>`, each part URI-encoded.

export function encodeScopedPart(value: unknown, fallback?: unknown): string {
  const payload = value ?? fallback ?? '';
  return encodeURIComponent(String(payload));
}

export function buildLayeredKey(componentKey: unknown, stackId?: string | null, dimensionId?: string | null): string {
  const componentPart = encodeScopedPart(componentKey, 'component');
  const stackPart = encodeScopedPart(stackId, DEFAULT_STACK_ID);
  const dimensionPart = encodeScopedPart(dimensionId, DEFAULT_DIMENSION_ID);
  return `${LAYERED_KEY_PREFIX}${componentPart}|${stackPart}|${dimensionPart}`;
}

export function parseLayeredKey(key: unknown): { componentKey: string; stackId: string; dimensionId: string } | null {
  if (typeof key !== 'string' || !key.startsWith(LAYERED_KEY_PREFIX)) return null;
  const segments = key.slice(LAYERED_KEY_PREFIX.length).split('|');
  if (segments.length !== 3) return null;
  return {
    componentKey: safeDecode(segments[0]),
    stackId: safeDecode(segments[1]),
    dimensionId: safeDecode(segments[2]),
  };
}
