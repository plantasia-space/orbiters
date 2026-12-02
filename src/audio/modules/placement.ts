/**
 * Where a module chain sits (MODULE_DESIGN_STANDARD.md §3): its body, its dimension, its stage in the
 * body's routing and how many dimensions share that stage. Derived from
 * the engine's dimension id and the routing it wires, never stored.
 */
import { routableStages, type DimensionRouting } from '../dimensionRouting';
import { parseBusDimensionId } from '../mainBus';
import { DIMENSION_IDS, WORLD_DIMENSION_KEYS } from '../../rack/constants';
import type { Placement } from './schema';

export type { Placement };

/**
 * The placement of the chain in `dimensionId` (an engine id: `EW::II`, or `moon:I` / `star:III`).
 * `routing` is that body's routing in the same ids (bus routings speak `I`, `II`, `III`) and `has`
 * which of its dimensions the engine runs, as it wires them. A World dimension that isn't one of the
 * standard keys takes its name from `order`. A dimension out of the path reads stage 0, alone.
 */
export function placementOf(
  dimensionId: string,
  { routing, has = () => true, order = WORLD_DIMENSION_KEYS }: {
    routing: DimensionRouting;
    has?: (id: string) => boolean;
    order?: readonly string[];
  },
): Placement {
  const bus = parseBusDimensionId(dimensionId);
  const id = bus ? bus.dimension : dimensionId;
  const stages = routableStages(routing, has);
  const stage = Math.max(0, stages.findIndex((ids) => ids.includes(id)));
  const stageWidth = stages[stage]?.includes(id) ? stages[stage].length : 1;
  const dimension = bus ? bus.dimension : DIMENSION_IDS[order.indexOf(dimensionId)] ?? DIMENSION_IDS[WORLD_DIMENSION_KEYS.indexOf(dimensionId)] ?? 'I';
  const body = bus?.body ?? 'world';
  return { body, dimension, stage, stageWidth };
}

export const samePlacement = (a: Placement | null | undefined, b: Placement | null | undefined): boolean =>
  !!a && !!b && a.body === b.body && a.dimension === b.dimension && a.stage === b.stage && a.stageWidth === b.stageWidth;
