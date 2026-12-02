/**
 * @file src/input/midi/engine/store.ts
 * @description The runtime binding store: every live binding, held once, and the two ways it is read.
 *
 * ## Where a binding comes from
 *
 * The persisted truth is `ScopedMidiMap` (one slice per Orbiter or collection). A registered control
 * PROJECTS onto it: the bindings in its own slice that are its own (`projectTarget`) become its
 * records here. Nothing writes a record any other way. A learn or a clear writes the slice and the
 * control is projected again, so the store can never disagree with what is saved.
 *
 * A control is projected again whenever what it projects from changes: when it registers, when a
 * slice loads or changes, when the Collection/Orbiter choice changes, when the person changes.
 * A dimension change projects nothing: it only moves which of a control's records is in view
 * (`setActiveKey`).
 *
 * ## How it is read
 *
 * - by control (`matching`): the records an incoming control event drives — dispatch.
 * - by parameter (`forParameter`): the records showing a parameter on the controller — feedback.
 *
 * Both are indexes that point at the same records; neither holds a binding of its own.
 */
import { DEFAULT_DIMENSION_ID, DEFAULT_STACK_ID, buildLayeredKey, parseLayeredKey } from '../uiComponents';
import { bindingMatches, makeBinding, type MidiBinding, type MidiControlEvent } from './binding';
import type { MidiTargetDescriptor } from './targets';
import type { StackContext } from './scope';

/** One live binding: a control, the key it is saved under, and what it drives. */
export interface BindingRecord {
  readonly widgetId: string;
  /** The runtime key (`layered:<component>|<stack>|<dimension>`, or the control's own key). */
  readonly key: string;
  readonly binding: MidiBinding;
  readonly voiceId: string | null;
  /** The parameter this binding moves, for feedback: the control's axis, else its key. */
  readonly parameterId: string;
  readonly stackId: string | null;
  /** The dimension this binding is for (a Moon's or Star's for a pinned control); null when it has none. */
  readonly dimensionId: string | null;
  /** 'trigger': an action, nothing to show back on the controller. */
  readonly kind: 'trigger' | null;
}

/** A saved binding moved to the key it belongs under now (a key from before dimensions or a rename). */
export interface KeyMigration {
  from: string;
  to: string;
  binding: MidiBinding;
}

export interface Projection {
  records: BindingRecord[];
  /** The key of the record in view for the control's current stack and dimension. */
  activeKey: string | null;
  migrations: KeyMigration[];
}

/** The key a control's binding has in this stack and dimension (its own dimension when pinned). */
export function targetKey(descriptor: MidiTargetDescriptor | null | undefined, context: Partial<StackContext> | null = null): string | null {
  if (!descriptor) return null;
  if (!descriptor.supportsLayers) return descriptor.baseParamId || descriptor.componentKey || descriptor.widgetId || null;
  const componentKey = descriptor.componentKey || descriptor.baseParamId || descriptor.widgetId;
  return buildLayeredKey(
    componentKey,
    context?.stackId || DEFAULT_STACK_ID,
    descriptor.pinnedDimensionId || context?.dimensionId || DEFAULT_DIMENSION_ID,
  );
}

const parameterIdOf = (descriptor: MidiTargetDescriptor, key: string): string =>
  descriptor.axis || (descriptor.supportsLayers ? descriptor.baseParamId || descriptor.componentKey || descriptor.widgetId : null) || key;

function record(widgetId: string, descriptor: MidiTargetDescriptor, key: string, binding: MidiBinding): BindingRecord {
  const parsed = parseLayeredKey(key);
  return {
    widgetId,
    key,
    binding,
    voiceId: descriptor.voiceId ?? null,
    parameterId: parameterIdOf(descriptor, key),
    stackId: parsed?.stackId ?? null,
    dimensionId: parsed?.dimensionId ?? null,
    kind: descriptor.kind === 'trigger' ? 'trigger' : null,
  };
}

/**
 * A control's records, from the saved bindings it may take (its own slice, keyed by runtime key).
 *
 * A dimension control takes every one of its component's layered keys, the World's dimensions and the
 * Moon's and Star's alike (one control, an axis knob, shows whichever is picked: what it learned on
 * another body still answers while that body is not on screen), and moves
 * a binding saved before dimensions existed (under the component's bare key or an older name) onto
 * the dimension in view. Any other control takes the binding under its own key, else under the first
 * older name it was saved as.
 */
export function projectTarget(
  widgetId: string,
  descriptor: MidiTargetDescriptor,
  context: StackContext,
  saved: ReadonlyMap<string, MidiBinding> | null,
): Projection {
  const records: BindingRecord[] = [];
  const migrations: KeyMigration[] = [];
  const legacyKeys = descriptor.legacyKeys ?? [];
  const activeKey = targetKey(descriptor, context);

  if (descriptor.supportsLayers) {
    const componentKey = descriptor.componentKey;
    saved?.forEach((stored, key) => {
      const parsed = parseLayeredKey(key);
      let effectiveKey: string | null = null;
      if (parsed && parsed.componentKey === componentKey) {
        effectiveKey = key;
      } else if (!parsed && !descriptor.pinnedDimensionId && (key === componentKey || legacyKeys.includes(key))) {
        effectiveKey = buildLayeredKey(componentKey, context.stackId || DEFAULT_STACK_ID, context.dimensionId || DEFAULT_DIMENSION_ID);
        migrations.push({ from: key, to: effectiveKey, binding: stored });
      }
      const live = effectiveKey ? makeBinding(stored) : null;
      if (effectiveKey && live) records.push(record(widgetId, descriptor, effectiveKey, live));
    });
    return { records, activeKey, migrations };
  }

  if (!activeKey) return { records, activeKey, migrations };
  let stored = saved?.get(activeKey);
  if (!stored && saved) {
    const legacyKey = legacyKeys.find((candidate) => saved.has(candidate));
    if (legacyKey) {
      stored = saved.get(legacyKey);
      migrations.push({ from: legacyKey, to: activeKey, binding: stored as MidiBinding });
    }
  }
  const live = stored ? makeBinding(stored) : null;
  if (live) records.push(record(widgetId, descriptor, activeKey, live));
  return { records, activeKey, migrations };
}

/** A record as the feedback bridge reads it. */
export interface FeedbackMapping extends MidiBinding {
  parameterId: string;
  scopedKey: string;
  stackId: string | null;
  dimensionId: string | null;
  kind: 'trigger' | null;
}

/**
 * The records that show a parameter on the controller: only those whose voice is `ownsVoice`'s (a
 * binding on another tile moves that tile's parameter, not this one), and each control once (two
 * controls of one tile can hold the same binding).
 */
export function feedbackMappings(records: readonly BindingRecord[], ownsVoice: (voiceId: string | null) => boolean): FeedbackMapping[] {
  const seen = new Set<string>();
  const mappings: FeedbackMapping[] = [];
  records.forEach((item) => {
    if (!ownsVoice(item.voiceId)) return;
    const id = `${item.key}|${item.binding.channel}|${item.binding.cc}|${item.binding.type ?? ''}`;
    if (seen.has(id)) return;
    seen.add(id);
    mappings.push({ ...item.binding, parameterId: item.parameterId, scopedKey: item.key, stackId: item.stackId, dimensionId: item.dimensionId, kind: item.kind });
  });
  return mappings;
}

interface WidgetEntry {
  records: Map<string, BindingRecord>;
  activeKey: string | null;
}

const controlIndexKey = (channel: number, number: number) => `${channel}:${number}`;

export class BindingStore {
  private readonly widgets = new Map<string, WidgetEntry>();
  private readonly byControl = new Map<string, BindingRecord[]>();
  private readonly byParameter = new Map<string, BindingRecord[]>();
  private count = 0;
  /** Bumped when a parameter gains its first binding or loses its last: what feedback follows changed. */
  private parameterSetVersion = 0;

  /** Replace a control's records with a fresh projection. */
  set(widgetId: string, records: readonly BindingRecord[], activeKey: string | null): void {
    // A control re-projected onto the same parameters (every hydrate) changes nothing feedback follows.
    const shown = this.parametersShownBy(widgetId, records);
    this.unindex(widgetId);
    if (records.length) {
      const entry: WidgetEntry = { records: new Map(records.map((item) => [item.key, item])), activeKey };
      this.widgets.set(widgetId, entry);
      entry.records.forEach((item) => {
        push(this.byControl, controlIndexKey(item.binding.channel, item.binding.cc), item);
        push(this.byParameter, item.parameterId, item);
      });
      this.count += entry.records.size;
    } else {
      this.widgets.delete(widgetId);
    }
    this.noteParameterSet(shown);
  }

  /** Which of a control's records is in view (after a dimension or stack change). */
  setActiveKey(widgetId: string, activeKey: string | null): void {
    const entry = this.widgets.get(widgetId);
    if (entry) entry.activeKey = activeKey;
  }

  delete(widgetId: string): void {
    const shown = this.parametersShownBy(widgetId, []);
    this.unindex(widgetId);
    this.widgets.delete(widgetId);
    this.noteParameterSet(shown);
  }

  clear(): void {
    if (this.byParameter.size) this.parameterSetVersion += 1;
    this.widgets.clear();
    this.byControl.clear();
    this.byParameter.clear();
    this.count = 0;
  }

  /** The parameters a control shows now and will show, each with whether any binding shows it yet. */
  private parametersShownBy(widgetId: string, records: readonly BindingRecord[]): Map<string, boolean> {
    const shown = new Map<string, boolean>();
    this.widgets.get(widgetId)?.records.forEach((item) => shown.set(item.parameterId, true));
    records.forEach((item) => shown.set(item.parameterId, this.byParameter.has(item.parameterId)));
    return shown;
  }

  /** Bump the version if one of them gained its first binding or lost its last. */
  private noteParameterSet(shown: Map<string, boolean>): void {
    for (const [id, was] of shown) {
      if (was !== this.byParameter.has(id)) {
        this.parameterSetVersion += 1;
        return;
      }
    }
  }

  /** The control's record in view, or null. */
  active(widgetId: string): BindingRecord | null {
    const entry = this.widgets.get(widgetId);
    return (entry?.activeKey && entry.records.get(entry.activeKey)) || null;
  }

  activeKey(widgetId: string): string | null {
    return this.widgets.get(widgetId)?.activeKey ?? null;
  }

  recordsOf(widgetId: string): BindingRecord[] {
    return [...(this.widgets.get(widgetId)?.records.values() ?? [])];
  }

  widgetIds(): string[] {
    return [...this.widgets.keys()];
  }

  /** Every record this control event drives, as a list taken now (dispatch may change the store). */
  matching(event: Pick<MidiControlEvent, 'type' | 'channel' | 'number'>): BindingRecord[] {
    return (this.byControl.get(controlIndexKey(event.channel, event.number)) ?? []).filter((item) => bindingMatches(item.binding, event));
  }

  forParameter(parameterId: string): BindingRecord[] {
    return [...(this.byParameter.get(parameterId) ?? [])];
  }

  /** Every parameter some binding shows (a copy: following them may run code that binds more). */
  parameterIds(): string[] {
    return [...this.byParameter.keys()];
  }

  /** Changes whenever {@link parameterIds} may have gained or lost one. */
  get parameterVersion(): number {
    return this.parameterSetVersion;
  }

  /** How many bindings are live. */
  get size(): number {
    return this.count;
  }

  private unindex(widgetId: string): void {
    const entry = this.widgets.get(widgetId);
    if (!entry) return;
    entry.records.forEach((item) => {
      pull(this.byControl, controlIndexKey(item.binding.channel, item.binding.cc), item);
      pull(this.byParameter, item.parameterId, item);
    });
    this.count -= entry.records.size;
  }
}

function push(index: Map<string, BindingRecord[]>, key: string, item: BindingRecord): void {
  const list = index.get(key);
  if (list) list.push(item);
  else index.set(key, [item]);
}

function pull(index: Map<string, BindingRecord[]>, key: string, item: BindingRecord): void {
  const list = index.get(key);
  if (!list) return;
  const next = list.filter((entry) => entry !== item);
  if (next.length) index.set(key, next);
  else index.delete(key);
}
