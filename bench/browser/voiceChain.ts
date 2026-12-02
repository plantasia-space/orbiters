/**
 * @file bench/browser/voiceChain.ts
 * @description The engine's audio graph, rebuilt for measurement.
 *
 *              This mirrors `AudioEngineAdapter`: a voice runs its source through
 *              a normalization and input trim, then through up to three dimension
 *              stages in series, then a body and master trim, a limiter and a
 *              meter. Each stage holds one effect per axis.
 *
 *              It takes effects from whichever implementation is being measured,
 *              so the same chain can be filled with the browser's processors or the
 *              compiled modules. That is the point of keeping it here rather
 *              than inside an implementation: the chain is the app's, the effects
 *              are the candidate's, and only the second half changes.
 */
import { createLimiter } from '../../src/audio/nativeNodes';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

// The engine's own trims. Duplicated here as literals on purpose — the benchmark
// must keep measuring the graph it says it measures even if the engine changes,
// and a changed constant should show up as a deliberate edit to this file.
const STAGE_HEADROOM_DB = -1;
const OUTPUT_HEADROOM_DB = -0.5;

/** The three dimension stages an orbiter runs in series. */
export const DIMENSIONS = ['EW::I', 'EW::II', 'EW::III'];
/** Effect slots per dimension stage: one module per axis. */
export const AXES = ['x', 'y', 'z'];
/**
 * Which subject fills which axis. Subjects, not concrete effects, so the same
 * stage can be built from any implementation that provides them.
 */
export const AXIS_SUBJECTS: Record<string, string> = { x: 'bitcrusher', y: 'compressor', z: 'filter' };

const dbToLinear = (db: Loose) => Math.pow(10, db / 20);

/** Force stereo semantics, as the engine does. */
function stereo(node: Loose) {
  try {
    node.channelCount = 2;
    node.channelCountMode = 'explicit';
    node.channelInterpretation = 'speakers';
  } catch (_) { /* not every node takes these */ }
  return node;
}

const gain = (context: Loose, value = 1) => stereo(new GainNode(context, { gain: value }));

/**
 * A deterministic stereo track. Broadband and always non-silent, so no processor
 * can idle its way to a good number, and identical on every machine and run.
 */
export function makeTrack(sampleRate: Loose, seconds: number) {
  const frames = Math.round(sampleRate * seconds);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: frames, sampleRate });
  const buffer = ctx.createBuffer(2, frames, sampleRate);
  // A cheap deterministic PRNG — Math.random would make runs incomparable.
  let seed = 0x9e3779b9;
  const rand = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return ((seed >>> 0) / 0xffffffff) * 2 - 1;
  };
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let frame = 0; frame < frames; frame += 1) {
      const t = frame / sampleRate;
      const tone = Math.sin(2 * Math.PI * (110 + channel * 3) * t) * 0.3
        + Math.sin(2 * Math.PI * 440 * t) * 0.15;
      data[frame] = tone + rand() * 0.2;
    }
  }
  return buffer;
}

/**
 * One dimension stage: an input trim, one effect per populated axis in series, a
 * deck channel (a unity gain the inserts splice in front of), and an output gain.
 * Mirrors `_ensureDimensionChain`.
 */
function buildStage({ implementation, axes, context }: Loose) {
  const inputGain = gain(context, dbToLinear(STAGE_HEADROOM_DB));
  const outputGain = gain(context);
  const deckChannel = gain(context);
  const nodes = [`Gain(${STAGE_HEADROOM_DB}dB stage trim)`];
  const built: Loose[] = [];

  let previous = inputGain;
  const filled = AXES.filter((axis) => axes.includes(axis) && implementation.effects[AXIS_SUBJECTS[axis]]);
  if (implementation.buildStage) {
    // A composed implementation: the whole stage is one node, however many axes it fills.
    if (filled.length) {
      const stage = implementation.buildStage({ context, subjects: filled.map((axis) => AXIS_SUBJECTS[axis]) });
      previous.connect(stage.node);
      previous = stage.node;
      filled.forEach((axis, index) => {
        built.push({ axis, effect: implementation.effects[AXIS_SUBJECTS[axis]], instance: stage.slots[index].instance });
      });
      nodes.push(`${implementation.id}:{${filled.map((axis) => `${AXIS_SUBJECTS[axis]}[${axis}]`).join(' : ')}}`);
    }
  } else {
    for (const axis of filled) {
      const effect = implementation.effects[AXIS_SUBJECTS[axis]];
      const instance = effect.build({ context });
      previous.connect(instance.node);
      previous = instance.node;
      built.push({ axis, effect, instance });
      nodes.push(`${implementation.id}:${effect.subject}[${axis}]`);
    }
  }

  previous.connect(deckChannel);
  deckChannel.connect(outputGain);
  nodes.push('Gain(deck channel)', 'Gain(stage out)');
  return { input: inputGain, output: outputGain, effects: built, nodes };
}

/**
 * One orbiter voice: source → normalization → input trim → dimension stages →
 * body level → master → (limiter → meter → destination, when it plays alone).
 *
 * @param track - shared source material.
 * @param options.implementation - whose effects fill the stages.
 * @param options.dimensions - which stages to build.
 * @param options.axes - which axes each stage populates.
 * @param [options.mixBus] - shared sum bus for multi-orbiter mode.
 */
export function buildVoice(track: AudioBuffer, { implementation, dimensions, axes, mixBus = null, context, bus = null }: { implementation: Loose; dimensions: string[]; axes: string[]; mixBus?: Loose | null; context: BaseAudioContext; bus?: Loose }) {
  const player = new AudioBufferSourceNode(context, { buffer: track, loop: true });
  const normalizationGain = gain(context);
  const inputLevelGain = gain(context);
  const bodyLevelGain = gain(context);
  const masterGain = gain(context, dbToLinear(OUTPUT_HEADROOM_DB));

  player.connect(normalizationGain);
  normalizationGain.connect(inputLevelGain);

  const nodes = ['Player', 'Gain(normalization)', 'Gain(input level)'];
  const effects: Loose[] = [];
  let previous = inputLevelGain;
  for (const dimensionId of dimensions) {
    const stage = buildStage({ implementation, axes, context });
    previous.connect(stage.input);
    previous = stage.output;
    effects.push(...stage.effects);
    nodes.push(`${dimensionId}{${stage.nodes.join(' → ')}}`);
  }

  // The voice's main bus (the Moon and the Star), where the engine puts it: after the World's last
  // stage, before the OUT fader. Built by the case (`bus(context)`), so it is the app's own.
  if (bus) {
    const built = bus(context);
    previous.connect(built.input);
    built.output.connect(bodyLevelGain);
    nodes.push(`MainBus{${built.label}}`);
  } else {
    previous.connect(bodyLevelGain);
  }
  bodyLevelGain.connect(masterGain);
  nodes.push('Gain(body level)', `Gain(${OUTPUT_HEADROOM_DB}dB master)`);

  // The engine's output meter: a mono analyser, 256 samples.
  const meter = new AnalyserNode(context, { fftSize: 256, channelCount: 1, channelCountMode: 'explicit' });
  if (mixBus) {
    // Multi-orbiter: voices sum into one bus and share ONE limiter downstream.
    masterGain.connect(meter);
    masterGain.connect(mixBus);
    nodes.push('Meter', '→ shared mix bus');
  } else {
    const limiter = createLimiter(context, -1);
    masterGain.connect(limiter);
    limiter.connect(meter);
    limiter.connect(context.destination);
    nodes.push('Limiter(-1dB)', 'Meter', 'Destination');
  }

  player.start(0);
  return { effects, nodes };
}

export { stereo };
