/**
 * @file ParameterManager.ts
 * @description Manages application parameters, including adding, updating, subscribing, and emitting parameter changes.
 * Supports both single parameters and multidimensional parameters.
 * @version 2.1.0
 * @autor 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-10-25
 */

import { PERF_BUILD, PERF_ON, perfCount, sourceLabel } from '../perf/perf';

/** Whether a write is a step of a live gesture or a value somebody settled on. */
export type UpdateIntent = 'live' | 'commit';

/** Who wrote: a controller object, or a name such as 'midi'. */
export type ParameterSource = object | string | null;

/** What every value notification carries besides the value. */
export interface ParameterChangeMeta {
  sourceController: ParameterSource;
  priority: number;
  dimensionId: string | null;
  updateIntent: UpdateIntent;
  isCommitted: boolean;
  reason: string;
}

/**
 * A subscriber. `onParameterChanged` is required at runtime (`subscribe` refuses one without it);
 * the rest are called when present. The intent fields are read off a SOURCE controller.
 */
export interface ParameterController {
  /** Called when a parameter's value changes. The third argument is the dimension, for multidimensional params. */
  onParameterChanged?(name: string, value: number, dimensionId?: string | null, metadata?: ParameterChangeMeta): void;
  onParameterChangedAny?(name: string, value: number, dimensionId?: string | null): void;
  /** Called when a parameter's range changes. */
  onRangeChanged?(name: string, min: number, max: number): void;
  /** Called when a parameter's scale changes. */
  onScaleChanged?(name: string, scale: string): void;
  onParameterLocked?(name: string, locked: boolean, dimensionId?: string): void;
}

/** A source controller may say whether its writes are live or committed. */
interface UpdateIntentSource {
  getParameterUpdateIntent?: () => unknown;
  parameterUpdateIntent?: unknown;
  updateIntent?: unknown;
}

/** One subscription: the controller, its priority, and the dimension it follows (null = active). */
export interface ParameterSubscription {
  controller: ParameterController;
  priority: number;
  dimensionId: string | null;
}

/** The last accepted write, for arbitrating writes that land together. */
interface WriteArbitrationState {
  lastPriority?: number;
  lastUpdateTimestamp?: number;
  lastController?: ParameterSource;
}

/** One dimension's value of a multidimensional parameter. */
export interface DimensionState extends WriteArbitrationState {
  /** The raw value for this dimension. */
  value: number;
  /** The normalized value [0,1] for this dimension. */
  normalizedValue: number;
  min: number;
  max: number;
}

/** A registered parameter. Single parameters keep `rawValue`; multidimensional ones keep `dimensions`. */
export interface Parameter extends WriteArbitrationState {
  name: string;
  /** Whether this parameter stores values per dimension. */
  isMultidimensional?: boolean;
  scope?: string;
  /** Set exactly when `isMultidimensional` is. */
  dimensions?: Map<string, DimensionState>;
  activeDimensionId?: string;
  rawValue?: number;
  normalizedValue?: number;
  /** The equilibrium (reset) value, in raw units. */
  defaultValue?: number;
  min: number;
  max: number;
  step?: number;
  subscribers: Set<ParameterSubscription>;
  /** Whether two-way updates are allowed. */
  isBidirectional: boolean;
  /** "linear" or "logarithmic". */
  scale: string;
  inputTransform: (x: number) => number;
  outputTransform: (x: number) => number;
}

/** The options a value write takes. */
export interface ParameterWriteOptions {
  updateIntent?: unknown;
  notifyIfUnchanged?: boolean;
}

export type ParameterWriteGate = (paramName: string, sourceController: ParameterSource, dimensionId: string | null) => boolean;

/**
 * Every subscriber notification goes through here, so `?perf=` can count them. `PERF_BUILD` is a
 * build constant: an ordinary production build keeps only the call.
 */
function notifyController(
  controller: ParameterController,
  name: string,
  value: number,
  dimensionId: string | null | undefined,
  metadata: ParameterChangeMeta,
): void {
  if (PERF_BUILD) perfCount('params.notify');
  // Every caller checked first that the controller has it.
  controller.onParameterChanged!(name, value, dimensionId, metadata);
}

/** A write asked of the manager, by parameter and by who asked (`?perf=`; nothing when off). */
function countWrite(name: string, source: ParameterSource): void {
  if (!PERF_BUILD || !PERF_ON) return;
  perfCount('params.write');
  perfCount(`params.write.${name}`);
  perfCount(`params.source.${sourceLabel(source)}`);
}

export const PARAM_INTERNAL_PRECISION_DECIMALS = 9;
const LIVE_UPDATE_INTENT = 'live';
const COMMIT_UPDATE_INTENT = 'commit';

function normalizeUpdateIntent<F extends UpdateIntent | null = UpdateIntent>(
  value: unknown,
  fallback: F = LIVE_UPDATE_INTENT as F,
): UpdateIntent | F {
  return value === COMMIT_UPDATE_INTENT ? COMMIT_UPDATE_INTENT : fallback;
}

function resolveControllerUpdateIntent(sourceController: ParameterSource = null): unknown {
  if (!sourceController || typeof sourceController !== 'object') return null;
  const source = sourceController as UpdateIntentSource;
  if (typeof source.getParameterUpdateIntent === 'function') {
    return source.getParameterUpdateIntent();
  }
  return source.parameterUpdateIntent ?? source.updateIntent ?? null;
}

function resolveUpdateIntent(sourceController: ParameterSource = null, options: ParameterWriteOptions = {}): UpdateIntent {
  const explicit = normalizeUpdateIntent(options?.updateIntent, null);
  if (explicit) return explicit;
  const fromController = normalizeUpdateIntent(resolveControllerUpdateIntent(sourceController), null);
  if (fromController) return fromController;
  if (sourceController == null) return COMMIT_UPDATE_INTENT;
  return LIVE_UPDATE_INTENT;
}

/**
 * Two writes landing within this window are treated as "simultaneous" and arbitrated by
 * priority/controller instead of last-write-wins.
 */
const SIMULTANEOUS_WRITE_WINDOW_MS = 50;

/**
 * @private
 * Decides whether an incoming write may claim a parameter (or one of its dimensions).
 * Accepted when the previous write is outside the simultaneous window, when the incoming
 * priority is higher (a lower number), or when it comes from the controller that wrote last.
 * Pure decision — the arbitration state is recorded via {@link recordWriteArbitration} only
 * when the write actually commits, so a stream of no-op writes cannot hold the window open.
 */
function acceptsWrite(state: WriteArbitrationState, sourceController: ParameterSource, priority: number, now: number): boolean {
  const isSimultaneous = now - (state.lastUpdateTimestamp || 0) < SIMULTANEOUS_WRITE_WINDOW_MS;
  const isSameController = sourceController === state.lastController;
  return (
    // A state inside the window has had a write recorded, so `lastPriority` is set.
    (!isSimultaneous || priority < state.lastPriority!) ||
    (isSimultaneous && isSameController)
  );
}

/**
 * @private
 * Records the winning write on the arbitration state. Call only when the write commits.
 */
function recordWriteArbitration(state: WriteArbitrationState, sourceController: ParameterSource, priority: number, now: number): void {
  state.lastPriority = priority;
  state.lastUpdateTimestamp = now;
  state.lastController = sourceController;
}

function buildParameterChangeMeta({
  sourceController = null,
  priority = Infinity,
  dimensionId = null,
  updateIntent = LIVE_UPDATE_INTENT,
  reason = 'value-change',
}: {
  sourceController?: ParameterSource;
  priority?: number;
  dimensionId?: string | null;
  updateIntent?: UpdateIntent;
  reason?: string;
} = {}): ParameterChangeMeta {
  const normalizedIntent = normalizeUpdateIntent(updateIntent);
  return {
    sourceController,
    priority,
    dimensionId,
    updateIntent: normalizedIntent,
    isCommitted: normalizedIntent === COMMIT_UPDATE_INTENT,
    reason,
  };
}

/**
 * @class ParameterManager
 * @memberof CoreModule
 * @description Manages application parameters — their values, ranges, transformations, and
 * subscriber notifications. One instance PER orbiter voice (no process singleton);
 * each voice owns its own `parameters`/`lockedParams`/`lockedDimensions` store. The composition
 * root (`createOrbitersApp`) constructs the instance and threads it to every consumer via DI.
 */
export class ParameterManager {
  parameters: Map<string, Parameter>;
  lockedParams: Set<string>;
  lockedDimensions: Map<string, Set<string>>;
  pendingSubscribers: Map<string, Set<ParameterSubscription>>;
  writeGate: ParameterWriteGate | null;

  constructor() {
    /**
     * @description Stores parameters mapped by their names.
     */
    this.parameters = new Map(); // Map of parameterName -> parameter object

    /**
     * @description Parameters that are currently locked across all dimensions.
     */
    this.lockedParams = new Set();

    /**
     * @description Dimension-specific locks. Key = paramName, Value = Set of locked dimensionIds.
     */
    this.lockedDimensions = new Map();

    /**
     * @description Subscriptions taken out on a parameter that does not exist YET, attached the
     * moment it is registered. A voice registers its managers synchronously and hydrates its
     * parameters from track data one await later, so anything that binds at registration time
     * (a shared session's publisher, a control that mounted early) arrives inside that window.
     */
    this.pendingSubscribers = new Map();

    /**
     * @description Optional write gate (see {@link ParameterManager#setWriteGate}).
     */
    this.writeGate = null;
  }

  /**
   * Install (or clear, with null) a write gate consulted before every value write. Returning
   * `false` drops the write silently — the same contract as a locked parameter. Used by shared
   * (room) sessions to keep edits on voices this player does not control from applying locally
   * while still letting remote-driven and system writes through; outside such a session no gate
   * is installed and every write behaves exactly as before.
   * @public
   * The gate is told WHICH DIMENSION is being written, not left to look up the active one. A write
   * can name a dimension other than the active one — a keyboard ramp, a MIDI binding, or a pointer
   * gesture that captured its dimension before the active one moved under it — and a gate deciding
   * per dimension would then be answering about the wrong control. `null` means the write targets
   * whichever dimension is active (a single-dimension parameter, or a caller that did not say).
   */
  setWriteGate(gate: ParameterWriteGate | null): void {
    this.writeGate = typeof gate === 'function' ? gate : null;
  }

  /**
   * @private
   * @returns {boolean} whether the (optional) write gate allows this write.
   */
  writeAllowed(paramName: string, sourceController: ParameterSource, dimensionId: string | null = null): boolean {
    if (!this.writeGate) return true;
    try {
      return this.writeGate(paramName, sourceController, dimensionId) !== false;
    } catch (error) {
      console.warn('[ParameterManager] write gate threw — allowing the write', error);
      return true;
    }
  }

  /**
   * Adds or updates a parameter with the given configuration.
   * If the parameter already exists, it updates its properties; otherwise, it creates a new parameter.
   * @public
   * @param {string} name - The unique name of the parameter.
   * @param {number} [normalizedValue=0] - The normalized value [0,1].
   * @param {number} [min=0] - The minimum raw value of the parameter.
   * @param {number} [max=1] - The maximum raw value of the parameter.
   * @param {boolean} [isBidirectional=false] - If true, allows two-way updates between controllers and parameters.
   * @param {string} [scale="linear"] - The scaling type of the parameter ("linear" or "logarithmic").
   * @param {function} [inputTransform=(x) => x] - Function to transform input values before setting rawValue.
   * @param {function} [outputTransform=(x) => x] - Function to transform raw values before notifying subscribers.
   *
   * @returns {void}
   *
   * @example
   * const paramManager = new ParameterManager();
   * paramManager.addParameter('volume', 0.5, 0, 100, true, 'linear');
   */
  addParameter(
    name: string,
    normalizedValue: number = 0,
    min: number = 0,
    max: number = 1,
    isBidirectional: boolean = false,
    scale: string = "linear",
    inputTransform: (x: number) => number = (x) => x,
    outputTransform: (x: number) => number = (x) => x
  ): void {
    const existing = this.parameters.get(name);
    if (existing) {
      const param = existing;
      let rangeChanged = false;
      let scaleChanged = false;

      if (min !== param.min || max !== param.max) {
        rangeChanged = true;
        param.min = min;
        param.max = max;
      }

      if (scale !== param.scale) {
        scaleChanged = true;
        param.scale = scale;
      }

      // Update raw and normalized values
      const transformedRawValue = inputTransform(normalizedValue);
      const clampedRawValue = Math.min(max, Math.max(min, transformedRawValue));
      const roundedRawValue = Number(clampedRawValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
      const updatedNormalizedValue = Number(this.normalize(roundedRawValue, min, max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));

      param.rawValue = roundedRawValue;
      param.normalizedValue = updatedNormalizedValue;
      param.isBidirectional = isBidirectional;
      param.inputTransform = inputTransform;
      param.outputTransform = outputTransform;

      if (rangeChanged) {
        // Emit range update event
        this.emitRangeUpdate(name, min, max);
      }

      if (scaleChanged) {
        // Emit scale update event
        this.emitScaleUpdate(name, scale);
      }

      // Notify subscribers of value change
      const outputValue = param.outputTransform(param.rawValue);
      this.emitValueUpdate(name, Number(outputValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS)));

      return;
    }

    // Otherwise, create a new parameter
    const transformedRawValue = inputTransform(normalizedValue);
    const clampedRawValue = Math.min(max, Math.max(min, transformedRawValue));
    const roundedRawValue = Number(clampedRawValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
    const normalized = Number(this.normalize(roundedRawValue, min, max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));

    this.parameters.set(name, {
      name,
      rawValue: roundedRawValue,
      normalizedValue: normalized,
      // The EQUILIBRIUM (reset/neutral) value, in raw units — snapshotted from the value
      // this parameter is FIRST registered with (e.g. 0 for the ±180 axes, 120 for BPM).
      // Distinct from the live rawValue; consumers (the numeric keypad's value slider)
      // read it via getParameter() to reset to it, so equilibria are declared ONCE at
      // registration and never hardcoded per control.
      defaultValue: roundedRawValue,
      min,
      max,
      subscribers: new Set(),
      isBidirectional,
      lastPriority: Infinity,
      lastUpdateTimestamp: 0,
      lastController: null,
      scale,
      inputTransform,
      outputTransform,
    });

    // Emit both range and value update events
    this.emitRangeUpdate(name, min, max);
    const initialOutputValue = outputTransform(roundedRawValue);
    this.emitValueUpdate(name, Number(initialOutputValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS)));
    this.emitScaleUpdate(name, scale);

    // Anyone who subscribed before this registration joins AFTER those emits and is replayed to
    // instead — a registration is not an edit, and the emits above say nothing about which it is.
    this.attachPendingSubscribers(name);
  }

  /**
   * Adds or updates a multidimensional parameter that stores separate values per dimension.
   * @public
   * @param {string} name - The unique name of the parameter (e.g., "x", "y", "z").
   * @param {Array<string>} dimensionIds - Array of dimension IDs (e.g., ["EW::I", "EW::II", "EW::III"]).
   * @param {number} [defaultValue=0] - The default raw value for all dimensions.
   * @param {number} [min=0] - The minimum raw value of the parameter.
   * @param {number} [max=1] - The maximum raw value of the parameter.
   * @param {Object} [options={}] - Additional options.
   * @param {boolean} [options.isBidirectional=false] - If true, allows two-way updates.
   * @param {number} [options.step=0.01] - The step size for the parameter.
   * @param {string} [options.scope="DIMENSION"] - The scope of the parameter.
   * @param {string} [options.scale="linear"] - The scaling type ("linear" or "logarithmic").
   * @param {function} [options.inputTransform=(x) => x] - Function to transform input values.
   * @param {function} [options.outputTransform=(x) => x] - Function to transform output values.
   * @returns {void}
   * 
   * @example
   * paramManager.addMultidimensionalParameter(
   *   "x",
   *   ["EW::I", "EW::II", "EW::III"],
   *   0,    // default value (equilibrium)
   *   -180, // min
   *   180,  // max
   *   { isBidirectional: true, step: 0.01, scope: 'DIMENSION' }
   * );
   */
  addMultidimensionalParameter(
    name: string,
    dimensionIds: readonly string[],
    defaultValue: number = 0,
    min: number = 0,
    max: number = 1,
    options: {
      isBidirectional?: boolean;
      step?: number;
      scope?: string;
      scale?: string;
      inputTransform?: (x: number) => number;
      outputTransform?: (x: number) => number;
    } = {}
  ): void {
    const {
      isBidirectional = false,
      step = 0.01,
      scope = "DIMENSION",
      scale = "linear",
      inputTransform = (x) => x,
      outputTransform = (x) => x
    } = options;

    const existing = this.parameters.get(name);
    if (existing) {
      // Reduce log noise: only log when explicitly debugging params
      try {
        
      } catch {}
      const param = existing;
      
      // Convert to multidimensional if not already
      if (!param.isMultidimensional) {
        param.isMultidimensional = true;
        param.scope = scope;
        param.dimensions = new Map();
        param.activeDimensionId = dimensionIds[0];
      }
      // Preserve any equilibrium set at first (single-dim) registration; otherwise seed it
      // from this call's defaultValue. The equilibrium is declared ONCE and stays stable.
      if (param.defaultValue == null) {
        param.defaultValue = Number(
          Math.min(max, Math.max(min, defaultValue)).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS),
        );
      }

      // Initialize/update dimensions
      dimensionIds.forEach(dimensionId => {
        if (!param.dimensions!.has(dimensionId)) {
          const clampedValue = Math.min(max, Math.max(min, defaultValue));
          const roundedValue = Number(clampedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
          const normalized = Number(this.normalize(roundedValue, min, max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
          
          param.dimensions!.set(dimensionId, {
            value: roundedValue,
            normalizedValue: normalized,
            min,
            max,
            lastPriority: Infinity,
            lastUpdateTimestamp: 0,
            lastController: null
          });
        }
      });

      param.min = min;
      param.max = max;
      param.isBidirectional = isBidirectional;
      param.step = step;
      param.scale = scale;
      param.inputTransform = inputTransform;
      param.outputTransform = outputTransform;

      return;
    }

    // Create new multidimensional parameter
    const dimensions = new Map();
    
    dimensionIds.forEach(dimensionId => {
      const clampedValue = Math.min(max, Math.max(min, defaultValue));
      const roundedValue = Number(clampedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
      const normalized = Number(this.normalize(roundedValue, min, max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
      
      dimensions.set(dimensionId, {
        value: roundedValue,
        normalizedValue: normalized,
        min,
        max,
        lastPriority: Infinity,
        lastUpdateTimestamp: 0,
        lastController: null
      });
    });

    this.parameters.set(name, {
      name,
      isMultidimensional: true,
      scope,
      dimensions,
      activeDimensionId: dimensionIds[0],
      // Equilibrium (reset) value in raw units — the `defaultValue` this param is registered
      // with (e.g. AXIS_EQ = 0). Read via getParameter() so resets are declared once here.
      defaultValue: Number(Math.min(max, Math.max(min, defaultValue)).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS)),
      subscribers: new Set(),
      isBidirectional,
      step,
      min,
      max,
      scale,
      inputTransform,
      outputTransform,
    });

    // Same contract as the single-dimension path: parked subscribers join and are replayed to.
    // This path broadcasts nothing of its own, so without the replay a control that mounted before
    // its axis was registered would render 0 for the whole session and never hear the scale.
    this.attachPendingSubscribers(name);

    //console.log(`[ParameterManager] Created multidimensional parameter '${name}' with ${dimensionIds.length} dimensions`);
  }

  /**
   * Sets the value for a specific dimension of a multidimensional parameter.
   * @public
   * @param {string} paramName - The name of the parameter.
   * @param {string} dimensionId - The dimension ID to update.
   * @param {number} value - The new raw value to set.
   * @param {object|string|null} [sourceController=null] - The controller making the change (an object, or a name such as 'midi').
   * @param {number} [priority=Infinity] - The priority of the update.
   * @returns {boolean} Whether the write was accepted (false: locked, gated, unknown, or out-prioritised).
   * 
   * @example
   * paramManager.setDimensionValue("x", "EW::I", -85, controller, 2);
   */
  setDimensionValue(paramName: string, dimensionId: string, value: number, sourceController: ParameterSource = null, priority: number = Infinity, options: ParameterWriteOptions = {}): boolean {
    countWrite(paramName, sourceController);
    if (this.lockedParams.has(paramName)) return false;
    if (!this.writeAllowed(paramName, sourceController, dimensionId)) return false;
    if (this.isParameterDimensionLocked(paramName, dimensionId)) return false;
    const param = this.parameters.get(paramName);
    
    if (!param) {
      console.warn(`[ParameterManager] setDimensionValue: Parameter '${paramName}' not found.`);
      return false;
    }

    if (!param.isMultidimensional) {
      // Say what the refusal COSTS: the value is gone and every reader keeps the old one. A flat
      // parameter here means nothing has registered it per dimension yet — usually a write that
      // arrived before registration.
      console.warn(
        `[ParameterManager] setDimensionValue('${paramName}', '${dimensionId}') dropped ${value}: ` +
        `the parameter is still flat, so nothing was stored and readers keep the previous value.`,
      );
      return false;
    }

    const dimensionState = param.dimensions!.get(dimensionId);
    
    if (!dimensionState) {
      console.warn(`[ParameterManager] setDimensionValue: Dimension '${dimensionId}' not found for parameter '${paramName}'.`);
      return false;
    }

    const now = Date.now();
    const updateIntent = resolveUpdateIntent(sourceController, options);

    if (acceptsWrite(dimensionState, sourceController, priority, now)) {
      // Apply transformations
      const transformedValue = param.inputTransform(value);
      const clampedValue = Math.min(dimensionState.max, Math.max(dimensionState.min, transformedValue));
      const roundedValue = Number(clampedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
      const normalizedValue = Number(this.normalize(roundedValue, dimensionState.min, dimensionState.max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));

      const valueChanged = dimensionState.value !== roundedValue;
      const shouldNotifyUnchanged = options?.notifyIfUnchanged === true;
      if (valueChanged || shouldNotifyUnchanged) {
        if (valueChanged) {
          dimensionState.value = roundedValue;
          dimensionState.normalizedValue = normalizedValue;
        }
        recordWriteArbitration(dimensionState, sourceController, priority, now);
        const metadata = buildParameterChangeMeta({
          sourceController,
          priority,
          dimensionId,
          updateIntent,
          reason: valueChanged ? 'value-change' : 'unchanged-commit',
        });

        // Notify subscribers if this is the active dimension or they're listening to this specific dimension
        param.subscribers.forEach(({ controller, dimensionId: subDimensionId }) => {
          const shouldNotify = 
            (subDimensionId === null && dimensionId === param.activeDimensionId) || // Listening to active dimension
            (subDimensionId === dimensionId); // Listening to this specific dimension

          if (shouldNotify && (controller !== sourceController || param.isBidirectional)) {
            if (typeof controller.onParameterChanged === 'function') {
              const transformedValue = param.outputTransform(dimensionState.value);
              const formattedValue = Number(transformedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
              notifyController(controller, paramName, formattedValue, dimensionId, metadata);
            }
          }
        });
      }
      return true;
    }
    // Refused: a higher-priority write landed within the simultaneity window.
    return false;
  }

  /**
   * Gets the value for a specific dimension of a multidimensional parameter.
   * @public
   * @param {string} paramName - The name of the parameter.
   * @param {string} [dimensionId=null] - The dimension ID to get value from. If null, uses active dimension.
   * @returns {number|null} - The raw value or null if not found.
   * 
   * @example
   * const xValue = paramManager.getDimensionValue("x", "EW::I"); // -85
   */
  getDimensionValue(paramName: string, dimensionId: string | null = null): number | null {
    const param = this.parameters.get(paramName);
    
    if (!param) {
      console.warn(`[ParameterManager] getDimensionValue: Parameter '${paramName}' not found.`);
      return null;
    }

    if (!param.isMultidimensional) {
      return param.rawValue!; // Return regular parameter value
    }

    const targetDimensionId = dimensionId || param.activeDimensionId;
    const dimensionState = param.dimensions!.get(targetDimensionId!);

    return dimensionState ? dimensionState.value : null;
  }

  /**
   * The dimensions a multidimensional parameter keeps a value for — null for a single parameter or
   * one that does not exist. A cheap read (no copy of the parameter), for a caller that walks them.
   * @public
   * @param {string} paramName - The name of the parameter.
   * @returns {string[]|null}
   */
  getDimensionIds(paramName: string): string[] | null {
    const param = this.parameters.get(paramName);
    return param?.isMultidimensional ? [...param.dimensions!.keys()] : null;
  }

  /**
   * Sets the active dimension for all multidimensional parameters.
   * Notifies subscribers that are listening to the "active dimension".
   * @public
   * @param {string} dimensionId - The dimension ID to make active.
   * @returns {void}
   * 
   * @example
   * paramManager.setActiveDimension("EW::II");
   */
  setActiveDimension(dimensionId: string): void {
    //console.log(`[ParameterManager] Setting active dimension to: ${dimensionId}`);

    // Update active dimension for all multidimensional parameters
    this.parameters.forEach((param, paramName) => {
      if (param.isMultidimensional) {
        const previousDimensionId = param.activeDimensionId;
        
        if (previousDimensionId !== dimensionId) {
          param.activeDimensionId = dimensionId;
          //console.log(`[ParameterManager] Updated ${paramName}.activeDimensionId: ${previousDimensionId} → ${dimensionId}`);
          
          const dimensionState = param.dimensions!.get(dimensionId);
          
          if (dimensionState) {
            // Notify all subscribers listening to "active dimension" (dimensionId = null)
            param.subscribers.forEach(({ controller, dimensionId: subDimensionId }) => {
              if (subDimensionId === null) { // Only notify active dimension subscribers
                if (typeof controller.onParameterChanged === 'function') {
                  const transformedValue = param.outputTransform(dimensionState.value);
                  const formattedValue = Number(transformedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
                  const metadata = buildParameterChangeMeta({
                    dimensionId,
                    updateIntent: COMMIT_UPDATE_INTENT,
                    reason: 'active-dimension-change',
                  });
                  //console.log(`[ParameterManager] Notifying subscriber for ${paramName}: value=${formattedValue}, dimensionId=${dimensionId}`);
                  notifyController(controller, paramName, formattedValue, dimensionId, metadata);
                }
              }
            });
          }
        }
      }
    });
  }

  /**
   * Emits a range update event for a parameter.
   * Notifies all subscribed controllers about the new range.
   * @private
   * @param {string} name - The name of the parameter.
   * @param {number} min - The new minimum value.
   * @param {number} max - The new maximum value.
   *
   * @returns {void}
   *
   * @example
   * this.emitRangeUpdate('volume', 0, 100);
   */
  emitRangeUpdate(name: string, min: number, max: number): void {
    const param = this.parameters.get(name)!;
    param.subscribers.forEach(({ controller }) => {
      if (typeof controller.onRangeChanged === 'function') {
        controller.onRangeChanged(name, min, max);
      }
    });
    //console.debug(`[ParameterManager] Emitted range update for '${name}' with min=${min}, max=${max}`);
  }

  /**
   * Emits a value update event for a parameter.
   * Notifies all subscribed controllers about the new value.
   * @private
   * @param {string} name - The name of the parameter.
   * @param {number} value - The new transformed value.
   *
   * @returns {void}
   *
   * @example
   * this.emitValueUpdate('volume', 50);
   */
  emitValueUpdate(name: string, value: number): void {
    const param = this.parameters.get(name)!;
    const metadata = buildParameterChangeMeta({
      updateIntent: COMMIT_UPDATE_INTENT,
      reason: 'emit-value-update',
    });
    param.subscribers.forEach(({ controller }) => {
      if (typeof controller.onParameterChanged === 'function') {
        notifyController(controller, name, value, undefined, metadata);
      }
    });
    //console.debug(`[ParameterManager] Emitted value update for '${name}' with value=${value}`);
  }

  /**
   * Emits a scale update event for a parameter.
   * Notifies all subscribed controllers about the new scale type.
   * @private
   * @param {string} name - The name of the parameter.
   * @param {string} scale - The new scale type (e.g., "linear" or "logarithmic").
   *
   * @returns {void}
   *
   * @example
   * this.emitScaleUpdate('frequency', 'logarithmic');
   */
  emitScaleUpdate(name: string, scale: string): void {
    const param = this.parameters.get(name)!;
    param.subscribers.forEach(({ controller }) => {
      if (typeof controller.onScaleChanged === 'function') {
        controller.onScaleChanged(name, scale);
      }
    });
    //console.debug(`[ParameterManager] Emitted scale update for '${name}' with scale=${scale}`);
  }

  /**
   * Hand `controller` the parameter's current value the way a fresh subscription does.
   *
   * The one replay implementation, shared by {@link ParameterManager#subscribe} and by
   * {@link ParameterManager#attachPendingSubscribers}. It carries `reason: 'subscribe'`, which is
   * what tells a listener this is a replay and not somebody's edit — the room publisher and the
   * tempo bridge both drop it on exactly that test, so a replay must never reach them wearing any
   * other reason.
   * @private
   * @param {string} name - The parameter being replayed.
   * @param {Controller} controller - The controller to notify.
   * @param {string|null} dimensionId - The dimension the subscription named (null = active).
   * @returns {void}
   */
  replayToSubscriber(name: string, controller: ParameterController, dimensionId: string | null = null): void {
    const param = this.parameters.get(name);
    if (!param) return;
    if (param.isMultidimensional) {
      const targetDimensionId = dimensionId || param.activeDimensionId;
      const dimensionState = targetDimensionId ? param.dimensions!.get(targetDimensionId) : null;
      if (!dimensionState) return;
      const transformedValue = param.outputTransform(dimensionState.value);
      const metadata = buildParameterChangeMeta({
        dimensionId: targetDimensionId,
        updateIntent: COMMIT_UPDATE_INTENT,
        reason: 'subscribe',
      });
      controller.onParameterChanged?.(name, transformedValue, targetDimensionId, metadata);
      controller.onParameterChangedAny?.(name, transformedValue, targetDimensionId);
      return;
    }
    const transformedValue = param.outputTransform(param.rawValue!);
    const metadata = buildParameterChangeMeta({
      updateIntent: COMMIT_UPDATE_INTENT,
      reason: 'subscribe',
    });
    notifyController(controller, name, transformedValue, undefined, metadata);
  }

  /**
   * The full picture a controller needs to draw this parameter: its range and scale, then its
   * value. Delivered on EVERY new subscription, whether the parameter was already registered or
   * the subscription waited for it — one operation, one contract. Splitting them would mean a
   * controller that happened to mount a tick later than registration never heard its range and
   * sized itself on defaults.
   * @private
   * @param {string} name - The parameter being replayed.
   * @param {Controller} controller - The controller to notify.
   * @param {string|null} dimensionId - The dimension the subscription named (null = active).
   * @returns {void}
   */
  replayRegistrationToSubscriber(name: string, controller: ParameterController, dimensionId: string | null = null): void {
    const param = this.parameters.get(name);
    if (!param) return;
    controller.onRangeChanged?.(name, param.min, param.max);
    controller.onScaleChanged?.(name, param.scale);
    this.replayToSubscriber(name, controller, dimensionId);
  }

  /**
   * Attach every subscription parked while `name` did not exist yet (see
   * {@link ParameterManager#pendingSubscribers}), and replay the parameter's first value to it.
   *
   * Called from each registration path AFTER its own range/value emits, so a parked subscriber
   * gets exactly what it would have received had it subscribed a moment later — ONE notification,
   * marked as a replay. Attaching before those emits would instead hand it the registration as an
   * `emit-value-update`, which reads as an edit: in a shared session that published a booting
   * deck's local level to the whole room as if somebody had moved the fader.
   * @private
   * @param {string} name - The parameter that has just been registered.
   * @returns {void}
   */
  attachPendingSubscribers(name: string): void {
    const parked = this.pendingSubscribers.get(name);
    if (!parked) return;
    const param = this.parameters.get(name);
    // Nothing to attach TO: keep the park rather than clearing it. Dropping it here would discard
    // every waiting subscription silently and permanently — they would neither attach nor error.
    if (!param) return;
    this.pendingSubscribers.delete(name);
    parked.forEach((sub) => {
      param.subscribers.add(sub);
      this.replayRegistrationToSubscriber(name, sub.controller, sub.dimensionId);
    });
  }

  /**
   * Subscribes a controller to a parameter with a specified priority.
   * Controllers with higher priority (lower number) receive updates first.
   * @public
   * @param {Controller} controller - The controller subscribing to the parameter. Must implement callback methods.
   * @param {string} parameterName - The name of the parameter to subscribe to.
   * @param {number} [priority=Infinity] - The priority of the controller (1 is highest).
   * @param {string|null} [dimensionId=null] - For multidimensional parameters: null = active dimension, string = specific dimension.
   *
   * @returns {void}
   *
   * @throws Will log an error if the controller does not implement 'onParameterChanged'.
   *
   * @example
   * const controller = {
   *   onParameterChanged: (name, value, dimensionId) => { console.log(`${name} changed to ${value} in ${dimensionId}`); },
   *   onRangeChanged: (name, min, max) => {  },
   *   onScaleChanged: (name, scale) => {  },
   * };
   * const paramManager = new ParameterManager();
   * paramManager.subscribe(controller, 'x', 2, null); // Subscribe to active dimension
   * paramManager.subscribe(controller, 'x', 1, 'EW::II'); // Subscribe to specific dimension
   */
  subscribe(controller: ParameterController, parameterName: string, priority: number = Infinity, dimensionId: string | null = null): void {
    if (typeof controller.onParameterChanged !== 'function') {
      console.error(`Controller must implement 'onParameterChanged' method.`);
      return;
    }

    if (!this.parameters.has(parameterName)) {
      // PARK it — never invent the parameter here.
      //
      // A subscriber knows a parameter's NAME, never its range: this used to mint one on the spot
      // as `[0, 1]` at raw 0, which is not a placeholder but a live, readable value. A gain stage
      // caught in that window read as normalized 0, and a shared session publishes normalized —
      // so every peer denormalized it onto the real dB axis and landed at the bottom of the fader,
      // muting a freshly dealt deck for everyone but the player who dealt it.
      //
      // Registration is the only place a range is known, so the subscription waits for it. Nothing
      // is lost: `addParameter` / `addMultidimensionalParameter` attach whatever is parked and
      // replay to it, so a parked subscriber's first notification is the parameter's real first
      // value — the same one, marked the same way, that this call would have delivered.
      let parked = this.pendingSubscribers.get(parameterName);
      if (!parked) {
        parked = new Set<ParameterSubscription>();
        this.pendingSubscribers.set(parameterName, parked);
      }
      parked.add({ controller, priority, dimensionId });
      return;
    }

    this.parameters.get(parameterName)!.subscribers.add({ controller, priority, dimensionId });

    // Immediately hand the controller this parameter's range, scale and current value — the same
    // replay a subscription that had to wait for registration receives.
    this.replayRegistrationToSubscriber(parameterName, controller, dimensionId);
  }

  /**
   * Unsubscribes a controller from a parameter.
   * Removes the controller from the parameter's subscriber list.
   * @public
   * @param {object} controller - The controller to unsubscribe.
   * @param {string} parameterName - The name of the parameter to unsubscribe from.
   *
   * @returns {void}
   *
   * @example
   * paramManager.unsubscribe(controller, 'volume');
   */
  unsubscribe(controller: ParameterController, parameterName: string): void {
    // A subscription taken out before the parameter existed is still parked — drop it there, or a
    // voice torn down mid-boot would leave a dead controller waiting to be attached by a
    // registration that arrives after it.
    const parked = this.pendingSubscribers.get(parameterName);
    if (parked) {
      const kept = new Set([...parked].filter((sub) => sub.controller !== controller));
      if (kept.size) this.pendingSubscribers.set(parameterName, kept);
      else this.pendingSubscribers.delete(parameterName);
      if (kept.size < parked.size) return; // it was only ever parked — nothing attached to remove
    }

    if (this.parameters.has(parameterName)) {
      const param = this.parameters.get(parameterName)!;
      const initialSize = param.subscribers.size;
      param.subscribers = new Set(
        [...param.subscribers].filter((sub) => sub.controller !== controller)
      );
      if (param.subscribers.size < initialSize) {
        //console.debug(`[unsubscribe] Controller unsubscribed from '${parameterName}'`);
      } else {
        console.warn(`[unsubscribe] Controller was not subscribed to '${parameterName}'`);
      }
    } else {
      console.warn(`[unsubscribe] Parameter '${parameterName}' does not exist.`);
    }
  }

  /**
   * Updates the raw value of a parameter and notifies subscribers.
   * For multidimensional parameters, updates the active dimension.
   * Handles bidirectional updates if enabled and ensures priority rules.
   * @public
   * @param {string} parameterName - The name of the parameter to update.
   * @param {number} rawValue - The new raw value to set.
   * @param {object|null} [sourceController=null] - The controller making the change (optional).
   * @param {number} [priority=Infinity] - The priority of the update (1 is highest).
   *
   * @returns {boolean} Whether the write was accepted (false: locked, gated, unknown, or out-prioritised).
   *
   * @example
   * paramManager.setRawValue('volume', 75, controller, 1);
   * paramManager.setRawValue('x', -85, controller, 2); // Updates active dimension for multidimensional param
   */
  setRawValue(parameterName: string, rawValue: number, sourceController: ParameterSource = null, priority: number = Infinity, options: ParameterWriteOptions = {}): boolean {
    countWrite(parameterName, sourceController);
    if (this.lockedParams.has(parameterName)) return false;
    if (!this.writeAllowed(parameterName, sourceController)) return false;
    if (this.parameters.has(parameterName)) {
      const param = this.parameters.get(parameterName)!;
      const updateIntent = resolveUpdateIntent(sourceController, options);

      // Handle multidimensional parameters
      if (param.isMultidimensional) {
        ////console.log(`[ParameterManager] setRawValue('${parameterName}'): param.activeDimensionId = ${param.activeDimensionId}`);
        return this.setDimensionValue(
          parameterName,
          param.activeDimensionId!,
          rawValue,
          sourceController,
          priority,
          options,
        );
      }

      // Original single parameter logic
      const now = Date.now();

      if (acceptsWrite(param, sourceController, priority, now)) {
        // Apply inputTransform to the incoming rawValue
        const transformedRawValue = param.inputTransform(rawValue);

        const clampedRawValue = Math.min(param.max, Math.max(param.min, transformedRawValue)); // Clamp rawValue to the range
        const roundedRawValue = Number(clampedRawValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
        const normalizedValue = Number(this.normalize(roundedRawValue, param.min, param.max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));

        const valueChanged = param.rawValue !== roundedRawValue;
        const shouldNotifyUnchanged = options?.notifyIfUnchanged === true;
        if (valueChanged || shouldNotifyUnchanged) {
          if (valueChanged) {
            param.rawValue = roundedRawValue;
            param.normalizedValue = normalizedValue;
          }
          recordWriteArbitration(param, sourceController, priority, now);
          const metadata = buildParameterChangeMeta({
            sourceController,
            priority,
            updateIntent,
            reason: valueChanged ? 'value-change' : 'unchanged-commit',
          });

          //console.debug(`[setRawValue] Updated '${parameterName}' to rawValue=${param.rawValue}, normalizedValue=${param.normalizedValue}`);

          // Notify subscribers
          param.subscribers.forEach(({ controller }) => {
            if (controller !== sourceController || param.isBidirectional) {
              if (typeof controller.onParameterChanged === 'function') {
                // Apply the output transformation before notifying
                const transformedValue = param.outputTransform(param.rawValue!);
                const formattedValue = Number(transformedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
                //console.debug(`[setRawValue] Notifying controller of '${parameterName}' with value=${transformedValue}`);
                notifyController(controller, parameterName, formattedValue, undefined, metadata);
              } else {
                console.warn(`[setRawValue] Controller does not implement 'onParameterChanged' or 'onParameterChangedAny':`, controller);
              }
            }
          });
        }
        return true;
      }
      // Refused: a higher-priority write landed within the simultaneity window.
      return false;
    }
    console.warn(`[setRawValue] Parameter '${parameterName}' not found.`);
    return false;
  }

  /**
   * Sets the value from a controller by applying the inputTransform.
   * Facilitates controller-driven updates with priority handling.
   * @public
   * @param {string} parameterName - The name of the parameter to update.
   * @param {number} controllerValue - The normalized value from the controller [0, 1].
   * @param {object|null} [sourceController=null] - The controller making the change (optional).
   * @param {number} [priority=Infinity] - The priority of the update (1 is highest).
   *
   * @returns {void}
   *
   * @example
   * paramManager.setControllerValue('balance', 0.8, controller, 2);
   */
  setControllerValue(parameterName: string, controllerValue: number, sourceController: ParameterSource = null, priority: number = Infinity): void {
    if (this.lockedParams.has(parameterName)) return;
    if (this.parameters.has(parameterName)) {
      const param = this.parameters.get(parameterName)!;
      // Apply inputTransform to controllerValue to get rawValue
      const rawValue = param.inputTransform(controllerValue);
      this.setRawValue(parameterName, rawValue, sourceController, priority);
    } else {
      console.warn(`[ParameterManager] setControllerValue: Parameter '${parameterName}' not found.`);
    }
  }

  /**
   * Updates the normalized value of a parameter and notifies subscribers.
   * Converts normalized to raw before updating.
   * Handles priority and simultaneous updates.
   * @public
   * @param {string} parameterName - The name of the parameter to update.
   * @param {number} normalizedValue - The new normalized value to set [0, 1].
   * @param {object|null} [sourceController=null] - The controller making the change (optional).
   * @param {number} [priority=Infinity] - The priority of the update (1 is highest).
   *
   * @returns {void}
   *
   * @example
   * paramManager.setNormalizedValue('frequency', 0.75, controller, 1);
   */
  setNormalizedValue(parameterName: string, normalizedValue: number, sourceController: ParameterSource = null, priority: number = Infinity, options: ParameterWriteOptions = {}): void {
    countWrite(parameterName, sourceController);
    if (this.lockedParams.has(parameterName)) return;
    if (!this.writeAllowed(parameterName, sourceController)) return;
    if (this.parameters.has(parameterName)) {
      const param = this.parameters.get(parameterName)!;
      const updateIntent = resolveUpdateIntent(sourceController, options);

      const now = Date.now();

      if (acceptsWrite(param, sourceController, priority, now)) {
        // Denormalize the normalized value to rawValue
        const denormalizedValue = this.denormalize(normalizedValue, param.min, param.max);

        // Apply inputTransform to the denormalized value
        const transformedRawValue = param.inputTransform(denormalizedValue);

        const clampedRawValue = Math.min(param.max, Math.max(param.min, transformedRawValue)); // Clamp rawValue to the range
        const roundedRawValue = Number(clampedRawValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
        const updatedNormalizedValue = Number(this.normalize(roundedRawValue, param.min, param.max).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));


        const valueChanged = param.rawValue !== roundedRawValue || param.normalizedValue !== normalizedValue;
        const shouldNotifyUnchanged = options?.notifyIfUnchanged === true;

        if (valueChanged || shouldNotifyUnchanged) {
          if (valueChanged) {
            param.rawValue = roundedRawValue;
            param.normalizedValue = updatedNormalizedValue;
          }
          recordWriteArbitration(param, sourceController, priority, now);
          const metadata = buildParameterChangeMeta({
            sourceController,
            priority,
            updateIntent,
            reason: valueChanged ? 'value-change' : 'unchanged-commit',
          });


          // Notify subscribers
          param.subscribers.forEach(({ controller }) => {
            //console.debug(`[Notification Check] Controller: ${controller.constructor.name}, Source: ${sourceController?.constructor.name}`);
            if (controller !== sourceController || param.isBidirectional) {
                //console.debug(`[Notify Subscriber] Notifying '${controller.constructor.name}' for '${parameterName}' with value=${param.rawValue}`);
                if (typeof controller.onParameterChanged === 'function') {
                    const transformedValue = param.outputTransform(param.rawValue!);
                    const formattedValue = Number(transformedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
                    notifyController(controller, parameterName, formattedValue, undefined, metadata);
                } else {
                    console.warn(`[Notification Warning] Controller does not implement 'onParameterChanged':`, controller);
                }
            } else {
                //console.debug(`[Notification Skipped] SourceController matches and parameter is not bidirectional.`);
            }
        });
        } else {
          //console.debug(`[setNormalizedValue] No change in normalizedValue for '${parameterName}'. Update skipped.`);
        }
      } else {
        //console.debug(`[setNormalizedValue] Update for '${parameterName}' ignored due to priority or simultaneous threshold.`);
      }
    }
  }

  /**
   * Sets the parameter to the middle (normalized value of 0.5) directly,
   * without any priority or simultaneous logic.
   * @public
   * @param {string} parameterName - The name of the parameter to set to middle.
   *
   * @returns {void}
   *
   * @example
   * paramManager.setToMiddle('balance');
   */
  setToMiddle(parameterName: string): void {
    if (this.lockedParams.has(parameterName)) return;
    const param = this.parameters.get(parameterName);
    if (!param) {
      console.warn(`[setToMiddle] Parameter '${parameterName}' does not exist.`);
      return;
    }

    // Calculate the middle in raw terms
    const rawMid = Number(((param.min + param.max) / 2).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
    param.rawValue = rawMid;
    param.normalizedValue = Number(0.5.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));

    // Directly notify all subscribers (no checks)
    param.subscribers.forEach(({ controller }) => {
      if (typeof controller.onParameterChanged === 'function') {
        const transformedValue = param.outputTransform(param.rawValue!);
        const formattedValue = Number(transformedValue.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
        const metadata = buildParameterChangeMeta({
          updateIntent: COMMIT_UPDATE_INTENT,
          reason: 'set-to-middle',
        });
        notifyController(controller, parameterName, formattedValue, undefined, metadata);
      }
    });
  }

  /**
   * Retrieves the current raw value of a parameter.
   * For multidimensional parameters, returns the value of the active dimension.
   * @public
   * @param {string} parameterName - The name of the parameter.
   *
   * @returns {number|null} - The raw value of the parameter or null if it doesn't exist.
   *
   * @example
   * const rawVolume = paramManager.getRawValue('volume');
   * const xValue = paramManager.getRawValue('x'); // Returns active dimension's value
   */
  getRawValue(parameterName: string): number | null {
    const param = this.parameters.get(parameterName);
    if (!param) return null;
    
    if (param.isMultidimensional) {
      return this.getDimensionValue(parameterName, param.activeDimensionId);
    }
    
    return param.rawValue ?? null;
  }

  /**
   * Retrieves the current normalized value of a parameter.
   * For multidimensional parameters, returns the normalized value of the given dimension,
   * or of the active dimension when none is specified.
   * @public
   * @param {string} parameterName - The name of the parameter.
   * @param {string|null} [dimensionId=null] - Optional explicit dimension id for multidimensional params.
   *
   * @returns {number|null} - The normalized value of the parameter or null if it doesn't exist.
   *
   * @example
   * const normalizedVolume = paramManager.getNormalizedValue('volume');
   * const normalizedXActive = paramManager.getNormalizedValue('x');
   * const normalizedXDim2 = paramManager.getNormalizedValue('x', 'EW::II');
   */
  getNormalizedValue(parameterName: string, dimensionId: string | null = null): number | null {
    const param = this.parameters.get(parameterName);
    if (!param) return null;
    
    if (param.isMultidimensional) {
      const target = dimensionId || param.activeDimensionId;
      const dimensionState = target ? param.dimensions!.get(target) : null;
      return dimensionState ? dimensionState.normalizedValue : null;
    }
    
    return param.normalizedValue ?? null;
  }

  /**
   * Normalizes a raw value to a [0, 1] range based on min and max.
   * @private
   * @param {number} rawValue - The raw value to normalize.
   * @param {number} min - The minimum range.
   * @param {number} max - The maximum range.
   *
   * @returns {number} - The normalized value.
   *
   * @example
   * const normalized = paramManager.normalize(50, 0, 100); // returns 0.5
   */
  normalize(rawValue: number, min: number, max: number): number {
    const normalized = (rawValue - min) / (max - min);
    return Number(normalized.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
  }

  /**
   * Denormalizes a normalized value [0, 1] to the raw range.
   * @private
   * @param {number} normalizedValue - The normalized value to denormalize.
   * @param {number} min - The minimum range.
   * @param {number} max - The maximum range.
   *
   * @returns {number} - The denormalized raw value.
   *
   * @example
   * const raw = paramManager.denormalize(0.75, 0, 100); // returns 75
   */
  denormalize(normalizedValue: number, min: number, max: number): number {
    const raw = normalizedValue * (max - min) + min;
    return Number(raw.toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
  }

  /**
   * Lists all registered parameters with their current values and settings.
   * Useful for debugging and inspecting parameter states.
   * @public
   *
   * @returns {Array<Object>} - An array of parameter details.
   *
   * @example
   * const allParams = paramManager.listParameters();
   * console.log(allParams);
   */
  listParameters() {
    return Array.from(this.parameters.entries()).map(([name, param]) => ({
      name,
      rawValue: param.rawValue,
      normalizedValue: param.normalizedValue,
      min: param.min,
      max: param.max,
      isBidirectional: param.isBidirectional,
      lastPriority: param.lastPriority,
      subscribers: [...param.subscribers],
      scale: param.scale,
      inputTransform: param.inputTransform,
      outputTransform: param.outputTransform,
    }));
  }

  /**
   * Gets the details of a specific parameter by name.
   * Useful for accessing and debugging individual parameters.
   * @public
   * @param {string} paramName - The name of the parameter to retrieve.
   *
   * @returns {Object|null} - The parameter details or null if not found.
   *
   * @example
   * const volumeParam = paramManager.getParameter('volume');
   * const xParam = paramManager.getParameter('x'); // Includes dimension info if multidimensional
   * console.log(volumeParam);
   */
  getParameter(paramName: string) {
    if (this.parameters.has(paramName)) {
      const param = this.parameters.get(paramName)!;
      
      const baseInfo = {
        name: paramName,
        isBidirectional: param.isBidirectional,
        lastPriority: param.lastPriority,
        subscribers: [...param.subscribers],
        scale: param.scale,
        inputTransform: param.inputTransform,
        outputTransform: param.outputTransform,
        // Equilibrium (reset) value in raw units, set at registration (may be undefined for
        // params registered before this field existed). The numeric keypad resets to it.
        defaultValue: param.defaultValue,
      };

      if (param.isMultidimensional) {
        return {
          ...baseInfo,
          isMultidimensional: true,
          scope: param.scope,
          activeDimensionId: param.activeDimensionId,
          dimensions: Object.fromEntries(param.dimensions!),
          min: param.min,
          max: param.max,
          step: param.step,
        };
      } else {
        return {
          ...baseInfo,
          isMultidimensional: false,
          rawValue: param.rawValue,
          normalizedValue: param.normalizedValue,
          min: param.min,
          max: param.max,
        };
      }
    }
    return null; // Parameter not found
  }

  /**
   * new: add a raw delta to a parameter (single or multidimensional)
   */
  addDeltaValue(parameterName: string, deltaRaw: number, sourceController: ParameterSource = null, priority: number = Infinity, dimensionId: string | null = null): void {
    if (this.lockedParams.has(parameterName)) return;
    const param = this.parameters.get(parameterName);
    if (!param) {
      console.warn(`[ParameterManager] addDeltaValue: Parameter '${parameterName}' not found.`);
      return;
    }

    if (param.isMultidimensional) {
      const targetDim = dimensionId || param.activeDimensionId;
      const dimState = targetDim ? param.dimensions!.get(targetDim) : null;
      if (!dimState) {
        console.warn(`[ParameterManager] addDeltaValue: Dimension '${targetDim}' not found for '${parameterName}'.`);
        return;
      }
      const next = Number((dimState.value + deltaRaw).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
      this.setDimensionValue(parameterName, targetDim!, next, sourceController, priority);
      return;
    }

    const next = Number(((param.rawValue ?? 0) + deltaRaw).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
    this.setRawValue(parameterName, next, sourceController, priority);
  }

  /**
   * new: add a normalized delta [0..1] to a parameter (converted to raw delta by range)
   */
  addDeltaNormalized(parameterName: string, deltaNormalized: number, sourceController: ParameterSource = null, priority: number = Infinity, dimensionId: string | null = null): void {
    if (this.lockedParams.has(parameterName)) return;
    const param = this.parameters.get(parameterName);
    if (!param) {
      console.warn(`[ParameterManager] addDeltaNormalized: Parameter '${parameterName}' not found.`);
      return;
    }

    if (param.isMultidimensional) {
      const targetDim = dimensionId || param.activeDimensionId;
      const dimState = targetDim ? param.dimensions!.get(targetDim) : null;
      if (!dimState) {
        console.warn(`[ParameterManager] addDeltaNormalized: Dimension '${targetDim}' not found for '${parameterName}'.`);
        return;
      }
      const rawDelta = deltaNormalized * (dimState.max - dimState.min);
      const next = Number((dimState.value + rawDelta).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
      this.setDimensionValue(parameterName, targetDim!, next, sourceController, priority);
      return;
    }

    const rawDelta = deltaNormalized * (param.max - param.min);
    const next = Number(((param.rawValue ?? 0) + rawDelta).toFixed(PARAM_INTERNAL_PRECISION_DECIMALS));
    this.setRawValue(parameterName, next, sourceController, priority);
  }

  /**
   * new: alias matching the phrasing "set delta value"
   */
  setDeltaValue(parameterName: string, deltaRaw: number, sourceController: ParameterSource = null, priority: number = Infinity, dimensionId: string | null = null): void {
    this.addDeltaValue(parameterName, deltaRaw, sourceController, priority, dimensionId);
  }

  /**
   * Locks a parameter, silently rejecting all subsequent writes until unlocked.
   * Notifies all subscribers via `onParameterLocked(name, true)`.
   * @public
   * @param {string} parameterName - The name of the parameter to lock.
   */
  lockParameter(parameterName: string): void {
    if (this.lockedParams.has(parameterName)) return;
    this.lockedParams.add(parameterName);
    const param = this.parameters.get(parameterName);
    if (param) {
      param.subscribers.forEach(({ controller }) => {
        controller.onParameterLocked?.(parameterName, true);
      });
    }
  }

  /**
   * Unlocks a previously locked parameter, allowing writes again.
   * Notifies all subscribers via `onParameterLocked(name, false)`.
   * @public
   * @param {string} parameterName - The name of the parameter to unlock.
   */
  unlockParameter(parameterName: string): void {
    if (!this.lockedParams.has(parameterName)) return;
    this.lockedParams.delete(parameterName);
    const param = this.parameters.get(parameterName);
    if (param) {
      param.subscribers.forEach(({ controller }) => {
        controller.onParameterLocked?.(parameterName, false);
      });
    }
  }

  /**
   * Returns whether a parameter is currently locked.
   * @public
   * @param {string} parameterName - The name of the parameter.
   * @returns {boolean}
   */
  isParameterLocked(parameterName: string): boolean {
    return this.lockedParams.has(parameterName);
  }

  /**
   * Locks a specific dimension of a parameter.
   * Only writes targeting that dimensionId are rejected; other dimensions remain writable.
   * Notifies subscribers via `onParameterLocked(name, true, dimensionId)`.
   * @public
   * @param {string} parameterName
   * @param {string} dimensionId
   */
  lockParameterDimension(parameterName: string, dimensionId: string): void {
    if (!dimensionId) return;
    let dimSet = this.lockedDimensions.get(parameterName);
    if (!dimSet) {
      dimSet = new Set();
      this.lockedDimensions.set(parameterName, dimSet);
    }
    if (dimSet.has(dimensionId)) return;
    dimSet.add(dimensionId);
    const param = this.parameters.get(parameterName);
    if (param) {
      param.subscribers.forEach(({ controller }) => {
        controller.onParameterLocked?.(parameterName, true, dimensionId);
      });
    }
  }

  /**
   * Unlocks a specific dimension of a parameter.
   * @public
   * @param {string} parameterName
   * @param {string} dimensionId
   */
  unlockParameterDimension(parameterName: string, dimensionId: string): void {
    if (!dimensionId) return;
    const dimSet = this.lockedDimensions.get(parameterName);
    if (!dimSet || !dimSet.has(dimensionId)) return;
    dimSet.delete(dimensionId);
    if (dimSet.size === 0) this.lockedDimensions.delete(parameterName);
    const param = this.parameters.get(parameterName);
    if (param) {
      param.subscribers.forEach(({ controller }) => {
        controller.onParameterLocked?.(parameterName, false, dimensionId);
      });
    }
  }

  /**
   * Checks if a specific dimension of a parameter is locked.
   * Returns true if the whole parameter is locked OR the specific dimension is locked.
   * @public
   * @param {string} parameterName
   * @param {string} [dimensionId]
   * @returns {boolean}
   */
  isParameterDimensionLocked(parameterName: string, dimensionId?: string | null): boolean {
    if (this.lockedParams.has(parameterName)) return true;
    if (!dimensionId) return false;
    const dimSet = this.lockedDimensions.get(parameterName);
    return Boolean(dimSet && dimSet.has(dimensionId));
  }

  /**
   * new: return current x/y/z root params (raw values; for multidimensional, uses active dimension)
   */
  getActiveRootParams(): { x: number; y: number; z: number } {
    return {
      x: this.getRawValue('x') ?? 0,
      y: this.getRawValue('y') ?? 0,
      z: this.getRawValue('z') ?? 0,
    };
  }
}

/**
 * @example
 * // Example of subscribing a controller to a parameter
 * const controller = {
 *   onParameterChanged: (name, value, dimensionId) => {
 *     console.log(`Parameter ${name} changed to ${value}${dimensionId ? ` in ${dimensionId}` : ''}`);
 *   },
 *   onRangeChanged: (name, min, max) => {
 *     console.log(`Parameter ${name} range updated to min: ${min}, max: ${max}`);
 *   },
 *   onScaleChanged: (name, scale) => {
 *     console.log(`Parameter ${name} scale changed to ${scale}`);
 *   }
 * };
 * const paramManager = new ParameterManager();
 * 
 * // Subscribe to active dimension
 * paramManager.subscribe(controller, 'x', 2, null);
 * 
 * // Subscribe to specific dimension
 * paramManager.subscribe(controller, 'x', 1, 'EW::II');
 */
