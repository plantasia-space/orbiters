/**
 * The built-in tables for a Wavetable Synth's node: the committed floats (`wavetables.f32`, rendered
 * by `scripts/build-wavetables.ts`), fetched once and kept, sent through the samples layer
 * (`samplesProcessor.ts`, url `ps.wavetable`) as one part a table. The whole set is resident: a
 * table change is a part index in the DSP, never a load.
 */
import { SAMPLES_MESSAGE_TYPE, WAVETABLES_URL, samplesFloats, type SamplesMessage } from '../modules/engines/faust/samplesProcessor';
import { TABLE_FLOATS } from './build';
import { WAVETABLES } from './recipes';

/** The floats a Wavetable Synth's node holds: every table and the silent cell. */
export const WAVETABLE_FLOATS = samplesFloats(WAVETABLES.length * TABLE_FLOATS, WAVETABLES_URL);

/** The set's id: what `ready` echoes, and how a head knows the tables it holds. */
export const WAVETABLES_ID = 'ps.wavetable/builtin-1';

let floats: Promise<Float32Array> | null = null;

/** The committed set, fetched once (a failure is forgotten, so the next head tries again). */
export function wavetableFloats(): Promise<Float32Array> {
  floats ??= fetch(new URL('./wavetables.f32', import.meta.url))
    .then((response) => {
      if (!response.ok) throw new Error(`the tables didn't load (${response.status})`);
      return response.arrayBuffer();
    })
    .then((buffer) => {
      const out = new Float32Array(buffer);
      if (out.length !== WAVETABLES.length * TABLE_FLOATS) throw new Error('the tables are the wrong size');
      return out;
    })
    .catch((error) => {
      floats = null;
      throw error;
    });
  return floats;
}

/** The message that puts the set into a node: table i is part i. */
export function wavetablesMessage(audio: Float32Array, rate: number): SamplesMessage {
  const count = audio.length / TABLE_FLOATS;
  const starts = new Int32Array(count).map((_, i) => i * TABLE_FLOATS);
  const lengths = new Int32Array(count).fill(TABLE_FLOATS);
  return { type: SAMPLES_MESSAGE_TYPE, id: WAVETABLES_ID, audio, starts, lengths, rate, tables: new Float32Array(0) };
}
