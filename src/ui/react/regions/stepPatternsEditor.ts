/**
 * @file src/ui/react/regions/stepPatternsEditor.ts
 * @description A step sequencer's patterns and its Euclid, as its surface edits them: the view (which
 * pattern plays, which waits, what each pad draws) and the gestures (tap a pad, Store, name, Copy,
 * Paste, Clear, Undo, Euclid written into a row, and Mutate).
 *
 * A tap only names the pattern and its beat; the switch is made when the beat is heard
 * (`PatternLaunches`). Everything else writes the set, and the values that go with it, in one step.
 */
import * as React from 'react';
import { mutateOnsets } from 'plantasia.space-design/react/module-components';

import { useEngineVoiceId } from '../engine/EngineContext';
import type { ParamValues, SlotPattern } from '../../../rack/types';
import {
  STEP_COUNT, isStepPatterns, patternAt, patternKey, patternValues, patternsOf, playingPattern, renamePattern, replacePattern, storePattern,
  type StepPattern, type StepPatterns,
} from '../../../rack/stepPatterns';
import { applyEuclid, euclidOf, laneLength, type EuclidTarget } from '../../../audio/modules/midi-effects/stepSequencer/v1/steps';
import type { LaunchClock } from '../../../audio/modules/midi-effects/stepSequencer/v1/launch';
import { patternsView, pickPattern, type PatternsView } from '../../../audio/modules/midi-effects/stepSequencer/v1/patternsView';
import { useSlotPatternsWrite } from './PatternLaunches';
import { registerStepsPick, setStepsUi, stepsUiKey, stepsUiOf, useStepsUi, type StepsUi, type StepsView } from './stepsUi';
import { surfaceShift, surfaceStore } from './surfaceShift';

type Values = Record<string, number | string>;

/** How long Store waits for a pad ("Store, then a pad"). */
const STORE_ARMED_MS = 4000;

const mod = (a: number, n: number) => ((a % n) + n) % n;

export interface StepPatternsEditor {
  ui: StepsUi;
  view: PatternsView;
  /** The pad Copy, Paste, Clear and its name act on: the one picked last, else the one that plays. */
  selected: number;
  /** Store is waiting for a pad. */
  storing: boolean;
  setView(view: StepsView): void;
  /** A pad (or a cell of the strip) tapped. */
  /** `clock`: the transport as whoever heard the tap reads it (the module's screen); else this editor's own. */
  pick(n: number, clock?: LaunchClock | null): void;
  store(): void;
  rename(n: number, name: string): void;
  copy(): void;
  paste(): void;
  clear(): void;
  undo(): void;
  /** Euclid's rhythm written into a row (which steps play, or a lane), over that row's loop. */
  applyEuclid(target: EuclidTarget): void;
  /** The On row over the loop, nudged by `euclidMutate`. */
  mutate(): void;
}

/**
 * The editor of the generator's patterns. `values` are the slot's, defaults filled; `clock` is the
 * voice's transport as the surface reads it; `write` writes values (the surface's own).
 */
/** The slot an editor edits: the surface's generator, or a module in the Studio's drawer. */
export interface StepPatternsTarget {
  /** The voice dimension running the slot (none while it is off). */
  dimensionId?: string;
  slot: { slotId: string; pattern?: SlotPattern };
}

/** The set, and the values that go with it, into the slot: one step. */
export type PatternsWrite = (dimensionId: string | undefined, slotId: string, patterns: StepPatterns, params: ParamValues) => void;

export function useStepPatternsEditor(
  generator: StepPatternsTarget | null,
  values: Values,
  clock: LaunchClock | null,
  write: (changes: Values, commit: boolean) => void,
  /** The host's own way to write the set (the drawer's, into the rack). Default: the stage's, or the running voice. */
  writePatterns?: PatternsWrite,
): StepPatternsEditor {
  const voice = useEngineVoiceId();
  const staged = useSlotPatternsWrite();
  const writeBoth = React.useCallback<PatternsWrite>((dimensionId, slotId, patterns, params) => {
    if (writePatterns) writePatterns(dimensionId, slotId, patterns, params);
    else if (dimensionId) staged(dimensionId, slotId, patterns, params);
  }, [writePatterns, staged]);
  return useSourceStepPatternsEditor(voice, generator, values, clock, write, writeBoth);
}

/** What the next edit replaces, kept for the slot's one level of Undo (an editor's, or a screen's store with none mounted). */
export function rememberPatterns(key: string, content: StepPatterns | null, values: ParamValues): void {
  setStepsUi(key, { undo: { playing: playingPattern(values), patterns: patternsOf(content, values), params: { ...patternValues(values), euclid: values.euclid ?? 'off' } } });
}

/**
 * As `useStepPatternsEditor`, for a host with no engine around it (the module frame's chain): the
 * voice its view state is kept under, and its own way to write the set.
 */
export function useSourceStepPatternsEditor(
  voice: string | null,
  generator: StepPatternsTarget | null,
  values: Values,
  clock: LaunchClock | null,
  write: (changes: Values, commit: boolean) => void,
  writeBoth: PatternsWrite,
): StepPatternsEditor {
  const key = stepsUiKey(voice, generator?.dimensionId, generator?.slot.slotId ?? '');
  const ui = useStepsUi(key);
  const stored = generator?.slot.pattern;
  const content: StepPatterns | null = isStepPatterns(stored) ? stored : null;
  // The view moves with the beat (the beats left count down), not with every frame the transport is read.
  const beat = clock ? Math.floor(clock.beats) : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `clock` is read anew every frame
  const view = React.useMemo(() => patternsView(content, values, clock), [content, values, clock?.running, beat]);
  const selected = ui.selected ?? view.playing;

  // Store's wait for a pad ends on its own: one render when it does.
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  const storing = ui.storeUntil > performance.now();
  React.useEffect(() => {
    if (!storing) return undefined;
    const timer = setTimeout(tick, Math.max(0, ui.storeUntil - performance.now()) + 20);
    return () => clearTimeout(timer);
  }, [storing, ui.storeUntil]);

  // What a gesture's handlers read when they run, rather than when it was drawn.
  const latest = React.useRef({ content, values, clock, generator, selected });
  latest.current = { content, values, clock, generator, selected };

  const editor = React.useMemo<StepPatternsEditor>(() => {
    const both = (patterns: StepPatterns, params: ParamValues) => {
      const g = latest.current.generator;
      if (g) writeBoth(g.dimensionId, g.slot.slotId, patterns, params);
    };
    /** What the next edit replaces: one level of Undo. */
    const remember = () => {
      const { content: c, values: v } = latest.current;
      rememberPatterns(key, c, v);
    };
    /** The On row over the loop, position by position, and the stored step each is. */
    const loopRow = () => {
      const { values: v } = latest.current;
      const start = Math.round(Number(v.start) || 1) - 1;
      const length = laneLength(v, 'pitch');
      const steps = Array.from({ length }, (_, p) => mod(start + p, STEP_COUNT));
      return { steps, on: steps.map((i) => patternValues(v)[patternKey('on', i)] > 0) };
    };
    return {
      ui, view, selected, storing,
      setView: (next) => setStepsUi(key, { view: next }),
      pick(n, heard) {
        const { content: c, values: v } = latest.current;
        // A tap on the module's screen brings the screen's reading of the transport; else this editor's own.
        const at = heard ?? latest.current.clock;
        // Ctrl + a pad, or Store then a pad: what plays is kept in that pad, and it is not launched.
        const armed = stepsUiOf(key).storeUntil > performance.now();
        if (armed || surfaceStore()) {
          if (!armed) remember();
          both(storePattern(c, v, n).patterns, {});
          setStepsUi(key, { storeUntil: 0, selected: n });
          return;
        }
        setStepsUi(key, { selected: n });
        const changes = pickPattern(c, v, n, at, surfaceShift());
        if (changes) write(changes as Values, true);
      },
      store() {
        const { content: c, values: v } = latest.current;
        remember();
        both(storePattern(c, v).patterns, {});
        setStepsUi(key, { storeUntil: performance.now() + STORE_ARMED_MS });
      },
      rename(n, name) {
        const { content: c, values: v } = latest.current;
        both(renamePattern(c, v, n, name).patterns, {});
      },
      copy() {
        const { content: c, values: v, selected: n } = latest.current;
        const set = patternsOf(c, v);
        const name = patternAt(set, n)?.name;
        // The playing pattern is copied as it sounds, edits and all.
        const clip: StepPattern | null = n === playingPattern(v) ? { ...(name ? { name } : {}), values: patternValues(v) } : patternAt(set, n);
        if (clip) setStepsUi(key, { clip });
      },
      paste() {
        const { content: c, values: v, selected: n } = latest.current;
        const clip = stepsUiOf(key).clip;
        if (!clip) return;
        remember();
        // The pad keeps its own name; one without takes the copied one's.
        const name = patternAt(patternsOf(c, v), n)?.name ?? clip.name;
        const edit = replacePattern(c, v, n, { ...(name ? { name } : {}), values: clip.values });
        both(edit.patterns, edit.params);
      },
      clear() {
        const { content: c, values: v, selected: n } = latest.current;
        remember();
        const edit = replacePattern(c, v, n, null);
        both(edit.patterns, edit.params);
      },
      undo() {
        const kept = stepsUiOf(key).undo;
        if (!kept) return;
        // Another pattern plays since: the values kept are not its own, so only the set comes back.
        both(kept.patterns, kept.playing === playingPattern(latest.current.values) ? kept.params : {});
        setStepsUi(key, { undo: null });
      },
      applyEuclid(target) {
        const { values: v } = latest.current;
        const changes = applyEuclid(v, target) as Values;
        // Nothing would change: nothing to undo.
        if (Object.entries(changes).every(([field, value]) => (field === 'euclid' ? (v.euclid ?? 'off') === value : patternValues(v)[field] === value))) return;
        remember();
        write(changes, true);
      },
      mutate() {
        const { values: v } = latest.current;
        if (euclidOf(v).on) return;
        const { steps, on } = loopRow();
        const next = mutateOnsets(on, (Number(v.euclidMutate) || 0) / 100);
        if (next.every((cell, p) => cell === on[p])) return;
        remember();
        write(Object.fromEntries(steps.map((i, p) => [patternKey('on', i), next[p] ? 1 : 0])), true);
      },
    };
    // The handlers read `latest`, so the list is what the returned values are made of.
  }, [ui, view, selected, storing, key, write, writeBoth]);

  // A tap on the module's screen picks through this editor while it is mounted.
  const pick = React.useRef(editor.pick);
  pick.current = editor.pick;
  const has = !!generator;
  React.useEffect(() => (has ? registerStepsPick(key, (n, clock) => pick.current(n, clock)) : undefined), [key, has]);
  return editor;
}
