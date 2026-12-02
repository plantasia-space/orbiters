/**
 * @file src/audio/modules/mappingTargets.ts
 * @description What a mapping's target is called and how it reads, one reader per kind (rack/targets.ts
 * names the kinds): a sound slot's module, a visual slot's, the Star's Main mix, a World or Moon axis. The drawer's mapping list, the axis names and the monitor ask here for its name, its
 * caption, its range and how a value reads; none of them looks at a ref. The voice drives the targets no
 * slot holds (the axis driver's fixed targets, `createEngineContext`).
 */
import { MODULE_BYPASS, STAR_MIXER, type TransportSwitch } from '../../rack/constants';
import { decodeTarget, type TargetKind, type TargetRef } from '../../rack/targets';
import { SCENE_CATALOG } from '../../visual/scene/catalog';
import { BODY_AXIS_PARAM, rackToDegrees } from './axisMapping';
import { MODULE_CATALOG } from './catalog';
import { paramFormat } from './panel';
import { findParam, mappingDefaults, type ModuleManifest, type NumberParam, type ParamValue, type ParamValues } from './schema';
import { STAR_MIXER_DEFINITION, mixerPanelValues, mixerParam } from './starMixer';

/** A slot, as naming cares: its id and the module it holds. */
export interface NamedSlot {
  slotId: string;
  moduleId: string;
}

/** A target no slot holds, as a reader shows it. */
export interface FixedTarget {
  /** What it is, as a module's name reads: "Main mix", "World I". */
  type: string;
  /** Its range and caption ("Moon", "X"). */
  param: NumberParam;
  /** A value as read ("50 %", "90°"). */
  format(value: number): string;
  /** Where a new mapping of it starts. `optionOf`: the values a suggestion may depend on. */
  start(optionOf?: (key: string) => ParamValue | undefined): ReturnType<typeof mappingDefaults>;
}

const BODY_NAMES: Readonly<Record<string, string>> = { world: 'World', moon: 'Moon' };

/** The module in `slotId`, if the chain holds it. */
const moduleOf = (chain: readonly NamedSlot[], slotId: string) => {
  // The Star's mixer is named like a module, though no slot holds it.
  if (slotId === STAR_MIXER) return STAR_MIXER_DEFINITION;
  const slot = chain.find((s) => s.slotId === slotId);
  return slot ? MODULE_CATALOG.get(slot.moduleId) : undefined;
};

/** The visual module in `slotId`, if the chain (the dimension's slots, sound and visual) holds it. */
const visualModuleOf = (chain: readonly NamedSlot[], slotId: string) => {
  const slot = chain.find((s) => s.slotId === slotId);
  return slot ? SCENE_CATALOG.get(slot.moduleId) : null;
};

type RefOf<K extends TargetKind> = Extract<TargetRef, { kind: K }>;

/** What one kind of target is called and how it reads. */
interface TargetReader<R extends TargetRef> {
  /** The target as a module's name reads ("Multimode Filter", "Lo-fi"). */
  name(chain: readonly NamedSlot[], ref: R): string;
  /** A parameter's caption ("Cutoff"). */
  caption(chain: readonly NamedSlot[], ref: R, key: string): string;
  /** The target as a range with a reading, for the kinds no slot holds. `mixer`: the mixer's values as they run. */
  fixed?(ref: R, parameter: string, mixer?: ParamValues | null): FixedTarget | undefined;
}

const slotCaption = (manifest: ModuleManifest | undefined, key: string) => findParam(manifest, key)?.caption ?? key;

const bodyAxisName = ({ body, dimensionId }: RefOf<'bodyAxis'>) => `${BODY_NAMES[body]} ${dimensionId}`;

/** The deck's switches as a toggle reads them. */
const TRANSPORT_CAPTIONS: Readonly<Record<TransportSwitch, string>> = { play: 'Play', stop: 'Stop', loop: 'Loop', rec: 'REC' };

const READERS: { readonly [K in TargetKind]: TargetReader<RefOf<K>> } = {
  slot: {
    name: (chain, { slotId }) => moduleOf(chain, slotId)?.manifest.type ?? slotId,
    caption: (chain, { slotId }, key) => slotCaption(moduleOf(chain, slotId)?.manifest, key),
  },
  visual: {
    name: (chain, { slotId }) => visualModuleOf(chain, slotId)?.manifest.type ?? slotId,
    caption: (chain, { slotId }, key) => slotCaption(visualModuleOf(chain, slotId)?.manifest as unknown as ModuleManifest | undefined, key),
  },
  mixer: {
    name: () => STAR_MIXER_DEFINITION.manifest.type,
    caption: (_chain, _ref, key) => slotCaption(STAR_MIXER_DEFINITION.manifest, key),
    fixed: (_ref, parameter, mixer) => {
      const param = mixerParam(parameter);
      if (!param) return undefined;
      const format = paramFormat(STAR_MIXER_DEFINITION, param, mixerPanelValues(mixer));
      return { type: STAR_MIXER_DEFINITION.manifest.type, param, format, start: (optionOf) => mappingDefaults(param, optionOf) };
    },
  },
  // The voice's transport: switches only, so nothing to read as a range.
  transport: {
    name: () => 'Transport',
    caption: (_chain, _ref, key) => TRANSPORT_CAPTIONS[key as TransportSwitch] ?? key,
  },
  bodyAxis: {
    // A World or Moon axis a Star axis drives: "World I".
    name: (_chain, ref) => bodyAxisName(ref),
    caption: (_chain, _ref, key) => key.toUpperCase(),
    fixed: (ref, parameter) => {
      if (!['x', 'y', 'z'].includes(parameter)) return undefined;
      const param = { ...BODY_AXIS_PARAM, caption: parameter.toUpperCase() };
      return { type: bodyAxisName(ref), param, format: (value) => `${Math.round(rackToDegrees(value))}°`, start: () => mappingDefaults(param) };
    },
  },
};

/** The reader of the kind a ref decodes to; the table is keyed by kind, so the cast is the dispatch. */
const readerOf = (ref: TargetRef) => READERS[ref.kind] as TargetReader<TargetRef>;

/** A module's name as a mapping reads it ("Multimode Filter", "Lo-fi"). `chain`: the dimension's slots, sound and visual. */
export function moduleNameOf(chain: readonly NamedSlot[], module: string): string {
  const ref = decodeTarget(module);
  return readerOf(ref).name(chain, ref);
}

/** A parameter's caption ("Cutoff"), or a switch's ("LFO", "Bypass"). */
export function captionOf(chain: readonly NamedSlot[], module: string, key: string): string {
  if (key === MODULE_BYPASS) return 'Bypass';
  const ref = decodeTarget(module);
  return readerOf(ref).caption(chain, ref, key);
}

/**
 * The target `module.parameter` as a range with a reading, or undefined when it names none: the targets
 * no slot holds (the Main mix, a body axis). `mixer`: the mixer's values as they run, for a
 * reading that depends on another one.
 */
export function fixedTargetOf(module: string, parameter: string, mixer?: ParamValues | null): FixedTarget | undefined {
  const ref = decodeTarget(module);
  return readerOf(ref).fixed?.(ref, parameter, mixer);
}
