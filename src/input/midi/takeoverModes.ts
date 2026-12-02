/**
 * @file src/input/midi/takeoverModes.ts
 * @description MIDI takeover: what a fader does when it is touched out of step with its parameter.
 *
 * A fader sends an absolute value. Whenever the parameter is no longer where the fader left it —
 * something else moved it (the screen, a preset, another control, a Cosmic LFO), or the fader now
 * points at another parameter (another orbiter loaded, a dimension switched under it) — the fader's
 * physical position no longer means what the parameter reads, so a touch would make the value jump.
 * The mode decides what that touch does:
 *
 *   none          — the value is written straight through. It can jump. (The default.)
 *   pick-up       — writes are SUPPRESSED until the control passes the parameter's value; from then
 *                   on it tracks 1:1. Smooth, but the pick-up point is invisible.
 *   value-scaling — the parameter is moved toward the control proportionally, so the two converge
 *                   at the end of the control's travel; once they meet it tracks 1:1.
 *
 * Everything here is in MIDI-normalized space `[0,1]` — the same space `engine/value.ts` scales to and
 * from — so a logarithmic parameter converges by knob POSITION, exactly like a linear one. The
 * module is pure: no storage, no DOM, no clock.
 *
 * ## When a control is out of step
 *
 * Decided at the start of every GESTURE (a touch after the control was still for
 * {@link GESTURE_GAP_MS}), not once per load. The caller keeps one state per (stage, parameter,
 * control) holding where the parameter read right after this control last wrote it (`echo`). A
 * gesture that finds the parameter somewhere else — moved by the screen, another control, a preset,
 * a Cosmic LFO — is out of step, and the mode applies. One that finds it where the control left it
 * follows 1:1. So a change of mode applies on the next touch.
 *
 * Within a gesture a control that has caught its parameter keeps it, whatever else writes: a
 * Cosmic LFO on the same axis writes every frame, and re-checking on every message would make the
 * fader drop its grip mid-move.
 *
 * The control's previous position is the PHYSICAL control's (one per control, whatever it addresses),
 * which is what gives a movement its direction even on the first touch after a bank switch.
 */

/** Write straight through; the value can jump. */
export const TAKEOVER_NONE = 'none';
/** Suppress writes until the control passes the parameter's value. */
export const TAKEOVER_PICKUP = 'pick-up';
/** Converge the parameter onto the control as the control is moved. */
export const TAKEOVER_SCALING = 'value-scaling';

/** Every mode, in the order the dropdown offers them. */
export const TAKEOVER_MODES = [TAKEOVER_NONE, TAKEOVER_PICKUP, TAKEOVER_SCALING] as const;

export type TakeoverMode = (typeof TAKEOVER_MODES)[number];

/** Nothing changes for anyone who does not choose a mode. */
export const DEFAULT_TAKEOVER_MODE: TakeoverMode = TAKEOVER_NONE;

/**
 * Half a CC step (1/127). Two values this close are the same fader position as far as a 7-bit
 * controller can express, so treating them as equal is what makes pick-up reachable at all —
 * an exact-equality test would only ever engage by luck.
 */
const EPSILON = 0.5 / 127;

/** A control still this long has let go: its next message starts a new gesture. */
export const GESTURE_GAP_MS = 500;

/** Whether `value` is a mode this module implements. */
export function isTakeoverMode(value: unknown): value is TakeoverMode {
  return (TAKEOVER_MODES as readonly unknown[]).includes(value);
}

/** The value if it is a real mode, else the default. */
export function coerceTakeoverMode(value: unknown): TakeoverMode {
  return isTakeoverMode(value) ? value : DEFAULT_TAKEOVER_MODE;
}

/**
 * One (stage, parameter, control): where the parameter read after this control last wrote it, and
 * whether the control is tracking it 1:1.
 */
export interface TakeoverState {
  echo: number | null;
  tracking: boolean;
  /** When this control last moved for this parameter (the caller's clock, ms). */
  at: number;
  /** Where the parameter read on this control's last message: a moving value (a Cosmic LFO) is
      crossed when the fader and the value swap sides between two messages. */
  seen: number | null;
}

export function createTakeoverState(): TakeoverState {
  return { echo: null, tracking: false, at: -Infinity, seen: null };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Decide what a control movement should write.
 *
 * - `mode`: one of {@link TAKEOVER_MODES}; anything else behaves as `none`.
 * - `state`: this (stage, parameter, control)'s state, mutated in place.
 * - `control`: the incoming control position, MIDI-normalized `[0,1]`.
 * - `previous`: the same physical control's position on its last message, or null when it is not
 *   known to be current (its first message, or a gesture after a rest: the hardware may have moved it
 *   on another bank meanwhile).
 * - `current`: the parameter's present value in the same normalized space, or null when it cannot be
 *   read (an unregistered param, a control with no range) — with nothing to converge onto there is no
 *   takeover to do, so the write goes through.
 * - `now`: the caller's clock (ms), which tells a new gesture from the rest of one.
 *
 * Returns the value to write (normalized), or null to write nothing this message. After a write the
 * caller reads the parameter back into {@link settleTakeover}.
 */
export function applyTakeover(
  mode: string | null | undefined,
  state: TakeoverState,
  control: number,
  previous: number | null,
  current: number | null | undefined,
  now: number,
): number | null {
  if (!Number.isFinite(control)) return null;
  const incoming = clamp01(control);
  const newGesture = now - state.at > GESTURE_GAP_MS;
  state.at = now;

  // `none` — and any unknown mode, which must never be more restrictive than the default. It still
  // marks the control as tracking, so a switch to another mode leaves a control that is on its
  // parameter alone.
  if ((mode !== TAKEOVER_PICKUP && mode !== TAKEOVER_SCALING) || current == null || !Number.isFinite(current)) {
    state.tracking = true;
    return incoming;
  }
  const target = clamp01(current);
  // Where the value was on this control's last message — this gesture's only: an older one's says
  // nothing about which side of the value the fader is on now.
  const seen = newGesture ? target : state.seen ?? target;
  state.seen = target;

  // A new gesture finds the parameter moved by something else since this control last wrote it:
  // out of step again.
  if (newGesture && (state.echo === null || Math.abs(target - state.echo) > EPSILON)) state.tracking = false;
  if (state.tracking) return incoming;

  // On the parameter (within a CC step): nothing to take over.
  if (Math.abs(incoming - target) <= EPSILON) {
    state.tracking = true;
    return incoming;
  }

  // The control's first message ever has no direction of travel: neither mode can act on it.
  if (previous === null) return null;
  const delta = incoming - previous;
  if (delta === 0) return null;

  // The control passed THROUGH the parameter's value — the two swapped sides since the last message,
  // the value moving or not: that is the pick-up, in both modes.
  if ((previous < seen && incoming > target) || (previous > seen && incoming < target)) {
    state.tracking = true;
    return incoming;
  }

  if (mode === TAKEOVER_PICKUP) return null;

  // Value scaling. The parameter consumes the same FRACTION of its remaining travel that the
  // control just consumed of its own, in the direction of movement — so the two are guaranteed to
  // arrive together at the end of the control's throw, whichever side of the parameter the control
  // started on. (Control above the parameter and rising: the parameter has more headroom, so it
  // moves further and catches up. Control below and rising: less headroom, so it moves less and is
  // caught. Both meet at 1.)
  const controlTravel = delta > 0 ? 1 - previous : previous;
  if (controlTravel <= EPSILON) {
    // The control is already parked at the end it is moving toward; there is no room left to scale
    // through. Snap rather than divide by nothing.
    state.tracking = true;
    return incoming;
  }
  const parameterTravel = delta > 0 ? 1 - target : target;
  const next = clamp01(target + delta * (parameterTravel / controlTravel));

  if (Math.abs(next - incoming) <= EPSILON) {
    state.tracking = true;
    return incoming;
  }
  return next;
}

/**
 * After a write: where the parameter reads now, in the same normalized space. Read back rather than
 * assumed, so a parameter that rounds (a stepped one) still counts as where this control left it.
 */
export function settleTakeover(state: TakeoverState, echo: number | null): void {
  state.echo = echo === null || !Number.isFinite(echo) ? null : clamp01(echo);
}
