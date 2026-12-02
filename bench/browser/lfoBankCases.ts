/**
 * @file bench/browser/lfoBankCases.ts
 * @description The Orbiter's LFO bank computed in the audio (`ps_synth.lib`), as the bench measures it:
 *              a probe (a stereo gain) moved by 0, 1 or 9 of the bank's LFOs, read as an instrument
 *              reads one (`syn.bank`) or as an effect does (the no-jump `syn.glide` + `syn.glideAt`),
 *              and the effects that read the bank, each alone on a fast LFO. Every LFO of the bank runs
 *              free at `lfoBank.json`'s rate, as the worklet hears the bank from the voice. A probe
 *              row against `probe0` is the cost of its LFOs alone; divided by the reads, one LFO's.
 *              Compiled in Node by `bench/run.ts` (`bench_lfo_<id>`), played on the case's main-bus
 *              hook: the track through the node, after the World's (empty) stages.
 */
import type { FaustArtifact } from '../../src/audio/modules/engines/faust/faustArtifact';
import { createFaustNode, getFaustParam, registerFaustModules, type FaustContext } from '../../src/audio/modules/engines/faust/faustHost';
import { DEFAULT_LFO_VALUES, LFO_IDS, audioValuesOf, type LfoValues } from '../../src/input/lfoBankModel';
import { watchProcessorErrors } from './watchProcessorErrors';
import LFO_BANK from './lfoBank.json';

/** All nine free at the rate, a sine at full Depth. */
const BANK = audioValuesOf(LFO_IDS.map((): LfoValues => ({ ...DEFAULT_LFO_VALUES, rateIn: 'hz', hz: LFO_BANK.hz, shape: 0, depth: 1 })), {});
const TRANSPORT = { epoch: 1, running: true, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 }, secondsOrigin: 0, sharedSeconds: false };

let artifacts: Promise<FaustArtifact[]> | null = null;
const loadArtifacts = () => {
  artifacts ??= fetch('faust-voices.json').then((response) => response.json() as Promise<FaustArtifact[]>);
  return artifacts;
};

interface Setup {
  id: string;
  what: string;
  implementation: { id: string; effects: Record<string, never>; prepare(context: FaustContext): Promise<void> };
  bus(context: FaustContext): { input: AudioNode; output: AudioNode; label: string };
}

function setup(id: string, what: string, values: Record<string, number> = {}): Setup {
  const name = `bench_lfo_${id}`;
  let artifact: FaustArtifact | null = null;
  return {
    id,
    what,
    implementation: {
      id: 'faust-voice',
      effects: {},
      async prepare(context) {
        artifact = (await loadArtifacts()).find((candidate) => candidate.dspName === name) ?? null;
        if (!artifact) throw new Error(`[lfoBank] no compiled program ${name}`);
        await registerFaustModules(context, [artifact]);
      },
    },
    bus(context) {
      const node = createFaustNode(context, artifact!, { musicalTime: TRANSPORT, lfoBank: BANK });
      watchProcessorErrors(node);
      for (const [key, value] of Object.entries(values)) {
        // One slot: FAUST makes its group the root (`/s0/…`).
        const address = artifact!.paramAddresses.find((candidate) => candidate.endsWith(`/s0/${key}`) || candidate.endsWith(`/${key}`));
        const param = address ? getFaustParam(node, address) : null;
        if (!param) throw new Error(`[lfoBank] ${key} not in ${artifact!.paramAddresses.join(', ')}`);
        param.setValueAtTime(value, 0);
      }
      return { input: node, output: node, label: `${id}, the bank's nine at ${LFO_BANK.hz} Hz` };
    },
  };
}

export const LFO_BANK_SETUPS: readonly Setup[] = [
  ...LFO_BANK.probes.map(({ id, form, reads }) => setup(id, reads
    ? `A stereo gain moved by ${reads} of the bank's LFOs (${LFO_BANK.hz} Hz), read ${form === 'bank' ? 'as an instrument reads one (syn.bank)' : 'the no-jump way, as an effect reads one (syn.glide + syn.glideAt)'}.`
    : 'The probe with no LFO: a stereo gain. The other probes against it are their LFOs alone.')),
  ...(LFO_BANK.modules as unknown as { id: string; values: Record<string, number> }[]).map(({ id, values }) => setup(id, `The ${id} alone, reading LFO 1 X of the bank at ${LFO_BANK.hz} Hz, wet.`, values)),
];
