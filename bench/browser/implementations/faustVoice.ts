/**
 * @file bench/browser/implementations/faustVoice.ts
 * @description The play runtime's shape: a dimension stage's modules composed into ONE program
 *              (`voiceProgram.ts`) and compiled by the app's own `compileVoiceArtifact` (run in Node
 *              by `bench/run.ts`), so a stage is one AudioWorklet, not one per module.
 *
 *              Same modules, same working points, same automation as `faust.ts`: only the
 *              packaging differs, so the two rows show what composing buys.
 */
import type { FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import {
  createFaustNode, disposeFaustNode, getFaustParam, registerFaustModules, type FaustContext,
} from '../../../src/audio/modules/engines/faust/faustHost';
import { controlValue } from '../../../src/audio/modules/engines/faust/moduleInserts';
import { slotGroupId } from 'entangled-worlds-orbiters-shared/faust';
import { watchProcessorErrors } from '../watchProcessorErrors';
import { FAUST_SPECS, faustImplementation, type Spec } from './faust';

const COST_CLASS = 'compiled FAUST, the stage composed into one AudioWorklet';

/**
 * The composed stages, compiled by `bench/run.ts` in Node (libfaust will not load in the headless
 * page) through the app's compileVoiceArtifact. Fetched once per run.
 */
let artifacts: Promise<FaustArtifact[]> | null = null;
const loadArtifacts = () => {
  artifacts ??= fetch('faust-voices.json').then((response) => response.json() as Promise<FaustArtifact[]>);
  return artifacts;
};

const stageName = (specs: readonly Spec[]) => `bench_${specs.map((spec) => spec.module.dsp.dspName).join('_')}`;

let ready: FaustArtifact[] | null = null;

export const faustVoiceImplementation = {
  id: 'faust-voice',
  label: 'FAUST voice (play mode)',
  note: 'The same compiled modules, each dimension stage composed into one program and one AudioWorklet.',
  unavailable: null,
  async prepare(context: FaustContext) {
    ready = await loadArtifacts();
    await registerFaustModules(context, ready);
  },
  /** The harness's per-axis view of this implementation: which subjects it fills. */
  effects: Object.fromEntries(
    Object.entries(faustImplementation.effects).map(([subject, effect]) => [subject, { ...effect, costClass: COST_CLASS }]),
  ),
  /**
   * One node for the whole stage. Returns the node and, per slot, what the harness automates and
   * records — addressed through the slot's group, as the composed program names it.
   */
  buildStage({ context, subjects }: { context: FaustContext; subjects: readonly string[] }) {
    const specs = subjects.map((subject) => FAUST_SPECS[subject]);
    const name = stageName(specs);
    const artifact = ready?.find((candidate) => candidate.dspName === name);
    if (!artifact) throw new Error(`[faust-voice] no compiled program ${name} (add it to COMPOSED_STAGES in bench/run.ts)`);

    const node = createFaustNode(context, artifact);
    watchProcessorErrors(node);
    // A control that does not resolve would leave the unit at its defaults and unautomated: a fast
    // number for the wrong reason. Refuse it instead.
    const paramOf = (index: number, spec: Spec, key: string) => {
      // By the slot's group, not the full composed address: with one slot, Faust makes that group
      // the root (`/s0/…`, no voice name).
      const tail = `/${slotGroupId(index)}/${spec.module.manifest.dsp.controls[key]}`;
      const address = artifact.paramAddresses.find((candidate) => candidate.endsWith(tail));
      const param = address ? getFaustParam(node, address) : null;
      if (!param) throw new Error(`[faust-voice] ${tail} not in ${artifact.paramAddresses.join(', ')}`);
      return param;
    };
    specs.forEach((spec, index) => {
      for (const [key, value] of Object.entries(spec.values)) {
        // As `writeModuleParam` writes it (an enum as its option index), so the rows differ only in packaging.
        paramOf(index, spec, key).setValueAtTime(Number(controlValue(spec.module.manifest, key, value)), 0);
      }
    });

    const slots = specs.map((spec, index) => ({
      subject: spec.subject,
      instance: {
        node,
        automationTarget: () => paramOf(index, spec, spec.automate),
        workingPoint: { values: spec.values },
        // The node is shared: the first slot frees it.
        dispose: index === 0 ? () => disposeFaustNode(node) : () => {},
      },
    }));
    return { node, slots };
  },
  kernels: {},
};

export default faustVoiceImplementation;
