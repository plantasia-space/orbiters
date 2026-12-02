/**
 * @file src/audio/modules/dimensionFollower.ts
 * @description The one mechanism behind the drivers that make a voice's controls move its rack:
 * the axes driving the parameters mapped to them, and the toggles flipping the switches mapped to
 * them. Per dimension, it keeps what that dimension wants, compiles it against the chain running
 * there, listens to the parameter manager for exactly the controls that drive something, and hands
 * every value they take — from any source: a hand, MIDI, an LFO, a sensor, a room peer — to the
 * driver's own rule. What a value DOES is the driver's; everything else is here, once.
 */

export interface FollowerController {
  onParameterChanged(name: string, value: number, dimensionId?: string | null): void;
}

export interface FollowerHost {
  subscribe(controller: FollowerController, name: string, priority: number, dimensionId: string): void;
  unsubscribe(controller: FollowerController, name: string): void;
  /** A control's value in the dimension, or null when it has none. */
  get(name: string, dimensionId: string): number | null;
}

/** What a driver decides; `W` is what a dimension wants, `E` one compiled entry. */
export interface FollowerRules<W, E> {
  /** What a dimension wants when nothing has been set. */
  readonly empty: W;
  /** Two wants with the same content are the same want: a rack cloned by undo changes nothing. */
  same(a: W, b: W): boolean;
  /**
   * Resolve what the dimension wants against its chain, per control name. `previous` is the last
   * compile (to carry state over); `fresh` says the chain was rebuilt from its panel values.
   */
  compile(dimensionId: string, wanted: W, previous: ReadonlyMap<string, E[]> | undefined, fresh: boolean): Map<string, E[]>;
  /** A control took a value in the dimension (null: it has none). */
  apply(dimensionId: string, name: string, entries: E[], value: number | null): void;
}

interface Dimension<E> {
  compiled: Map<string, E[]>;
  controller: FollowerController;
  subscribed: string[];
}

/** A reader, not a claimant: a driver only listens to its controls. */
const SUBSCRIBE_PRIORITY = 100;

export function createDimensionFollower<W, E>(host: FollowerHost, rules: FollowerRules<W, E>) {
  const wanted = new Map<string, W>();
  const dimensions = new Map<string, Dimension<E>>();

  /** (Re)compile a dimension, listen to the controls that drive something, and apply where they are now. */
  const build = (dimensionId: string, fresh: boolean) => {
    const previous = dimensions.get(dimensionId);
    const compiled = rules.compile(dimensionId, wanted.get(dimensionId) ?? rules.empty, previous?.compiled, fresh);
    for (const [name, entries] of compiled) if (!entries.length) compiled.delete(name);
    const names = [...compiled.keys()];
    const controller: FollowerController = previous?.controller ?? {
      onParameterChanged: (name, value, changed) => {
        const entries = dimensions.get(dimensionId)?.compiled.get(name);
        if (!entries) return;
        if (changed === dimensionId) rules.apply(dimensionId, name, entries, value);
        // A write that names no dimension (a flat write, a replay) says nothing about this one's
        // value: read it rather than take one value for every dimension.
        else if (changed == null) rules.apply(dimensionId, name, entries, host.get(name, dimensionId));
      },
    };
    for (const name of previous?.subscribed ?? []) if (!names.includes(name)) host.unsubscribe(controller, name);
    if (!names.length) {
      dimensions.delete(dimensionId);
      return;
    }
    dimensions.set(dimensionId, { compiled, controller, subscribed: names });
    for (const name of names) if (!previous?.subscribed.includes(name)) host.subscribe(controller, name, SUBSCRIBE_PRIORITY, dimensionId);
    for (const name of names) rules.apply(dimensionId, name, compiled.get(name)!, host.get(name, dimensionId));
  };

  return {
    /** What the dimension wants; the same content again changes nothing. */
    set(dimensionId: string, next: W) {
      if (rules.same(wanted.get(dimensionId) ?? rules.empty, next)) return;
      wanted.set(dimensionId, next);
      build(dimensionId, false);
    },
    /** The dimension's chain changed: a slot may have gone, come back, or been rebuilt from scratch. */
    chainChanged(dimensionId: string) {
      if (wanted.has(dimensionId)) build(dimensionId, true);
    },
    /**
     * What the dimension's mappings name may have come or gone without its chain being rebuilt (a
     * Scene switched on): compile again, keeping everything held.
     */
    retarget(dimensionId: string) {
      if (wanted.has(dimensionId)) build(dimensionId, false);
    },
    /** The first compiled entry in the dimension that matches — without copying any (a UI read path). */
    find(dimensionId: string, match: (entry: E) => boolean): E | undefined {
      for (const entries of dimensions.get(dimensionId)?.compiled.values() ?? []) {
        const found = entries.find(match);
        if (found) return found;
      }
      return undefined;
    },
    /** Stop listening everywhere; `leave` sees every compiled entry on the way out. */
    dispose(leave?: (dimensionId: string, entry: E) => void) {
      for (const [dimensionId, dimension] of dimensions) {
        for (const name of dimension.subscribed) host.unsubscribe(dimension.controller, name);
        if (leave) for (const entries of dimension.compiled.values()) for (const entry of entries) leave(dimensionId, entry);
      }
      dimensions.clear();
      wanted.clear();
    },
  };
}
