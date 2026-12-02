/**
 * useParameter — the orbiters React seam over ParameterManager.
 *
 * The library `arrow` controls are pure + controlled: they render the value and
 * emit `onValueChange` (live) / `onValueCommit` (commit). This hook is the wiring
 * the library deliberately leaves out: it subscribes a control to a routed
 * parameter, maps live/commit intents, mirrors lock state, and — critically —
 * keeps every write per-dimension.
 *
 * Dimension model (Option C; chosen over a per-dimension subscription
 * after the Codex adversarial review):
 *   - Subscribe ONCE with `dimensionId = null` so the DISPLAY follows the active
 *     dimension (ParameterManager only notifies a specific-dimension subscriber for
 *     that one dimension — it would hide every other axis).
 *   - WRITES target the dimension captured at gesture start, never "active now":
 *     during a pointer drag the active dimension can change, but the value must
 *     keep landing in the dimension the gesture began in.
 *   - While a pointer gesture owns the control, FREEZE the displayed value (ignore
 *     external param notifications). This is WAC's "isBidirectional = false during
 *     interaction" and it also neutralises the controlled-`value` clobber in the
 *     library Slider/Knob (latestValueRef is re-synced from the prop every render,
 *     so a mid-gesture external value would otherwise be committed on release).
 *
 * The hook owns no audio/MIDI logic — it is the thin seam between the pure control
 * and the injected engine boundary. Phase 0 (strategy §3): it reads the
 * ParameterManager + MIDIController exclusively through `EngineContext`
 * (`useEngineParams`/`useEngineMidi`) — no `Main.ts` import, no `window.*`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEngineParams, useEngineMidi, useEngineVoiceId } from '../engine/EngineContext';
import type { ParamController, ScopedMidiBinding, WriteOptions } from '../engine/engineTypes';
import { roomLeases } from '../../../room/roomLeases';
import { roomStore } from '../../../room/roomStore';
import { NO_DIMENSION } from '../../../room/wire';

const LIVE = 'live' as const;
const COMMIT = 'commit' as const;

/**
 * The DOM ids currently claimed by mounted MIDI-bound controls. The MIDI-learn
 * overlays key on `document.getElementById(id)`, so two controls sharing an id
 * would have the second silently shadow the first (the overlay would track the
 * wrong element). componentIds are intended to be unique (they mirror the WAC
 * widget ids), so a collision is a wiring bug — surface it loudly in dev instead
 * of registering a duplicate. Callers disambiguate via an explicit `midi.id`.
 */
const claimedMidiIds = new Set<string>();

/**
 * Scope a MIDI-target DOM id to its voice. In the multi-orbiter realm every tile renders the
 * SAME controls, so the same `componentId` mints the same `pm-<componentId>` id on every tile — and the
 * learn overlays + `document.getElementById` would resolve only the FIRST tile, cross-wiring voice 2's
 * binding to voice 1's element. Prefixing with the voiceId makes each tile's id unique. Single-orbiter
 * (voiceId null) returns the bare id → byte-identical. The DOM id is only the overlay / getElementById
 * handle; persisted MIDI mappings key on `componentId`, so scoping it does NOT change which CC mappings
 * a control inherits.
 */
function scopeMidiId(baseId: string, voiceId: string | null): string {
  return voiceId ? `${voiceId}-${baseId}` : baseId;
}

/**
 * The `{ id, data-automatable }` a raw-value target's element carries (what `useValueTargets`'
 * `domProps` gives), for a control drawn by another component than the one registering it.
 */
export function valueTargetProps(componentId: string, voiceId: string | null): Record<string, string> {
  return { id: scopeMidiId(`pm-${componentId}`, voiceId), 'data-automatable': 'true' };
}

/**
 * Identity that maps the control to a scoped MIDI binding
 * (`layered:<componentId>|<stack>|<dimension>`). `componentId` MUST match the WAC
 * widget being replaced (e.g. "x.knob") so persisted MIDI mappings carry over.
 * `componentType`/`min`/`max` are normally filled by the `Parameterized*` wrapper.
 */
export interface MidiBinding {
  componentId: string;
  /** DIMENSION = per-dimension layered key (default); GLOBAL = unscoped. */
  scope?: 'DIMENSION' | 'GLOBAL';
  /** Control kind, for inbound value coercion (wrapper-supplied). */
  componentType?: 'knob' | 'slider' | 'param' | 'switch';
  /** Param range, for inbound MIDI scaling (wrapper-supplied from the control). */
  min?: number;
  max?: number;
  /** Explicit DOM id; defaults to a stable id derived from `componentId` (one per component, whatever dimension it shows). */
  id?: string;
  /**
   * The dimension this control always speaks for (a Moon's or Star's), instead of the one in focus:
   * its mapping is that dimension's own.
   */
  dimensionId?: string;
}

/**
 * The default DOM id of a MIDI target: one per component. A control showing a Moon or Star dimension
 * is the same target as when it shows the World's: one target holds every dimension's binding, so
 * what was learned on a body that is not on screen still answers.
 */
const defaultMidiId = (componentId: string) => `pm-${componentId}`;

export interface UseParameterOptions {
  /** Contention priority (lower wins). Defaults per-control via the wrappers. */
  priority?: number;
  /**
   * When false, external (non-gesture) parameter changes are not reflected in the
   * displayed value — a write-only control. Defaults true (display follows the
   * active dimension), matching the bidirectional axis knobs.
   */
  bidirectional?: boolean;
  /** When set, the control is registered as a scoped MIDI-learn target (slice 2). */
  midi?: MidiBinding;
  /**
   * Pin the control to one dimension of the parameter instead of following the active one: a Moon
   * or Star axis (`moon:I`), which is never the active dimension. Unset: the active dimension.
   */
  dimensionId?: string | null;
}

export interface UseParameterResult {
  value: number;
  locked: boolean;
  /**
   * The clientId of the PEER whose hand is on this control, or null.
   *
   * Deliberately separate from {@link locked}: the lock is the affordance ("not yours to move")
   * and fuses three different causes, only ONE of which has a person behind it. A dimension lock
   * and a room that refuses the write are just as locked and have nobody to name, so a control
   * cannot read a face out of `locked` alone.
   *
   * Never this client, even while it holds the lease: a badge of your own face on the knob under
   * your own finger answers a question nobody asked.
   */
  holder: string | null;
  /** Pass to the control's `onValueChange` (fires on every step during a gesture). */
  onLive: (value: number) => void;
  /** Pass to the control's `onValueCommit` (fires once at the end of a gesture). */
  onCommit: (value: number) => void;
  /**
   * Ramp to `target` over `durationMs`, locked to a dimension (numeric keyboard).
   * Pass `binding` (from {@link captureBinding} at keyboard-open) to lock the ramp to the
   * axis×dim + start value the user was editing; omit it to bind to the dimension active
   * at call time. `durationMs <= 0` is a plain immediate commit. Each call replaces any
   * in-flight ramp on the same dimension; ramps on other dimensions run independently.
   */
  interpolateTo: (target: number, durationMs: number, binding?: { dim: string | null; value: number }) => void;
  /** Snapshot the current axis×dim + displayed value + the parameter's equilibrium
   *  (reset value) + step, all from ParameterManager — call at keyboard-open. */
  captureBinding: () => { dim: string | null; value: number; equilibrium?: number; step?: number };
  /**
   * Spread onto the control. Drives the per-dimension capture + display freeze from
   * the real pointer gesture (capture phase so it never clobbers the control's own
   * pointer handling).
   */
  gestureProps: { onPointerDownCapture: () => void };
  /**
   * Present only when `options.midi` is set: spread onto the control to stamp the
   * scoped `data-midi-*` attributes + the stable `id` the MIDI registry keys on.
   * Undefined otherwise (no MIDI coupling).
   */
  midiProps?: Record<string, string>;
}

export function useParameter(rootParam: string, options: UseParameterOptions = {}): UseParameterResult {
  const { priority = 100, bidirectional = true, midi, dimensionId: pinned = null } = options;

  // Phase 0 (strategy §3): the engine is INJECTED. The hook reads PM + MIDI only
  // through the context read-models — no Main.ts import, no window.* access.
  const params = useEngineParams();
  const engineMidi = useEngineMidi();
  const voiceId = useEngineVoiceId();

  // Scoped MIDI binding. Only the two attributes the learn overlays need (a
  // positioned element + a stable id) live on the DOM; the scoped metadata travels
  // as a typed record (see the register effect).
  //
  // STABLE LOGICAL id (strategy §6): the id derives from `componentId`, NOT a
  // remount-churning `useId()`. So body-level learn overlays — keyed by DOM id +
  // rect — survive dimension-switch / panel remount instead of being orphaned.
  // One control per `componentId` in the shell; a caller mounting several with the
  // same id supplies `midi.id` explicitly (or scopes by dimension) to disambiguate.
  const midiId = midi ? scopeMidiId(midi.id ?? defaultMidiId(midi.componentId), voiceId) : undefined;
  // Stable identity (it only depends on midiId) so consumers' memos/effects don't churn every render.
  const midiProps = useMemo(
    () => (midiId ? { id: midiId, 'data-automatable': 'true' } : undefined),
    [midiId],
  );

  const [value, setValue] = useState<number>(() => {
    const v = params.get(rootParam, pinned);
    return typeof v === 'number' ? v : 0;
  });
  // The lock and the holder are read TOGETHER and held in one object. They move on the same events
  // and a handover changes only the second of them — with two states the render that carried the
  // new holder could arrive without the lock, or not at all.
  const [gate, setGate] = useState<{ locked: boolean; holder: string | null }>({ locked: false, holder: null });

  // Gesture state — refs only, never triggers a render mid-drag.
  const gestureRef = useRef(false);
  const capturedDimRef = useRef<string | null>(null);
  const gestureGenRef = useRef(0);
  const removeGestureListenersRef = useRef<(() => void) | null>(null);
  const controllerRef = useRef<ParamController | null>(null);

  // In-flight keyboard interpolations, keyed by the dimension captured when each
  // started. A single axis control owns ONE hook instance but the user can
  // start an interpolation on dim 1, switch the active dimension, and start another
  // on dim 2 — both must run to completion against their OWN dimension. Keying by
  // dimension gives the 9 (3 axis × 3 dim) independent targets the bug demands and
  // makes "start on the same target" a replace (cancel-then-restart), never a leak.
  const SINGLE_DIM_KEY = '__single__';
  const interpRef = useRef<Map<string, number>>(new Map());
  const cancelInterp = useCallback((key: string) => {
    const raf = interpRef.current.get(key);
    if (raf != null) {
      cancelAnimationFrame(raf);
      interpRef.current.delete(key);
    }
  }, []);

  // The dimension the control writes and shows: the pinned one, or the active one.
  const activeDimOf = useCallback((): string | null => {
    if (pinned) return pinned;
    const p = params.getParameter(rootParam);
    return p?.isMultidimensional ? p.activeDimensionId ?? null : null;
  }, [params, rootParam, pinned]);

  // Lock = all-param lock OR the ACTIVE dimension is locked OR the room will not take a write to
  // this control right now. Queried straight from ParameterManager each time so a pre-existing lock
  // on any dimension is reflected the moment that dimension becomes active (no stale tracked set).
  //
  // The room is asked "may I write this?", not "is someone else holding it?" — those differ while a
  // freshly rejoined client is still catching up on the stream, and the write gate answers the
  // first question. Asking the second would draw a live-looking knob over one every write is
  // refused on, which reads as broken rather than as taken.
  //
  // It is also asked separately rather than pushed into ParameterManager, because the two locks
  // mean opposite things about REMOTE writes: a ParameterManager lock rejects every write, so
  // marking a peer's gesture that way would freeze the very motion this client is supposed to be
  // watching. The lock is the affordance — "not yours to move" — while the value keeps arriving.
  //
  // WHO is asked as its own question, and only of the room. `canWrite` answers whether the write
  // lands; it says nothing about whether there is a person on the other end of the refusal, and
  // most of the time there is not. A control that read a face out of the lock would draw an empty
  // badge — or a stale one — on a local dimension lock and on a client still catching up.
  const recomputeGate = useCallback(() => {
    const activeDim = activeDimOf();
    const dimLocked = activeDim ? params.isDimensionLocked(rootParam, activeDim) : false;
    const dim = activeDim ?? NO_DIMENSION;
    const selfClientId = roomStore.state.selfClientId;
    const roomRefuses = voiceId ? !roomLeases.canWrite(voiceId, rootParam, dim, selfClientId) : false;
    const held = voiceId ? roomLeases.holderOf(voiceId, rootParam, dim) : null;
    const holder = held && held !== selfClientId ? held : null;
    const locked = params.isLocked(rootParam) || dimLocked || roomRefuses;
    // Same object back when neither moved: this runs on every lease change in the room, and most of
    // them are about some other control.
    setGate((prev) => (prev.locked === locked && prev.holder === holder ? prev : { locked, holder }));
  }, [params, rootParam, activeDimOf, voiceId]);

  // Subscribe (null dimension → follow active dimension). Re-runs only if the
  // binding identity changes; unmount always unsubscribes (the top leak in this app).
  useEffect(() => {
    const controller: ParamController = {
      onParameterChanged(_name, v, _dimensionId, metadata) {
        // Lock state changes ONLY on an explicit lock event (onParameterLocked) or
        // when the ACTIVE dimension switches — never on a routine value tick (an LFO
        // can push values ~30Hz across every subscriber). Recompute lock only on a
        // dimension change, and do it regardless of the gesture freeze so the lock
        // reflects the newly-active dimension. (Recomputing on every value notification
        // was both wasteful and, behind the gesture-freeze guard, missed mid-drag locks.)
        if ((metadata as { reason?: string } | undefined)?.reason === 'active-dimension-change') {
          recomputeGate();
        }
        // Freeze: while a gesture owns the control, the gesture is the source of truth.
        if (gestureRef.current) return;
        if (bidirectional) setValue(v);
      },
      onParameterLocked() {
        recomputeGate();
      },
    };
    controllerRef.current = controller;
    recomputeGate(); // seed the lock + holder from current truth before the first event

    // Re-seed the displayed value from current PM truth on (re)subscribe. Without this
    // the one-shot initial useState stays 0 for any control mounted BEFORE its param is
    // registered (LFO bank/axis params register during edit-mode init, post-mount) until
    // an external write happens to fire.
    if (bidirectional && !gestureRef.current) {
      const seed = params.get(rootParam, pinned);
      if (typeof seed === 'number') setValue(seed);
    }

    params.subscribe(controller, rootParam, priority, pinned);
    return () => {
      params.unsubscribe(controller, rootParam);
      controllerRef.current = null;
    };
  }, [params, rootParam, priority, bidirectional, recomputeGate, pinned]);

  // MIDI registration: pass the typed scoped-binding record for the rendered
  // element through the injected `midi` boundary. Unmount / id change / binding
  // change deterministically unregisters — the cleanup the WAC path never had.
  // No-op when MIDI is unavailable (the boundary swallows it).
  useEffect(() => {
    if (!midi || !midiId || !engineMidi.available) return;
    const element = document.getElementById(midiId);
    if (!element) return;
    // Disambiguation guard: a `pm-<componentId>` id must be unique among mounted
    // controls (the learn overlays key on it). Warn in dev on a collision so the
    // caller adds an explicit `midi.id`; still register (best-effort) so behaviour
    // doesn't regress. No-op in prod.
    if (claimedMidiIds.has(midiId) && import.meta.env?.DEV) {
      // eslint-disable-next-line no-console
      console.warn(
        `[useParameter] duplicate MIDI target id "${midiId}" — two controls share componentId ` +
          `"${midi.componentId}". MIDI-learn overlays key on the DOM id; pass a distinct ` +
          `midi.id to disambiguate.`,
      );
    }
    claimedMidiIds.add(midiId);
    const binding: ScopedMidiBinding = {
      id: midiId,
      element,
      componentId: midi.componentId,
      voiceId, // Route inbound MIDI to THIS tile's voice PM (not the focused one)
      dimensionId: midi.dimensionId ?? null,
      componentType: midi.componentType,
      scope: midi.scope,
      axis: rootParam,
      min: midi.min,
      max: midi.max,
    };
    engineMidi.registerTarget(binding);
    return () => {
      claimedMidiIds.delete(midiId);
      engineMidi.unregisterTarget(midiId);
    };
  }, [engineMidi, midiId, midi?.componentId, midi?.componentType, midi?.scope, midi?.min, midi?.max, midi?.dimensionId, rootParam]);

  const write = useCallback(
    (v: number, dim: string | null, opts: WriteOptions) => {
      const ctrl = controllerRef.current;
      if (dim != null) params.setDimensionValue(rootParam, dim, v, ctrl, priority, opts);
      else params.setValue(rootParam, v, ctrl, priority, opts);
    },
    [params, rootParam, priority],
  );

  // End the current gesture: drop ALL gesture listeners (not just the one that
  // fired — leftover pointercancel/blur could otherwise end a later gesture and
  // corrupt its captured dimension), clear ownership, and resync the display to the
  // now-active dimension (so a dimension switch mid-drag is reflected on release).
  const finishGesture = useCallback(() => {
    if (!gestureRef.current) return;
    gestureRef.current = false;
    capturedDimRef.current = null;
    removeGestureListenersRef.current?.();
    removeGestureListenersRef.current = null;
    if (bidirectional) {
      const v = params.get(rootParam, pinned);
      if (typeof v === 'number') setValue(v);
    }
  }, [params, rootParam, bidirectional, pinned]);

  // Pointer-driven gesture: capture the dimension at drag start and freeze display.
  // Ends on commit (knob/slider) or pointerup (param drag, which has no commit).
  const onPointerDownCapture = useCallback(() => {
    if (gestureRef.current) return;
    gestureRef.current = true;
    capturedDimRef.current = activeDimOf();
    // A direct drag on this dimension takes over from any running keyboard ramp on
    // the SAME dimension (they'd otherwise fight over the value); ramps on other
    // dimensions keep running untouched.
    cancelInterp(capturedDimRef.current ?? SINGLE_DIM_KEY);
    const gen = ++gestureGenRef.current;
    // Deferred so a synchronous onCommit (same pointerup dispatch) runs first; the
    // generation guard makes a stale callback a no-op for any newer gesture.
    const onEnd = () => {
      if (gen === gestureGenRef.current) queueMicrotask(finishGesture);
    };
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('blur', onEnd);
    removeGestureListenersRef.current = () => {
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onEnd);
    };
  }, [activeDimOf, finishGesture, cancelInterp]);

  // Drop any in-flight gesture listeners if the control unmounts mid-drag.
  useEffect(() => () => removeGestureListenersRef.current?.(), []);

  /**
   * The room's answer changed. A hold opens and closes without this control being written to —
   * someone else's first move takes it, and time alone gives it back — and neither reaches
   * ParameterManager, so this is the only thing that can say the padlock moved.
   *
   * It also ENDS a gesture the room has just taken away. `locked` makes the control inert, but a
   * drag already running is held by window-level listeners that no prop can call off, and while a
   * gesture owns the control the display is frozen against external writes. Left alone, the loser
   * of a simultaneous grab would go on watching their own rejected values move under their finger
   * while the holder's real ones arrived unseen. Finishing the gesture unfreezes the display and
   * resyncs it to what actually landed.
   */
  const onLeasesChanged = useCallback(() => {
    recomputeGate();
    if (!gestureRef.current || !voiceId) return;
    const dim = capturedDimRef.current ?? activeDimOf();
    if (!roomLeases.canWrite(voiceId, rootParam, dim ?? NO_DIMENSION, roomStore.state.selfClientId)) {
      finishGesture();
    }
  }, [recomputeGate, voiceId, rootParam, activeDimOf, finishGesture]);

  useEffect(() => roomLeases.subscribe(onLeasesChanged), [onLeasesChanged]);

  const onLive = useCallback(
    (v: number) => {
      setValue(v); // drive the controlled display from the gesture
      const dim = gestureRef.current ? capturedDimRef.current : activeDimOf();
      write(v, dim, { updateIntent: LIVE });
    },
    [write, activeDimOf],
  );

  const onCommit = useCallback(
    (v: number) => {
      setValue(v);
      const dim = gestureRef.current ? capturedDimRef.current : activeDimOf();
      // notifyIfUnchanged: release commits even when the stepped value didn't move (WAC parity).
      const hadGesture = gestureRef.current;
      write(v, dim, { updateIntent: COMMIT, notifyIfUnchanged: true });
      finishGesture(); // ends the gesture + resyncs display to the active dimension
      // A commit with no gesture open (a click on a switch) is resynced here instead: a write the
      // room's gate refuses sends no notification back, and the optimistic value above would stay.
      if (!hadGesture && bidirectional) {
        const now = params.get(rootParam, pinned);
        if (typeof now === 'number') setValue(now);
      }
    },
    [write, activeDimOf, finishGesture, bidirectional, params, rootParam, pinned],
  );

  // interpolateTo — the numeric-keyboard write path. Ramp the parameter from
  // its current value to `target` over `durationMs`, LOCKED to a dimension, never
  // re-resolved to "active dimension" per frame. This is the exact fix for the WAC bug
  // where switching dimension mid-ramp redirected the interpolation: every tick writes
  // through `write(v, boundDim, …)`, which routes to `setDimensionValue(rootParam,
  // boundDim, …)` and so always lands on the original axis×dim. Display follows only
  // while that dim is active (ParameterManager notifies the active-following subscriber
  // for the active dimension only), so a mid-ramp dimension switch correctly shows the
  // newly-active dimension's value while the ramp keeps running unseen on its own dim.
  //
  // `binding` snapshots the axis×dim + start value at KEYBOARD-OPEN (passed by the
  // wrapper), so the ramp targets exactly what the user was editing — immune to a
  // concurrent remote/MIDI dimension switch while the modal is open (the modal blocks a
  // LOCAL switch, but a peer can still flip the active dimension). Without it we fall
  // back to the dimension active at call time.
  const interpolateTo = useCallback(
    (target: number, durationMs: number, binding?: { dim: string | null; value: number }) => {
      const dim = binding ? binding.dim : activeDimOf();
      const key = dim ?? SINGLE_DIM_KEY;
      // A live drag and an interpolation on the same target must not fight; and a
      // re-submit replaces the in-flight ramp rather than stacking a second rAF.
      cancelInterp(key);
      const startValue = binding
        ? binding.value
        : (() => {
            const v = params.get(rootParam, pinned);
            return typeof v === 'number' ? v : 0;
          })();
      // No (or non-positive) duration → a plain commit, identical to a value-only edit.
      if (!Number.isFinite(durationMs) || durationMs <= 0) {
        write(target, dim, { updateIntent: COMMIT, notifyIfUnchanged: true });
        return;
      }
      const startTime = performance.now();
      const step = (now: number) => {
        const progress = Math.min((now - startTime) / durationMs, 1);
        const v = startValue + (target - startValue) * progress;
        if (progress < 1) {
          write(v, dim, { updateIntent: LIVE });
          interpRef.current.set(key, requestAnimationFrame(step));
        } else {
          // Final frame: land exactly on target and commit (WAC parity).
          interpRef.current.delete(key);
          write(target, dim, { updateIntent: COMMIT, notifyIfUnchanged: true });
        }
      };
      interpRef.current.set(key, requestAnimationFrame(step));
    },
    [activeDimOf, cancelInterp, params, rootParam, write, pinned],
  );

  // Snapshot the current axis×dim + displayed value — the wrapper calls this at
  // keyboard-OPEN and threads it back into `interpolateTo` on submit, so the ramp is
  // bound to what the user was actually editing. Also surfaces the parameter's
  // EQUILIBRIUM (reset value, declared at registration in ParameterManager) so the keypad
  // resets to it dynamically — no per-control hardcoding.
  const captureBinding = useCallback(() => {
    const p = params.getParameter(rootParam) as { defaultValue?: number; step?: number } | null;
    const equilibrium = typeof p?.defaultValue === 'number' ? p.defaultValue : undefined;
    const step = typeof p?.step === 'number' ? p.step : undefined;
    return { dim: activeDimOf(), value, equilibrium, step };
  }, [activeDimOf, value, params, rootParam]);

  // Cancel every in-flight interpolation when the control unmounts (panel switch,
  // shell teardown) — the cleanup the WAC rAF loop never had.
  useEffect(() => {
    const map = interpRef.current;
    return () => {
      map.forEach((raf) => cancelAnimationFrame(raf));
      map.clear();
    };
  }, []);

  return {
    value,
    locked: gate.locked,
    holder: gate.holder,
    onLive,
    onCommit,
    interpolateTo,
    captureBinding,
    gestureProps: { onPointerDownCapture },
    midiProps,
  };
}

export interface UseTriggerOptions {
  /** Scoped MIDI identity — the legacy component key so metadata resolves and the stale
   *  WAC mapping clears/inherits (e.g. "x.frequency-multiplier-low", uiId "xCosmic1"). */
  componentId: string;
  /** The momentary action fired by click AND by inbound MIDI (rising edge). */
  onTrigger: () => void;
  /** Explicit DOM id; defaults to `pm-<componentId>`. */
  id?: string;
  scope?: 'DIMENSION' | 'GLOBAL';
}

export interface UseTriggerResult {
  /** Spread onto the control: the stable id + data-automatable the learn overlays key on. */
  midiProps: Record<string, string>;
}

/**
 * useTrigger — the seam for a MOMENTARY action control (kick switches).
 *
 * Unlike {@link useParameter}, a trigger has no value, no subscription, and no lock: it
 * registers a scoped MIDI target whose `onTrigger` is fired on a rising edge by the
 * MIDIController (never a ParameterManager write). The same `onTrigger` is wired to the
 * control's click, so click and MIDI converge on one action. Unmount unregisters.
 */
export function useTrigger(options: UseTriggerOptions): UseTriggerResult {
  const { componentId, onTrigger, id, scope } = options;
  const engineMidi = useEngineMidi();
  const voiceId = useEngineVoiceId();
  const midiId = scopeMidiId(id ?? `pm-${componentId}`, voiceId);
  const midiProps = useMemo(() => ({ id: midiId, 'data-automatable': 'true' }), [midiId]);

  // Hold the latest action in a ref so a new closure each render doesn't churn the
  // registration; the registered wrapper always calls the current one.
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;

  useEffect(() => {
    if (!engineMidi.available) return;
    const element = document.getElementById(midiId);
    if (!element) return;
    if (claimedMidiIds.has(midiId) && import.meta.env?.DEV) {
      // eslint-disable-next-line no-console
      console.warn(
        `[useTrigger] duplicate MIDI target id "${midiId}" — two controls share ` +
          `componentId "${componentId}". Pass a distinct id to disambiguate.`,
      );
    }
    claimedMidiIds.add(midiId);
    const binding: ScopedMidiBinding = {
      id: midiId,
      element,
      componentId,
      voiceId, // This tile's voice (kick action fires within its own boundary)
      componentType: 'kick',
      scope,
      onTrigger: () => onTriggerRef.current(),
    };
    engineMidi.registerTarget(binding);
    return () => {
      claimedMidiIds.delete(midiId);
      engineMidi.unregisterTarget(midiId);
    };
  }, [engineMidi, midiId, componentId, scope]);

  return { midiProps };
}

export interface UseToggleOptions {
  /** Scoped MIDI identity — the legacy component key so metadata resolves and the stale WAC
   *  mapping clears/inherits (e.g. "x.lfo-on", uiId "xLfoOn"). */
  componentId: string;
  /** The control's CURRENT on/off state. A MIDI press flips it (→ `onToggle(!value)`). */
  value: boolean;
  /** Apply the new on/off state. Called by inbound MIDI with the FLIPPED current state. */
  onToggle: (next: boolean) => void;
  /** Explicit DOM id; defaults to `pm-<componentId>`. */
  id?: string;
  /** DIMENSION (default — per-axis-per-dim, like an LFO output's hexagon) or GLOBAL. */
  scope?: 'DIMENSION' | 'GLOBAL';
  /** The dimension this toggle always speaks for (a Moon's or Star's), instead of the one in focus. */
  dimensionId?: string;
  /**
   * The parameter the toggle flips (`x-toggle`). With it, MIDI flips the parameter on the dimension the
   * binding was learned on, whichever dimension the toggle shows now.
   */
  param?: string;
}

export interface UseToggleResult {
  /** Spread onto the control: the stable id + data-automatable the learn overlays key on. */
  midiProps: Record<string, string>;
}

/**
 * useToggle — the seam for a LATCHING on/off toggle control (an LFO output's on/off, a sensor enable, loop).
 *
 * Like {@link useTrigger} the control registers a scoped MIDI target with no value subscription —
 * but it LATCHES: the MIDIController fires its action on a RISING edge (a press), and that action
 * FLIPS the maintained state. The flip reads the control's CURRENT `value` fresh (via a ref) and
 * applies `onToggle(!value)`, so a momentary MIDI pad flips on press / flips back on the next
 * press, and MIDI + an on-screen click stay in agreement (React state is the single source of
 * truth). Drive the control's own change handler from the same `onToggle` so both converge.
 * Unmount unregisters.
 */
export function useToggle(options: UseToggleOptions): UseToggleResult {
  const { componentId, value, onToggle, id, scope = 'DIMENSION', dimensionId, param } = options;
  const engineMidi = useEngineMidi();
  const voiceId = useEngineVoiceId();
  const midiId = scopeMidiId(id ?? defaultMidiId(componentId), voiceId);
  const midiProps = useMemo(() => ({ id: midiId, 'data-automatable': 'true' }), [midiId]);

  // Hold the latest value + action in refs so the registered flip always reads the CURRENT state
  // and calls the CURRENT handler, without churning the registration each render.
  const valueRef = useRef(value);
  valueRef.current = value;
  const onToggleRef = useRef(onToggle);
  onToggleRef.current = onToggle;

  useEffect(() => {
    if (!engineMidi.available) return;
    const element = document.getElementById(midiId);
    if (!element) return;
    if (claimedMidiIds.has(midiId) && import.meta.env?.DEV) {
      // eslint-disable-next-line no-console
      console.warn(
        `[useToggle] duplicate MIDI target id "${midiId}" — two controls share ` +
          `componentId "${componentId}". Pass a distinct id to disambiguate.`,
      );
    }
    claimedMidiIds.add(midiId);
    const binding: ScopedMidiBinding = {
      id: midiId,
      element,
      componentId,
      voiceId, // This tile's voice (toggle flips within its own boundary)
      dimensionId: dimensionId ?? null,
      componentType: 'toggle',
      scope,
      ...(param ? { axis: param } : {}),
      // FLIP on a press: invert the control's current state (read fresh) and apply it.
      onToggle: () => onToggleRef.current(!valueRef.current),
    };
    engineMidi.registerTarget(binding);
    return () => {
      claimedMidiIds.delete(midiId);
      engineMidi.unregisterTarget(midiId);
    };
  }, [engineMidi, midiId, componentId, scope, dimensionId, param]);

  return { midiProps };
}

export interface UseStepSelectOptions {
  /** Scoped MIDI identity — the legacy component key so metadata resolves and the stale WAC
   *  mappings clear/inherit (e.g. "x.waveform" / "x.lfo-rate-in"). Omit to disable MIDI. */
  componentId?: string;
  /** Number of options the single CC steps across (by value → index). */
  count: number;
  /** Select the option at the resolved index (inbound MIDI; maps index → option in the caller). */
  onSelectIndex: (index: number) => void;
  /**
   * The option chosen now, read when a message arrives (not at render: two quick clicks must step
   * twice). With it, an endless encoder steps one option per click from there.
   */
  currentIndex?: () => number;
  /** Explicit DOM id; defaults to `pm-<componentId>`. */
  id?: string;
  /** DIMENSION (default — the LFO selects are per-axis-per-dim) or GLOBAL. */
  scope?: 'DIMENSION' | 'GLOBAL';
}

export interface UseStepSelectResult {
  /** Present only when `componentId` is set: spread onto the lib `ActionButtonGroup`'s
   *  `triggerProps` to stamp the stable `id` + data-automatable the learn overlays key on (the
   *  cycle trigger is the SINGLE learn target — the menu has no per-option DOM). Undefined otherwise. */
  triggerProps?: Record<string, string>;
}

/**
 * useStepSelect — the seam for a single-CC stepped SELECT (an LFO's rate in).
 *
 * The lib `ActionButtonGroup` cycle control has no per-OPTION DOM element, so its single
 * collapsed trigger is the one learn target. Inbound MIDI maps one CC across the `count` options
 * by VALUE → index (a quantized selector knob); the MIDIController fires `onSelectIndex(index)`
 * deduped per index (never a ParameterManager write). The caller maps the index to the option
 * value and applies it, so a menu pick and a MIDI sweep converge. Unmount unregisters. No-op
 * (no MIDI coupling) when `componentId` is omitted.
 */
export function useStepSelect(options: UseStepSelectOptions): UseStepSelectResult {
  const { componentId, count, onSelectIndex, currentIndex, id, scope = 'DIMENSION' } = options;
  const engineMidi = useEngineMidi();
  const voiceId = useEngineVoiceId();
  const midiId = componentId ? scopeMidiId(id ?? `pm-${componentId}`, voiceId) : undefined;

  // Latest select-by-index action via a ref so per-render closures don't churn registration.
  const onSelectIndexRef = useRef(onSelectIndex);
  onSelectIndexRef.current = onSelectIndex;
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const steps = currentIndex !== undefined;

  useEffect(() => {
    if (!componentId || !midiId || !engineMidi.available) return;
    const element = document.getElementById(midiId);
    if (!element) return;
    if (claimedMidiIds.has(midiId) && import.meta.env?.DEV) {
      // eslint-disable-next-line no-console
      console.warn(
        `[useStepSelect] duplicate MIDI target id "${midiId}" — two controls share ` +
          `componentId "${componentId}". Pass a distinct id to disambiguate.`,
      );
    }
    claimedMidiIds.add(midiId);
    const binding: ScopedMidiBinding = {
      id: midiId,
      element,
      componentId,
      voiceId, // This tile's voice (select fires within its own boundary)
      componentType: 'select',
      scope,
      selectCount: count,
      onSelectIndex: (next: number) => onSelectIndexRef.current(next),
      ...(steps ? { selectIndex: () => currentIndexRef.current?.() ?? 0 } : {}),
    };
    engineMidi.registerTarget(binding);
    return () => {
      claimedMidiIds.delete(midiId);
      engineMidi.unregisterTarget(midiId);
    };
  }, [engineMidi, midiId, componentId, scope, count, steps]);

  const triggerProps = useMemo(
    () => (midiId ? { id: midiId, 'data-automatable': 'true' } : undefined),
    [midiId],
  );
  return { triggerProps };
}

export interface TriggerGroupItem {
  /** Scoped MIDI identity — match the legacy per-option key so a learned CC inherits/clears it. */
  componentId: string;
  /** The momentary action fired by click AND inbound MIDI (rising edge). */
  onTrigger: () => void;
  scope?: 'DIMENSION' | 'GLOBAL';
}

/**
 * useTriggerGroup — register a DYNAMIC set of momentary-trigger MIDI targets in ONE effect.
 *
 * For option lists whose count comes from the engine (the panel switcher, the dimension tabs),
 * per-option {@link useTrigger} calls would break the rules of hooks. This registers all targets
 * in a single effect (looping inside it) and returns a `domProps(componentId)` helper to spread
 * the stable `id` + `data-automatable` onto each option element (an `ActionButtonGroup` option's
 * `domProps`, or a Radix `TabsTrigger`). Each fires on a MIDI rising edge exactly like
 * `useTrigger`. Re-registers only when the SET of componentIds/scopes changes; the latest
 * `onTrigger` closures are read through a ref so per-render closures don't churn registration.
 */
export function useTriggerGroup(
  items: TriggerGroupItem[],
): (componentId: string) => Record<string, string> {
  const engineMidi = useEngineMidi();
  const voiceId = useEngineVoiceId();
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const signature = items.map((item) => `${item.componentId}:${item.scope ?? ''}`).join('|');

  useEffect(() => {
    if (!engineMidi.available) return;
    const registered: string[] = [];
    itemsRef.current.forEach(({ componentId, scope }) => {
      const midiId = scopeMidiId(`pm-${componentId}`, voiceId);
      const element = document.getElementById(midiId);
      if (!element) return; // not in this layout (e.g. collapsed) — nothing to attach
      claimedMidiIds.add(midiId);
      engineMidi.registerTarget({
        id: midiId,
        element,
        componentId,
        voiceId, // This tile's voice (group triggers fire within its own boundary)
        componentType: 'kick',
        scope,
        onTrigger: () => itemsRef.current.find((item) => item.componentId === componentId)?.onTrigger(),
      });
      registered.push(midiId);
    });
    return () => {
      registered.forEach((midiId) => {
        claimedMidiIds.delete(midiId);
        engineMidi.unregisterTarget(midiId);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineMidi, signature, voiceId]);

  return (componentId: string) => ({ id: scopeMidiId(`pm-${componentId}`, voiceId), 'data-automatable': 'true' });
}

/**
 * useValueTargets — keep a set of RAW-VALUE MIDI targets (componentType 'value') registered onto the
 * elements on screen.
 *
 * For a surface whose controls read each inbound value themselves (the Drum Sequencer's: pads strike
 * at the velocity and let go at 0, knobs sweep, buttons act on a press). Every target is GLOBAL (one
 * call per message) and calls `onValue(componentId, value)`, read through a ref. A surface shows some
 * controls only in some views (a tab, a pad function), so `sync()` matches the targets to the
 * elements present by id — a lookup each, nothing re-registered unless an element came, went or was
 * replaced. It runs after the host renders; call it after the surface itself renders too. Returns
 * `domProps(componentId)` to spread on each control (the stable id + the learn mark) and `sync`.
 */
export function useValueTargets(
  componentIds: readonly string[],
  onValue: (componentId: string, value: number) => void,
  /** Where a control is now (0–1): with it, an endless encoder moves the control from there. */
  positionOf?: (componentId: string) => number | null,
): { domProps: (componentId: string) => Record<string, string>; sync: () => void } {
  const engineMidi = useEngineMidi();
  const voiceId = useEngineVoiceId();
  const onValueRef = useRef(onValue);
  onValueRef.current = onValue;
  const positionOfRef = useRef(positionOf);
  positionOfRef.current = positionOf;
  const idsRef = useRef(componentIds);
  idsRef.current = componentIds;
  const registered = useRef(new Map<string, HTMLElement>());

  const drop = useCallback((midiId: string) => {
    registered.current.delete(midiId);
    claimedMidiIds.delete(midiId);
    engineMidi.unregisterTarget(midiId);
  }, [engineMidi]);

  const sync = useCallback(() => {
    if (!engineMidi.available) return;
    const wanted = new Set<string>();
    for (const componentId of idsRef.current) {
      const midiId = scopeMidiId(`pm-${componentId}`, voiceId);
      wanted.add(midiId);
      const element = document.getElementById(midiId);
      const had = registered.current.get(midiId);
      if (element === had) continue;
      if (had) drop(midiId);
      if (!element) continue;
      registered.current.set(midiId, element);
      claimedMidiIds.add(midiId);
      engineMidi.registerTarget({
        id: midiId,
        element,
        componentId,
        voiceId,
        componentType: 'value',
        scope: 'GLOBAL',
        onValue: (value) => onValueRef.current(componentId, value),
        // Only a surface that says where its controls are lets an encoder step them.
        ...(positionOfRef.current ? { valuePosition: () => positionOfRef.current?.(componentId) ?? null } : {}),
      });
    }
    for (const midiId of [...registered.current.keys()]) if (!wanted.has(midiId)) drop(midiId);
  }, [engineMidi, voiceId, drop]);

  useEffect(() => { sync(); });
  // Everything goes when the surface does.
  useEffect(() => () => { [...registered.current.keys()].forEach(drop); }, [drop]);

  const domProps = useCallback((componentId: string) => valueTargetProps(componentId, voiceId), [voiceId]);
  return { domProps, sync };
}
