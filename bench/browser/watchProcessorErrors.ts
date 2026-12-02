/**
 * @file bench/browser/watchProcessorErrors.ts
 * A worklet whose processor throws goes silent without failing the render. Collect those errors
 * so the pass that built it fails (`entry.ts` reads them).
 */
export function watchProcessorErrors(node: AudioWorkletNode): void {
  // The pass that built the node: an error arriving after the next pass began still counts here.
  const errors = ((globalThis as { __benchProcessorErrors?: string[] }).__benchProcessorErrors ??= []);
  node.addEventListener('processorerror', (event) => {
    errors.push((event as ErrorEvent).message || 'processor error');
  });
}
