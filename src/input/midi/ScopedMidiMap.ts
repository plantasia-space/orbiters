/**
 * @file src/input/midi/ScopedMidiMap.ts
 * @description Store of persisted MIDI bindings, keyed by scope key (`orbiter:<id>`,
 * `collection:<id>` — see sliceKeys.ts).
 *
 * A MIDI mapping is `CC → parameter target`, owned by the persistence slice's identity — not by
 * keyboard focus and not by a single voice instance. This store holds those bindings keyed
 * by scopeKey, so:
 *   - the SAME orbiter loaded into N tiles shares ONE mapping set (map it once, every tile
 *     of that orbiter hydrates from here);
 *   - DIFFERENT slices that happen to share a leaf component key (e.g. `x.knob`) keep
 *     INDEPENDENT mappings and never cross-hydrate;
 *   - shell actions (collection studio) persist under their collection's slice with the
 *     exact same machinery as orbiter-owned parameter bindings.
 *
 * This began as the ORBITER-OWNED tier from `decisions/0001-A2-build-plan.md` (amended
 * 2026-06-29) with orbiterId keys; the key generalized to scopeKey when the collection
 * studio's shell actions gained persistence. It is the saved truth; the runtime binding store
 * (`engine/store.ts`) is projected from it and never written any other way.
 *
 * Channels are stored RUNTIME-normalized (0-based), matching the runtime's inbound
 * comparisons. A stored binding is read through `decodeBinding` (`engine/binding.ts`), which knows
 * both stored shapes.
 *
 * WRITE EPOCHS: every local mutation (`setBinding`/`deleteBinding`) advances the slice's
 * epoch. A fetch snapshots `epoch(key)` when it STARTS; when the response lands, the
 * caller applies it only if the epoch is unchanged (`loadSlice(key, source, epochAtStart)`).
 * A learn that raced the fetch therefore survives — the stale response is discarded
 * instead of clobbering the just-learned binding (the in-flight save delivers it to the
 * server; local state is authoritative for that slice).
 *
 * MIDI FROM: a head dimension's note input (`noteInput:<dimensionId>`, see
 * `src/input/notes/noteInputs.ts`) travels in the same slice payload but is not a CC route, so it is
 * kept in its own lane (`noteInputsFor`) and never reaches the CC routing below.
 */
import { decodeNoteInput, isNoteInputKey } from '../notes/noteInputs';
import type { NoteInput } from '../notes/noteRouter';
import { stripSlotQualifier } from './sliceKeys';
import { decodeBinding, makeBinding, type MidiBinding } from './engine/binding';

export type ChangeListener = (scopeKey: string, paramKey: string) => void;

type Key = string | null | undefined;

export class ScopedMidiMap {
  /** scopeKey → (paramKey → binding) */
  #bySlice = new Map<string, Map<string, MidiBinding>>();
  #listeners = new Set<ChangeListener>();
  /** scopeKeys `loadSlice` has populated — even when the backend returned
   *  zero bindings. Distinct from `#bySlice` holding an entry: `bindingsFor` creates an empty
   *  slice on demand for ANY lookup (learn, hydrate, …), so an empty `Map` there doesn't mean
   *  "already fetched". A caller deciding whether to (re-)fetch must check `hasLoaded`, not the
   *  slice's size — otherwise a genuinely-empty slice is refetched every time it's checked. */
  #loadedKeys = new Set<string>();
  /** scopeKey → write epoch (bumped on every local mutation). */
  #epochs = new Map<string, number>();
  /** scopeKey → (paramKey → a dimension's MIDI From) */
  #noteInputs = new Map<string, Map<string, NoteInput>>();

  /**
   * The slice's current write epoch (0 when never written). Snapshot this before starting
   * a fetch; pass it back to `loadSlice` so a response that raced a local write is dropped.
   */
  epoch(scopeKey: Key): number {
    return (scopeKey && this.#epochs.get(scopeKey)) || 0;
  }

  /**
   * The mutable bindings map for a slice, created on demand. Hydration both READS this
   * (the candidate set for a widget) and may MIGRATE legacy keys within it, so it must be the
   * live instance, not a copy. Returns null for a falsy scopeKey (nothing to scope to).
   */
  bindingsFor(scopeKey: string): Map<string, MidiBinding>;
  bindingsFor(scopeKey: Key): Map<string, MidiBinding> | null;
  bindingsFor(scopeKey: Key): Map<string, MidiBinding> | null {
    if (!scopeKey) {
      return null;
    }
    let map = this.#bySlice.get(scopeKey);
    if (!map) {
      map = new Map<string, MidiBinding>();
      this.#bySlice.set(scopeKey, map);
    }
    return map;
  }

  /**
   * Replace ONE slice's bindings from the backend payload
   * (`{ [paramId]: storedBinding }`, either stored shape).
   * Bulk load — does NOT emit (the caller hydrates registered widgets once after loading all
   * present slices, so boot does not trigger a per-binding re-hydrate storm). Only this
   * slice is cleared; sibling slices already loaded stay intact.
   *
   * When `epochAtFetchStart` is provided and the slice was written locally since the fetch
   * began, the response is STALE and is discarded (returns false) — the local write wins.
   * Returns whether the payload was applied.
   */
  loadSlice(scopeKey: Key, source: Record<string, unknown> | null | undefined, epochAtFetchStart?: number): boolean {
    if (!scopeKey) {
      return false;
    }
    if (epochAtFetchStart !== undefined && this.epoch(scopeKey) !== epochAtFetchStart) {
      return false;
    }
    const map = this.bindingsFor(scopeKey);
    map.clear();
    const inputs = this.noteInputsFor(scopeKey);
    inputs.clear();
    this.#loadedKeys.add(scopeKey);
    if (source && typeof source === 'object') {
      Object.entries(source).forEach(([paramId, binding]) => {
        if (!binding || typeof binding !== 'object') {
          return;
        }
        if (isNoteInputKey(stripSlotQualifier(paramId))) {
          const from = decodeNoteInput(binding);
          if (from) inputs.set(paramId, from);
          return;
        }
        const live = decodeBinding(binding);
        if (live) map.set(paramId, live);
      });
    }
    return true;
  }

  /**
   * Record (or overwrite) a learned binding for a slice and notify listeners — the live
   * propagation path: map a control on one tile and every same-slice sibling re-hydrates.
   * Channel is RUNTIME 0-based here (the in-memory learn path already normalized it).
   * Advances the slice's write epoch FIRST, so an in-flight fetch that raced this write
   * lands stale and is discarded. `paramKey`: a scoped key (`layered:<componentKey>|<stack>|<dimension>`)
   * or a bare paramId.
   */
  setBinding(scopeKey: Key, paramKey: Key, parts: Parameters<typeof makeBinding>[0] = {}): void {
    if (!scopeKey || !paramKey) {
      return;
    }
    const binding = makeBinding(parts);
    if (!binding) {
      return;
    }
    this.#bumpEpoch(scopeKey);
    this.bindingsFor(scopeKey).set(paramKey, binding);
    this.#emit(scopeKey, paramKey);
  }

  /**
   * Remove a binding for a slice and notify listeners (unmap propagation: every same-slice
   * sibling drops it). Emits even when the key was absent so late/uneven siblings reconcile.
   * Advances the write epoch like `setBinding` — an unmap must also beat a stale fetch.
   * Returns whether a binding was actually removed.
   */
  deleteBinding(scopeKey: Key, paramKey: Key): boolean {
    if (!scopeKey || !paramKey) {
      return false;
    }
    this.#bumpEpoch(scopeKey);
    const map = this.#bySlice.get(scopeKey);
    const removed = map ? map.delete(paramKey) : false;
    this.#emit(scopeKey, paramKey);
    return removed;
  }

  /**
   * A slice's MIDI From entries (paramKey → input), created on demand like `bindingsFor`.
   */
  noteInputsFor(scopeKey: string): Map<string, NoteInput>;
  noteInputsFor(scopeKey: Key): Map<string, NoteInput> | null;
  noteInputsFor(scopeKey: Key): Map<string, NoteInput> | null {
    if (!scopeKey) {
      return null;
    }
    let map = this.#noteInputs.get(scopeKey);
    if (!map) {
      map = new Map<string, NoteInput>();
      this.#noteInputs.set(scopeKey, map);
    }
    return map;
  }

  /**
   * Record a dimension's MIDI From (null removes it: back to the default) and notify, with the
   * same write epoch as a learn, so a fetch that raced it is discarded.
   */
  setNoteInput(scopeKey: Key, paramKey: Key, from: NoteInput | null): void {
    if (!scopeKey || !paramKey) {
      return;
    }
    this.#bumpEpoch(scopeKey);
    const map = this.noteInputsFor(scopeKey);
    if (from) map.set(paramKey, { input: from.input, channel: from.channel });
    else map.delete(paramKey);
    this.#emit(scopeKey, paramKey);
  }

  /**
   * Whether `loadSlice` has already populated this slice — including a genuinely-empty
   * result. Callers use this (not `bindingsFor(key).size`) to decide whether a fetch is still
   * needed, since a fetched-and-empty slice and a never-fetched one otherwise look identical.
   */
  hasLoaded(scopeKey: Key): boolean {
    return Boolean(scopeKey) && this.#loadedKeys.has(scopeKey as string);
  }

  /** Whether any slice holds at least one binding. */
  hasAny(): boolean {
    for (const map of this.#bySlice.values()) {
      if (map.size) {
        return true;
      }
    }
    return false;
  }

  /**
   * Subscribe to per-slice binding changes (learn / unmap). The listener receives the
   * scopeKey that changed and the affected paramKey, so a consumer can re-hydrate just that
   * slice's matching widgets. Returns an unsubscribe.
   */
  subscribe(listener: ChangeListener): () => void {
    if (typeof listener !== 'function') {
      return () => {};
    }
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Drop every slice's bindings (full teardown). Does not emit. Epochs survive on purpose —
   *  a fetch started before a teardown must still lose to any later local write. */
  clear(): void {
    this.#bySlice.clear();
    this.#noteInputs.clear();
    this.#loadedKeys.clear();
  }

  #bumpEpoch(scopeKey: string): void {
    this.#epochs.set(scopeKey, this.epoch(scopeKey) + 1);
  }

  #emit(scopeKey: string, paramKey: string): void {
    this.#listeners.forEach((listener) => {
      try {
        listener(scopeKey, paramKey);
      } catch (error) {
        console.error('[ScopedMidiMap] change listener failed:', error);
      }
    });
  }
}
