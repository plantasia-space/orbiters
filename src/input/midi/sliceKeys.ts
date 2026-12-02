/**
 * @file src/input/midi/sliceKeys.ts
 * @description How saved MIDI bindings are named: the slice a binding is saved in, and the parameter id
 * it is saved under.
 *
 * ## Scope keys
 *
 * A slice is named `<scope>:<entityId>` (`orbiter:<id>`, `collection:<id>`). One key names one
 * persistence slice — the orbiter-owned tier keeps its exact semantics under `orbiter:` keys, and
 * scopes whose actions belong to no orbiter (the collection studio shell) get first-class slices
 * instead of per-feature escape hatches.
 *
 * ## The stage qualifier
 *
 * A collection-owned parameter binding belongs to a stage position, so two stages must be able to
 * hold independent bindings for the same component inside the one collection slice. The position
 * therefore has to be part of the stored parameter id. It is carried as a prefix and never inside the
 * layered key itself:
 *
 *     stored:   slot-2::layered:x.knob|deck-i|default
 *     runtime:            layered:x.knob|deck-i|default
 *
 * The layered key's middle segment is the audio stack (`deck-i`, and the not-yet-enabled
 * `deck-ii`/`send-i`/`main`), and it is read back out at runtime and handed to `setScopedState`,
 * which silently rejects any stack that is not enabled. Putting a stage position there would
 * therefore break scoped-state readback for every collection-owned control. Keeping it as a prefix
 * also leaves the runtime key byte-identical to the orbiter-owned one, so switching where bindings
 * are saved changes only which slice is read — never how a binding is interpreted.
 *
 * Qualified ids exist only between this module and the backend; nothing downstream of
 * {@link stripSlotQualifier} ever sees one.
 */

/** Backend scopes a binding may persist under (mirrors mycelium's MIDI_SCOPE_META). */
export const MIDI_SCOPES: ReadonlySet<string> = new Set(['track', 'orbiter', 'world', 'collection']);

/** `<scope>:<entityId>`, or null when either part is missing or unknown. */
export function makeScopeKey(scope: string | null | undefined, entityId: string | null | undefined): string | null {
  if (!scope || !entityId || !MIDI_SCOPES.has(scope)) {
    return null;
  }
  return `${scope}:${entityId}`;
}

export function orbiterScopeKey(orbiterId: string | null | undefined): string | null {
  return makeScopeKey('orbiter', orbiterId);
}

export function parseScopeKey(key: unknown): { scope: string; entityId: string } | null {
  if (typeof key !== 'string') {
    return null;
  }
  const separator = key.indexOf(':');
  if (separator <= 0 || separator === key.length - 1) {
    return null;
  }
  const scope = key.slice(0, separator);
  if (!MIDI_SCOPES.has(scope)) {
    return null;
  }
  return { scope, entityId: key.slice(separator + 1) };
}

const SEPARATOR = '::';
const PREFIX = 'slot-';

/** A bare (runtime) parameter id qualified for a 1-based stage position; no position → unchanged. */
export function qualifyForSlot(parameterId: string, slot: number | null | undefined): string {
  if (!parameterId || !Number.isInteger(slot) || (slot as number) <= 0) {
    return parameterId;
  }
  return `${PREFIX}${slot}${SEPARATOR}${parameterId}`;
}

/** The 1-based slot a stored id is qualified for, or null when it carries no qualifier. */
export function slotOf(parameterId: unknown): number | null {
  if (typeof parameterId !== 'string' || !parameterId.startsWith(PREFIX)) {
    return null;
  }
  const separator = parameterId.indexOf(SEPARATOR);
  if (separator <= PREFIX.length) {
    return null;
  }
  const slot = Number(parameterId.slice(PREFIX.length, separator));
  return Number.isInteger(slot) && slot > 0 ? slot : null;
}

/** The runtime parameter id, with any slot qualifier removed. Safe on unqualified ids. */
export function stripSlotQualifier(parameterId: string): string {
  if (slotOf(parameterId) === null) {
    return parameterId;
  }
  return parameterId.slice(parameterId.indexOf(SEPARATOR) + SEPARATOR.length);
}

/**
 * One slice's bindings as the runtime view for a single stage: only the entries qualified for `slot`,
 * re-keyed to their bare parameter ids.
 *
 * Filtering by position is what stops one stage hydrating another's binding: hydration matches
 * candidates on the component key alone, and inbound dispatch fires every channel/CC match a widget
 * holds — so an unfiltered shared slice would let stage 2's CC drive stage 1.
 */
export function bindingsForSlot<B>(bindings: Map<string, B> | null | undefined, slot: number | null | undefined): Map<string, B> | null {
  if (!bindings || !Number.isInteger(slot) || (slot as number) <= 0) {
    return null;
  }
  const view = new Map<string, B>();
  bindings.forEach((binding, key) => {
    if (slotOf(key) === slot) {
      view.set(stripSlotQualifier(key), binding);
    }
  });
  return view;
}
