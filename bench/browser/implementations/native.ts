/**
 * The browser's own processors, as a reference beside the compiled modules: the same subjects at the
 * working points the compiled modules are measured at, built as plain Web Audio nodes. The app made
 * its compressor and filter this way before they were compiled. Its old bit crusher (a JavaScript
 * worklet from the audio library the app no longer ships) has no native counterpart; its numbers stay
 * in git history under `bench/results/`.
 */

interface NativeEffectSpec<N extends AudioNode> {
  subject: string;
  label: string;
  costClass: string;
  make: (context: BaseAudioContext) => N;
  automate: (node: N) => AudioParam;
  workingPoint: Record<string, unknown>;
}

function nativeEffect<N extends AudioNode>({ subject, label, costClass, make, automate, workingPoint }: NativeEffectSpec<N>) {
  return {
    subject,
    label,
    costClass,
    build({ context }: { context: BaseAudioContext }) {
      const node = make(context);
      return {
        node,
        automationTarget: () => automate(node),
        workingPoint,
        dispose: () => node.disconnect(),
      };
    },
  };
}

export const nativeImplementation = {
  id: 'native',
  label: 'Web Audio',
  note: 'The browser\'s own processors at the compiled modules\' working points: the reference.',
  /** Null when the implementation can run; a reason when it cannot. */
  unavailable: null,
  effects: {
    compressor: nativeEffect({
      subject: 'compressor',
      label: 'DynamicsCompressor',
      costClass: 'native processor',
      make: (context) => new DynamicsCompressorNode(context, { threshold: -24, ratio: 4 }),
      automate: (node) => node.threshold,
      workingPoint: { threshold: -24, ratio: 4 },
    }),
    filter: nativeEffect({
      subject: 'filter',
      label: 'Biquad Filter',
      costClass: 'native processor',
      make: (context) => new BiquadFilterNode(context, { type: 'lowpass', frequency: 2000, Q: 2 }),
      automate: (node) => node.frequency,
      workingPoint: { frequency: 2000, Q: 2 },
    }),
  },
  /** Pure-JavaScript DSP measured without a graph. The browser exposes none. */
  kernels: {},
};

export default nativeImplementation;
