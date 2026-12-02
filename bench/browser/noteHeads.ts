/**
 * @file bench/browser/noteHeads.ts
 * @description The note chain's cases: a head rack's notes instrument alone, and a MIDI module ahead
 *              of it, composed into one program as the Studio composes them (`noteHead.ts`) and
 *              compiled in Node by `bench/run.ts`. Keys are held and the transport runs, so a
 *              generator works as it does while playing.
 *
 *              The instrument is `noteTest` (a saw per voice) unless a row names another: the
 *              difference between a row and its `noteTest` row is the module's own cost. `benchSynth`
 *              (`benchSynth.dsp`) is a reference subtractive voice, the per-voice cost a real synth's
 *              SPEC is held to; a row with `heads` runs that many at once (9: three Orbiters, three
 *              dimensions each). Each row also records what its program took to compile, the wait a
 *              rack edit costs in the Studio (libfaust runs the same wasm in Node and in the page).
 */
import type { VoiceArtifact } from '../../src/audio/modules/engines/faust/faustCompiler';
import {
  createFaustNode, disposeFaustNode, getFaustParam, registerFaustModules,
} from '../../src/audio/modules/engines/faust/faustHost';
import { NOTE_MESSAGE_TYPE } from '../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { ORDERS } from '../../src/audio/modules/midi-effects/arpeggiator/v1/arp';
import { watchProcessorErrors } from './watchProcessorErrors';
import { SAMPLES_OPTION, samplesFloats } from '../../src/audio/modules/engines/faust/samplesProcessor';
import { WAVETABLE_FLOATS, wavetablesMessage } from '../../src/audio/wavetables/load';
import { instrumentMessage } from '../../src/audio/samples/instrumentData';
import NOTE_HEADS from './noteHeads.json';
import { DRUMS_MESSAGE_TYPE } from '../../src/audio/modules/engines/faust/drumPlayer';
import { DEFAULT_PATTERN } from '../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { kitPads as hybridKitPads } from '../../src/audio/modules/instruments/hybridDrumSynth/v1/voice';
import { kitPads as analogKitPads } from '../../src/audio/modules/instruments/analogDrumSynth/v1/pads';
import type { KitPad } from '../../src/audio/modules/schema';
import { DEFAULT_LFO_VALUES, LFO_IDS, audioValuesOf } from '../../src/input/lfoBankModel';

/** Each kit instrument's pads at its values, by its .dsp's name. */
const KITS: Record<string, (values: Record<string, number | string>, context: { sampleRate: number }) => readonly KitPad[]> = {
  hybridDrumSynth: hybridKitPads,
  analogDrumSynth: analogKitPads,
};

/** The lane counts and the rows (a name, the modules ahead of the instrument, an Order), shared with `bench/run.ts`. */
const LANES: readonly number[] = NOTE_HEADS.lanes;
type Row = {
  id: string; modules: string[]; order: string | null; instrument?: string; heads?: number; instrumentValues?: Record<string, number>;
  /** The first module's values, beside an Order. */
  values?: Record<string, number>;
  /** Lanes out per lane in, by module (an echo's Repeats + 1): named `<module>x<k>` in the program (`bench/run.ts`). */
  lanesOut?: Record<string, number>;
  /** A kit instrument's values: its pads go to the note layer (`kitPads`), and no keys are held. */
  kit?: Record<string, number | string>;
  /** A Drum Sequencer leads the head, playing its default beat (the note layer's player). */
  drums?: boolean;
  /** The Orbiter's LFO bank, by index (0 = LFO 1 X): an LFO set here runs free at its `hz`. */
  bank?: Record<string, { hz: number }>;
};
const ROWS = (NOTE_HEADS.rows as Row[]).map((row) => ({
  id: row.id,
  modules: row.modules.map((m) => ((row.lanesOut?.[m] ?? 1) > 1 ? `${m}x${row.lanesOut![m]}` : m)),
  instrument: row.instrument ?? 'noteTest',
  heads: row.heads ?? 1,
  values: { ...(row.order ? { order: ORDERS.indexOf(row.order as (typeof ORDERS)[number]) } : {}), ...row.values },
  instrumentValues: row.instrumentValues ?? {},
  kit: row.kit,
  drums: !!row.drums,
  // The bank as the voice sends it (no World: an LFO left alone runs at its default rate).
  lfoBank: audioValuesOf(LFO_IDS.map((_, i) => ({ ...DEFAULT_LFO_VALUES, ...(row.bank?.[i] ? { rateIn: 'hz' as const, hz: row.bank[i].hz } : {}) })), {}),
}));

/**
 * The Sampler plays an instrument: a synthetic one, a 2 s tone with partials across every key, so a
 * row measures the voice's reads and envelope, not a library's download. Its keys strike once it has
 * landed (the swap takes a few blocks).
 */
const SAMPLE_SECONDS = 2;
const SAMPLER_STRIKE = 0.05;
function benchInstrument(sampleRate: number) {
  const audio = new Float32Array(SAMPLE_SECONDS * sampleRate);
  for (let i = 0; i < audio.length; i += 1) {
    const t = i / sampleRate;
    audio[i] = 0.3 * Math.sin(2 * Math.PI * 261.63 * t) + 0.1 * Math.sin(2 * Math.PI * 523.25 * t) * Math.exp(-t);
  }
  return instrumentMessage('bench', [{ lokey: 0, hikey: 127, lovel: 0, hivel: 127, root: 60, gain: 0, rr: 0, audio }], sampleRate);
}
/**
 * How long the page waits for its port messages to land before rendering (measured: 0 ms is silent,
 * 50 ms plays). Nothing acknowledges them, so on a busy machine 50 ms can lose the race and the head
 * renders silence: that render is thrown away and the case built again with longer.
 */
const PORT_SETTLE_MS = [50, 250, 1000] as const;
/** A render nothing reached: a delivery that lost the race, not a result. */
class SilentRender extends Error {}

/** Keys held: a four-note chord, as a player plays an arpeggio. */
const KEYS = [48, 52, 55, 59];

/** The Wavetable Synth's committed tables, fetched once from the bench server. */
let tables: Promise<Float32Array> | null = null;
const loadTables = () => {
  tables ??= fetch('wavetables.f32').then((response) => response.arrayBuffer()).then((buffer) => new Float32Array(buffer));
  return tables;
};

let artifacts: Promise<VoiceArtifact[]> | null = null;
const loadArtifacts = () => {
  artifacts ??= fetch('faust-voices.json').then((response) => response.json() as Promise<VoiceArtifact[]>);
  return artifacts;
};

export function noteHeadCases({ renderSeconds, sampleRate }: { renderSeconds: number; sampleRate: number }) {
  return LANES.flatMap((lanes) => ROWS.map((row) => {
    const chain = [...row.modules, row.instrument];
    const name = `bench_notes${lanes}_${chain.join('_')}`;
    return {
      id: `faust-voice.notes${lanes}.${row.id}`,
      kind: 'graph',
      subject: `notes${lanes}.${row.id}`,
      variant: null,
      implementation: 'faust-voice',
      what: `${row.heads > 1 ? `${row.heads} ` : 'A '}${lanes}-lane note head${row.heads > 1 ? 's' : ''}: ${row.drums ? 'Drum Sequencer → ' : ''}${chain.join(' → ')}, ${row.kit ? 'its default beat' : `${KEYS.length} keys held`}, the transport running at 120 BPM.`,
      async run() {
        for (const settleMs of PORT_SETTLE_MS) {
          try {
            return await render(settleMs);
          } catch (error) {
            if (!(error instanceof SilentRender) || settleMs === PORT_SETTLE_MS[PORT_SETTLE_MS.length - 1]) throw error;
          }
        }
        throw new Error('[noteHeads] no render');
      },
    };
    async function render(settleMs: number) {
        const processorErrors: string[] = [];
        (globalThis as { __benchProcessorErrors?: string[] }).__benchProcessorErrors = processorErrors;
        const context = new OfflineAudioContext({ numberOfChannels: 2, length: Math.round(renderSeconds * sampleRate), sampleRate });
        // Freed whether the case passes or fails, so a failed row never leaves its node or context behind.
        const nodes: ReturnType<typeof createFaustNode>[] = [];
        try {
          const all = await loadArtifacts();
          const artifact = all.find((candidate) => candidate.dspName === name);
          if (!artifact) throw new Error(`[noteHeads] no compiled program ${name}`);
          await registerFaustModules(context, [artifact]);
          for (let h = 0; h < row.heads; h += 1) {
            const sampler = row.instrument === 'sampler';
            // A Wavetable Synth (`wavetable`, `wavetableU2` …) holds the committed tables.
            const wavetable = row.instrument.startsWith('wavetable');
            const node = createFaustNode(context, artifact, {
              musicalTime: { epoch: 1, running: true, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 }, secondsOrigin: 0, sharedSeconds: false },
              lfoBank: row.lfoBank,
              ...(sampler ? { processorOptions: { [SAMPLES_OPTION]: { floats: samplesFloats(SAMPLE_SECONDS * sampleRate) } } } : {}),
              ...(wavetable ? { processorOptions: { [SAMPLES_OPTION]: { floats: WAVETABLE_FLOATS } } } : {}),
            });
            if (sampler) {
              const message = benchInstrument(sampleRate);
              node.port.postMessage(message, [message.audio.buffer, message.starts.buffer, message.lengths.buffer, message.tables.buffer]);
            }
            if (wavetable) node.port.postMessage(wavetablesMessage(new Float32Array(await loadTables()), sampleRate));
            nodes.push(node);
            watchProcessorErrors(node);
            Object.entries(row.values).forEach(([key, value]) => {
              const address = artifact.paramAddresses.find((candidate) => candidate.endsWith(`/s0/${key}`));
              const param = address ? getFaustParam(node, address) : null;
              if (!param) throw new Error(`[noteHeads] /s0/${key} not in ${artifact.paramAddresses.join(', ')}`);
              param.setValueAtTime(value, 0);
            });
            // The instrument's own values, in its slot (after the modules ahead of it).
            Object.entries(row.instrumentValues).forEach(([key, value]) => {
              const address = artifact.paramAddresses.find((candidate) => candidate.endsWith(`/s${row.modules.length}/${key}`));
              const param = address ? getFaustParam(node, address) : null;
              if (!param) throw new Error(`[noteHeads] /s${row.modules.length}/${key} not in ${artifact.paramAddresses.join(', ')}`);
              param.setValueAtTime(value, 0);
            });
            // A kit: its pads, struck by its Drum Sequencer (or nothing: every lane computes anyway).
            if (row.kit) node.port.postMessage({ type: NOTE_MESSAGE_TYPE, op: 'kit', pads: KITS[row.instrument](row.kit, { sampleRate }) });
            if (row.drums) {
              node.port.postMessage({ type: DRUMS_MESSAGE_TYPE, drums: { pattern: DEFAULT_PATTERN, values: {}, seed: 0, slot: 0, dimension: 'I', bypass: false } });
            }
            if (!row.kit) KEYS.forEach((pitch, i) => node.port.postMessage({
              type: NOTE_MESSAGE_TYPE, op: 'on', id: `k${i}`, pitch, velocity: 0.8, source: 'room', dimension: 'I', time: sampler || wavetable ? SAMPLER_STRIKE : 0,
            }));
            node.connect(context.destination);
          }

          // The notes (and the Sampler's instrument) reach the worklet through its port, which an
          // offline context only delivers once this page yields: rendered at once, every head is
          // silent (Tone's OfflineContext yielded before rendering; the native one doesn't).
          await new Promise((resolve) => setTimeout(resolve, settleMs));
          const started = performance.now();
          const rendered = await context.startRendering();
          const elapsedMs = performance.now() - started;

          const channel = rendered.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < channel.length; i += 1) sum += channel[i] * channel[i];
          const rms = Math.sqrt(sum / channel.length);
          if (processorErrors.length) throw new Error(`worklet errors: ${processorErrors.join(' | ')}`);
          if (!(rms > 1e-6)) throw new SilentRender(`silent output (rms ${rms})`);
          return {
            elapsedMs,
            audioSeconds: renderSeconds,
            rms,
            detail: { voices: row.heads, effectsPerVoice: row.modules.length, automatedParams: 0, graph: [`${lanes} note lanes`, ...chain, 'out'], lanes, heads: row.heads, instrument: row.instrument, modules: row.modules, values: row.values, keys: KEYS, compileMs: Math.round(artifact.compileMs), wasmKB: Math.round(((artifact.wasmBase64?.length ?? 0) * 3) / 4 / 1024) },
          };
        } finally {
          nodes.forEach((node) => disposeFaustNode(node));
        }
    }
  }));
}
