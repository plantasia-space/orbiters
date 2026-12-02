import { AXIS_ROTATION_CONSTRAINTS } from '../../config/Constants';
import { voiceRegistry } from '../../voice/VoiceRegistry';
import OrbitersPlayMode from '../play/OrbitersPlayMode';
import { TOGGLE_PARAMS } from '../../audio/modules/toggleDriver';
import { LFO_ON_PARAMS, ENABLE_PARAMS, SENSOR_ENABLE_PARAMS } from '../../input/enableParams';
import { LFO_FIELD_SPECS, lfoParam } from '../../input/lfoBankModel';
import { BUS_DIMENSION_IDS } from '../../audio/mainBus';
import { WORLD_DIMENSION_KEYS } from '../../rack/constants';
import { setSkyWorld } from '../../world/SceneSpace';
import type * as THREE from 'three';

/** The on/off switches kept per dimension: the jam toggles, the axes' LFO outputs and the sensor enables. */
const SWITCH_PARAMS = Object.freeze([...TOGGLE_PARAMS, ...ENABLE_PARAMS]);
/**
 * The switches a load turns off. Not the sensors: a sensor is somebody's phone in their hand, and
 * that player's switch stays theirs across what the deck is playing.
 */
const RESET_ON_LOAD = Object.freeze([...TOGGLE_PARAMS, ...LFO_ON_PARAMS]);

const AXES = ['x', 'y', 'z'];
const WORLD_DIMENSIONS = WORLD_DIMENSION_KEYS;
const AXIS_CONSTRAINTS = AXIS_ROTATION_CONSTRAINTS as { min: number; max: number; equilibrium?: number; step?: number };
const AXIS_MIN = AXIS_CONSTRAINTS.min;
const AXIS_MAX = AXIS_CONSTRAINTS.max;
const AXIS_EQ = AXIS_CONSTRAINTS.equilibrium ?? 0;
const AXIS_STEP = AXIS_CONSTRAINTS.step ?? 0.01;

/** The slice of ParameterManager edit mode drives. */
interface EditModeParameterManager {
  addMultidimensionalParameter(
    name: string,
    dimensionIds: readonly string[],
    defaultValue: number,
    min: number,
    max: number,
    options: Record<string, unknown>,
  ): void;
  getDimensionValue(name: string, dimensionId: string): unknown;
  getParameter(name: string): { isMultidimensional?: boolean } | null;
  setDimensionValue(name: string, dimensionId: string, value: number, source: unknown, priority: number): boolean;
  setActiveDimension(dimensionId: string): void;
}

/** A dimension as the selector, the keys and the play capabilities list it. */
interface DimensionEntry {
  id: string;
  label: string;
}

/** What a mode switch hands edit mode: the track and the scene its world loads into. */
interface EditContext {
  trackData?: { entangledWorld?: unknown } | null;
  entangledWorld?: unknown;
  scene?: unknown;
  graphicsPreference?: string;
  [key: string]: unknown;
}

/** The voice's frame loop, which ticks the Studio world's host star. */
interface FrameLoop {
  addRenderCallback: (callback: () => void) => unknown;
  removeRenderCallback: (callback: () => void) => unknown;
}

interface EditModeOptions {
  worldManager?: unknown;
  parameterManager?: EditModeParameterManager | null;
  voiceId?: string | null;
  frames?: FrameLoop | null;
  getMainLevel?: (() => number) | null;
}

type DimensionChangeSource = 'internal' | 'external' | 'defaults';

/**
 * The voice's dimension owner, and the Studio's edit mode: which of the World's dimensions exist and
 * which is active, the per-dimension parameters (axes, switches, the LFO bank), and the world the
 * Studio edits on. Play mode asks it about dimensions too.
 */
export class OrbitersEditMode {
  worldManager: unknown;
  paramManager: EditModeParameterManager | null;
  isActive: boolean;
  lastContext: EditContext | null;
  dimensionList: DimensionEntry[];
  activeDimensionId: string;
  private _frames: FrameLoop | null;
  private _getMainLevel: (() => number) | null;
  private _voiceId: string | null;
  private _worldLoader: OrbitersPlayMode | null;
  private _pendingWorldLoader: OrbitersPlayMode | null = null;
  private _enabledDimensionIds: Set<string> | null;
  private _enabledDimensionsKey: string | null = null;
  private _lastEmittedDimensionId: string | null;

  constructor({ worldManager, parameterManager = null, voiceId = null, frames = null, getMainLevel = null }: EditModeOptions = {}) {
    this.worldManager = worldManager;
    // Handed to the world loader so the Studio's world shows the same host star play mode does.
    this._frames = frames;
    this._getMainLevel = getMainLevel;
    this.isActive = false;
    this.lastContext = null;
    // The owning voice's ParameterManager, injected via the mode controller (DI).
    this.paramManager = parameterManager;
    // This voice's id, stamped onto the dimension-changed event so the per-tile React surfaces
    // re-read only on THEIR voice's switch — not a sibling tile's. Null for single-orbiter.
    this._voiceId = voiceId;
    this._worldLoader = null;
    this.dimensionList = WORLD_DIMENSIONS.map((id) => ({ id, label: id }));
    this.activeDimensionId = WORLD_DIMENSIONS[0];
    // The dimensions switched on (setEnabledDimensionCount), or null: all of them.
    this._enabledDimensionIds = null;
    this._lastEmittedDimensionId = null;
  }

  getAvailableDimensions(): DimensionEntry[] {
    return this.dimensionList
      .filter((entry) => this._isDimensionEnabled(entry.id))
      .map((entry) => ({ id: entry.id, label: entry.label }));
  }

  /**
   * How many dimensions are switched on — always the first ones: only the last can go off (the
   * Studio's rack) — or null for all. An off dimension is not offered (the keys, MIDI, the selector
   * and the play capabilities all read `getAvailableDimensions`) and can't be made active. If the
   * active one goes off, the last one still on takes over.
   */
  setEnabledDimensionCount(count: number | null): void {
    const all = this.dimensionList.map((entry) => entry.id);
    const next = typeof count === 'number' && Number.isInteger(count) ? all.slice(0, Math.max(1, count)) : null;
    const key = next ? next.join('|') : null;
    if (key === this._enabledDimensionsKey) return;
    this._enabledDimensionsKey = key;
    const enabled = next ? new Set(next) : null;
    this._enabledDimensionIds = enabled;
    if (next?.length && enabled && !enabled.has(this.activeDimensionId)) {
      this.setActiveDimension(next[next.length - 1]);
      return;
    }
    // The list changed: whatever lists the dimensions reads it again.
    this._dispatchDimensionChange({ source: 'external', force: true });
  }

  _isDimensionEnabled(dimensionId: string): boolean {
    return !this._enabledDimensionIds || this._enabledDimensionIds.has(dimensionId);
  }

  getActiveDimensionId(): string {
    return this.activeDimensionId;
  }

  setActiveDimension(newDimensionId: string): boolean {
    if (this.activeDimensionId === newDimensionId || !this._isDimensionEnabled(newDimensionId)) {
      return false;
    }
    this.activeDimensionId = newDimensionId;
    this.paramManager?.setActiveDimension(newDimensionId);
    this._dispatchDimensionChange({ source: 'external', force: true });
    return true;
  }

  /**
   * A loaded Orbiter starts with every switch off, in every dimension (and the Moon's and the Star's
   * axes at rest): switches are never saved, so a toggle left on in the last track must not engage
   * this rack's mappings (a bypass among them), and an LFO output left on must not start moving
   * this Orbiter's axes.
   */
  _resetToggles(): void {
    const pm = this.paramManager;
    if (!pm) return;
    // The Moon's and the Star's axes start at rest: nothing saves where they were left.
    for (const axis of AXES) {
      for (const id of BUS_DIMENSION_IDS) {
        if (Number(pm.getDimensionValue(axis, id) ?? AXIS_EQ) !== AXIS_EQ) pm.setDimensionValue(axis, id, AXIS_EQ, this, 0);
      }
    }
    for (const name of RESET_ON_LOAD) {
      // The Moon's and the Star's toggles too: every body's switches start off.
      const moonAndStar = TOGGLE_PARAMS.includes(name) ? BUS_DIMENSION_IDS : [];
      for (const id of [...WORLD_DIMENSIONS, ...moonAndStar]) {
        // Priority 0: a load's reset wins over any write still in the simultaneous window.
        if (Number(pm.getDimensionValue(name, id) ?? 0) !== 0) pm.setDimensionValue(name, id, 0, this, 0);
      }
    }
  }

  /**
   * Register the per-dimension parameters (the axes, the switches, the LFO bank) in every dimension,
   * and make the active dimension ParameterManager's. Idempotent: re-registration keeps each
   * dimension's value.
   */
  registerParameters(): void {
    const pm = this.paramManager;
    if (!pm) return;

    AXES.forEach((axis) => {
      pm.addMultidimensionalParameter(axis, WORLD_DIMENSIONS, AXIS_EQ, AXIS_MIN, AXIS_MAX, {
        isBidirectional: true,
        step: AXIS_STEP,
        scope: 'DIMENSION',
      });
      // The LFO bank: each LFO's definition at its home (this axis, in its dimension), and this axis's
      // connection to it per dimension (its Offset, an axis value; an axis always reads its own LFO).
      // The on/off is a switch, below.
      for (const [field, spec] of Object.entries(LFO_FIELD_SPECS)) {
        pm.addMultidimensionalParameter(lfoParam(axis, field as keyof typeof LFO_FIELD_SPECS), WORLD_DIMENSIONS, spec.default, spec.min, spec.max, {
          isBidirectional: true,
          step: spec.step,
          scope: 'DIMENSION',
          ...(spec.logarithmic ? { scale: 'logarithmic' } : {}),
        });
      }
      pm.addMultidimensionalParameter(lfoParam(axis, 'offset'), WORLD_DIMENSIONS, AXIS_EQ, AXIS_MIN, AXIS_MAX, {
        isBidirectional: true,
        step: AXIS_STEP,
        scope: 'DIMENSION',
      });
    });

    // The jam panel's toggles, every line, and the LFO outputs and sensor enables, per dimension like the axes:
    // a flip lands in the dimension it was made in, and a room or a capability naming a dimension
    // reaches it.
    SWITCH_PARAMS.forEach((name) => {
      pm.addMultidimensionalParameter(name, WORLD_DIMENSIONS, 0, 0, 1, {
        isBidirectional: true,
        step: 1,
        scope: 'DIMENSION',
      });
    });

    // The Moon's and the Star's axes and toggles: the same parameters, in their own dimensions
    // (`moon:I` …), so a hand, MIDI, a room peer or a Star axis moves them through the same
    // arbitration as the World's, and the voice's drivers follow them the same way. They stay out of
    // `dimensionList`: the keys, MIDI dimension switching and the selector walk the World's alone.
    // No LFO output on their axes: that stays the World's (their modules may read the bank). The sensor
    // switches are theirs too, so the paired phone can drive the picked body's axes.
    AXES.forEach((axis) => {
      pm.addMultidimensionalParameter(axis, BUS_DIMENSION_IDS, AXIS_EQ, AXIS_MIN, AXIS_MAX, {
        isBidirectional: true,
        step: AXIS_STEP,
        scope: 'DIMENSION',
      });
    });
    [...TOGGLE_PARAMS, ...SENSOR_ENABLE_PARAMS].forEach((name) => {
      pm.addMultidimensionalParameter(name, BUS_DIMENSION_IDS, 0, 0, 1, {
        isBidirectional: true,
        step: 1,
        scope: 'DIMENSION',
      });
    });

    // The bank may have been handed this Orbiter's LFOs before the parameters above existed: it writes
    // them now. THIS voice's bank, never getActive()'s — a sibling tile must not be written from here.
    const voice = this._voiceId ? voiceRegistry.get(this._voiceId) : voiceRegistry.getActive();
    voice?.lfoBank?.registered?.();
    pm.setActiveDimension(this.activeDimensionId);
  }

  async activate(context: EditContext = {}): Promise<boolean> {
    this.isActive = true;
    this.lastContext = context;
    this.registerParameters();
    this._resetToggles();
    await this._loadWorld(context);
    this._dispatchDimensionChange({ source: 'defaults', force: true });
    return true;
  }

  /** The voice is going away: free the Studio world's host star (see `OrbitersPlayMode.disposeStar`). */
  disposeStar(): void {
    this._worldLoader?.disposeStar();
    // A world still loading is reached too: its load sees it was dropped and deactivates what it built.
    const pending = this._pendingWorldLoader;
    this._pendingWorldLoader = null;
    pending?.disposeStar();
  }

  async deactivate(): Promise<void> {
    this.isActive = false;
    await this._dropWorld();
  }

  /**
   * The world goes: the one loaded, and one still loading (superseded, so its own load deactivates
   * what it built when it lands, and only there).
   */
  private async _dropWorld(): Promise<void> {
    this._pendingWorldLoader = null;
    const loader = this._worldLoader;
    this._worldLoader = null;
    try {
      await loader?.deactivate(this.lastContext ?? {});
    } catch (err) {
      console.warn('[OrbitersEditMode] Failed to deactivate world loader', err);
    }
  }

  /** Performance mode on: the Studio's world goes, the mode stays (`refresh` brings it back). */
  async shedWorld(): Promise<void> {
    await this._dropWorld();
  }

  async refresh(context: EditContext = {}): Promise<boolean> {
    this.lastContext = context || this.lastContext || {};
    await this._loadWorld(this.lastContext);
    return true;
  }

  _dispatchDimensionChange({ source = 'internal', force = false }: { source?: DimensionChangeSource; force?: boolean } = {}): void {
    if (typeof document === 'undefined') return;
    const currentId = this.activeDimensionId;
    if (!force && this._lastEmittedDimensionId === currentId) return;
    this._lastEmittedDimensionId = currentId;
    try {
      document.dispatchEvent(
        new CustomEvent('orbiters:dimension-changed', {
          detail: {
            activeDimensionId: currentId,
            label: currentId,
            dimension: { id: currentId, label: currentId },
            source,
            // The voice this switch belongs to (null single-orbiter) so per-tile React
            // surfaces ignore sibling tiles' dimension switches.
            voiceId: this._voiceId,
          },
        }),
      );
    } catch (error) {
      console.warn('[OrbitersEditMode] Failed to dispatch dimension change event:', error);
    }
  }

  async _loadWorld(context: EditContext = {}): Promise<boolean> {
    const world = context.trackData?.entangledWorld || context.entangledWorld;
    if (!this.worldManager || !world) {
      return false;
    }
    setSkyWorld(context.scene as THREE.Scene | undefined, world);

    if (this._worldLoader) {
      try {
        await this._worldLoader.deactivate(context);
      } catch (err) {
        console.warn('[OrbitersEditMode] Failed to deactivate previous world loader', err);
      }
      this._worldLoader = null;
    }

    const loader = new OrbitersPlayMode({
      worldManager: this.worldManager,
      scene: context.scene,
      frames: this._frames ?? undefined,
      getMainLevel: this._getMainLevel ?? undefined,
    });

    // One load at a time: a newer load (or the voice's teardown) supersedes this one, which then
    // deactivates what it built instead of adopting it — so no star is left in the scene unowned.
    this._pendingWorldLoader?.deactivate(context).catch(() => {});
    this._pendingWorldLoader = loader;

    let success = false;
    try {
      success = await loader.activate({
        ...context,
        graphicsPreference: context.graphicsPreference || 'high',
      });
    } catch (err) {
      console.warn('[OrbitersEditMode] Failed to load entangled world for edit mode:', err);
      success = false;
    }

    const superseded = this._pendingWorldLoader !== loader;
    if (!superseded) this._pendingWorldLoader = null;
    if (success && !superseded) {
      this._worldLoader = loader;
      return true;
    }

    try {
      await loader.deactivate(context);
    } catch {
      // ignore cleanup errors
    }
    return false;
  }
}

export default OrbitersEditMode;
