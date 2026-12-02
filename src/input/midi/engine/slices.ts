/**
 * @file src/input/midi/engine/slices.ts
 * @description Loading and saving the slices: which ones the page needs, one load at a time, one
 * request per slice however many controls ask, and what a load or a save that outlives the person who
 * started it may no longer do, and the persistence underneath (`MidiMappingPersistence`).
 */
import notifications from '../../../core/AppNotifications';
import { getT } from '../../../i18n/index';
import { READ_OUTCOME, VALUE_SOURCE, configurationEpoch, isConfigurationEpochCurrent } from '../../../config/configurationMirror';
import { loadMidiSlices, saveMidiBinding, clearMidiBinding } from '../midiSliceSource';
import { makeScopeKey, qualifyForSlot } from '../sliceKeys';
import type { ScopedMidiMap } from '../ScopedMidiMap';
import { encodeBinding, makeBinding } from './binding';
import type { CombinedConfig, MidiScope, PersistenceTarget } from './scope';
import type { MidiTargetDescriptor, MidiTargets } from './targets';

export interface SliceDeps {
  slices: ScopedMidiMap;
  scope: MidiScope;
  targets: MidiTargets;
  /** A control's runtime key in the dimension in view. */
  keyOf(descriptor: MidiTargetDescriptor | null): string | null;
  /** A load landed: every control is hydrated from it. */
  loaded(): void;
  /** The bulk load is over (landed or not). */
  settled(): void;
}

/** Where a learned control came from, for the saved binding. */
function deviceOf(event: { target?: unknown; currentTarget?: unknown; srcElement?: unknown } | null | undefined) {
  const input = (event?.target || event?.currentTarget || event?.srcElement) as { id?: string; name?: string; manufacturer?: string } | null;
  if (!input) return { deviceId: 'midi-device', name: null, manufacturer: null };
  return { deviceId: input.id || input.name || input.manufacturer || 'midi-device', name: input.name || null, manufacturer: input.manufacturer || null };
}

const controlIdOf = (element: Element | null | undefined, fallback: string | null) =>
  (element as HTMLElement | null)?.id || element?.getAttribute?.('data-value') || fallback;

export interface SavePayload {
  element: HTMLElement | null;
  identifier: string;
  channel: number;
  cc: number;
  type?: string;
  encoding?: string;
  event?: unknown;
}

export interface PersistenceOptions {
  scopedMidiMap: ScopedMidiMap;
  resolveScope(element: Element | null, identifier: string | null): Partial<PersistenceTarget> | null;
  resolveParameterId(element: Element | null, identifier: string): string | null;
  resolveDeviceInfo(event: unknown): { deviceId: string };
}

interface LearnedPayload {
  channel: number;
  cc: number;
  type?: string;
  encoding?: string;
  event?: unknown;
}

/**
 * Between the runtime slices and where bindings are kept.
 *
 * "Where they are kept" is `midiSliceSource`, not the network directly: a slice is served from the
 * server when it answers and from this browser's mirror when it does not, and a save is recorded
 * locally once the server has taken it. This resolves a control's slice, puts the bindings into
 * `ScopedMidiMap`, and writes a learned one back.
 */
export class MidiMappingPersistence {
  // Bindings live per slice in `ScopedMidiMap` (keyed by scopeKey). Save and clear write into the
  // relevant slice: the scope/entityId pair is the binding's own persistence identity, resolved at
  // learn time.
  private readonly scopedMidiMap: ScopedMidiMap;
  private readonly resolveScope: PersistenceOptions['resolveScope'];
  private readonly resolveParameterId: PersistenceOptions['resolveParameterId'];
  private readonly resolveDeviceInfo: PersistenceOptions['resolveDeviceInfo'];

  constructor({ scopedMidiMap, resolveScope, resolveParameterId, resolveDeviceInfo }: PersistenceOptions) {
    this.scopedMidiMap = scopedMidiMap;
    this.resolveScope = resolveScope;
    this.resolveParameterId = resolveParameterId;
    this.resolveDeviceInfo = resolveDeviceInfo;
  }

  /**
   * Load the saved bindings for the present slices into `ScopedMidiMap`.
   *
   * How few requests that takes is `midiSliceSource`'s business (one scoped request for a single
   * orbiter, one tree pull split across several, one per other scope, and none at all for a slice
   * this page already resolved). Every slice load is epoch-guarded: the epoch is snapshotted before
   * the load starts, and an answer that raced a local learn/unmap is discarded — the local write
   * wins, and its own save delivers it to the server. The load is guarded against a change of
   * person the same way, and for the same reason: an answer resolved for whoever was here before
   * must not be applied to the runtime the new person is looking at.
   */
  async loadMany(scopeKeys: readonly (string | null | undefined)[]): Promise<void> {
    const keys = (scopeKeys || []).filter(Boolean) as string[];
    if (!keys.length) return;

    // Whose bindings these are, as of now. A load that straddles a change of identity has resolved
    // its slices for the person who left, and applying them would put their bindings back into a
    // runtime that was just cleared of them. The identity edge starts a load of its own, so
    // returning quietly is the whole job.
    const identityAtStart = configurationEpoch();
    const epochs = new Map(keys.map((key) => [key, this.scopedMidiMap.epoch(key)]));
    // A slice `midiSliceSource` could not resolve at all is left not loaded rather than
    // loaded-and-empty: those two look identical to a control, and only the second one tells
    // somebody their controller was never mapped.
    const slices = await loadMidiSlices(keys);
    if (!isConfigurationEpochCurrent(identityAtStart)) return;

    let resolvedCount = 0;
    for (const key of keys) {
      const resolvedSlice = slices.get(key);
      if (!resolvedSlice || resolvedSlice.source === VALUE_SOURCE.NONE) continue;
      resolvedCount += 1;
      // An answer, from either side, that raced a local learn is discarded and the local write wins.
      // Counted as resolved all the same, because it was.
      this.scopedMidiMap.loadSlice(key, resolvedSlice.slice as Record<string, unknown> | null, epochs.get(key));
    }

    // Nothing could be resolved, from either side: the caller tells an auth failure from an outage
    // and shows the login prompt or logs it.
    if (!resolvedCount) {
      const outcome = slices.get(keys[0])?.outcome;
      throw new Error(
        outcome === READ_OUTCOME.UNAUTHORIZED
          ? 'Authentication required to load MIDI mappings'
          : 'MIDI mappings are unavailable, and none are stored on this device.',
      );
    }
  }

  async saveBinding({ element, identifier, midiPayload }: { element: Element | null; identifier: string; context?: unknown; midiPayload: LearnedPayload }): Promise<void> {
    const scopeInfo = this.resolveScope(element, identifier);
    if (!scopeInfo?.scope || !scopeInfo.entityId) throw new Error('Unable to resolve scope for MIDI mapping.');
    const parameterId = this.resolveParameterId(element, identifier);
    if (!parameterId) throw new Error('Unable to resolve parameter id for MIDI mapping.');
    const deviceInfo = this.resolveDeviceInfo(midiPayload.event);
    const binding = makeBinding(midiPayload as Parameters<typeof makeBinding>[0]);
    if (!binding) throw new Error('Unable to read the learned MIDI control.');
    // A collection-owned binding is stored under its stage (`slot-2::layered:…`) so two stages keep
    // independent bindings inside the one collection slice. Every other binding stores its bare
    // runtime id.
    const storedParameterId = qualifyForSlot(parameterId, scopeInfo.slot);
    // Whose gesture this is, as of now — the same rule the load follows: a save that straddles a
    // change of identity must not put the previous person's control back into the arriving one's
    // runtime.
    const identityAtStart = configurationEpoch();
    await saveMidiBinding({
      scope: scopeInfo.scope,
      entityId: scopeInfo.entityId,
      parameterId: storedParameterId,
      binding: encodeBinding(binding, deviceInfo.deviceId),
    });
    if (!isConfigurationEpochCurrent(identityAtStart)) return;
    // Post-save reconciliation only: the gesture-time write already put this binding in the store
    // (and advanced the epoch) before the network round-trip.
    this.scopedMidiMap.setBinding(makeScopeKey(scopeInfo.scope, scopeInfo.entityId), storedParameterId, binding);
  }

  async clearBinding({ identifier, parameterKey, element }: { identifier: string; parameterKey?: string | null; element: Element | null }): Promise<void> {
    const parameterId = parameterKey || this.resolveParameterId(element, identifier);
    if (!parameterId) throw new Error('Unable to resolve parameter id for MIDI mapping removal.');
    const scopeInfo = this.resolveScope(element, identifier);
    if (!scopeInfo?.scope || !scopeInfo.entityId) throw new Error('Unable to resolve scope for MIDI mapping removal.');
    const storedParameterId = qualifyForSlot(parameterId, scopeInfo.slot);
    // Guarded like the save: a clear that outlived the person who asked for it would take a binding
    // the arriving person had just loaded out of their runtime.
    const identityAtStart = configurationEpoch();
    await clearMidiBinding({ scope: scopeInfo.scope, entityId: scopeInfo.entityId, parameterId: storedParameterId });
    if (!isConfigurationEpochCurrent(identityAtStart)) return;
    this.scopedMidiMap.deleteBinding(makeScopeKey(scopeInfo.scope, scopeInfo.entityId), storedParameterId);
  }
}

export class MidiSlices {
  private readonly persistence: MidiMappingPersistence;
  private loading: Promise<void> | null = null;
  private signature: string | null = null;
  /** One request per slice, shared by every control that asks before it lands. */
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly deps: SliceDeps) {
    this.persistence = new MidiMappingPersistence({
      scopedMidiMap: deps.slices,
      resolveScope: (element: Element | null, identifier: string | null) => {
        const id = controlIdOf(element, identifier);
        const target = deps.scope.persistenceTargetFor(id ? deps.targets.descriptor(id) : null);
        if (!target) console.warn('[MIDI] Unable to resolve persistence slice for MIDI mapping.');
        return target;
      },
      resolveParameterId: (element: Element | null, fallbackId: string) => {
        const id = controlIdOf(element, fallbackId);
        return (id && deps.keyOf(deps.targets.descriptor(id))) || fallbackId;
      },
      resolveDeviceInfo: deviceOf,
    });
  }

  /**
   * Load every slice the page needs (each voice's Orbiter, each control's own slice) in one go, and
   * hydrate every control when it lands. Loaded-ness is per slice: a shell slice registering after
   * the Orbiters loaded is not masked by them.
   */
  async loadPresent(force = false, combined: CombinedConfig | null = null): Promise<void> {
    const ids = this.deps.scope.presentScopeKeys(this.deps.targets.allDescriptors(), combined);
    if (!ids.length) {
      console.warn('[MIDI] No persistence slice available for loading MIDI mappings.');
      return;
    }
    const signature = ids.slice().sort().join('|');
    if (!force && this.signature === signature && ids.every((key) => this.deps.slices.hasLoaded(key))) return;
    if (this.loading) return this.loading;

    let load: Promise<void> | null = null;
    load = (async () => {
      try {
        await this.persistence.loadMany(ids);
        this.deps.loaded();
      } catch (error) {
        // A sign-in prompt answers an auth failure; anything else is logged.
        if (!(error as Error)?.message?.toLowerCase?.().includes('authentication required')) {
          console.error('[MIDI] Failed to load MIDI mappings:', error);
        }
      } finally {
        // Only if this is still the load anybody is waiting on: one abandoned at a change of person
        // settles after the arriving person's started, and must not hand their bookkeeping away.
        if (this.loading === load) {
          this.signature = signature;
          this.loading = null;
          this.deps.settled();
        }
      }
    })();
    this.loading = load;
    return load;
  }

  /** One slice, shared with any caller asking for it before it lands. */
  loadOnce(scopeKey: string): Promise<void> {
    let promise = this.pending.get(scopeKey);
    if (!promise) {
      const request: Promise<void> = this.persistence.loadMany([scopeKey]).finally(() => {
        // Only if it is still ours: one abandoned at a change of person must not take theirs away.
        if (this.pending.get(scopeKey) === request) this.pending.delete(scopeKey);
      });
      promise = request;
      this.pending.set(scopeKey, promise);
    }
    return promise;
  }

  /**
   * Someone else is here: the loads in flight answer for the person who left (and `loadMany` refuses
   * to apply them). Forgetting them lets the next load start rather than join one of theirs.
   */
  forgetInFlight(): void {
    this.loading = null;
    this.pending.clear();
    this.signature = null;
  }

  /** Save a learned binding to its control's slice; a failure is said. */
  save({ element, identifier, channel, cc, type, encoding, event }: SavePayload): void {
    if ((window as { __DEBUG_MIDI?: boolean }).__DEBUG_MIDI) console.debug('[MIDI] persisting mapping', { identifier, channel, cc });
    void this.persistence
      .saveBinding({ element, identifier, context: null, midiPayload: { channel, cc, type, encoding, event } })
      .catch((error: Error) => {
        console.error('[MIDI] Failed to persist MIDI mapping:', error);
        notifications.showToast(error?.message || getT()('notifications.midiMappingSaveFailed'), 'error');
      });
  }

  /** Remove a binding from its control's slice on the server; a failure is said. */
  remove(identifier: string, parameterKey: string, element: HTMLElement | null = null): void {
    if ((window as { __DEBUG_MIDI?: boolean }).__DEBUG_MIDI) console.debug('[MIDI] removing mapping', { identifier, parameterKey });
    void this.persistence
      .clearBinding({ identifier, parameterKey, element: element || this.deps.targets.element(identifier) })
      .catch((error: Error) => {
        console.error('[MIDI] Failed to clear MIDI mapping remotely:', error);
        notifications.showToast(error?.message || getT()('notifications.midiMappingRemovalFailed'), 'error');
      });
  }
}
