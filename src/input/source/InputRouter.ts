/**
 * @file src/input/source/InputRouter.ts
 * @description The one canonical entry point onto ParameterManager.
 *
 * Wraps a ParameterManager and hands out {@link InputSource} handles. Every input source
 * pushes through `source.set(param, value, { kind, priority, dim })`, and this is the single
 * place that funnels the three write shapes into ParameterManager's matching methods:
 *
 *   kind 'raw'        → setDimensionValue(param, dim, value, …)  (dim given)
 *                     → setRawValue(param, value, …)             (dim omitted → active dim)
 *   kind 'normalized' → setNormalizedValue(param, value, …)
 *   kind 'delta'      → addDeltaNormalized(param, value, …, dim)
 *   kind 'rawDelta'   → addDeltaValue(param, value, …, dim)
 *
 * Priorities are NOT invented here — callers pass the value resolved from the single
 * source-of-truth table (`PRIORITY_MAP` / `getPriority` in src/config/Constants.ts), or fall
 * back to the source's bound default. The source identity is bound once so ParameterManager's
 * "same controller may keep writing" arbitration works.
 */

import type { InputRouter, InputSource, SetOptions, SourceOptions } from './InputSource';

/**
 * Source ids minted with `{ stream: 'generator' }` — the ids whose writes are a machine stream of
 * absolute samples, not a hand (see {@link SourceOptions}). Module-level on purpose: a source's
 * identity string is stable across router instances (routers are cheap wrappers, rebuilt per
 * voice), while its NATURE never changes — so the declaration outlives any one router.
 */
const GENERATOR_SOURCE_IDS = new Set<string>();

/**
 * True only for a source that DECLARED itself a generator at its mint — a stream whose next
 * absolute sample supersedes any rollback. Everything else — hands (object source controllers
 * never reach here), delta writers like the camera, and undeclared string tags such as a knob's
 * commit write-back — answers false and gets ordinary hand-edit treatment.
 */
export function isGeneratorSource(id: unknown): boolean {
  return typeof id === 'string' && GENERATOR_SOURCE_IDS.has(id);
}

/** Source ids minted with `{ stream: 'clock' }`: generators every peer of a room computes itself. */
const CLOCK_SOURCE_IDS = new Set<string>();

/**
 * True only for a source that declared itself a `clock` stream at its mint: every peer of a room
 * writes the same values from the shared settings and the room's clock, so a room neither sends
 * them nor asks for a grant to write them.
 */
export function isClockSource(id: unknown): boolean {
  return typeof id === 'string' && CLOCK_SOURCE_IDS.has(id);
}

/**
 * Declare a source id a generator WITHOUT minting a router for it.
 *
 * A source's nature is a property of the id, not of any router that happens to have been built —
 * but registration used to happen only as a side effect of `source(..., {stream:'generator'})`, so
 * an id whose writes went out through some other surface answered `isGeneratorSource` false and was
 * treated as a hand. The sensor path does exactly that when a paired phone drives orbiters the
 * screen is not focused on: it writes each target voice's own engine surface, never this router.
 * Declaring the id at module load makes the nature true from the first sample, whichever surface
 * carries it.
 */
export function declareGeneratorSource(id: string): void {
  if (typeof id === 'string' && id) GENERATOR_SOURCE_IDS.add(id);
}

/** The slice of ParameterManager this router dispatches to. */
export interface RoutableParameterManager {
  setDimensionValue(
    param: string, dimensionId: string, value: number,
    sourceController?: unknown, priority?: number,
  ): void;
  setRawValue(
    param: string, value: number, sourceController?: unknown, priority?: number,
  ): void;
  setNormalizedValue(
    param: string, value: number, sourceController?: unknown, priority?: number,
  ): void;
  addDeltaNormalized(
    param: string, deltaNormalized: number, sourceController?: unknown,
    priority?: number, dimensionId?: string | null,
  ): void;
  addDeltaValue(
    param: string, deltaRaw: number, sourceController?: unknown,
    priority?: number, dimensionId?: string | null,
  ): void;
}

class RoutedInputSource implements InputSource {
  readonly id: string;
  private readonly pm: RoutableParameterManager;
  private readonly defaultPriority: number;

  constructor(pm: RoutableParameterManager, id: string, defaultPriority: number) {
    this.pm = pm;
    this.id = id;
    this.defaultPriority = defaultPriority;
  }

  set(param: string, value: number, options: SetOptions = {}): void {
    const priority = options.priority ?? this.defaultPriority;
    const kind = options.kind ?? 'raw';
    const dim = options.dim ?? null;

    switch (kind) {
      case 'normalized':
        this.pm.setNormalizedValue(param, value, this.id, priority);
        return;
      case 'delta':
        this.pm.addDeltaNormalized(param, value, this.id, priority, dim);
        return;
      case 'rawDelta':
        this.pm.addDeltaValue(param, value, this.id, priority, dim);
        return;
      case 'raw':
      default:
        if (dim != null) {
          this.pm.setDimensionValue(param, dim, value, this.id, priority);
        } else {
          // No explicit dimension → ParameterManager writes the parameter's active dimension.
          this.pm.setRawValue(param, value, this.id, priority);
        }
    }
  }
}

/** Create the canonical input router for a ParameterManager. */
export function createInputRouter(parameterManager: RoutableParameterManager): InputRouter {
  return {
    source(id: string, defaultPriority: number, opts?: SourceOptions): InputSource {
      if (opts?.stream === 'generator' || opts?.stream === 'clock') GENERATOR_SOURCE_IDS.add(id);
      if (opts?.stream === 'clock') CLOCK_SOURCE_IDS.add(id);
      return new RoutedInputSource(parameterManager, id, defaultPriority);
    },
  };
}
