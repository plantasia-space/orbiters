/**
 * @file src/ui/react/studio/dimensions/routingLatency.ts
 * @description How late the voice is heard, as the Dimensions tab's All view reads it: the slowest way
 * through the bodies, and what each body adds on it. A body's stages run in series (their delays add)
 * and a stage's dimensions in parallel (the slowest one counts). The World feeds the Star directly and
 * the Moon through its sends; the Moon returns to the Star.
 *
 * Pure: the rack as saved in, ms out: values an axis or toggle drives, and a bypass, are the voice's
 * while it plays (each module's title hint reads those). The device's own output latency is the
 * caller's to add.
 */
import { slotLatencyMs } from '../../../../audio/modules/latency';
import type { PanelContext } from '../../../../audio/modules/schema';
import { DIMENSIONS, bodyOf, rackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import type { SystemState } from './routingState';

/** What each body adds on the slowest way to the output, in ms. */
export interface RoutingLatency {
  world: number;
  moon: number;
  star: number;
}

type Stages = readonly (readonly DimensionId[])[];

const stagesOf = (rack: Rack | null | undefined, body: BodyKey) => (bodyOf(rack, body)?.routing.stages ?? []) as Stages;

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/**
 * `state`: the rack as `routingStateOf` reads it: only the dimensions heard, the `live` sends and the
 * bodies the Main mix lets through count, so what nobody hears never makes the voice late.
 * `contextOf`: what a dimension's modules read besides their values (the LFO bank a Vibrato swings by).
 */
export function routingLatencyOf(
  rack: Rack | null | undefined,
  state: SystemState,
  contextOf: (body: BodyKey, id: DimensionId) => PanelContext = () => ({}),
): RoutingLatency {
  const chains = new Map<string, number>();
  const chainMs = (body: BodyKey, id: DimensionId) => {
    const key = `${body}:${id}`;
    let ms = chains.get(key);
    if (ms === undefined) {
      const context = contextOf(body, id);
      ms = rackOf(rack, body, id).reduce((total, slot) => total + slotLatencyMs(slot, body, slot.params, context), 0);
      chains.set(key, ms);
    }
    return ms;
  };
  // Each stage's delay: its slowest dimension heard (a muted one, or one a Solo silences, is not).
  const stageMs = (body: BodyKey, stages: Stages) =>
    stages.map((stage) => Math.max(0, ...stage.filter((id) => body === 'star' || state[body][id].state !== 'muted').map((id) => chainMs(body, id))));
  const stageIndex = (stages: Stages, id: DimensionId) => stages.findIndex((stage) => stage.includes(id));

  const worldStages = stagesOf(rack, 'world');
  const moonStages = stagesOf(rack, 'moon');
  const worldEach = stageMs('world', worldStages);
  const moonEach = stageMs('moon', moonStages);
  const direct = state.mix.world === 'muted' ? null : { world: sum(worldEach), moon: 0 };

  // The Moon's way: out of a World dimension (the stages before it, then its own chain), into a Moon
  // dimension (its own chain, then the Moon's stages after it).
  let moonWay: RoutingLatency | null = null;
  for (const send of state.mix.moon === 'muted' ? [] : state.sends) {
    if (!send.live) continue;
    const from = stageIndex(worldStages, send.from);
    const to = stageIndex(moonStages, send.to);
    if (from < 0 || to < 0) continue;
    const out = sum(worldEach.slice(0, from)) + chainMs('world', send.from);
    const back = chainMs('moon', send.to) + sum(moonEach.slice(to + 1));
    if (!moonWay || out + back > moonWay.world + moonWay.moon) moonWay = { world: out, moon: back, star: 0 };
  }
  const slowest = [direct, moonWay].reduce<{ world: number; moon: number }>(
    (best, way) => (way && way.world + way.moon > best.world + best.moon ? way : best),
    { world: 0, moon: 0 },
  );
  if (!direct && !moonWay) return { world: 0, moon: 0, star: 0 };
  return { world: slowest.world, moon: slowest.moon, star: sum(stageMs('star', stagesOf(rack, 'star'))) };
}

/** A dimension's place among the three, 1 … 3, as the LFO bank reads it. */
export const placeOf = (id: DimensionId) => DIMENSIONS.indexOf(id) + 1;
