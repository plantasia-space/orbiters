/**
 * @file src/input/midi/engine/targets.ts
 * @description The mappable controls: each registered control's element and its descriptor.
 *
 * A React control hands its descriptor over when it registers (`registerMidiLearnTarget`), and it
 * is the truth from then on. The bindings themselves live in the slices (`ScopedMidiMap`) and the
 * runtime binding store (`store.ts`).
 */

/** Where a control's bindings are kept when it names the place itself (a shell action's collection). */
export interface PersistenceScope {
  scope: string;
  entityId: string;
}

export interface MidiTargetDescriptor {
  widgetId?: string;
  componentId?: string | null;
  /** The component part of the control's keys (`layered:<componentKey>|…`). */
  componentKey?: string | null;
  /** The control's key when it is not dimension-scoped. */
  baseParamId?: string | null;
  /** Names an older build saved this control's binding under. */
  legacyKeys?: string[];
  /** The tile the control belongs to; null on a single-Orbiter page. */
  voiceId?: string | null;
  /** The dimension a Moon's or Star's control always speaks for, whatever is in view. */
  pinnedDimensionId?: string | null;
  persistenceScope?: PersistenceScope | null;
  scope?: string | null;
  /** One binding per dimension (and stack) rather than one for the control. */
  supportsLayers?: boolean;
  componentType?: string | null;
  /** 'trigger': an action with no value to show back on the controller. */
  kind?: 'trigger' | null;
  axis?: string | null;
  min?: number | null;
  max?: number | null;
  defaultValue?: unknown;
  /** Handed over by the control itself, never re-read from the DOM. */
  pinned?: boolean;
}

/** What a React control registers with (`ScopedMidiBinding` in the engine's types). */
export interface TargetRegistration {
  id: string;
  element: HTMLElement;
  componentId: string;
  componentType?: string | null;
  scope?: 'DIMENSION' | 'GLOBAL';
  voiceId?: string | null;
  dimensionId?: string | null;
  axis?: string | null;
  min?: number;
  max?: number;
  persistenceScope?: { scope?: string; entityId?: string } | null;
  onTrigger?: () => void;
  onToggle?: () => void;
  selectCount?: number;
  onSelectIndex?: (index: number) => void;
  selectIndex?: () => number;
  onValue?: (midiValue: number) => void;
  valuePosition?: () => number | null;
}

/**
 * Each control's canonical scoped-state shape (the uiComponents blueprints): a knob `{ value }`, a
 * param or slider a number, a switch a boolean. The shape gates the parameter write and shapes the
 * stored state; a wrong one would corrupt it on the next restore.
 */
const DEFAULT_VALUE_BY_TYPE: Record<string, unknown> = { knob: { value: 0 }, slider: 0, param: 0, switch: false, toggle: false };

/** The descriptor a React control's registration stands for. */
export function descriptorOf(registration: TargetRegistration): MidiTargetDescriptor {
  const componentType = registration.componentType || null;
  const scope = registration.scope || 'DIMENSION';
  const explicit = registration.persistenceScope;
  return {
    widgetId: registration.id,
    componentId: registration.componentId,
    componentKey: registration.componentId,
    baseParamId: registration.componentId,
    legacyKeys: [],
    // The tile the control belongs to: a CC drives the Orbiter it was mapped on, not the one in focus.
    voiceId: registration.voiceId ?? null,
    pinnedDimensionId: registration.dimensionId ?? null,
    persistenceScope: explicit?.scope && explicit?.entityId ? { scope: explicit.scope, entityId: explicit.entityId } : null,
    scope,
    supportsLayers: scope === 'DIMENSION',
    componentType,
    // Actions with nothing to show back on a motorized fader or a ring.
    kind: componentType === 'kick' || componentType === 'value' ? 'trigger' : null,
    axis: registration.axis || null,
    min: Number.isFinite(registration.min) ? (registration.min as number) : null,
    max: Number.isFinite(registration.max) ? (registration.max as number) : null,
    defaultValue: componentType && componentType in DEFAULT_VALUE_BY_TYPE ? DEFAULT_VALUE_BY_TYPE[componentType] : 0,
    pinned: true,
  };
}

export class MidiTargets {
  readonly elements = new Map<string, HTMLElement>();
  private readonly descriptors = new Map<string, MidiTargetDescriptor>();

  /** A React control: the descriptor it hands over is the truth. */
  registerDescriptor(id: string, element: HTMLElement, descriptor: MidiTargetDescriptor): void {
    this.elements.set(id, element);
    this.descriptors.set(id, descriptor);
  }

  unregister(id: string): void {
    this.elements.delete(id);
    this.descriptors.delete(id);
  }

  element(id: string): HTMLElement | null {
    return this.elements.get(id) ?? null;
  }

  descriptor(id: string): MidiTargetDescriptor | null {
    return this.descriptors.get(id) ?? null;
  }

  allDescriptors(): Iterable<MidiTargetDescriptor> {
    return this.descriptors.values();
  }
}
