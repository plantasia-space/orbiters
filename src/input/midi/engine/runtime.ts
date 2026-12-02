/**
 * @file src/input/midi/engine/runtime.ts
 * @description Controls, their saved bindings and the binding store, kept in step.
 *
 * - A control registers (a React control with its descriptor, a page control with its attributes) and
 *   is hydrated: projected from its own slice into the store, and its binding in view painted on its
 *   badge. A slice it needs that is not loaded yet is fetched, and hydrates it when it lands.
 * - A learn writes the control's slice; a clear deletes from it. The slice tells, and every control
 *   of that slice answering the changed key is hydrated again — every tile showing that Orbiter.
 * - The dimension in view changing moves each control's record in view, nothing else.
 * - The Collection/Orbiter choice changing re-hydrates every control from the slice it now reads.
 */
import { lookupComponentMetadataByKey, parseLayeredKey } from '../uiComponents';
import { stripSlotQualifier } from '../sliceKeys';
import { isNoteInputKey } from '../../notes/noteInputs';
import { makeBinding, type MidiBinding } from './binding';
import { projectTarget, targetKey, type BindingStore } from './store';
import { descriptorOf, type MidiTargetDescriptor, type MidiTargets, type TargetRegistration } from './targets';
import type { MidiScope, StackContext } from './scope';
import type { MidiIndicators } from './indicators';
import type { MidiDispatch } from './dispatch';

/** The slice store (`ScopedMidiMap.ts`), as much of it as this reads and writes. */
export interface SliceStore {
  bindingsFor(scopeKey: string | null): Map<string, MidiBinding> | null;
  hasLoaded(scopeKey: string): boolean;
  setBinding(scopeKey: string, paramKey: string, binding: MidiBinding): void;
  deleteBinding(scopeKey: string, paramKey: string): boolean;
  subscribe(listener: (scopeKey: string, paramKey: string) => void): () => void;
}

export interface RuntimeDeps {
  targets: MidiTargets;
  store: BindingStore;
  scope: MidiScope;
  slices: SliceStore;
  indicators: MidiIndicators;
  dispatch: MidiDispatch;
  /** One slice's load, shared by every control that asks before it lands. */
  loadOnce(scopeKey: string): Promise<void>;
  /** Take a binding off the server. */
  removeSaved(identifier: string, key: string): void;
  /** A dimension's MIDI From changed in a slice. */
  noteInputsChanged(): void;
  /** What is bound changed (feedback goes out only while something is). */
  bindingsChanged(reason: string): void;
  /** The learn overlays: placed on a new control, re-placed when one goes, re-tinted on a scope switch. */
  overlays: { ensure(element: HTMLElement): void; refresh(): void; refreshTints(): void };
  learning(): boolean;
}

export class MidiRuntime {
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: RuntimeDeps) {
    this.unsubscribe = deps.slices.subscribe((scopeKey, paramKey) => {
      if (isNoteInputKey(stripSlotQualifier(paramKey))) deps.noteInputsChanged();
      else this.hydrateSiblings(scopeKey, paramKey);
    });
  }

  dispose(): void {
    this.unsubscribe();
  }

  /** A control's runtime key in the stack and dimension its own voice shows. */
  keyOf(descriptor: MidiTargetDescriptor | null, context?: StackContext): string | null {
    return targetKey(descriptor, context ?? this.deps.scope.stackContextFor(descriptor?.voiceId ?? null));
  }

  isMapped(widgetId: string): boolean {
    return this.deps.store.active(widgetId) !== null;
  }

  /**
   * A React control, from its typed record. Its actions are kept for dispatch, it is hydrated, its
   * slice fetched if it is not loaded, and an element-id binding from the page controls it replaced
   * is cleared (it would shadow this one and bypass the parameter's curve; the player learns again).
   */
  registerTarget(registration: TargetRegistration): void {
    const { id, element } = registration;
    if (!element.hasAttribute?.('data-automatable')) element.setAttribute?.('data-automatable', 'true');
    this.deps.dispatch.registerActions(id, registration);
    const descriptor = descriptorOf(registration);
    this.deps.targets.registerDescriptor(id, element, descriptor);
    this.hydrate(id, element);
    this.ensureSlice(descriptor, id, element);
    this.clearShadowingPageBindings(registration.componentId, this.deps.scope.scopeKeyFor(descriptor));
    this.deps.overlays.ensure(element);
  }

  /** A control unmounting: its actions, records and badge go; its saved bindings stay for its return. */
  unregister(id: string): void {
    this.deps.dispatch.unregisterActions(id);
    this.deps.targets.unregister(id);
    this.deps.store.delete(id);
    this.deps.indicators.detach(id);
    if (this.deps.learning()) this.deps.overlays.refresh();
    this.deps.bindingsChanged('unregistered');
  }

  /**
   * Hydrate one control from its own slice: project it into the store (moving a binding saved under
   * an older key to the one it belongs under now), then paint its binding in view.
   */
  hydrate(widgetId: string, element: HTMLElement | null = this.deps.targets.element(widgetId)): void {
    const descriptor = this.deps.targets.descriptor(widgetId);
    if (!element || !descriptor) return;
    this.deps.scope.stampTint(element, descriptor);
    const saved = this.deps.scope.bindingsFor(descriptor, this.deps.slices);
    const { records, activeKey, migrations } = projectTarget(widgetId, descriptor, this.deps.scope.stackContextFor(descriptor.voiceId ?? null), saved);
    // In place, without telling: the slice's next save takes the new key to the server.
    migrations.forEach(({ from, to, binding }) => {
      saved?.delete(from);
      saved?.set(to, binding);
    });
    this.deps.store.set(widgetId, records, activeKey);
    this.deps.indicators.show(widgetId, descriptor, element);
    this.deps.bindingsChanged('hydrated');
  }

  /** Every registered control (a load landed, someone else sat down). */
  hydrateAll(): void {
    this.deps.noteInputsChanged();
    this.deps.targets.elements.forEach((element, widgetId) => this.hydrate(widgetId, element));
  }

  /**
   * A slice changed (a learn, a clear): every control of that slice answering the changed key is
   * hydrated again. A dimension control answers by component; any other by its own key, which for a
   * page control is not its component's.
   */
  hydrateSiblings(scopeKey: string, paramKey: string): void {
    if (!scopeKey) return;
    const runtimeKey = stripSlotQualifier(paramKey);
    const changed = parseLayeredKey(runtimeKey)?.componentKey || runtimeKey;
    this.deps.targets.elements.forEach((element, widgetId) => {
      const descriptor = this.deps.targets.descriptor(widgetId);
      if (!descriptor) return;
      const component = descriptor.componentKey || descriptor.baseParamId || widgetId;
      if (component !== changed && descriptor.baseParamId !== changed) return;
      if (this.deps.scope.scopeKeyFor(descriptor) !== scopeKey) return;
      this.hydrate(widgetId, element);
    });
  }

  /** The dimension in view changed: each control's record in view moves, and its badge with it. */
  dimensionChanged(): void {
    this.deps.store.widgetIds().forEach((widgetId) => {
      const descriptor = this.deps.targets.descriptor(widgetId);
      if (!descriptor?.supportsLayers) return;
      this.deps.store.setActiveKey(widgetId, this.keyOf(descriptor));
      this.deps.indicators.show(widgetId, descriptor);
    });
    this.deps.dispatch.dimensionChanged();
  }

  /**
   * The Collection/Orbiter choice changed: it decides which slice every stage control reads and
   * writes. Each control's tint changes at once (the one thing the switch has to show), the slices
   * the new choice needs are fetched, and every control is re-keyed.
   */
  scopeChanged(): void {
    this.deps.targets.elements.forEach((element, widgetId) => {
      const descriptor = this.deps.targets.descriptor(widgetId);
      if (!descriptor) return;
      this.deps.scope.stampTint(element, descriptor);
      this.ensureSlice(descriptor, widgetId, element);
    });
    this.hydrateAll();
    this.deps.overlays.refreshTints();
    this.deps.indicators.refreshScopeTints();
  }

  /**
   * Bind a control to a MIDI control: written to its own slice only, at gesture time (so a fetch in
   * flight lands stale), and the control hydrated from it.
   */
  bind(widgetId: string, parts: Partial<MidiBinding>): boolean {
    const binding = makeBinding(parts);
    const descriptor = this.deps.targets.descriptor(widgetId);
    const key = this.keyOf(descriptor);
    const scopeKey = this.deps.scope.scopeKeyFor(descriptor);
    if (!binding || !key || !scopeKey) {
      console.warn(`[MIDI] Cannot map '${widgetId}' to channel ${parts.channel}, number ${parts.cc}.`);
      return false;
    }
    this.deps.slices.setBinding(scopeKey, this.deps.scope.sliceKeyFor(descriptor, key) as string, binding);
    this.hydrate(widgetId);
    return true;
  }

  /**
   * Clear a control's binding. On a dimension control, the one its badge shows (the dimension it was
   * last touched or seen on), or every one when the badge names a dimension it has none on.
   * @returns the runtime keys cleared.
   */
  clear(widgetId: string, badge: { stackId?: string; dimensionId?: string } | null): string[] {
    const descriptor = this.deps.targets.descriptor(widgetId);
    const scopeKey = this.deps.scope.scopeKeyFor(descriptor);
    if (!descriptor || !scopeKey || !this.isMapped(widgetId)) return [];
    const keys = this.deps.store.recordsOf(widgetId).map((record) => record.key);
    let removed = keys;
    if (descriptor.supportsLayers) {
      const context = this.deps.scope.stackContextFor(descriptor.voiceId ?? null);
      // A badge naming a dimension names the binding, whichever body the control shows now.
      const named = badge?.dimensionId ? { ...descriptor, pinnedDimensionId: null } : descriptor;
      const shown = this.keyOf(named, {
        stackId: badge?.stackId || context.stackId,
        dimensionId: badge?.dimensionId || context.dimensionId,
      });
      if (shown && keys.includes(shown)) removed = [shown];
    }
    removed.forEach((key) => this.deps.slices.deleteBinding(scopeKey, this.deps.scope.sliceKeyFor(descriptor, key) as string));
    this.hydrate(widgetId);
    return removed;
  }

  /** Fetch a control's slice if it is not loaded yet; it hydrates the control if still registered. */
  private ensureSlice(descriptor: MidiTargetDescriptor, widgetId: string, element: HTMLElement): void {
    const scopeKey = this.deps.scope.scopeKeyFor(descriptor);
    if (!scopeKey || this.deps.slices.hasLoaded(scopeKey)) return;
    void this.deps
      .loadOnce(scopeKey)
      .then(() => {
        if (this.deps.targets.element(widgetId) === element) this.hydrate(widgetId, element);
      })
      .catch(() => {});
  }

  /** The page controls a React control replaced may still hold element-id bindings: they go, quietly. */
  private clearShadowingPageBindings(componentId: string, scopeKey: string | null): void {
    const uiIds: unknown = (lookupComponentMetadataByKey(componentId) as { uiIds?: string[] } | null)?.uiIds;
    if (!Array.isArray(uiIds)) return;
    uiIds.forEach((legacyId: string) => {
      if (!legacyId || !this.isMapped(legacyId)) return;
      this.deps.store.delete(legacyId);
      if (scopeKey) this.deps.slices.deleteBinding(scopeKey, legacyId);
      this.deps.indicators.remove(legacyId);
      this.deps.removeSaved(legacyId, legacyId);
    });
  }
}
