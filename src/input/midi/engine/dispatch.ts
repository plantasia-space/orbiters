/**
 * @file src/input/midi/engine/dispatch.ts
 * @description One path from a control moving to everything it drives.
 *
 * A message is decoded into control events; for each, the binding store answers the records that
 * event drives. A value moves on every record (one knob can be bound on several dimensions); an
 * action fires once per control — on the record in view when it is among them, else the first. Each
 * record that is dispatched goes through, in order:
 *
 * 1. **The room.** A deck this player does not hold is not theirs to drive — with a value or with an
 *    action. Asked first, before anything is written, stored or fired.
 * 2. **Autofocus.** A control on a dimension that is not in view brings it into view (when the
 *    player turned autofocus on), across bodies: a Moon's or Star's dimension takes the camera and the
 *    stage to that body and dimension, a World's brings the World back and picks its dimension.
 * 3. **The target kind.**
 *    - kick: fires on a rising edge (a press);
 *    - toggle: flips on a rising edge;
 *    - select: steps to the option under the control;
 *    - relay: hands the control's value (a key's velocity) to a control that reads it itself;
 *    - value: moves the parameter, through takeover (or from where it is, for an endless encoder).
 *
 * The records are taken before any is dispatched: an autofocus switch rebuilds what is in view, and
 * must not change what this message drives.
 */
import { getPriority } from '../../../config/Constants';
import { roomStore } from '../../../room/roomStore';
import { voiceRegistry } from '../../../voice/VoiceRegistry';
import { getCameraAxes, getCameraFocus, requestCameraAxes } from '../../../world/cameraFocus';
import { parseBusDimensionId } from '../../../audio/mainBus';
import { DEFAULT_DIMENSION_ID, DEFAULT_STACK_ID, parseLayeredKey, setScopedState } from '../uiComponents';
import { applyTakeover, createTakeoverState, settleTakeover, TAKEOVER_NONE, type TakeoverState } from '../takeoverModes';
import { getTakeoverMode, isAutofocusEnabled } from '../midiControlSettings';
import { KickTriggerDispatcher, StepSelectDispatcher, ToggleActionDispatcher, ValueRelayDispatcher } from './actions';
import { relativeSteps, stepPosition, type MidiBinding, type MidiControlEvent } from './binding';
import { elementRawValue, midiNormToValue, scopedStateValue, valueToMidiNorm } from './value';
import type { BindingRecord, BindingStore } from './store';
import type { MidiScope } from './scope';
import type { MidiTargetDescriptor } from './targets';

/** Two controls on different dimensions cannot thrash the view: a switch holds it this long. */
const AUTOFOCUS_COOLDOWN_MS = 250;

/**
 * How many takeover states to hold before dropping the lot: generous next to any real rig, and small
 * enough never to be the thing that grows.
 */
const TAKEOVER_STATE_LIMIT = 512;

/**
 * How long a physical control's last position is trusted as where it still is: long enough for a
 * slow, deliberate move, short enough that a fader moved meanwhile on another hardware bank does not
 * look like it crossed its value.
 */
const POSITION_TRUST_MS = 1500;

/** The parameters MIDI writes and reads. */
export interface MidiParameters {
  getParameter?(axis: string): { scale?: string } | null | undefined;
  getRawValue?(axis: string): number;
  getDimensionValue?(axis: string, dimensionId: string): number | null;
  setDimensionValue?(axis: string, dimensionId: string, value: number, source: unknown, priority: number, options?: { updateIntent?: 'commit' }): void;
  setRawValue?(axis: string, value: number, source: unknown, priority: number): void;
}

/** What a parameter write tells the controller's lights. */
export interface MidiFeedbackSink {
  suppressParameter(parameterId: string): void;
  echo(mapping: MidiBinding & { scopedKey: string }, position: number): void;
}

/** The actions a registering control hands over with its binding. */
export interface TargetActions {
  componentType?: string | null;
  onTrigger?: () => void;
  onToggle?: () => void;
  selectCount?: number;
  onSelectIndex?: (index: number) => void;
  /** The option a select has chosen now: with it, an endless encoder steps one option per click. */
  selectIndex?: () => number;
  onValue?: (midiValue: number) => void;
  /** Where a relayed control is now (0–1): with it, an endless encoder moves it from there. */
  valuePosition?: () => number | null;
}

export interface DispatchDeps {
  store: BindingStore;
  scope: MidiScope;
  descriptor(widgetId: string): MidiTargetDescriptor | null;
  element(widgetId: string): Element | null;
  /** The single page's parameters, for a binding with no voice. */
  parameters(): MidiParameters | null;
  feedback(): MidiFeedbackSink | null;
  /** The source a parameter write names (the controller). */
  source: unknown;
  /** A dimension control was touched: its badge shows the dimension it is bound to. */
  onLayerTouched(widgetId: string, record: BindingRecord): void;
}

type Event = MidiControlEvent;

export class MidiDispatch {
  private readonly kicks = new KickTriggerDispatcher();
  private readonly toggles = new ToggleActionDispatcher();
  private readonly selects = new StepSelectDispatcher();
  private readonly relays = new ValueRelayDispatcher();
  /** Per stage, parameter and control: where the control left the parameter, and whether it tracks it. */
  private readonly takeover = new Map<string, TakeoverState>();
  /** Each physical control's last position and when, whatever it addresses: a movement's direction. */
  private readonly controlPositions = new Map<string, { value: number; at: number }>();
  private lastAutofocusAt = -Infinity;

  constructor(private readonly deps: DispatchDeps) {}

  /** A control's actions, handed over at every (re)mount; the binding itself is saved elsewhere. */
  registerActions(id: string, actions: TargetActions): void {
    if (actions.componentType === 'kick') this.kicks.register(id, actions.onTrigger);
    if (actions.componentType === 'toggle') this.toggles.register(id, actions.onToggle);
    if (actions.componentType === 'select') this.selects.register(id, { count: actions.selectCount, onIndex: actions.onSelectIndex, current: actions.selectIndex });
    if (actions.componentType === 'value') this.relays.register(id, actions.onValue, actions.valuePosition);
  }

  unregisterActions(id: string): void {
    this.kicks.unregister(id);
    this.toggles.unregister(id);
    this.selects.unregister(id);
    this.relays.unregister(id);
  }

  /**
   * The dimension in view changed. Toggles and selects remember their last position per control, not
   * per dimension: re-arm them, so the next message settles the new dimension's (a kick re-arms on
   * its own when the control drops).
   */
  dimensionChanged(): void {
    this.toggles.resetState();
    this.selects.resetState();
  }

  /** A config changed: the takeover states of the old one are let go. */
  forgetTakeover(): void {
    this.takeover.clear();
  }

  /**
   * Does this control read positions (0–127) itself, with nowhere for an encoder's steps to start from?
   * An encoder learns there as the plain CC it is. A select that says its option, or a relayed control
   * that says where it is, steps from there instead.
   */
  isActionTarget(widgetId: string): boolean {
    if (this.selects.canStep(widgetId) || this.relays.canStep(widgetId)) return false;
    if (this.kicks.has(widgetId) || this.toggles.has(widgetId) || this.selects.has(widgetId) || this.relays.has(widgetId)) return true;
    const type = this.deps.descriptor(widgetId)?.componentType;
    return type === 'kick' || type === 'toggle' || type === 'select' || type === 'value';
  }

  /**
   * Whether any binding answers a control this message moved. A CC on 0–63 is half of a 14-bit pair,
   * so a pair learned on it owns the message even when this half reported no pair reading.
   */
  isLearned(events: readonly Event[]): boolean {
    const halves = events
      .filter((event) => event.type === 'cc' && event.number < 64)
      .map((event) => ({ type: 'cc14' as const, channel: event.channel, number: event.number % 32 }));
    return [...events, ...halves].some((event) => this.deps.store.matching(event).length > 0);
  }

  /** One control moving, to every binding that answers it. */
  dispatch(event: Event): void {
    const records = this.deps.store.matching(event);
    // Where this physical control was before this message — read once, for every binding it drives.
    // Trusted only for a moment: after a rest the hardware may have moved it on another bank.
    const controlKey = `${event.type}:${event.channel}:${event.number}`;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const last = this.controlPositions.get(controlKey);
    const previous = last && now - last.at <= POSITION_TRUST_MS ? last.value : null;
    if (event.type !== 'note') {
      if (!last && this.controlPositions.size >= TAKEOVER_STATE_LIMIT) this.controlPositions.clear();
      this.controlPositions.set(controlKey, { value: event.value, at: now });
    }
    const acted = new Set<string>();
    // Autofocus moves to one of a control's bindings at most, and to none while one is in view: one
    // knob learned on two bodies must not swing the view between them on every turn.
    const focus = new Map<string, string | null>();
    records.forEach(({ widgetId, key }) => {
      const inView = this.deps.store.activeKey(widgetId);
      if (key === inView) focus.set(widgetId, null);
      else if (!focus.has(widgetId)) focus.set(widgetId, key);
    });
    records.forEach((record) => {
      const { widgetId } = record;
      const descriptor = this.deps.descriptor(widgetId);
      if (!descriptor) return;
      const action = this.actionOf(widgetId, descriptor);
      if (action) {
        if (acted.has(widgetId)) return;
        const inView = this.deps.store.activeKey(widgetId);
        if (record.key !== inView && records.some((other) => other.widgetId === widgetId && other.key === inView)) return;
        acted.add(widgetId);
      }
      this.dispatchRecord(record, descriptor, action, event, previous, now, focus.get(widgetId) === record.key);
    });
  }

  /**
   * The action a control fires instead of moving a value. A dimension control's kind is its type; a
   * control bound across dimensions acts only when it handed an action over (one without falls
   * through to its parameter).
   */
  private actionOf(widgetId: string, descriptor: MidiTargetDescriptor): 'kick' | 'toggle' | 'select' | 'relay' | null {
    const type = descriptor.componentType;
    const layered = Boolean(descriptor.supportsLayers);
    if (this.kicks.has(widgetId) || (layered && type === 'kick')) return 'kick';
    if (this.toggles.has(widgetId) || (layered && type === 'toggle')) return 'toggle';
    if (this.selects.has(widgetId) || (layered && type === 'select')) return 'select';
    if (this.relays.has(widgetId)) return 'relay';
    return null;
  }

  private dispatchRecord(record: BindingRecord, descriptor: MidiTargetDescriptor, action: string | null, event: Event, previous: number | null, now: number, focus: boolean): void {
    const { widgetId } = record;
    if (descriptor.voiceId && !roomStore.canSelfDrive(descriptor.voiceId)) return;
    if (focus && descriptor.supportsLayers) this.autofocus(record.key, descriptor.voiceId ?? null);
    switch (action) {
      case 'kick':
        this.kicks.handle(widgetId, event.midiValue);
        return;
      case 'toggle':
        // A toggle that names its parameter flips it on the binding's own dimension, shown or not.
        if (descriptor.supportsLayers && descriptor.axis) this.flipLayer(record, descriptor, event);
        else this.toggles.handle(widgetId, event.midiValue);
        return;
      case 'select': {
        const { encoding } = record.binding;
        if (!encoding || !this.selects.canStep(widgetId)) {
          this.selects.handle(widgetId, event.midiValue);
          return;
        }
        // One option per click, from the one chosen now; the ring shows where in the list it is.
        const place = this.selects.step(widgetId, relativeSteps(encoding, event.midiValue));
        if (place !== null) this.deps.feedback()?.echo({ ...record.binding, scopedKey: widgetId }, place);
        return;
      }
      case 'relay': {
        const { encoding } = record.binding;
        const now = encoding ? this.relays.position(widgetId) : null;
        if (!encoding || now === null) {
          this.relays.handle(widgetId, event.type === 'note' ? event.velocity ?? 0 : event.midiValue);
          return;
        }
        // From where the control is, as a parameter's encoder; handed on in the relay's 0–127.
        const position = stepPosition(now, encoding, event.midiValue);
        this.relays.handle(widgetId, position * 127);
        this.deps.feedback()?.echo({ ...record.binding, scopedKey: widgetId }, position);
        return;
      }
      default:
        break;
    }
    if (descriptor.supportsLayers) this.writeLayer(record, descriptor, event, previous, now);
    else if (descriptor.pinned && descriptor.axis) this.writeGlobal(record, descriptor, event, previous, now);
  }

  /**
   * A dimension control's value: the scoped state the edit panel reads back, then the parameter on
   * the binding's own dimension. Takeover runs first: nothing is stored under a value that did not
   * move. The badge is repainted either way — it names the binding, not the value.
   */
  private writeLayer(record: BindingRecord, descriptor: MidiTargetDescriptor, event: Event, previous: number | null, now: number): void {
    const parsed = parseLayeredKey(record.key);
    if (!parsed) return;
    const dimensionId = parsed.dimensionId || DEFAULT_DIMENSION_ID;
    const move = this.position(record, descriptor, dimensionId, record.key, event, previous, now);
    if (move === null) {
      this.deps.onLayerTouched(record.widgetId, record);
      return;
    }
    const { position, takeover } = move;
    // Whatever happens below, the state learns where the parameter really is.
    const settle = (): void => {
      if (takeover) settleTakeover(takeover, this.currentPosition(descriptor, dimensionId));
    };
    const rawValue = this.rawValue(descriptor, record.widgetId, position);
    const coerced = scopedStateValue(descriptor, { rawValue, normalizedValue: position, boolValue: event.midiValue >= 64 });
    if (typeof coerced === 'undefined') return settle();
    const stackId = parsed.stackId || DEFAULT_STACK_ID;
    const componentId = descriptor.componentId || parsed.componentKey;
    if (!componentId) return settle();
    try {
      setScopedState(stackId, componentId, coerced, { dimensionId });
    } catch (error) {
      console.warn('[MIDI] Failed to persist layered MIDI value:', error);
    }

    const pm = this.parametersFor(descriptor);
    if (pm && descriptor.axis && Number.isFinite(rawValue)) {
      try {
        if (typeof pm.setDimensionValue === 'function') {
          this.deps.feedback()?.suppressParameter(descriptor.axis);
          pm.setDimensionValue(descriptor.axis, dimensionId, rawValue, this.deps.source, getPriority('MIDI'));
        } else {
          const inView = this.deps.scope.stackContextFor(descriptor.voiceId ?? null);
          if (inView.stackId === stackId && inView.dimensionId === dimensionId) {
            this.deps.feedback()?.suppressParameter(descriptor.axis);
            pm.setRawValue?.(descriptor.axis, rawValue, this.deps.source, getPriority('MIDI'));
          }
        }
      } catch (error) {
        console.warn('[MIDI] Failed to propagate MIDI value to ParameterManager:', error);
      }
    }
    settle();
    // An encoder's ring shows the value only from feedback: the position just set.
    if (record.binding.encoding) this.deps.feedback()?.echo({ ...record.binding, scopedKey: record.key }, position);
    this.deps.onLayerTouched(record.widgetId, record);
  }

  /** A dimension toggle's press: its parameter, on the binding's dimension, the other way round. */
  private flipLayer(record: BindingRecord, descriptor: MidiTargetDescriptor, event: Event): void {
    if (!this.toggles.pressed(record.key, event.midiValue)) return;
    const dimensionId = parseLayeredKey(record.key)?.dimensionId || DEFAULT_DIMENSION_ID;
    const pm = this.parametersFor(descriptor);
    const axis = descriptor.axis as string;
    if (typeof pm?.getDimensionValue !== 'function' || typeof pm.setDimensionValue !== 'function') return;
    // A dimension this Orbiter does not have (yet) has no toggle to flip.
    const now = pm.getDimensionValue(axis, dimensionId);
    if (typeof now !== 'number' || !Number.isFinite(now)) return;
    try {
      pm.setDimensionValue(axis, dimensionId, now >= 0.5 ? 0 : 1, this.deps.source, getPriority('MIDI'), { updateIntent: 'commit' });
    } catch (error) {
      console.warn('[MIDI] Failed to flip a toggle:', error);
    }
    this.deps.onLayerTouched(record.widgetId, record);
  }

  /** A control bound across every dimension (the shared tempo): straight to its parameter. */
  private writeGlobal(record: BindingRecord, descriptor: MidiTargetDescriptor, event: Event, previous: number | null, now: number): void {
    const pm = this.parametersFor(descriptor);
    if (!pm || typeof pm.setRawValue !== 'function' || !descriptor.axis) return;
    const move = this.position(record, descriptor, null, record.widgetId, event, previous, now);
    if (move === null) return;
    const { position, takeover } = move;
    // Whatever happens below, the state learns where the parameter really is.
    const settle = (): void => {
      if (takeover) settleTakeover(takeover, this.currentPosition(descriptor, null));
    };
    const rawValue = this.rawValue(descriptor, record.widgetId, position);
    if (!Number.isFinite(rawValue)) return settle();
    try {
      this.deps.feedback()?.suppressParameter(descriptor.axis);
      pm.setRawValue(descriptor.axis, rawValue, this.deps.source, getPriority('MIDI'));
      // Keyed by the control, so two controls holding one key keep their own rings.
      if (record.binding.encoding) this.deps.feedback()?.echo({ ...record.binding, scopedKey: record.widgetId }, position);
    } catch (error) {
      console.warn('[MIDI] Failed to write a MIDI value to its parameter:', error);
    }
    settle();
  }

  /**
   * Where this message puts the parameter (0–1), or null to write nothing — with the takeover state
   * the write must be settled into (none for an encoder, which never waits to catch up).
   */
  private position(record: BindingRecord, descriptor: MidiTargetDescriptor, dimensionId: string | null, takeoverKey: string, event: Event, previous: number | null, now: number): { position: number; takeover: TakeoverState | null } | null {
    if (record.binding.encoding) {
      // A relative step: from where the parameter is, never waiting to catch up.
      const current = this.currentPosition(descriptor, dimensionId);
      return current === null ? null : { position: stepPosition(current, record.binding.encoding, event.midiValue), takeover: null };
    }
    // A note is a switch: it has no position to be out of step with.
    if (event.type === 'note') return { position: event.value, takeover: null };
    const mode = getTakeoverMode();
    const stateKey = `${this.deps.scope.takeoverTokenFor(descriptor.voiceId)}|${takeoverKey}|${event.type}:${event.channel}:${event.number}`;
    let takeover = this.takeover.get(stateKey);
    if (!takeover) {
      if (this.takeover.size >= TAKEOVER_STATE_LIMIT) this.takeover.clear();
      takeover = createTakeoverState();
      this.takeover.set(stateKey, takeover);
    }
    if (mode === TAKEOVER_NONE) {
      // Off reads nothing: the control is on its parameter by definition, so a switch to another
      // mode finds it there. The written position stands in for a read-back.
      takeover.tracking = true;
      settleTakeover(takeover, event.value);
      return { position: event.value, takeover: null };
    }
    // The mode is read on every message, so a change in the header applies on the next touch.
    const position = applyTakeover(mode, takeover, event.value, previous, this.currentPosition(descriptor, dimensionId), now);
    return position === null ? null : { position, takeover };
  }

  /**
   * The parameter's position in the same space an incoming value is in — through the inverse of the
   * write's curve, so a logarithmic parameter meets its control where the control is.
   */
  private currentPosition(descriptor: MidiTargetDescriptor, dimensionId: string | null): number | null {
    if (!descriptor.axis || !Number.isFinite(descriptor.min) || !Number.isFinite(descriptor.max)) return null;
    const pm = this.parametersFor(descriptor);
    if (!pm) return null;
    const scale = pm.getParameter?.(descriptor.axis)?.scale;
    const raw = dimensionId && typeof pm.getDimensionValue === 'function'
      ? pm.getDimensionValue(descriptor.axis, dimensionId)
      : pm.getRawValue?.(descriptor.axis);
    return valueToMidiNorm(raw, descriptor.min as number, descriptor.max as number, scale);
  }

  /** A position (0–1) in the parameter's units, on its curve; a page control reads its own range. */
  private rawValue(descriptor: MidiTargetDescriptor, widgetId: string, position: number): number {
    if (Number.isFinite(descriptor.min) && Number.isFinite(descriptor.max)) {
      const scale = this.parametersFor(descriptor)?.getParameter?.(descriptor.axis as string)?.scale;
      return midiNormToValue(position, descriptor.min as number, descriptor.max as number, scale);
    }
    return elementRawValue(this.deps.element(widgetId) as Parameters<typeof elementRawValue>[0], position);
  }

  private parametersFor(descriptor: MidiTargetDescriptor): MidiParameters | null {
    return this.deps.scope.parametersFor(descriptor.voiceId, this.deps.parameters());
  }

  /**
   * With autofocus on, a control on a dimension not in view brings it into view, the way a pick does:
   * a Moon's or Star's dimension as the paired phone picks one (the stage picks it and takes the camera
   * there), a World's dimension through the mode controller (where a shared session gates it), asking
   * the stage back to the World first when it is on another body. The cooldown is
   * charged only by a switch that happened: a refused one cannot thrash anything.
   */
  private autofocus(key: string, voiceId: string | null): void {
    if (!isAutofocusEnabled()) return;
    const target = parseLayeredKey(key)?.dimensionId;
    const voice = (voiceId ? voiceRegistry.get(voiceId) : null) ?? voiceRegistry.getActive();
    if (!target || !voice?.id) return;
    const id = voice.id as string;
    const bus = parseBusDimensionId(target);
    const focus = getCameraFocus(id);
    const edit = voice.worldMode?.modes?.edit;
    const inView = bus ? getCameraAxes(id) === target : focus === 'world' && edit?.activeDimensionId === target;
    if (inView) return;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : 0;
    if (now - this.lastAutofocusAt < AUTOFOCUS_COOLDOWN_MS) return;
    // A shared session that gates the World's dimension switches gates a move to another body too.
    if (voice.worldMode?.canSwitchDimension?.() === false) return;
    // The stage owns a body's pick (as the paired phone's): asked, it takes the camera there for a
    // dimension that is on.
    if (bus) {
      requestCameraAxes(id, target);
      this.lastAutofocusAt = now;
      return;
    }
    const worldMode = voice.worldMode;
    if (typeof worldMode?.setActiveDimension !== 'function') return;
    let moved = false;
    if (focus !== 'world') {
      requestCameraAxes(id, null);
      moved = true;
    }
    if (edit?.activeDimensionId !== target && worldMode.setActiveDimension(target)) moved = true;
    if (moved) this.lastAutofocusAt = now;
  }
}
