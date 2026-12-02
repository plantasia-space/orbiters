/**
 * @file bench/browser/implementations/appJs.ts
 * @description The DSP this app wrote by hand, rather than took from a library.
 *
 *              Today that is the Granular instrument's grain renderer. It is not a
 *              Tone effect and never was: it runs as plain JavaScript inside the stretch
 *              AudioWorklet, reading the PCM arrays that are already there. So it
 *              is measured as a KERNEL — the function called directly, one render
 *              quantum at a time — which is exactly how it runs in production,
 *              minus the worklet's own overhead.
 *
 *              It is listed as its own implementation rather than folded in with
 *              Tone because a port decides its fate separately: nothing about
 *              replacing the Tone catalogue obliges this to move too.
 */
import { GrainRenderer } from '../../../src/audio/modules/instruments/granular/v1/grainRenderer';
import { GRAIN_POOL, OVERLAP_CAP } from '../../../src/audio/modules/instruments/granular/v1/overlay';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/**
 * The Granular instrument's grains as a kernel, `units` orbiters' worth. `overlapCap` lifts the cap
 * for the stress case only, which the cap otherwise prevents.
 */
function grainKernel({ variant, label, what, settings, units = 1, overlapCap = OVERLAP_CAP }: Loose) {
  return {
    subject: 'grains',
    variant,
    label,
    what,
    costClass: 'plain JavaScript inside the stretch AudioWorklet',
    build({ sampleRate, renderQuantum }: Loose) {
      const renderers = Array.from({ length: units }, () => {
        const renderer = new GrainRenderer(sampleRate, () => {}, GRAIN_POOL, overlapCap);
        renderer.setParams(settings);
        return renderer;
      });
      return {
        settings,
        process(output: Loose, audioBuffers: Loose, playheadSec: Loose) {
          for (const renderer of renderers) renderer.process(output, audioBuffers, playheadSec, true, 1, playheadSec);
        },
        detail: { params: settings, grainPool: GRAIN_POOL, overlapCap, renderQuantum, orbiters: units },
      };
    },
  };
}

/** The spec's four cases: idle, the defaults, at the overlap cap, and the pool full (stress). */
const GRAIN_CASES = [
  ['idle', 'Grains 0 %', 'The early-out: Granular present, the track only.', { mix: 0 }, OVERLAP_CAP],
  ['d12', '12 /s × 120 ms', 'The defaults, all grains.', { mix: 1, density: 12, sizeSec: 0.12 }, OVERLAP_CAP],
  ['cap', '50 /s × 120 ms', 'At the overlap cap (6).', { mix: 1, density: 50, sizeSec: 0.12 }, OVERLAP_CAP],
  ['stress', 'pool of 20', 'Cap lifted: the pool full, pitch ×2, half the grains reversed.', { mix: 1, density: 80, sizeSec: 0.5, semitones: 12, reverse: 0.5 }, 1000],
];
const grainKernels = Object.fromEntries([1, 3].flatMap((units) => GRAIN_CASES.map(([id, variant, what, settings, overlapCap]) => [
  `grains.${id}.x${units}`,
  grainKernel({ variant: `${variant} · ${units} orbiter${units > 1 ? 's' : ''}`, label: `Granular grains, ${variant}`, what, settings, units, overlapCap }),
])));

export const appJsImplementation = {
  id: 'app-js',
  label: "The app's own JavaScript DSP",
  note: 'Hand-written DSP that never came from Tone. Its fate is a separate decision '
    + 'from the catalogue port.',
  unavailable: null,
  effects: {},
  kernels: {
    ...grainKernels,
  },
};

export default appJsImplementation;
