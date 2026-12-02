/**
 * @file src/audio/modules/loadPlan.ts
 * @description What a voice loads, from what its switched-on dimensions hold — one rule for every
 * place that runs a rack. A dimension that is off loads nothing.
 *
 * `planVoice` reads the chains a voice runs (the engine calls it on its own), and `loadPlan` reads a
 * stored rack.
 *
 * An Orbiter plays one track, through the track instrument in World dimension I (the only dimension
 * that may hold one); II and III hold notes instruments. The track loads only while that instrument
 * is there: streamed, or decoded whole when its values need it. With no track instrument (notes only,
 * or an empty rack) the voice downloads no track and plays none. Module code loads per module when a
 * chain first runs it (the catalog's artifacts fetch their wasm on demand).
 */
import { MODULE_CATALOG } from './catalog';
import type { RackRecord } from '../../rack';
import type { ParamValues } from '../../rack/types';
import type { PlaybackRequirement } from './instrumentHost';

/** What the plan reads of a module: its kind, what an instrument plays, and a host's requirement. */
export interface PlanModule {
  kind: string;
  plays?: 'notes' | 'track';
  requirement?: (values: ParamValues) => PlaybackRequirement;
}
export type PlanLookup = (moduleId: string) => PlanModule | undefined;

const fromCatalog: PlanLookup = (moduleId) => {
  const definition = MODULE_CATALOG.get(moduleId);
  if (!definition) return undefined;
  return { kind: definition.kind, plays: definition.manifest.plays, requirement: definition.host?.requirement };
};

export interface PlanSlot {
  moduleId: string;
  params?: ParamValues;
}

/** What a voice's track needs: none, a stream, or the whole track decoded. */
export type TrackPlan = 'none' | 'stream' | 'buffered';

export interface VoicePlan {
  /** Per head dimension (in the order given), what its instrument plays; null: none. */
  heads: Record<string, 'track' | 'notes' | null>;
  track: TrackPlan;
}

/** The chain's instrument, as the plan reads it (the first instrument decides). */
function instrumentOf(slots: readonly PlanSlot[], lookup: PlanLookup): { slot: PlanSlot; module: PlanModule } | null {
  for (const slot of slots) {
    const module = lookup(slot.moduleId);
    if (module?.kind === 'instrument') return { slot, module };
  }
  return null;
}

/**
 * The plan for the chains a voice runs, keyed by head dimension. Pass only switched-on dimensions'
 * chains (an off one runs nothing, so it is absent or empty).
 */
export function planVoice(heads: Readonly<Record<string, readonly PlanSlot[] | undefined>>, lookup: PlanLookup = fromCatalog): VoicePlan {
  const plays: VoicePlan['heads'] = {};
  let track: TrackPlan = 'none';
  for (const [dimensionId, slots] of Object.entries(heads)) {
    const instrument = instrumentOf(slots ?? [], lookup);
    plays[dimensionId] = instrument ? (instrument.module.plays === 'notes' ? 'notes' : 'track') : null;
    if (plays[dimensionId] !== 'track') continue;
    // A record from before the one-track rule may hold more than one: the whole track wins.
    if (instrument!.module.requirement?.(instrument!.slot.params ?? {}) === 'buffered') track = 'buffered';
    else if (track === 'none') track = 'stream';
  }
  return { heads: plays, track };
}

/**
 * The plan for a rack: its switched-on World dimensions' heads. No rack plays the track alone, as the
 * Orbiter always has. Play and multi-orbiter read the same plan once they run racks; what differs by
 * mode (editors, visual layers) joins it with its first consumer.
 */
export function loadPlan(rack: RackRecord | null | undefined, { lookup = fromCatalog }: { lookup?: PlanLookup } = {}): VoicePlan {
  if (!rack) return { heads: {}, track: 'stream' };
  const world = (rack.bodies.world?.dimensions ?? []).filter((dimension) => dimension.enabled);
  return planVoice(Object.fromEntries(world.map((dimension) => [dimension.id, dimension.sound?.rack ?? []])), lookup);
}

/**
 * The rack plays no track (notes only, or no track instrument at all): the Studio offers no audio to
 * choose for it, and the engine never loads one (AudioEngineAdapter `_followTrack`).
 */
export function rackPlaysNoTrack(rack: RackRecord | null | undefined, { lookup = fromCatalog }: { lookup?: PlanLookup } = {}): boolean {
  return !!rack && loadPlan(rack, { lookup }).track === 'none';
}

/**
 * What a voice does with its track as it is built, from the session's track and the rack it will run
 * (null: one saved before racks, which plays its track; `'later'`: a rack handed once the voice is
 * built, the Studio's draft):
 * - `none`: there is no track (an Orbiter opened on its own). Play runs the transport alone.
 * - `held`: the track is not loaded with the voice; the first chain that plays it loads it. A rack
 *   that plays no track (notes only) holds it, and so does a rack still to come.
 * - `load`: the track loads with the voice.
 * `playsNoTrack` says the rack already known plays none (before any chain is handed).
 */
export function trackPlan(
  track: unknown,
  rack: RackRecord | null | 'later',
  { lookup = fromCatalog }: { lookup?: PlanLookup } = {},
): { load: 'none' | 'held' | 'load'; playsNoTrack: boolean } {
  const playsNoTrack = rack !== 'later' && rackPlaysNoTrack(rack, { lookup });
  if (!track) return { load: 'none', playsNoTrack };
  return { load: rack === 'later' || playsNoTrack ? 'held' : 'load', playsNoTrack };
}
