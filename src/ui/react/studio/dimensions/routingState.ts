/**
 * @file src/ui/react/studio/dimensions/routingState.ts
 * @description What the Dimensions diagrams draw of the rack, as the voice sounds it: each ring's channel
 * (Level, and the Moon's Pan), Solo and whether it is silenced by a Solo elsewhere, empty or off; every send,
 * with its value, Pre or Post, and whether it is heard right now; the direct ways out a Solo leaves; and the
 * Main mix's levels. The diagrams are given these and draw them, so a ring (or its box of sends) changes
 * only when its own values do.
 *
 * Pure: the rack in, plain data out. The gates are the engine's own (`soloGates`).
 */
import { soloGates, stripValues, type StripValues } from '../../../../audio/dimensionStrip';
import { mixerGains } from '../../../../audio/mainBus';
import { OFF_DB, dbTxt, panTxt } from '../../../../audio/modules/audio-effects/channel/latest';
import { isChannel } from '../../../../rack/constants';
import { DIMENSIONS, bodyOf, mixerOf, rackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';

/** One row of a ring's box of sends. */
export interface SendRowView {
  label: string;
  value: string;
  pre: boolean;
  live: boolean;
}

/** One ring as the diagrams draw it. */
export interface DimensionView {
  /** Its channel under the ring: "−3 dB" in the World, "−3 dB · L20" in the Moon. */
  caption: string;
  solo: boolean;
  /** Silenced by a Solo elsewhere, switched off, or holding nothing. */
  state?: 'muted' | 'off' | 'empty';
  /** An empty ring that lets what reaches it through. */
  passes: boolean;
  /** What it sends (World), or what reaches it (Moon). */
  sends: SendRowView[];
}

/** One send between a World and a Moon dimension. */
export interface SendView {
  from: DimensionId;
  to: DimensionId;
  value: string;
  pre: boolean;
  /** Heard by its Moon dimension right now: not silenced by a Level off on Post, a Solo, or the target being off. */
  live: boolean;
}

export interface SystemState {
  world: Record<DimensionId, DimensionView>;
  moon: Record<DimensionId, DimensionView>;
  sends: SendView[];
  /** The soloed dimensions that reach their body's output directly, past the stages after them. */
  soloDirect: Record<'world' | 'moon', DimensionId[]>;
  /** The soloed dimensions, per body, in order. */
  soloed: Record<'world' | 'moon', DimensionId[]>;
  hasMoon: boolean;
  /** A Moon with nothing in any dimension: it returns nothing. */
  moonSilent: boolean;
  /** The Main mix's World and Moon levels. */
  mix: { world: string; moon: string };
}

const stripOf = (rack: Rack | null | undefined, body: BodyKey, id: DimensionId): StripValues =>
  stripValues(rackOf(rack, body, id).find(isChannel)?.params);

/** Whether a dimension's chain holds nothing but its Channel. */
const isEmpty = (rack: Rack | null | undefined, body: BodyKey, id: DimensionId) => !rackOf(rack, body, id).some((slot) => !isChannel(slot));

/** The soloed dimensions of a body, when the Solo changes what sounds: the gates say, so the rule stays the engine's. */
const soloedOf = (on: ReadonlySet<DimensionId>, strips: Record<DimensionId, StripValues>, gates: ReturnType<typeof soloGates>) =>
  [...gates.values()].some((gate) => gate.out === 0) ? DIMENSIONS.filter((id) => on.has(id) && strips[id].solo) : [];

const record = <T>(make: (id: DimensionId) => T) => Object.fromEntries(DIMENSIONS.map((id) => [id, make(id)])) as Record<DimensionId, T>;

export function routingStateOf(rack: Rack | null | undefined): SystemState {
  const moonBody = bodyOf(rack, 'moon');
  const worldStages = (bodyOf(rack, 'world')?.routing.stages ?? []) as readonly (readonly DimensionId[])[];
  const moonStages = (moonBody?.routing.stages ?? []) as readonly (readonly DimensionId[])[];
  const worldOn = new Set(worldStages.flat());
  const moonOn = new Set(moonStages.flat());
  const world = record((id) => stripOf(rack, 'world', id));
  const moon = record((id) => stripOf(rack, 'moon', id));
  const worldGates = soloGates(worldStages, (id) => world[id as DimensionId].solo);
  const moonGates = soloGates(moonStages, (id) => moon[id as DimensionId].solo);
  const moonSilent = !!moonBody && moonOn.size > 0 && [...moonOn].every((id) => isEmpty(rack, 'moon', id));
  const hasMoon = !!moonBody && moonOn.size > 0;

  const sends: SendView[] = worldStages.flat().flatMap((from) => {
    const strip = world[from];
    const gate = worldGates.get(from);
    // A muted dimension sends nothing, as the engine gates it.
    const heard = !strip.mute && gate?.send === 1 && (strip.pre || strip.level > OFF_DB);
    return DIMENSIONS.flatMap((to) => {
      const db = strip.sends[to];
      if (!(db > OFF_DB)) return [];
      // Heard by the Moon dimension: on, not muted nor silenced by a Solo, its Level up. (A Moon that holds nothing still takes the send; it just returns nothing.)
      const live = hasMoon && heard && moonOn.has(to) && moonGates.get(to)?.out === 1 && !moon[to].mute && moon[to].level > OFF_DB;
      return [{ from, to, value: dbTxt(db), pre: strip.pre, live }];
    });
  });
  const rows = (side: 'from' | 'to', id: DimensionId): SendRowView[] =>
    sends.filter((send) => send[side] === id).map((send) => ({ label: side === 'from' ? `→ ${send.to}` : send.from, value: send.value, pre: send.pre, live: send.live }));

  const view = (body: 'world' | 'moon', id: DimensionId): DimensionView => {
    const strip = body === 'world' ? world[id] : moon[id];
    const routed = (body === 'world' ? worldOn : moonOn).has(id);
    const gate = (body === 'world' ? worldGates : moonGates).get(id);
    const empty = routed && isEmpty(rack, body, id);
    const state = !routed ? 'off' : gate?.out === 0 || strip.mute ? 'muted' : empty ? 'empty' : undefined;
    return {
      caption: body === 'world' ? dbTxt(strip.level) : `${dbTxt(strip.level)} · ${panTxt(strip.pan)}`,
      solo: routed && strip.solo,
      state,
      // Nothing in it, so what reaches it goes straight on (in the Moon, unless the whole Moon holds nothing).
      passes: empty && (body === 'world' || !moonSilent),
      sends: rows(body === 'world' ? 'from' : 'to', id),
    };
  };
  const direct = (gates: ReturnType<typeof soloGates>) => DIMENSIONS.filter((id) => gates.get(id)?.direct === 1);
  const mixer = mixerOf(rack);
  // A Channel Solo solos its body in the mix, as the engine does.
  const gains = mixerGains(mixer, { world: [...worldOn].some((id) => world[id].solo), moon: hasMoon && [...moonOn].some((id) => moon[id].solo) });
  return {
    world: record((id) => view('world', id)),
    moon: record((id) => view('moon', id)),
    sends,
    soloDirect: { world: direct(worldGates), moon: direct(moonGates) },
    soloed: { world: soloedOf(worldOn, world, worldGates), moon: soloedOf(moonOn, moon, moonGates) },
    hasMoon,
    moonSilent,
    // A body its Mute (or a Solo elsewhere) keeps out of the mix reads so, not its level.
    mix: { world: gains.world === 0 && mixer.worldLevel > OFF_DB ? 'muted' : dbTxt(mixer.worldLevel), moon: gains.moon === 0 && mixer.moonLevel > OFF_DB ? 'muted' : dbTxt(mixer.moonLevel) },
  };
}
