// Installs Granular's grain renderer (grainRenderer.ts) into the vendored time-stretch worklet source,
// so the grains read the PCM the worklet already holds: no second copy of the track (§5.1 of the
// Granular spec). The vendor source stays unchanged on disk; these edits patch the text at load, after
// the engine's own: the player hands them to `installEngineOverlays` (playback/stretchOverlay.ts).
//
// The worklet gains: a `grains` renderer beside the stretch, a `setGrainParams` remote method, a reset
// when the buffers are dropped (a new track), the grains mixed into each output block, and a 'grains'
// message that reaches the node as `onGrains(events)`.

import { GrainRenderer } from './grainRenderer';
import type { SourceEdit } from '../../../../playback/stretchOverlay';

/** The grain pool per Granular: long grains from before a change can still sound while a dense new population fills. */
export const GRAIN_POOL = 20;
/** Density × size is capped here: above it density is lowered to cap / size. It bounds the CPU. */
export const OVERLAP_CAP = 6;

/** Built when the engine loads, not at import: the constants above are read on their own elsewhere. */
export const grainEdits = (): readonly SourceEdit[] => [
  {
    name: 'processor registration',
    find: 'function registerWorkletProcessor(Module, audioNodeKey) {',
    // Bound to a name of its own: a minifier may rename the class expression.
    replace: `function registerWorkletProcessor(Module, audioNodeKey) {\n\tconst GrainRendererImpl = ${GrainRenderer.toString()};`,
  },
  {
    name: 'processor constructor',
    find: 'this.timeIntervalCounter = 0;',
    replace: `this.timeIntervalCounter = 0;\n\t\t\tthis.grains = new GrainRendererImpl(sampleRate, events => this.port.postMessage(['grains', events]), ${GRAIN_POOL}, ${OVERLAP_CAP});`,
  },
  {
    name: 'remote methods',
    find: 'dropBuffers: toSeconds => {',
    replace: `setGrainParams: params => {\n\t\t\t\t\tthis.grains.setParams(params);\n\t\t\t\t},\n\t\t\t\tdropBuffers: toSeconds => {\n\t\t\t\t\tif (typeof toSeconds !== 'number') this.grains.reset();`,
  },
  {
    name: 'render block setup',
    find: 'let outputTime = currentTime + this.outputLatencySeconds;',
    replace: 'let outputTime = currentTime + this.outputLatencySeconds;\n\t\t\tlet grainPlayheadSec = null;',
  },
  {
    name: 'buffered playhead',
    find: 'inputTime += this.inputLatencySeconds;',
    // Where the listener hears the player now: the engine's input time less the output latency.
    replace: 'grainPlayheadSec = inputTime - currentMapSegment.rate*this.outputLatencySeconds;\n\t\t\t\tinputTime += this.inputLatencySeconds;',
  },
  {
    name: 'render output',
    find: 'channelBuffer.set(buffer);\n\t\t\t});',
    replace: 'channelBuffer.set(buffer);\n\t\t\t});\n\t\t\tthis.grains.process(outputList[0], this.audioBuffers, grainPlayheadSec, currentMapSegment.active, currentMapSegment.rate, currentTime);',
  },
  {
    name: 'node message bridge',
    find: `if (id == 'time') {`,
    replace: `if (id == 'grains') {\n\t\t\t\taudioNode.onGrains?.(value);\n\t\t\t}\n\t\t\tif (id == 'time') {`,
  },
];
