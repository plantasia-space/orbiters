/**
 * @file src/input/midi/engine/feedback.ts
 * @description Showing a parameter's position back on a controller (a motorized fader, an LED ring, a
 * pad's light).
 *
 * - `feedbackMessages`: the messages, at the binding's own resolution: a 14-bit pair sends both halves,
 *   an NRPN its select and both data halves, a note its key lit at the position's velocity.
 * - `MidiFeedbackBridge`: follows one voice's parameters and sends each change to the controls bound
 *   to it, throttled, deduplicated, and always ending on where the value stopped.
 * - `hasConnectedMidiOutputs`: whether any output is there to send to.
 */
import { MIDI_FEEDBACK_THROTTLE_MS } from '../../../config/Constants';
import type { MidiBinding } from './binding';
import type { FeedbackMapping } from './store';
import { valueToMidiNorm } from './value';

const CONTROL_CHANGE = 0xb0;
const NOTE_ON = 0x90;
const FULL_14 = 16383;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** The messages for `binding` at position `value` (0–1). */
export function feedbackMessages(binding: MidiBinding, value: number): number[][] {
  const channel = binding.channel & 0x0f;
  const cc = CONTROL_CHANGE | channel;
  const position = clamp01(value);
  switch (binding.type) {
    case 'cc14': {
      const full = Math.round(position * FULL_14);
      return [[cc, binding.cc, full >> 7], [cc, binding.cc + 32, full & 0x7f]];
    }
    case 'nrpn': {
      const full = Math.round(position * FULL_14);
      return [
        [cc, 99, binding.cc >> 7],
        [cc, 98, binding.cc & 0x7f],
        [cc, 6, full >> 7],
        [cc, 38, full & 0x7f],
      ];
    }
    case 'note':
      return [[NOTE_ON | channel, binding.cc, Math.round(position * 127)]];
    default:
      return [[cc, binding.cc, Math.round(position * 127)]];
  }
}

interface OutputPort {
  state?: unknown;
  connection?: unknown;
}

/** Whether any MIDI output is connected or open. */
export function hasConnectedMidiOutputs(ports: { getConnectedOutputs?: () => unknown[] } | null | undefined): boolean {
  if (!ports || typeof ports.getConnectedOutputs !== 'function') return false;
  const outputs = (ports.getConnectedOutputs() || []) as OutputPort[];
  return outputs.some((port) => {
    const state = typeof port?.state === 'string' ? port.state.toLowerCase() : '';
    const connection = typeof port?.connection === 'string' ? port.connection.toLowerCase() : '';
    return state === 'connected' || connection === 'open' || connection === 'connected';
  });
}

/** A binding as the bridge sends to it: the store's record, plus what a few callers add. */
export type BridgeMapping = Partial<FeedbackMapping> &
  MidiBinding & { scopedKey?: string; outputId?: string | null; behavior?: string };

interface FeedbackParameter {
  min?: number;
  max?: number;
  scale?: string;
  isMultidimensional?: boolean;
  activeDimensionId?: string;
  dimensions?: Map<string, { min?: number; max?: number }>;
}

/** The voice's parameters, as much of them as the bridge reads. */
export interface FeedbackParameters {
  parameters?: Map<string, FeedbackParameter>;
  subscribe?(controller: { onParameterChanged(name: string, value: unknown): void }, name: string, priority: number, source: unknown): void;
  unsubscribe?(controller: { onParameterChanged(name: string, value: unknown): void }, name: string): void;
  getActiveDimension?(): string | null | undefined;
}

export interface FeedbackOutput {
  send(payload: { outputId?: string | null; messages: number[][] }): unknown;
}

export interface BridgeOptions {
  parameterManager: FeedbackParameters;
  mappingsFor(parameterId: string): BridgeMapping[] | null | undefined;
  connectionManager: FeedbackOutput;
  /** Whether feedback goes out now (an output is connected and something is bound). */
  shouldEmit: () => boolean;
}

type DebugWindow = Window & { __DEBUG_MIDI?: boolean };
const flags = (): DebugWindow | null => (typeof window !== 'undefined' ? (window as DebugWindow) : null);

/**
 * What a send is throttled and deduplicated by: the binding, not only its key — two controls can hold
 * one key on different CCs, and each must show its own value.
 */
const feedbackKey = (mapping: BridgeMapping) => `${mapping.scopedKey}|${mapping.channel}|${mapping.cc}|${mapping.type ?? ''}`;

interface Trailing {
  value: unknown;
  timer: ReturnType<typeof setTimeout> | null;
}

export class MidiFeedbackBridge {
  readonly parameterManager: FeedbackParameters;
  /** The bindings showing a parameter on the controller. */
  readonly mappingsFor: BridgeOptions['mappingsFor'];
  readonly connectionManager: FeedbackOutput;
  readonly shouldEmit: () => boolean;
  private readonly subscriptions = new Map<string, () => void>();
  private readonly lastSentAt = new Map<string, number>();
  private readonly lastSent = new Map<string, string>();
  /**
   * The last value a throttled send held back, and the timer that sends it: a quick turn always ends
   * on the controller showing where the value stopped.
   */
  private readonly trailing = new Map<string, Trailing>();
  private readonly suppressed = new Map<string, number>();

  constructor({ parameterManager, mappingsFor, connectionManager, shouldEmit }: BridgeOptions) {
    this.parameterManager = parameterManager;
    this.mappingsFor = mappingsFor;
    this.connectionManager = connectionManager;
    this.shouldEmit = shouldEmit;
  }

  /**
   * Follow exactly the parameters a binding shows: the new ones are subscribed, the ones no binding
   * shows any more are let go, with anything still pending for them. What was last sent is forgotten,
   * so a control bound again puts the controller back where the value is. Called whenever that set changes: a voice hands its manager over
   * before it registers its parameters, so following "what exists now" would follow nothing. A
   * parameter not registered yet is still followed — the manager holds the subscription and replays
   * its first value, which puts the controller on it.
   */
  follow(parameterIds: Iterable<string>): void {
    const wanted = new Set(parameterIds);
    this.subscriptions.forEach((unsubscribe, name) => {
      if (wanted.has(name)) return;
      unsubscribe();
      this.subscriptions.delete(name);
      const pending = this.trailing.get(name);
      if (pending?.timer) clearTimeout(pending.timer);
      this.trailing.delete(name);
      this.suppressed.delete(name);
    });
    this.lastSent.clear();
    this.lastSentAt.clear();
    wanted.forEach((name) => this.subscribe(name));
  }

  deactivate(): void {
    this.subscriptions.forEach((unsubscribe) => unsubscribe());
    this.subscriptions.clear();
    this.trailing.forEach(({ timer }) => {
      if (timer) clearTimeout(timer);
    });
    this.trailing.clear();
  }

  private subscribe(name: string): void {
    const manager = this.parameterManager;
    if (!name || this.subscriptions.has(name) || typeof manager?.subscribe !== 'function') return;
    const controller = { onParameterChanged: (_name: string, value: unknown) => this._handleParameterUpdate(name, value) };
    manager.subscribe(controller, name, Infinity, null);
    this.subscriptions.set(name, () => manager.unsubscribe?.(controller, name));
  }

  /** A parameter changed: show it on every control bound to it. */
  _handleParameterUpdate(parameterId: string, value: unknown): void {
    if (!this.shouldEmit?.()) return;
    const now = Date.now();
    const suppressedUntil = this.suppressed.get(parameterId);
    if (suppressedUntil) {
      if (suppressedUntil > now) return;
      this.suppressed.delete(parameterId);
    }
    const mappings = this.mappingsFor?.(parameterId);
    if (!mappings || !mappings.length) {
      if (flags()?.__DEBUG_MIDI) console.debug('[MidiFeedbackBridge] No mappings for parameter', parameterId);
      return;
    }
    mappings.forEach((mapping) => {
      // A trigger (kick) binding is a momentary action with no sustained value: nothing to echo back.
      if (mapping.kind === 'trigger') return;
      // A value change is the active dimension's: a binding for another dimension (another World
      // layer, a Moon's or Star's) shows its own value, not this one.
      const active = this.parameterManager?.getActiveDimension?.();
      if (mapping.dimensionId && active && mapping.dimensionId !== active && mapping.dimensionId !== 'default') return;
      const throttleKey = feedbackKey(mapping);
      const lastSent = this.lastSentAt.get(throttleKey);
      if (lastSent && now - lastSent < MIDI_FEEDBACK_THROTTLE_MS) {
        this.holdBack(parameterId, value, MIDI_FEEDBACK_THROTTLE_MS - (now - lastSent));
        return;
      }
      const position = this.normalize(value, mapping);
      if (position !== null && Number.isFinite(position)) {
        const messages = feedbackMessages(mapping, position);
        // The same messages as last time move nothing on the controller.
        const signature = messages.join(';');
        if (this.lastSent.get(throttleKey) === signature) return;
        if (flags()?.__DEBUG_MIDI) console.debug('[MidiFeedbackBridge] sending', { parameterId, mapping, messages });
        this.connectionManager.send({ outputId: mapping.outputId || null, messages });
        this.lastSent.set(throttleKey, signature);
        this.lastSentAt.set(throttleKey, now);
      } else if (flags()?.__DEBUG_MIDI) {
        console.debug('[MidiFeedbackBridge] Unable to normalize value', { parameterId, value, mapping });
      }
    });
  }

  /**
   * Show an endless encoder's new position on its controller, straight from the position MIDI just
   * set: an encoder has no position of its own, its ring shows only this. Throttled like any feedback.
   */
  echo(mapping: BridgeMapping, position: number): void {
    if (!this.shouldEmit?.() || !mapping?.scopedKey || !Number.isFinite(position)) return;
    const now = Date.now();
    const key = feedbackKey(mapping);
    const lastSent = this.lastSentAt.get(key);
    if (lastSent && now - lastSent < MIDI_FEEDBACK_THROTTLE_MS) {
      const pending = this.trailing.get(key);
      if (pending) {
        pending.value = position;
        return;
      }
      const entry: Trailing = { value: position, timer: null };
      entry.timer = setTimeout(() => {
        this.trailing.delete(key);
        this.echo(mapping, entry.value as number);
      }, MIDI_FEEDBACK_THROTTLE_MS - (now - lastSent));
      this.trailing.set(key, entry);
      return;
    }
    const messages = feedbackMessages(mapping, position);
    const signature = messages.join(';');
    if (this.lastSent.get(key) === signature) return;
    this.connectionManager.send({ outputId: mapping.outputId || null, messages });
    this.lastSent.set(key, signature);
    this.lastSentAt.set(key, now);
  }

  /** Send `value` once the throttle window is over, unless a newer value replaces it first. */
  private holdBack(parameterId: string, value: unknown, waitMs: number): void {
    const pending = this.trailing.get(parameterId);
    if (pending) {
      pending.value = value;
      return;
    }
    const entry: Trailing = { value, timer: null };
    entry.timer = setTimeout(() => {
      this.trailing.delete(parameterId);
      this._handleParameterUpdate(parameterId, entry.value);
    }, Math.max(0, waitMs));
    this.trailing.set(parameterId, entry);
  }

  /** The parameter's position, 0–1, as the control reads it. */
  private normalize(value: unknown, mapping: BridgeMapping): number | null {
    if (mapping.behavior === 'toggle') return value ? 1 : 0;
    const raw = Number(value);
    if (!Number.isFinite(raw)) return null;
    const param = this.parameterManager?.parameters?.get((mapping.parameterId || mapping.scopedKey) as string);
    if (param) {
      let min = param.min ?? 0;
      let max = param.max ?? 1;
      if (param.isMultidimensional) {
        const dimensionId = mapping.dimensionId || this.parameterManager?.getActiveDimension?.() || param.activeDimensionId;
        const dimensionState = dimensionId ? param.dimensions?.get(dimensionId) : null;
        if (dimensionState) {
          min = dimensionState.min ?? min;
          max = dimensionState.max ?? max;
        }
      }
      if (Number.isFinite(min) && Number.isFinite(max) && max !== min) {
        // The parameter's scale (log for an LFO's Hz knob), so the controller tracks the knob's
        // position, symmetric with the inbound mapping.
        return valueToMidiNorm(raw, min, max, param.scale) ?? null;
      }
    }
    return Math.min(1, Math.max(0, raw));
  }

  suppressParameter(parameterId: string, durationMs: number = MIDI_FEEDBACK_THROTTLE_MS): void {
    if (!parameterId) return;
    this.suppressed.set(parameterId, Date.now() + durationMs);
  }
}
