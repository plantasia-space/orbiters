/**
 * @file bench/browser/implementations/faust.ts
 * @description The compiled modules the app ships, as the benchmark sees them.
 *
 *              Each is built the way the app builds a unit (`moduleInserts.ts`): one compiled
 *              node from the module's committed artifact, its values written by manifest key
 *              through the same writer. Left out is only the slot's bypass crossfade around
 *              it — four native gains, no DSP.
 */
import bitcrusherModule from '../../../src/audio/modules/audio-effects/bitcrusher/latest';
import filtersModule from '../../../src/audio/modules/audio-effects/filters/latest';
import compressorModule from '../../../src/audio/modules/audio-effects/compressor/latest';
import {
  createFaustNode, disposeFaustNode, getFaustParam, registerFaustModules, type FaustContext,
} from '../../../src/audio/modules/engines/faust/faustHost';
import { writeModuleParam } from '../../../src/audio/modules/engines/faust/moduleInserts';
import { watchProcessorErrors } from '../watchProcessorErrors';
import type { FaustModuleDefinition, ParamValue } from '../../../src/audio/modules/schema';

export interface Spec {
  subject: string;
  label: string;
  module: FaustModuleDefinition;
  /** The working point, by manifest key. */
  values: Record<string, ParamValue>;
  /** The key the sweep drives (a float with a non-zero working value). */
  automate: string;
}

const MODULES = [bitcrusherModule, filtersModule, compressorModule] as unknown as FaustModuleDefinition[];

function faustEffect({ subject, label, module, values, automate }: Spec) {
  return {
    subject,
    label,
    costClass: 'compiled FAUST in an AudioWorklet',
    build({ context }: { context: FaustContext }) {
      const node = createFaustNode(context, module.dsp);
    watchProcessorErrors(node);
      for (const [key, value] of Object.entries(values)) writeModuleParam(node, module, key, value, 0);
      const control = module.manifest.dsp.controls[automate];
      return {
        node,
        automationTarget: () => getFaustParam(node, `/${module.dsp.dspName}/${control}`),
        workingPoint: { values },
        dispose: () => disposeFaustNode(node),
      };
    },
  };
}

/** Each subject's module and working point, shared with the compiled-voice implementation. */
export const FAUST_SPECS: Record<string, Spec> = {
  bitcrusher: {
    subject: 'bitcrusher',
    label: 'Bitcrusher',
    module: MODULES[0],
    // Well into the crushing range, where the unit has real work to do.
    values: { resolution: 8, downsample: 4 },
    automate: 'resolution',
  },
  compressor: {
    subject: 'compressor',
    label: 'Compressor',
    module: MODULES[2],
    values: { threshold: -24, ratio: 4 },
    automate: 'threshold',
  },
  filter: {
    subject: 'filter',
    label: 'Filters',
    module: MODULES[1],
    // Open enough that the broadband signal still reaches whatever comes next.
    values: { position: 0.3, resonance: 0.4 },
    automate: 'position',
  },
};

export const faustImplementation = {
  id: 'faust',
  label: 'FAUST',
  note: 'Compiled DSP: the modules the app ships.',
  unavailable: null,
  /** The compiled modules register on each render context before a graph is built. */
  prepare: (context: FaustContext) => registerFaustModules(context, MODULES.map((module) => module.dsp)),
  effects: {
    bitcrusher: faustEffect(FAUST_SPECS.bitcrusher),
    compressor: faustEffect(FAUST_SPECS.compressor),
    filter: faustEffect(FAUST_SPECS.filter),
  },
  kernels: {},
};

export default faustImplementation;
