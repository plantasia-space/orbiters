/**
 * The Hybrid Drum Synth rendered offline: its committed artifact in the note layer, its pads sent
 * as the engine sends them (`kitPads`), strikes by key and frame.
 */
import hybridDrumSynth from '../../../../src/audio/modules/engines/faust/generated/hybridDrumSynth.js';
import type { FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import type { ParamValues } from '../../../../src/audio/modules/schema';
import { kitPads } from '../../../../src/audio/modules/instruments/hybridDrumSynth/v1/voice';
import { BLOCK, createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

export const SR = 48000;
/** Frames rendered before a test's frame 0. */
const WARM = 94 * BLOCK;

export interface Kit {
  worklet: OfflineWorklet;
  /** Strike `key` at `frame` (absolute), velocity 0 … 1. */
  strike(key: number, frame: number, velocity?: number): void;
  /** New values: the pads sent again, as a panel move or an axis does. */
  set(values: ParamValues): void;
  /** Render whole blocks from where it is: left and right. */
  render(frames: number): [Float32Array, Float32Array];
}

let strikes = 0;
export function kit(values: ParamValues = {}, controls: Record<string, number> = {}): Kit {
  const worklet = createOfflineWorklet(hybridDrumSynth as FaustArtifact, { sampleRate: SR });
  const note = (op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
  Object.entries(controls).forEach(([key, value]) => worklet.post({ type: 'param', data: { path: `/hybridDrumSynth/${key}`, value } }));
  let current = { ...values };
  note({ op: 'kit', pads: kitPads(current, { sampleRate: SR }) });
  // A unit's smoothed controls (the kit's Level) start from 0: let them settle before frame 0 of the test.
  worklet.render(WARM);
  return {
    worklet,
    strike(key, frame, velocity = 1) {
      strikes += 1;
      note({ op: 'on', id: `s${strikes}`, pitch: key, velocity, time: (WARM + frame) / SR, source: 'test', dimension: 'I' });
    },
    set(next) {
      current = { ...current, ...next };
      note({ op: 'kit', pads: kitPads(current, { sampleRate: SR }) });
    },
    render(frames) {
      const [l, r] = worklet.render(Math.ceil(frames / BLOCK) * BLOCK);
      return [l, r];
    },
  };
}

export const peak = (samples: Float32Array, from = 0, to = samples.length) => {
  let m = 0;
  for (let i = from; i < to; i += 1) m = Math.max(m, Math.abs(samples[i]));
  return m;
};
export const peakDb = (samples: Float32Array, from?: number, to?: number) => 20 * Math.log10(Math.max(1e-12, peak(samples, from, to)));
export const peak2 = ([l, r]: [Float32Array, Float32Array], from?: number, to?: number) => Math.max(peak(l, from, to), peak(r, from, to));
