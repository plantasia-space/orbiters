/**
 * @file src/ui/react/studio/rack/rackVoice.ts
 * @description What makes a voice play the rack's World: each of its dimensions' sound rack handed
 * to the voice's `modules` surface as the chain it runs. Framework-free. `createRackHandOff` hands a
 * whole rack over (the World, the Moon and the Star, their axes and their wiring): the Studio calls it
 * on every rack change (RackVoiceSync), play once per session the voice loads (the voice's rack, `voiceRack.play`).
 *
 * The rack owns the chain and its committed values; what the voice runs is derived from it. A
 * dimension is handed over only when its own chain changed, and at the cost of what changed: a new
 * structure (which modules, in what order, on or off) is a `setChain` (the voice keeps every unit
 * whose slot it already runs), a changed value is one `setParam`. So an edit elsewhere in the rack
 * rewrites nothing here, and a knob turn costs a write per frame, not a rebuild. What the axes
 * drive is the voice's own; once no axis drives it, it gets the rack's value back.
 */
import { BUS_BODIES, bodyOfDimension, busDimensionId, type BusBody } from '../../../../audio/mainBus';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { listParams, offeredOn } from '../../../../audio/modules/schema';
import type { EngineBus, EngineDims, EngineModules, EngineModuleSlot } from '../../engine/engineTypes';
import { NO_VOICE_AXES } from '../../../../audio/modules/axisNames';
import type { SceneSlot } from '../../../../visual/scene/runtime';
import type { DimensionId } from '../../../../rack/constants';
import { AXES, DIMENSIONS, bodyOf, lfoBankOf, lfoDimensionsOf, mixerOf, voiceAxesOf, type Rack, type RackDimension, type RackSlot } from './stageRack';
import type { LfoBankRecord } from '../../../../input/lfoBank';

type Params = Record<string, number | string>;
type Voice = Pick<EngineModules, 'getChains' | 'setChain' | 'setParam' | 'setClips' | 'setPattern' | 'setAsset' | 'setScenes'>;

/** A slot's values as its unit runs them: the module's defaults, then what the rack changed. */
export function runningParams(slot: RackSlot): Params {
  const definition = MODULE_CATALOG.get(slot.moduleId);
  const defaults = definition ? Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default])) : {};
  return { ...defaults, ...(slot.params as Params) };
}

/** A module's default for one of its assets (a Sampler's first instrument). */
const defaultAsset = (moduleId: string | undefined, key: string) =>
  (moduleId ? MODULE_CATALOG.get(moduleId)?.manifest.assets?.find((asset) => asset.key === key)?.default : undefined);

/** What a dimension's voice runs: its sound rack while it is on, nothing while it is off (or absent). */
const chainToRun = (dimension: RackDimension | null | undefined): readonly RackSlot[] =>
  dimension?.enabled ? dimension.sound.rack : [];

/** The dimension's visual rack as the voice runs it: while the dimension is on. */
const scenesToRun = (dimension: RackDimension | null | undefined): SceneSlot[] => (dimension?.enabled ? dimension.visual.rack : []).map((slot) => ({
  slotId: slot.slotId, on: slot.on, moduleId: slot.moduleId, moduleVersion: slot.moduleVersion, params: { ...slot.params },
  ...(slot.input ? { input: slot.input } : {}), ...(slot.react ? { react: slot.react } : {}), ...(slot.stopped ? { stopped: true } : {}), ...(slot.link ? { link: slot.link } : {}),
}));

const structureOf = (chain: readonly RackSlot[]) => chain.map((slot) => `${slot.slotId}\u0000${slot.moduleId}`).join('\u0001');

const paramId = (slotId: string, key: string) => `${slotId}\u0000${key}`;

/** The parameters the dimension's axes drive (the voice holds those where the axes put them). */
const drivenOf = (dimension: RackDimension | null | undefined) =>
  new Set(dimension ? AXES.flatMap((axis) => dimension.axes[axis]?.mappings.map((m) => paramId(m.module, m.parameter)) ?? []) : []);

/**
 * The rack's routing in the voice's dimensions: rack dimension I / II / III is the voice's first,
 * second and third by index (as their chains are). A rack dimension the voice lacks is dropped.
 */
export function voiceRouting(stages: readonly (readonly DimensionId[])[], voiceDimensions: readonly string[]): string[][] {
  return stages
    .map((stage) => stage.map((id) => voiceDimensions[DIMENSIONS.indexOf(id)]).filter((id): id is string => !!id))
    .filter((stage) => stage.length > 0);
}

export function createRackVoice(voice: Voice) {
  /** Per voice dimension, what it was last handed: its structure, each slot's values and beats, what the axes drove. */
  const handed = new Map<string, {
    structure: string; params: Map<string, Params>; patterns: Map<string, RackSlot['pattern']>; assets: Map<string, RackSlot['assets']>; driven: Set<string>;
    scenes: string;
  }>();

  return {
    /** Make the voice's dimension `dimensionId` run the rack dimension (null: nothing). */
    play(dimensionId: string, dimension: RackDimension | null | undefined) {
      // Its clips play while the dimension is on (the voice ignores the same clip handed again).
      voice.setClips(dimensionId, dimension?.enabled ? dimension.sound.clips ?? null : null);
      const chain = chainToRun(dimension);
      const structure = structureOf(chain);
      const params = new Map(chain.map((slot) => [slot.slotId, runningParams(slot)]));
      const patterns = new Map(chain.map((slot) => [slot.slotId, slot.pattern]));
      const assets = new Map(chain.map((slot) => [slot.slotId, slot.assets]));
      const driven = drivenOf(dimension);
      const before = handed.get(dimensionId);
      // Its visual rack: handed when it changes, or when what the axes drive does (a knob let go gets the rack's value).
      const sceneList = scenesToRun(dimension);
      const scenes = JSON.stringify([sceneList, [...driven].sort()]);
      handed.set(dimensionId, { structure, params, patterns, assets, driven, scenes });
      const handScenes = () => {
        if (before?.scenes !== scenes) voice.setScenes(dimensionId, sceneList);
      };
      if (before?.structure !== structure) {
        // A slot the voice already runs keeps its power (bypass is the voice's, not the rack's). A module
        // its manifest doesn't offer on this body (a stored rack had one there) runs bypassed: kept, never heard.
        const running = new Map((voice.getChains()[dimensionId] ?? []).map((slot) => [slot.slotId, slot]));
        const body = bodyOfDimension(dimensionId);
        const slots: EngineModuleSlot[] = chain.map((slot) => {
          const bypass = !offeredOn(MODULE_CATALOG.get(slot.moduleId)?.manifest, body) ? 1
            : running.get(slot.slotId)?.moduleId === slot.moduleId ? running.get(slot.slotId)?.bypass : undefined;
          return {
            slotId: slot.slotId, moduleId: slot.moduleId, params: params.get(slot.slotId)!,
            ...(bypass !== undefined ? { bypass } : {}), ...(slot.pattern ? { pattern: slot.pattern } : {}),
            ...(slot.assets ? { assets: slot.assets } : {}),
          };
        });
        voice.setChain(dimensionId, slots).catch((error: unknown) => {
          console.warn('[modules] could not run the chain', error);
        });
        handScenes();
        return;
      }
      // A parameter no axis drives any more (a mapping undone or replaced) goes back to the rack's
      // value: the voice still holds where the axis left it.
      // An undo back to no beats of its own is its default beat again.
      for (const [slotId, pattern] of patterns) {
        if (pattern !== before.patterns.get(slotId)) voice.setPattern(dimensionId, slotId, pattern ?? null);
      }
      // An asset changed (a Sampler's instrument): its head loads it. Back to none is the default again.
      for (const [slotId, refs] of assets) {
        const was = before.assets.get(slotId);
        if (refs === was) continue;
        for (const key of new Set([...Object.keys(refs ?? {}), ...Object.keys(was ?? {})])) {
          const ref = refs?.[key] ?? defaultAsset(chain.find((slot) => slot.slotId === slotId)?.moduleId, key);
          if (ref && ref !== was?.[key]) voice.setAsset(dimensionId, slotId, key, ref);
        }
      }
      for (const [slotId, values] of params) {
        const was = before.params.get(slotId);
        for (const key of Object.keys(values)) {
          const released = before.driven.has(paramId(slotId, key)) && !driven.has(paramId(slotId, key));
          if (released || was?.[key] !== values[key]) voice.setParam(dimensionId, slotId, key, values[key]);
        }
      }
      handScenes();
    },
    /** Forget what a dimension was handed: the next `play` hands it over whole. */
    forget(dimensionId: string) {
      handed.delete(dimensionId);
    },
  };
}

export type RackVoice = ReturnType<typeof createRackVoice>;

/** The Moon's and the Star's dimensions as the voice names them (`moon:I` …), with the rack's. */
export const BUS_DIMENSIONS: readonly { body: BusBody; dimension: DimensionId; id: string }[] = BUS_BODIES.flatMap((body) =>
  DIMENSIONS.map((dimension) => ({ body, dimension, id: busDimensionId(body, dimension) })));

/**
 * What the voice's main bus runs of the rack: whether there is a Moon,
 * each body's stages (only the dimensions switched on), and the Main mix as stored (what the
 * Star's axes drive over it is the voice's own, like a chain's driven parameters).
 */
export function busOf(rack: Rack | null | undefined): EngineBus {
  const stagesOf = (body: BusBody) => {
    const target = bodyOf(rack, body);
    if (!target) return [];
    const on = new Set(target.dimensions.filter((d) => d.enabled).map((d) => d.id));
    return target.routing.stages.map((stage) => stage.filter((id) => on.has(id))).filter((stage) => stage.length > 0);
  };
  return {
    moon: !!rack?.bodies.moon,
    routing: { moon: stagesOf('moon'), star: stagesOf('star') },
    mixer: mixerOf(rack),
  };
}

/**
 * Makes a voice play a whole rack: each dimension's chain (`createRackVoice`: only what changed, at
 * the cost of what changed), then what its axes and toggles drive (`modules.setAxes`: the voice's
 * drivers follow the parameter manager), its LFO bank, then how the dimensions are wired. The World, the Moon and
 * the Star go the same way: the voice's first dimension is the rack's World I, and so on; the Moon's
 * and the Star's are `moon:I` … on the same surface.
 */
export function createRackHandOff({ modules, dims, lfo = null }: {
  modules: Voice & Pick<EngineModules, 'setAxes' | 'setBus' | 'setRouting'>;
  dims: Pick<EngineDims, 'setEnabledCount'>;
  /**
   * The voice's LFO bank: the rack's LFOs and its World axes' connections (it writes only what
   * changed), and how many dimensions the Orbiter has (its body with the most), whose LFOs are on offer.
   */
  lfo?: { load(record: LfoBankRecord | null): void; setDimensions(count: number | null, world?: number | null): void } | null;
}) {
  const voice = createRackVoice(modules);
  /** The voice dimensions handed mappings, so the ones that go away are let go. */
  let handed = new Set<string>();
  /** The routing last handed over, so a rack change elsewhere does not hand it again. */
  let routed: string | null = null;
  return {
    /**
     * Hand the rack to the voice's dimensions `ids` (the World's, in order).
     * @param muted the mappings the session muted (the Studio's; none in play)
     */
    hand(rack: Rack | null | undefined, ids: readonly string[], muted: readonly string[] = []) {
      for (const id of handed) {
        if (ids.includes(id)) continue;
        // Switched off (or gone): it runs nothing and nothing drives it.
        voice.play(id, null);
        modules.setAxes(id, NO_VOICE_AXES);
        voice.forget(id);
      }
      handed = new Set(ids);
      ids.forEach((id, i) => {
        const dimension = DIMENSIONS[i];
        voice.play(id, dimension ? bodyOf(rack, 'world')?.dimensions.find((d) => d.id === dimension) : null);
        modules.setAxes(id, dimension ? voiceAxesOf(rack, 'world', dimension, muted) : NO_VOICE_AXES);
      });
      // Only the World's dimensions switched on exist for the engine: the keys, MIDI and the
      // selector skip the rest, and they leave the voice (above, when the list shrinks).
      const worldCount = bodyOf(rack, 'world')?.dimensions.filter((d) => d.enabled).length ?? null;
      dims.setEnabledCount(worldCount);
      // The Moon and the Star: how they are wired, the Moon's tap and the Star's stored mixer, then
      // each dimension's chain and what its axes and toggles drive, as the World's. A dimension that
      // is off runs nothing and its axes drive nothing (not the mixer, not another body's axis).
      modules.setBus(busOf(rack));
      for (const { body, dimension, id } of BUS_DIMENSIONS) {
        const source = bodyOf(rack, body)?.dimensions.find((d) => d.id === dimension);
        voice.play(id, source);
        modules.setAxes(id, source?.enabled ? voiceAxesOf(rack, body, dimension, muted) : NO_VOICE_AXES);
      }
      // The LFO bank: the nine LFOs and each World axis's Offset (an axis reads its own LFO); those of the dimensions of the
      // body with the most are on offer (a Moon's III gives 3cX 3cY 3cZ on a World of one); only the
      // World's switched-on dimensions have axes that move.
      lfo?.load(lfoBankOf(rack));
      lfo?.setDimensions(lfoDimensionsOf(rack), worldCount);
      // How the World's dimensions are wired (the Dimensions tab's stages).
      const stages = bodyOf(rack, 'world')?.routing.stages;
      const routing = stages ? voiceRouting(stages, ids) : null;
      const routingKey = JSON.stringify(routing);
      if (routingKey === routed) return;
      routed = routingKey;
      modules.setRouting(routing);
    },
    /**
     * Let go of what was handed besides the chains: nothing drives the voice any more, its
     * dimensions are wired and offered as before. The chains keep sounding.
     */
    release() {
      for (const id of [...handed, ...BUS_DIMENSIONS.map((d) => d.id)]) modules.setAxes(id, NO_VOICE_AXES);
      handed = new Set();
      modules.setRouting(null);
      dims.setEnabledCount(null);
      lfo?.setDimensions(null);
      routed = null;
    },
  };
}

export type RackHandOff = ReturnType<typeof createRackHandOff>;
