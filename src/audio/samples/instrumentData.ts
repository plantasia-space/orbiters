/**
 * An instrument as the Sampler's node takes it: its zones' audio one after the other, and the tables
 * that pick a zone (sampler.dsp's layout, `samplesProcessor.ts`'s constants). Pure: the library
 * service decodes, this lays out, the worklet copies.
 */
import { GAINS_AT, ROOTS_AT, TABLE_CELLS, TABLE_PART, SAMPLES_MESSAGE_TYPE, type SamplesMessage } from '../modules/engines/faust/samplesProcessor';

/** A zone of an instrument: where it plays, and its audio (mono, at the node's rate). */
export interface ZoneData {
  lokey: number;
  hikey: number;
  lovel: number;
  hivel: number;
  /** The key the sample sounds at, fractional. */
  root: number;
  /** dB. */
  gain: number;
  /** Its place among the round robins of its keys and layer, 0 …; they are drawn, never cycled. */
  rr: number;
  audio: Float32Array;
}

const setOf = (zone: ZoneData) => `${zone.lokey}:${zone.hikey}:${zone.lovel}:${zone.hivel}`;

/**
 * The node's message for these zones. A zone set (one key range and velocity layer) keeps its round
 * robins together, so a strike draws among `count` zones from the set's first. `stretch` (a pitched
 * instrument): every key sounds, a key with no zone playing its nearest recorded key's, repitched. A
 * kit's keys are its sounds: none is added.
 */
export function instrumentMessage(id: string, zones: readonly ZoneData[], rate: number, stretch = false): SamplesMessage {
  if (zones.length > TABLE_PART) throw new Error(`[samples] an instrument holds at most ${TABLE_PART} zones`);
  const ordered = [...zones].sort((a, b) => a.lokey - b.lokey || a.lovel - b.lovel || a.hikey - b.hikey || a.rr - b.rr);
  const frames = ordered.reduce((sum, zone) => sum + zone.audio.length, 0);
  const audio = new Float32Array(frames);
  const starts = new Int32Array(ordered.length);
  const lengths = new Int32Array(ordered.length);
  const tables = new Float32Array(TABLE_CELLS);
  let at = 0;
  ordered.forEach((zone, i) => {
    audio.set(zone.audio, at);
    starts[i] = at;
    lengths[i] = zone.audio.length;
    at += zone.audio.length;
    tables[ROOTS_AT + i] = zone.root;
    tables[GAINS_AT + i] = 10 ** (zone.gain / 20);
  });
  // Each set's cells: count · 256 + its first zone. A later set over the same cells wins.
  const sets = new Map<string, { first: number; count: number; zone: ZoneData }>();
  ordered.forEach((zone, i) => {
    const set = sets.get(setOf(zone));
    if (set) set.count += 1;
    else sets.set(setOf(zone), { first: i, count: 1, zone });
  });
  for (const { first, count, zone } of sets.values()) {
    for (let key = Math.max(0, zone.lokey); key <= Math.min(127, zone.hikey); key += 1) {
      for (let vel = Math.max(0, zone.lovel); vel <= Math.min(127, zone.hivel); vel += 1) tables[key * 128 + vel] = count * 256 + first;
    }
  }
  // Each empty key plays its nearest recorded key's zones (the lower one on a tie), layer by layer.
  if (stretch) {
    const keys = new Int16Array(128);
    for (let vel = 0; vel < 128; vel += 1) {
      let below = -1;
      for (let key = 0; key < 128; key += 1) keys[key] = tables[key * 128 + vel] ? (below = key) : below;
      let above = -1;
      for (let key = 127; key >= 0; key -= 1) {
        if (tables[key * 128 + vel]) { above = key; continue; }
        const lower = keys[key];
        const from = lower < 0 ? above : above < 0 || key - lower <= above - key ? lower : above;
        if (from >= 0) tables[key * 128 + vel] = tables[from * 128 + vel];
      }
    }
  }
  return { type: SAMPLES_MESSAGE_TYPE, id, audio, starts, lengths, rate, tables };
}
