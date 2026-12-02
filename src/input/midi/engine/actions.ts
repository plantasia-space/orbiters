/**
 * @file src/input/midi/engine/actions.ts
 * @description The controls MIDI drives as actions, not as a value with a range: a kick (fires on a
 * press), a toggle (flips on a press), a stepped select (one control across N options), and a relayed
 * value (handed over as it is). Each dispatcher is pure and DOM-free; `dispatch.ts` owns them.
 */

// Kick

/**
 * Momentary kick-trigger dispatch.
 *
 * A kick switch is an ACTION (e.g. a ×0.5 / ×2 frequency multiplier), not a value. Inbound
 * MIDI must fire the registered action on a RISING edge only — a note-on, or a CC crossing
 * the threshold upward — so a held control or a release/note-off never re-fires.
 */
export type TriggerAction = () => void;

/** A CC/velocity at or above this is "pressed"; below is "released". */
export const RISING_THRESHOLD = 64;

export class KickTriggerDispatcher {
  private readonly actions = new Map<string, TriggerAction>();
  private readonly lastValue = new Map<string, number>();

  /** Bind (or, with no action, clear) the trigger for a learn-target id. */
  register(id: string, onTrigger?: TriggerAction): void {
    if (!id) return;
    if (typeof onTrigger === 'function') this.actions.set(id, onTrigger);
    else this.actions.delete(id);
  }

  /** Drop the action and rising-edge state for an id (on unmount / unregister). */
  unregister(id: string): void {
    this.actions.delete(id);
    this.lastValue.delete(id);
  }

  has(id: string): boolean {
    return this.actions.has(id);
  }

  /**
   * Feed an inbound MIDI value for `id`. Fires the bound action exactly once on a rising
   * edge (previous < threshold, current >= threshold). Returns true iff it fired.
   */
  handle(id: string, midiValue: number): boolean {
    const cur = Number.isFinite(midiValue) ? midiValue : 0;
    const prev = this.lastValue.get(id) ?? 0;
    this.lastValue.set(id, cur);
    const action = this.actions.get(id);
    if (!action) return false;
    if (prev < RISING_THRESHOLD && cur >= RISING_THRESHOLD) {
      try {
        action();
      } catch (error) {
        console.warn('[kickTrigger] action failed:', error);
      }
      return true;
    }
    return false;
  }
}

// Toggle

/**
 * On/off toggle-action dispatch.
 *
 * A toggle (the LFO output + sensor-enable hexagons, the header loop button) is a LATCHING
 * control: it holds its on/off state. Mapped to a typical MIDI pad/button — which sends a
 * MOMENTARY press (127 on press, 0 on release) — the control must FLIP on each PRESS and hold,
 * then flip back on the NEXT press. So inbound MIDI fires the bound action on a RISING edge only
 * (a note-on, or a CC crossing the threshold upward); the release/falling edge is ignored. The
 * action is a FLIP signal — the React seam inverts the CURRENT state (read fresh via a ref), so a
 * latch driven by MIDI and by an on-screen click stay in agreement.
 *
 * (Earlier this used LEVEL semantics — state = value>=64 — which made a momentary pad read
 * press=on / release=off. Rising-edge flip is what a latch wants. A SUSTAINED/latching MIDI
 * controller, the rarer case, would only flip on its press-down; momentary pads are the norm.)
 *
 * The same rising-edge mechanism as {@link KickTriggerDispatcher}, kept distinct for the semantic:
 * a kick is momentary, a toggle latches.
 */

/** A "flip the maintained state" signal. The React seam reads the current value + inverts it. */
export type FlipAction = () => void;

/** A CC/velocity at or above this is a "press"; below is "released" (legacy toggle parity). */
export const TOGGLE_THRESHOLD = 64;

export class ToggleActionDispatcher {
  private readonly actions = new Map<string, FlipAction>();
  private readonly lastValue = new Map<string, number>();

  /** Bind (or, with no action, clear) the flip action for a learn-target id. */
  register(id: string, onFlip?: FlipAction): void {
    if (!id) return;
    if (typeof onFlip === 'function') this.actions.set(id, onFlip);
    else this.actions.delete(id);
  }

  /** Drop the action and rising-edge state for an id (on unmount / unregister). */
  unregister(id: string): void {
    this.actions.delete(id);
    this.lastValue.delete(id);
  }

  has(id: string): boolean {
    return this.actions.has(id);
  }

  /**
   * Clear the remembered rising-edge value (all ids, or one) WITHOUT dropping the actions. Called
   * on a dimension change so a controller held above the threshold across the switch can flip the
   * now-active dimension's toggle on its next press (a normal press already re-arms on its release,
   * so this only matters for a held control).
   */
  resetState(id?: string): void {
    if (id) this.lastValue.delete(id);
    else this.lastValue.clear();
  }

  /**
   * Feed an inbound MIDI value for `id`. Fires the bound flip action exactly once on a RISING edge
   * (previous < threshold, current >= threshold) — a press. A held control or a release/note-off
   * never re-fires (it re-arms on the drop below threshold). Returns true iff it fired.
   */
  handle(id: string, midiValue: number): boolean {
    const action = this.actions.get(id);
    if (!this.pressed(id, midiValue) || !action) return false;
    try {
      action();
    } catch (error) {
      console.warn('[toggleAction] action failed:', error);
    }
    return true;
  }

  /**
   * Whether this value is a press (a rising edge) for `key`, remembering it either way. A toggle that
   * flips its parameter itself keys this by the dimension's binding, so each dimension has its own.
   */
  pressed(key: string, midiValue: number): boolean {
    const cur = Number.isFinite(midiValue) ? midiValue : 0;
    const prev = this.lastValue.get(key) ?? 0;
    this.lastValue.set(key, cur);
    return prev < TOGGLE_THRESHOLD && cur >= TOGGLE_THRESHOLD;
  }
}

// Stepped select

/**
 * Single-CC stepped SELECT dispatch.
 *
 * The Cosmic panel's LFO selects (an LFO's rate in) are single-trigger menus: a
 * collapsed trigger that opens a menu to re-pick (no per-OPTION DOM element, so no per-option
 * MIDI-learn target). The single learn target is the trigger itself. Inbound MIDI therefore maps
 * ONE CC across the N options by VALUE → index (a quantized "selector knob"): sweep the control
 * and the selection steps through the options. Each ~127/N band selects one option.
 *
 * It fires the bound select-by-index action only when the resolved INDEX changes, so a continuous
 * knob sweep fires once per band crossing (not on every CC tick). The first message after
 * (re)register reconciles the selection to the controller's position.
 *
 * NOTE (UX): a MOMENTARY button (127 on press, 0 on release) jumps to the LAST option on press
 * and the FIRST on release — a selector wants a knob/fader, not a pad. Flagged for device review.
 */
/** Select the option at `index` (0-based, already clamped into range). */
export type SelectIndexAction = (index: number) => void;

interface StepSelectEntry {
  count: number;
  onIndex: SelectIndexAction;
  /** The option chosen now, when the control can say (an endless encoder steps from it). */
  current?: () => number;
}

/** Map a MIDI value (0..127) to an option index in [0, count-1]. */
export function midiValueToIndex(midiValue: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const v = Number.isFinite(midiValue) ? midiValue : 0;
  const norm = Math.min(1, Math.max(0, v / 127));
  return Math.min(count - 1, Math.max(0, Math.floor(norm * count)));
}

export class StepSelectDispatcher {
  private readonly entries = new Map<string, StepSelectEntry>();
  private readonly lastIndex = new Map<string, number>();

  /**
   * Bind (or, with no action / a non-positive count, clear) the stepped-select for a learn-target
   * id. `count` is the number of options; `onIndex` selects the option at a resolved index.
   */
  register(id: string, config?: { count?: number; onIndex?: SelectIndexAction; current?: () => number }): void {
    if (!id) return;
    const count = config?.count;
    const onIndex = config?.onIndex;
    if (typeof onIndex === 'function' && Number.isFinite(count) && (count as number) > 0) {
      this.entries.set(id, { count: count as number, onIndex, ...(typeof config?.current === 'function' ? { current: config.current } : {}) });
    } else {
      this.entries.delete(id);
    }
  }

  /** Drop the action and last-index for an id (on unmount / unregister). */
  unregister(id: string): void {
    this.entries.delete(id);
    this.lastIndex.delete(id);
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  /** Whether the select says which option is chosen now, so an endless encoder can step from it. */
  canStep(id: string): boolean {
    return typeof this.entries.get(id)?.current === 'function';
  }

  /**
   * Step one option from the one chosen now (`direction` +1 or −1): an endless encoder turns through
   * the options one per click, and stops at either end of the list (turning on past it stays there).
   * Returns the option's place in the list (0–1), or null.
   */
  step(id: string, direction: number): number | null {
    const entry = this.entries.get(id);
    if (!entry?.current || !direction) return null;
    const now = Math.min(entry.count - 1, Math.max(0, Math.round(entry.current())));
    const index = Math.min(entry.count - 1, Math.max(0, now + Math.sign(direction)));
    this.lastIndex.set(id, index);
    if (index !== now) {
      try {
        entry.onIndex(index);
      } catch (error) {
        console.warn('[stepSelect] action failed:', error);
      }
    }
    return entry.count > 1 ? index / (entry.count - 1) : 0;
  }

  /**
   * Clear the remembered index (all ids, or one) WITHOUT dropping the actions. The selects are
   * DIMENSION-scoped (per-axis-per-dim) but the dispatcher keys index state by the
   * dimension-stable widget id, so the MIDIController calls this on a dimension change to re-arm:
   * the next inbound CC then reconciles the now-active dimension's selection.
   */
  resetState(id?: string): void {
    if (id) this.lastIndex.delete(id);
    else this.lastIndex.clear();
  }

  /**
   * Feed an inbound MIDI value for `id`. Resolves the option index by VALUE and fires the bound
   * action ONLY when that index changes, so a continuous sweep fires once per band crossing.
   * Returns true iff the action fired.
   */
  handle(id: string, midiValue: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    const index = midiValueToIndex(midiValue, entry.count);
    // Against what is chosen now, when the control says: a pick in its own menu moved it since.
    const chosen = entry.current ? entry.current() : this.lastIndex.get(id);
    if (chosen === index) return false;
    this.lastIndex.set(id, index);
    try {
      entry.onIndex(index);
    } catch (error) {
      console.warn('[stepSelect] action failed:', error);
    }
    return true;
  }
}

// Relayed value

/**
 * Raw-value dispatch: every inbound MIDI value, passed on as it is.
 *
 * Some controls read the value themselves: a drum pad strikes at a note-on's velocity and lets go
 * at its note-off (0), a knob sweeps its range, a button acts on a press. For them the controller
 * does not decide edges or bands (kick / toggle / select do); it hands over each value (0 … 127) and
 * the control acts. Bind these GLOBAL: a relayed control is the same on every dimension.
 */

export type ValueAction = (midiValue: number) => void;

export class ValueRelayDispatcher {
  private readonly actions = new Map<string, ValueAction>();
  /** Where a control is now (0–1), for those that can say: an endless encoder steps from there. */
  private readonly positions = new Map<string, () => number | null>();

  /** Bind (or, with no action, clear) the relay for a learn-target id. */
  register(id: string, onValue?: ValueAction, position?: () => number | null): void {
    if (!id) return;
    if (typeof onValue === 'function') this.actions.set(id, onValue);
    else this.actions.delete(id);
    if (typeof onValue === 'function' && typeof position === 'function') this.positions.set(id, position);
    else this.positions.delete(id);
  }

  unregister(id: string): void {
    this.actions.delete(id);
    this.positions.delete(id);
  }

  /** Whether the control says where it is now. */
  canStep(id: string): boolean {
    return this.positions.has(id);
  }

  /** Where the control is now (0–1), or null when it cannot say. */
  position(id: string): number | null {
    const value = this.positions.get(id)?.();
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value as number)) : null;
  }

  has(id: string): boolean {
    return this.actions.has(id);
  }

  /** Pass an inbound value (clamped to 0 … 127) to the bound action. Returns true iff one was bound. */
  handle(id: string, midiValue: number): boolean {
    const action = this.actions.get(id);
    if (!action) return false;
    const value = Number.isFinite(midiValue) ? Math.max(0, Math.min(127, midiValue)) : 0;
    try {
      action(value);
    } catch (error) {
      console.warn('[valueRelay] action failed:', error);
    }
    return true;
  }
}
