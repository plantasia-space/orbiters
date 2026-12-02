/**
 * How a voice's dimensions are wired to each other: stages run in series, the dimensions in a
 * stage run in parallel (the same input, their outputs summed into the next stage). The fixed
 * ladder is the case of one dimension per stage.
 *
 * The routing speaks the engine's dimension ids; the Studio maps the rack's I / II / III onto them.
 */

/** Stages of engine dimension ids, in series. */
export type DimensionRouting = readonly (readonly string[])[];

/**
 * The stages as the engine can run them: only the dimensions it has, each once (the first place it
 * appears), with stages left empty dropped. A dimension the routing leaves out is out of the path.
 */
export function routableStages(routing: DimensionRouting, has: (dimensionId: string) => boolean): string[][] {
  const seen = new Set<string>();
  return routing
    .map((stage) => stage.filter((id) => {
      if (!has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }))
    .filter((stage) => stage.length > 0);
}

/**
 * The input level trim of each dimension in a stage of `count` running in parallel, in dB: 1/n, so
 * the sum stays at the level of one (−6 dB each for two, −9.5 dB each for three, 0 alone). It is
 * part of the dimension's input level, where the routing diagram shows it.
 */
export const parallelTrimDb = (count: number): number => (count > 1 ? 20 * Math.log10(1 / count) : 0);

/** The ladder in `order`: one dimension per stage. */
export const seriesRouting = (order: readonly string[]): string[][] => order.map((id) => [id]);

export function sameRouting(a: DimensionRouting | null, b: DimensionRouting | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((stage, i) => stage.length === b[i].length && stage.every((id, j) => id === b[i][j]));
}
