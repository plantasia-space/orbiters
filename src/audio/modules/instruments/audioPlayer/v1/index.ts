import { MODULE_MANIFEST } from './manifest';
import { audioPlayerHost } from './host';
import { snapSpeed } from './unit';
import { percentText, snapTapeSpeed, speedPitchText, audioPlayerScreen } from './screen';
import type { PanelContext, ParamValues } from '../../../schema';

export { MODULE_MANIFEST as AUDIO_PLAYER_MANIFEST } from './manifest';

/** Tape: Speed moves the pitch too, so its one knob is Speed & pitch. */
const isTape = (values: ParamValues) => values.stretch === 'tape';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const audioPlayerModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  host: audioPlayerHost,
  screen: audioPlayerScreen,
  picture: true,
  // The track's peaks, its playhead and the audio clock reach the screen: the ground and the pod
  // move with the real track, at the probes' rate.
  track: true,
  flat: true,
  captions: {
    speed: (values: ParamValues) => (isTape(values) ? 'Speed & pitch' : 'Speed'),
  },
  formats: {
    // In Tape it reads both units, at the speed it plays (on a semitone ratio with Quantize).
    speed: (value: number, values: ParamValues) => {
      if (!isTape(values)) return percentText(value);
      return speedPitchText(values.quantize === 'on' ? snapSpeed(value) : value);
    },
  },
  sides: {
    // The word after Speed: a real stop at 0; while it follows the transport, the tempo it sets;
    // else the direction below 0.
    speed: (value: number, _values: ParamValues, context: { following?: boolean; tempo?: number | null }) => {
      if (value === 0) return 'Stop';
      if (context.following && context.tempo) return `${context.tempo.toFixed(1)} BPM`;
      return value < 0 ? 'Reverse' : '';
    },
  },
  snaps: { speed: snapTapeSpeed },
  quantized: {
    // Stretch with Quantize: Pitch plays whole semitones.
    pitch: (values: ParamValues) => values.quantize === 'on',
  },
  // A touch to Speed or Pitch is heard as late as the track's sink plays it: the time stretch's
  // output side (Tape too: its pitch rides the same engine); nothing on a stream or a plain buffer.
  latency: (_values: ParamValues, _body: string, context: PanelContext) => context.trackLatencyMs ?? 0,
});

export default audioPlayerModule;
