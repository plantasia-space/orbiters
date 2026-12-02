// The time-stretch engine as this app runs it: the vendored signalsmith-stretch source (verbatim
// upstream, see scripts/vendor-stretch-engine.ts) with our edits applied as the worklet loads, in one
// place (`installEngineOverlays`) through one anchored, fail-closed mechanism (`patchSource`): the
// engine's own edits below first, then those of the instruments that run inside it (Granular's
// grains, granular/v1/overlay.ts), which the player hands in.

/** One edit to the engine source: `find` must be there exactly as written, or the load fails. */
export interface SourceEdit {
  name: string;
  find: string;
  replace: string;
}

/** Applies `edits` in order, throwing on a missing anchor so a silent no-op patch can never ship. */
export function patchSource(source: string, edits: readonly SourceEdit[], owner: string): string {
  return edits.reduce((patched, edit) => {
    if (!patched.includes(edit.find)) {
      throw new Error(
        `[${owner}] Cannot find "${edit.name}" in the time-stretch worklet source. The signalsmith-stretch `
          + 'source changed: re-derive the edit against the new source.',
      );
    }
    return patched.replace(edit.find, edit.replace);
  }, source);
}

/**
 * Reverse-on-read and dispose, for the stringified AudioWorklet processor.
 *
 * The engine plays stored audio by refilling, EVERY block, a temporary input
 * window `[playhead-bufferLength, playhead)` from `this.audioBuffers` and
 * handing it to the WASM stretcher ("constantly seeking"). Playhead position is
 * owned entirely by the JS (via which samples it copies into the window), not
 * by the WASM. So reverse playback needs no negative rate inside the DSP: walk
 * the playhead backwards (a negative segment rate does this natively through
 * the existing time-map interpolation) and REVERSE the temporary window in
 * place before the stretcher sees it. The phase vocoder still runs forward-time
 * over time-reversed material — true reverse, pitch preserved. Only the
 * temporary WASM-input views are flipped; the stored buffers are never copied.
 *
 * Two edits inside the stored-audio playback branch of `process()`:
 *  A. Loop-wrap becomes direction-aware: a reverse read wraps at loopStart, not
 *     loopEnd. (The read-ahead latency line is deliberately left UNTOUCHED — it
 *     centres the read window on the playhead regardless of direction, verified
 *     empirically against the real WASM; flipping its sign mistimes and smears
 *     reverse output.)
 *  B. The filled window is reversed when the rate is negative, and `_seek` is
 *     always given the POSITIVE rate magnitude (the WASM never sees a negative
 *     rate — direction is expressed purely by the reversed samples + playhead).
 *
 * And a `dispose` remote method: upstream's processor never returns false from
 * `process()`, so a node is never freed and keeps running on the audio thread after
 * its player is gone (about 0.2 % CPU each on a desktop, measured).
 */
export const STRETCH_EDITS: readonly SourceEdit[] = [
  {
    name: 'bidirectional loop-wrap',
    find:
      '\t\t\t\tlet loopLength = currentMapSegment.loopEnd - currentMapSegment.loopStart;\n' +
      '\t\t\t\tif (loopLength > 0 && inputTime >= currentMapSegment.loopEnd) {\n' +
      '\t\t\t\t\tcurrentMapSegment.input -= loopLength;\n' +
      '\t\t\t\t\tinputTime -= loopLength;\n' +
      '\t\t\t\t}',
    replace:
      '\t\t\t\tlet loopLength = currentMapSegment.loopEnd - currentMapSegment.loopStart;\n' +
      '\t\t\t\t// [Plantasia overlay — bidirectional read] A negative segment rate\n' +
      '\t\t\t\t// means reverse playback: the read pointer walks backwards through the\n' +
      '\t\t\t\t// ONE stored buffer, so the loop wraps at loopStart (not loopEnd). The\n' +
      '\t\t\t\t// window itself is reversed just before the stretcher (see below); the\n' +
      '\t\t\t\t// read-ahead latency line below is left as-is (it centres the window on\n' +
      '\t\t\t\t// the playhead in either direction — flipping its sign smears reverse).\n' +
      '\t\t\t\tlet reversedRead = currentMapSegment.rate < 0;\n' +
      '\t\t\t\tif (loopLength > 0) {\n' +
      '\t\t\t\t\tif (!reversedRead && inputTime >= currentMapSegment.loopEnd) {\n' +
      '\t\t\t\t\t\tcurrentMapSegment.input -= loopLength;\n' +
      '\t\t\t\t\t\tinputTime -= loopLength;\n' +
      '\t\t\t\t\t} else if (reversedRead && inputTime <= currentMapSegment.loopStart) {\n' +
      '\t\t\t\t\t\tcurrentMapSegment.input += loopLength;\n' +
      '\t\t\t\t\t\tinputTime += loopLength;\n' +
      '\t\t\t\t\t}\n' +
      '\t\t\t\t}',
  },
  {
    name: 'reverse window + positive-magnitude seek',
    find:
      '\t\t\t\t// constantly seeking, so we don\'t have to worry about the input buffers needing to be a rate-dependent size\n' +
      '\t\t\t\twasmModule._seek(this.bufferLength, currentMapSegment.rate);',
    replace:
      '\t\t\t\t// [Plantasia overlay — reverse read] For reverse playback the forward\n' +
      '\t\t\t\t// window we just filled is flipped in place, so the phase vocoder runs\n' +
      '\t\t\t\t// forward-time over time-reversed material (true reverse, pitch kept).\n' +
      '\t\t\t\t// Only the temporary WASM-input views are reversed — the stored audio\n' +
      '\t\t\t\t// buffers are never copied or flipped (one buffer, zero extra RAM).\n' +
      '\t\t\t\tif (reversedRead) buffers.forEach(buffer => buffer.reverse());\n' +
      '\n' +
      '\t\t\t\t// constantly seeking, so we don\'t have to worry about the input buffers needing to be a rate-dependent size\n' +
      '\t\t\t\twasmModule._seek(this.bufferLength, Math.abs(currentMapSegment.rate));',
  },
  {
    name: 'dispose: a remote method that ends the processor',
    find:
      '\t\t\t\tsetUpdateInterval: seconds => {\n' +
      '\t\t\t\t\tthis.timeIntervalSamples = sampleRate*seconds;\n' +
      '\t\t\t\t},',
    replace:
      '\t\t\t\tsetUpdateInterval: seconds => {\n' +
      '\t\t\t\t\tthis.timeIntervalSamples = sampleRate*seconds;\n' +
      '\t\t\t\t},\n' +
      '\t\t\t\t// [Plantasia overlay — dispose] Upstream `process()` never returns false,\n' +
      '\t\t\t\t// so the browser keeps a node for the page\'s life and keeps running it on\n' +
      '\t\t\t\t// the audio thread. A player done with its node says so here.\n' +
      '\t\t\t\tdispose: () => {\n' +
      '\t\t\t\t\tthis.disposed = true;\n' +
      '\t\t\t\t},',
  },
  {
    name: 'dispose: the processor ends once disposed',
    find:
      '\t\tprocess(inputList, outputList, parameters) {\n' +
      '\t\t\tif (!this.wasmReady) {',
    replace:
      '\t\tprocess(inputList, outputList, parameters) {\n' +
      '\t\t\t// [Plantasia overlay — dispose] false lets the browser free the node.\n' +
      '\t\t\tif (this.disposed) return false;\n' +
      '\t\t\tif (!this.wasmReady) {',
  },
];

/** The engine source as the worklet runs it: the engine's own edits, then each instrument's. */
export function installEngineOverlays(
  engineSource: string,
  instruments: Readonly<Record<string, readonly SourceEdit[]>> = {},
): string {
  return Object.entries(instruments).reduce(
    (source, [owner, edits]) => patchSource(source, edits, owner),
    patchSource(engineSource, STRETCH_EDITS, 'StretchEngine'),
  );
}
