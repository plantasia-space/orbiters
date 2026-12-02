/**
 * @file src/input/midi/engine/scope.ts
 * @description Where a control's MIDI bindings belong: which voice, Orbiter, collection stage and
 * slice, and which stack and dimension its key is built from.
 *
 * ## Slices
 *
 * Bindings are kept per slice (`ScopedMidiMap`): an Orbiter's (`orbiter:<id>`), or a collection's
 * (`collection:<id>`). A control reads and writes exactly one slice:
 *
 * 1. the one it names itself (`persistenceScope`: a shell action's collection), else
 * 2. its collection, at its stage, when the player chose to keep stage mappings on the collection,
 *    else
 * 3. the Orbiter its own tile shows.
 *
 * In a collection slice a binding is stored under its stage (`slot-2::layered:…`, see
 * `sliceKeys.ts`), so two stages keep their own mappings in one slice and stage 2's never
 * reaches stage 1. The runtime key never carries the stage.
 *
 * ## Voices
 *
 * A control on a tile resolves STRICTLY through its own voice — never the focused one, or a control
 * whose voice is still booting would borrow another tile's Orbiter or dimension. A control with no
 * voice (a single-Orbiter page) resolves through the active voice and the page's last config.
 */
import { voiceRegistry } from '../../../voice/VoiceRegistry';
import { byId } from '../../../voice/voiceDom';
import { DEFAULT_ORBITER_FALLBACK } from '../../../defaults/orbiterFallback';
import { bindingsForSlot, makeScopeKey, orbiterScopeKey, parseScopeKey, qualifyForSlot } from '../sliceKeys';
import { DEFAULT_DIMENSION_ID, DEFAULT_STACK_ID } from '../uiComponents';
import type { MidiBinding } from './binding';
import type { MidiTargetDescriptor } from './targets';

/** The 1-based collection stage a voice sits at, or null. */
export type SlotResolver = (voiceId: string) => number | null;

/** Where a binding is saved: its slice, and the stage it is stored under (collection only). */
export interface PersistenceTarget {
  scope: string;
  entityId: string;
  slot: number | null;
}

export interface StackContext {
  stackId: string;
  dimensionId: string;
}

/** The page's last combined config (single-Orbiter), as `dataManager:configUpdated` delivers it. */
export interface CombinedConfig {
  orbiter?: { orbiterId?: string | null } | null;
  track?: { defaultOrbiterId?: string | null } | null;
}

/** The part of a slice store this reads. */
interface SliceReader {
  bindingsFor(scopeKey: string | null): Map<string, MidiBinding> | null;
}

type Descriptor = Pick<MidiTargetDescriptor, 'voiceId' | 'persistenceScope'> | null | undefined;

const fallbackOrbiterId = (combined: CombinedConfig | null | undefined): string | null =>
  combined?.orbiter?.orbiterId || combined?.track?.defaultOrbiterId || null;

const defaultOrbiterId = (): string | null => {
  const fallback = DEFAULT_ORBITER_FALLBACK as { orbiterId?: string; release?: { metadata?: { orbiterId?: string } } } | null;
  return fallback?.orbiterId || fallback?.release?.metadata?.orbiterId || null;
};

export class MidiScope {
  private slotResolver: SlotResolver | null = null;
  private collectionId: string | null = null;
  private collectionEnabled = false;
  /** The page's last combined config: what a voice-less control's Orbiter is read from. */
  combined: CombinedConfig | null = null;

  /**
   * Install the collection's stage lookup. It must be in place before a stage's voice starts: its
   * controls register and load inside the start.
   */
  setSlotResolver(resolver: SlotResolver | null): void {
    this.slotResolver = typeof resolver === 'function' ? resolver : null;
  }

  /** Drop the stage lookup, but only for the collection that installed it (a late teardown must not unhook a newer one). */
  clearSlotResolver(resolver: SlotResolver | null = null): void {
    if (!resolver || this.slotResolver === resolver) this.slotResolver = null;
  }

  get hasSlotResolver(): boolean {
    return this.slotResolver !== null;
  }

  /** Whether stage controls keep their mappings on the collection. Returns whether anything changed. */
  setCollectionContext({ collectionId = null, enabled = false }: { collectionId?: string | null; enabled?: boolean } = {}): boolean {
    const nextId = collectionId || null;
    const nextEnabled = Boolean(enabled) && Boolean(nextId);
    if (this.collectionId === nextId && this.collectionEnabled === nextEnabled) return false;
    this.collectionId = nextId;
    this.collectionEnabled = nextEnabled;
    return true;
  }

  /** The collection this page maps into, or the first one a registered control names. */
  activeCollectionId(descriptors: Iterable<MidiTargetDescriptor>): string | null {
    if (this.collectionId) return this.collectionId;
    for (const descriptor of descriptors) {
      const explicit = descriptor?.persistenceScope;
      if (explicit?.scope === 'collection' && explicit.entityId) return explicit.entityId;
    }
    return null;
  }

  /** The Orbiter in focus: the active voice's, else the page's. */
  activeOrbiterId(): string | null {
    return voiceRegistry.getActive()?.dataManager?.activeConfigRequest?.orbiterId || fallbackOrbiterId(this.combined);
  }

  /** The parameters a binding writes: its own voice's, else `fallback` (the single page's). */
  parametersFor<T>(voiceId: string | null | undefined, fallback: T): T {
    if (voiceId) {
      const pm = voiceRegistry.get(voiceId)?.parameterManager as T | undefined;
      if (pm) return pm;
    }
    return fallback;
  }

  /** The Orbiter a control's tile shows; null for a tile whose voice is not there yet. */
  orbiterIdFor(voiceId: string | null | undefined): string | null {
    if (voiceId) return voiceRegistry.get(voiceId)?.dataManager?.activeConfigRequest?.orbiterId || null;
    return fallbackOrbiterId(this.combined) || defaultOrbiterId();
  }

  /** The collection stage a tile sits at (1-based), or null outside a collection. */
  slotFor(voiceId: string | null | undefined): number | null {
    if (!voiceId || !this.slotResolver) return null;
    const slot = this.slotResolver(voiceId);
    return Number.isInteger(slot) && (slot as number) > 0 ? (slot as number) : null;
  }

  /** The collection a stage control keeps its bindings on, or null when it does not use one. */
  collectionFor(descriptor: Descriptor): { scope: 'collection'; entityId: string } | null {
    if (!this.collectionEnabled || !this.collectionId) return null;
    if (descriptor?.persistenceScope) return null;
    if (this.slotFor(descriptor?.voiceId) === null) return null;
    return { scope: 'collection', entityId: this.collectionId };
  }

  /** The slice a control reads and writes, as a scope key. */
  scopeKeyFor(descriptor: Descriptor): string | null {
    const explicit = descriptor?.persistenceScope;
    if (explicit?.scope && explicit?.entityId) return makeScopeKey(explicit.scope, explicit.entityId);
    const collection = this.collectionFor(descriptor);
    if (collection) return makeScopeKey(collection.scope, collection.entityId);
    return orbiterScopeKey(this.orbiterIdFor(descriptor?.voiceId));
  }

  /** The key a binding has IN its slice: the runtime key, under its stage when the collection keeps it. */
  sliceKeyFor(descriptor: Descriptor, runtimeKey: string | null): string | null {
    if (!runtimeKey || !this.collectionFor(descriptor)) return runtimeKey || null;
    return qualifyForSlot(runtimeKey, this.slotFor(descriptor?.voiceId));
  }

  /**
   * The saved bindings a control may take, keyed by runtime key. A collection-owned control sees its
   * own stage's only, as a fresh map (the live slice is keyed by stage).
   */
  bindingsFor(descriptor: Descriptor, slices: SliceReader): Map<string, MidiBinding> | null {
    const collection = this.collectionFor(descriptor);
    if (!collection) return slices.bindingsFor(this.scopeKeyFor(descriptor));
    return bindingsForSlot(
      slices.bindingsFor(makeScopeKey(collection.scope, collection.entityId)),
      this.slotFor(descriptor?.voiceId),
    );
  }

  /** Where a control's learned binding is saved. */
  persistenceTargetFor(descriptor: Descriptor): PersistenceTarget | null {
    const resolved = parseScopeKey(this.scopeKeyFor(descriptor));
    if (!resolved) return null;
    return { ...resolved, slot: this.collectionFor(descriptor) ? this.slotFor(descriptor?.voiceId) : null };
  }

  /** The scope a control's overlay and badge are tinted with (anything but an Orbiter's), or null. */
  tintFor(descriptor: Descriptor): string | null {
    const scope = descriptor?.persistenceScope?.scope || this.collectionFor(descriptor)?.scope || null;
    return scope && scope !== 'orbiter' ? scope : null;
  }

  /** Mirror a control's tint onto its element, where the overlay and the badge copy it from. */
  stampTint(element: HTMLElement | null | undefined, descriptor: Descriptor): void {
    if (!element?.dataset) return;
    const tint = this.tintFor(descriptor);
    if (tint) element.dataset.midiScope = tint;
    else delete element.dataset.midiScope;
  }

  /**
   * Every slice the page needs loaded: each voice's Orbiter, and each registered control's own
   * slice. With neither, the page's Orbiter.
   */
  presentScopeKeys(descriptors: Iterable<MidiTargetDescriptor>, combined: CombinedConfig | null = null): string[] {
    const keys = new Set<string>();
    voiceRegistry.all().forEach((voice: { dataManager?: { activeConfigRequest?: { orbiterId?: string } } }) => {
      const key = orbiterScopeKey(voice?.dataManager?.activeConfigRequest?.orbiterId);
      if (key) keys.add(key);
    });
    for (const descriptor of descriptors) {
      const key = this.scopeKeyFor(descriptor);
      if (key) keys.add(key);
    }
    if (!keys.size) {
      const key = orbiterScopeKey(fallbackOrbiterId(combined) || fallbackOrbiterId(this.combined) || defaultOrbiterId());
      if (key) keys.add(key);
    }
    return [...keys];
  }

  /**
   * The stack and dimension a control's key is built from: its own voice's view. A voice that is not
   * there yet resolves to the defaults rather than the focused tile's.
   */
  stackContextFor(voiceId: string | null = null): StackContext {
    const isActiveVoice = !voiceId || voiceRegistry.getActive()?.id === voiceId;
    const modeController = (voiceId ? voiceRegistry.get(voiceId)?.worldMode : voiceRegistry.getActive()?.worldMode) ?? null;
    const editMode = modeController?.modes?.edit ?? null;
    let stackId = editMode?.activeStackId ?? modeController?.activeStackId ?? editMode?.defaultStackId ?? null;
    let dimensionId = editMode?.activeDimensionId ?? modeController?.activeDimensionId ?? editMode?.defaultDimensionId ?? null;
    // The dimension menu shows the FOCUSED tile's dimension: it may answer for that tile only.
    if (!dimensionId && isActiveVoice && typeof document !== 'undefined') {
      dimensionId = (byId('dimensionMenuButton') as HTMLElement | null)?.dataset?.dimensionId ?? null;
    }
    if (!stackId && isActiveVoice) stackId = voiceRegistry.getActive()?.worldMode?.activeStackId ?? null;
    return { stackId: stackId || DEFAULT_STACK_ID, dimensionId: dimensionId || DEFAULT_DIMENSION_ID };
  }

  /**
   * What a takeover state belongs to: the tile's voice (two stages can hold one Orbiter) and the
   * config it has loaded (a new track moves every parameter under the same bindings, so the state
   * re-arms).
   */
  takeoverTokenFor(voiceId: string | null | undefined): string {
    const voice = voiceId ? voiceRegistry.get(voiceId) : voiceRegistry.getActive();
    return `${voiceId || ''}|${voice?.dataManager?.currentConfigKey || ''}`;
  }

  /**
   * The voice a dimension's MIDI From is kept for. On a single-Orbiter page the controls carry no
   * voice and neither does this; a collection keys by stage even with one voice.
   */
  noteInputVoice(voiceId: string | null | undefined): string | null {
    return this.slotResolver || voiceRegistry.size > 1 ? voiceId ?? null : null;
  }
}
