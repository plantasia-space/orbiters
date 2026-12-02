/**
 * A Latent Generator heading a note head, on the main thread: it follows the slot's values (the axes'
 * moves included) and the voice's tonality, has the decoder worker turn each new position into a loop,
 * and hands the loop to the head's unit, where the note layer plays it as a clip of its own source
 * (`clipPlayer.ts`, LATENT_SOURCE). What it plays is also its reading, for the screen and the surface.
 *
 * One decode at a time, the newest values winning: moves that arrive while one runs fold into the next.
 * A key change re-keys the loop without decoding again; a change of major / minor (a model input) decodes.
 *
 * A voices model (Clock SPEC §10) decodes every voice at once and sends each where its `voices` says:
 * the voices routed here are this head's clip, the others one clip per dimension of the same body
 * (`setSent`), which the note heads play there (`noteHeads.ts`). One module owns the model, every knob
 * and the clock; the dimensions it sends to need no generator.
 */
import { isScaleId, scaleMask, type Tonality } from '../../sync/tonality';
import { snap } from '../notes/noteMath';
import { noteValueAt } from '../notes/timing';
import type { ClipProgram, ClipProgramNote } from '../modules/engines/faust/clipPlayer';
import type { LatentHit, LatentNote, LatentReading, LatentVoiceReading, ParamValues } from '../modules/schema';
import type { Clip, ClipNote } from '../../rack/types';
import { listParams } from '../modules/schema';
import { MODULE_MANIFEST } from '../modules/midi-effects/latentGenerator/v1/manifest';
import { GM_KEYS, STEPS, modelOf, noteKey, siblingDimension, stepsOf, voiceGrid, voiceName, voiceRoutes } from '../modules/midi-effects/latentGenerator/v1/loop';
import { isMinorMask, quantizeAxis, seedOf, tokenKey, type MelodyNote } from '../modules/midi-effects/latentGenerator/v1/decode';
import { chordKeys, qualitiesOf, voiceLoops, type VoiceDraw, type VoiceLoop, type VoiceSpec } from '../modules/midi-effects/latentGenerator/v1/voices';
import { dimensionNumeral } from '../notes/clock';
import { loadModelLibraries, modelGone, modelLibrariesLoaded, type ModelEntry } from './modelLibrary';
import { canRunModels, decodeLoop, prepareModel } from './latentDecoder';

/** A voices model's voices for another dimension: their clip, and whether they are drums only (they lead by lane). */
export interface SentVoices {
  clip: ClipProgram;
  drums: boolean;
}

/** Where the head's loop goes: its unit; and a voices model's other voices, by the dimension they play in. */
export interface LatentSink {
  setLatent(clip: ClipProgram | null): void;
  /** Every other dimension this one sends voices to now, by its id (empty: none). */
  setSent?(sent: ReadonlyMap<string, SentVoices>): void;
}

const DEFAULTS: ParamValues = Object.fromEntries(listParams(MODULE_MANIFEST).map(({ param }) => [param.key, param.default]));

/** What was decoded, before keys: drum hits, melody notes as tokens, or every voice of a voices model. */
type Decoded =
  | { kind: 'drums'; hits: readonly LatentHit[] }
  | { kind: 'melody'; notes: readonly MelodyNote[] }
  | { kind: 'voices'; voices: Readonly<Record<string, VoiceDraw>>; seed: number };

const listeners = new Set<() => void>();
/** Called whenever any Latent Generator's reading changes (what reads `latentReading` reads again). */
export function onLatentReadings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
let readingsVersion = 0;
/** Rises with every reading change: what reads the readings compares it instead of their contents. */
export const latentReadingsVersion = () => readingsVersion;
const announce = () => {
  readingsVersion += 1;
  listeners.forEach((listener) => listener());
};

const LOADING: LatentReading = Object.freeze({ state: 'loading', loop: null });
const NO_SENT: ReadonlyMap<string, SentVoices> = new Map();

export class LatentPlayer {
  private values: ParamValues = DEFAULTS;
  private bypass = false;
  private decoded: Decoded | null = null;
  /** What the decoded loop was made from, and what the next decode would be. */
  private decodedKey = '';
  private wantedKey = '';
  private busy = false;
  /** The model file whose last try failed: not tried again until the connection is back (or another model). */
  private failed = '';
  /** What the reading and the clip were last made from: a move that changes neither does nothing. */
  private publishedKey = '';
  private sentKey = '';
  private disposed = false;
  private retry: (() => void) | null = null;
  reading: LatentReading = LOADING;

  /** A voices model's clips: the one for here, and one per dimension it sends to (made with the reading). */
  private voiceClips: { here: ClipProgram | null; sent: Map<string, SentVoices> } | null = null;
  private sentKey2 = '';
  /** A voices model's loops at the knobs they were made at (Accent, Density, Temperature, Variation). */
  private loops: { key: string; voices: Record<string, VoiceLoop> } | null = null;
  private swing = 0;
  private window = STEPS;
  private entry: ModelEntry | null = null;

  constructor(private sink: LatentSink, private tonality: Tonality, readonly dimension: string) {}

  /** The slot's values as it plays them (its Rate and clock are those of every voice it sends too). */
  clockValues(): ParamValues {
    return this.values;
  }

  /** A new unit for the same head (a rebuild): it gets the loop playing now. */
  bind(sink: LatentSink): void {
    this.sink = sink;
    this.sentKey = '';
    this.sentKey2 = '';
    this.send();
  }

  /** The slot's values (as the head holds them: missing ones read as defaults) and its power. */
  update(values: ParamValues | undefined, bypass: boolean): void {
    this.values = { ...DEFAULTS, ...(values ?? {}) };
    this.bypass = bypass;
    this.refresh();
  }

  setTonality(tonality: Tonality): void {
    this.tonality = tonality;
    this.refresh();
  }

  dispose(): void {
    this.disposed = true;
    this.clearRetry();
    this.sink.setLatent(null);
    this.sink.setSent?.(NO_SENT);
  }

  /** The key and scale the melody plays in: the Orbiter's while following, else its own. */
  key(): { root: number; mask: number | null } {
    const v = this.values;
    const following = v.followTonality !== 'off';
    const root = following ? this.tonality.root : Math.round(Number(v.root) || 0);
    const scale = following ? this.tonality.scale : (isScaleId(v.scale) ? v.scale : null);
    return { root: ((root % 12) + 12) % 12, mask: scale ? scaleMask(scale) : null };
  }

  private refresh(): void {
    if (this.disposed) return;
    const entry = modelOf(this.values);
    this.entry = entry;
    if (!entry) {
      // Read once: libraries that hold no model of this kind leave it missing (never a loop of reads).
      if (modelLibrariesLoaded()) {
        this.setReading({ state: 'missing', loop: null });
        this.send();
      } else {
        this.setReading(LOADING);
        void loadModelLibraries().then(() => { if (modelLibrariesLoaded()) this.refresh(); }, () => this.unreachable(''));
      }
      return;
    }
    if (!canRunModels()) {
      this.setReading({ state: 'unsupported', loop: null });
      return;
    }
    this.wantedKey = this.decodeKey(entry);
    if (this.wantedKey !== this.decodedKey) {
      if (this.failed !== entry.file.hash) this.decode(entry);
    } else {
      this.publish(entry);
    }
  }

  private decodeKey(entry: ModelEntry): string {
    const v = this.values;
    const q = ['x', 'y', 'z'].slice(0, entry.latentDims).map((k) => quantizeAxis(v[k]));
    const shape = entry.kind === 'drums' ? `d${Math.round(Number(v.density) || 0)}`
      // Accent and Density apply to a voices model's reply (no model run): only the mode reaches it.
      : entry.kind === 'voices' ? `m${this.minor() ? 1 : 0}`
        : `a${Math.round(Number(v.accent) || 0)}m${this.minor() ? 1 : 0}`;
    return `${entry.ref}|${entry.file.hash}|${q.join(',')}|${Math.round(Number(v.variation) || 1)}|${Math.round(Number(v.temperature) || 0)}|${shape}`;
  }

  private minor(): boolean {
    const { mask } = this.key();
    return mask !== null && isMinorMask(mask);
  }

  private decode(entry: ModelEntry): void {
    if (this.busy) return;
    this.busy = true;
    const key = this.wantedKey;
    const v = this.values;
    const q = ['x', 'y', 'z'].slice(0, entry.latentDims).map((k) => quantizeAxis(v[k]));
    const variation = Math.max(1, Math.round(Number(v.variation) || 1));
    const drums = entry.kind === 'drums';
    const knobs = { temperature: Number(v.temperature) || 0, density: Number(v.density) || 0, variation, accent: Number(v.accent) || 0 };
    const seed = seedOf(`${entry.ref}|${q.join(',')}|${variation}`);
    const mode: [number, number] = this.minor() ? [0, 1] : [1, 0];
    void prepareModel(entry)
      .then(() => (entry.kind === 'voices' ? decodeLoop({
        hash: entry.file.hash, kind: 'voices', q, dims: entry.latentDims, steps: entry.steps, mode,
        voices: entry.voices ?? [], inputs: entry.inputs, decoding: entry.decoding, temperature: knobs.temperature, seed,
      }) : decodeLoop({
        hash: entry.file.hash,
        kind: entry.kind,
        q,
        dims: entry.latentDims,
        steps: entry.steps,
        width: drums ? entry.classes?.length ?? 9 : entry.vocab?.size ?? 86,
        bins: drums ? entry.outputs.velocity?.[3] ?? 8 : undefined,
        ...(drums ? {} : { mode }),
        decoding: entry.decoding,
        knobs,
        seed,
      })))
      .then((reply) => {
        if (this.disposed) return;
        this.clearRetry();
        this.failed = '';
        this.decoded = reply.kind === 'drums' ? { kind: 'drums', hits: reply.hits }
          : reply.kind === 'voices' ? { kind: 'voices', voices: reply.voices, seed } : { kind: 'melody', notes: reply.notes };
        this.loops = null;
        this.decodedKey = key;
        return true;
      }, (error: unknown) => {
        if (this.disposed) return false;
        // A deleted model: the slot resolves to its replacement (loop.ts), so look again at once.
        if (modelGone(entry.file.hash)) return true;
        console.warn('[latent] the model did not run', error);
        this.unreachable(entry.file.hash);
        return false;
      })
      .then((ran) => {
        this.busy = false;
        // Moves made meanwhile decode now; a failure waits for the connection (or another model).
        if (ran && !this.disposed) this.refresh();
      });
  }

  /** No connection (or the files wouldn't come): silent, and tried again once the connection is back. */
  private unreachable(hash: string): void {
    this.failed = hash;
    this.decoded = null;
    this.decodedKey = '';
    this.publishedKey = '';
    this.setReading({ state: 'offline', loop: null });
    this.send();
    if (!this.retry && typeof window !== 'undefined') {
      const again = () => { this.clearRetry(); this.failed = ''; this.refresh(); };
      window.addEventListener('online', again);
      this.retry = () => window.removeEventListener('online', again);
    }
  }

  private clearRetry(): void {
    this.retry?.();
    this.retry = null;
  }

  /** The decoded loop with its keys, as the reading and as the unit's clip. */
  private publish(entry: ModelEntry): void {
    const decoded = this.decoded;
    if (!decoded || decoded.kind !== entry.kind) return;
    if (decoded.kind === 'voices') {
      this.publishVoices(entry, this.voiceLoopsNow() ?? {});
      return;
    }
    this.voiceClips = null;
    this.swing = 0;
    this.window = entry.steps || STEPS;
    const v = this.values;
    const { root, mask } = this.key();
    const notes = entry.kind === 'drums' ? Array.from({ length: entry.classes?.length ?? 9 }, (_, i) => v[noteKey(i)]).join(',') : '';
    const made = `${this.decodedKey}|${root}|${mask}|${v.octave}|${v.length}|${v.rate}|${this.bypass}|${notes}`;
    if (made === this.publishedKey) return;
    this.publishedKey = made;
    let loop: LatentReading['loop'];
    if (decoded.kind === 'drums') {
      loop = { kind: 'drums', hits: decoded.hits };
    } else {
      const minor = this.minor();
      const octave = Math.round(Number(v.octave) || 0);
      const fit = mask === null ? undefined : (key: number) => snap('down', root, mask, key).key;
      loop = { kind: 'melody', notes: decoded.notes.map(([s, len, token, vel]): LatentNote => [s, len, tokenKey(token, root, minor, octave, fit), vel]) };
    }
    this.setReading({ state: 'ready', loop, steps: this.window });
    this.send();
  }

  /** Every voice's loop of the last decode, at this one's knobs (made again only when a knob moved). */
  private voiceLoopsNow(): Record<string, VoiceLoop> | null {
    const decoded = this.decoded;
    if (decoded?.kind !== 'voices') return null;
    const v = this.values;
    const knobs = {
      temperature: Number(v.temperature) || 0, density: Number(v.density) || 0,
      variation: Math.max(1, Math.round(Number(v.variation) || 1)), accent: Number(v.accent) || 0,
    };
    const key = `${this.decodedKey}|${knobs.density}|${knobs.accent}`;
    if (this.loops?.key !== key) this.loops = { key, voices: voiceLoops(decoded.voices, this.entry?.decoding ?? {}, knobs, decoded.seed) };
    return this.loops.voices;
  }

  /**
   * Every voice of this one's decode, keyed in its key and mode, in its Octave and lane keys: the reading
   * lists them all with where each plays; the voices routed here are this head's clip, the others one clip
   * per dimension they go to, at this one's Rate and Length (one rhythm).
   */
  private publishVoices(entry: ModelEntry, decoded: Readonly<Record<string, VoiceLoop>>): void {
    const v = this.values;
    const here = dimensionNumeral(this.dimension);
    const routes = voiceRoutes(entry.voices ?? [], v.voices, here);
    const { root, mask } = this.key();
    const minor = mask !== null && isMinorMask(mask);
    const octave = Math.round(Number(v.octave) || 0);
    const lanes = Array.from({ length: 9 }, (_, i) => v[noteKey(i)]).join(',');
    const made = `${this.loops?.key ?? this.decodedKey}|${JSON.stringify(routes)}|${root}|${mask}|${octave}|${v.length}|${v.rate}|${this.bypass}|${lanes}`;
    if (made === this.publishedKey && this.reading.state === 'ready') return;
    this.publishedKey = made;
    const window = entry.steps || STEPS;
    const swing = Number(entry.swing) || 0;
    const voices = routes.flatMap(({ id, to }) => {
      const spec = entry.voices?.find((s) => s.id === id);
      const loop = spec && decoded[id] ? keyedVoice(spec, decoded[id], root, minor, octave, mask) : null;
      return spec ? [{ id, name: voiceName(spec), kind: spec.kind, to, loop }] : [];
    });
    // One grid for the clips the engine plays and the playhead the reading shows.
    const grid = voiceGrid(voices, stepsOf(v, window));
    const byDimension = voiceClips(voices, v, entry, this.dimension, window, swing, grid);
    const sent = new Map<string, SentVoices>();
    byDimension.forEach((at, numeral) => { if (numeral !== here) sent.set(siblingDimension(this.dimension, numeral), at); });
    this.voiceClips = { here: byDimension.get(here)?.clip ?? null, sent };
    this.window = window;
    // The loop here, as the screen's playhead and the clock's onsets read it: drums only stay drums
    // (they lead by lane), as `voiceClips` marks a dimension that gets drums only.
    const mine = voices.filter((voice) => voice.to === here && voice.loop);
    this.swing = mine.some((voice) => voice.kind === 'line') ? swing : 0;
    const drumsOnly = mine.length > 0 && mine.every((voice) => voice.loop!.kind === 'drums');
    const loop: LatentReading['loop'] = !mine.length ? null
      : drumsOnly ? { kind: 'drums', hits: mine.flatMap((voice) => (voice.loop!.kind === 'drums' ? voice.loop!.hits : [])) }
        : { kind: 'melody', notes: mine.flatMap((voice) => (voice.loop!.kind === 'melody' ? voice.loop!.notes : drumNotes(voice.loop!.hits, v, entry))) };
    this.setReading({ state: 'ready', loop, steps: window, ...(this.swing ? { swing: this.swing } : {}), voices, grid });
    this.send();
  }

  private setReading(reading: LatentReading): void {
    const was = this.reading;
    if (was.state === reading.state && was.loop === reading.loop && was.voices === reading.voices && was.grid === reading.grid) return;
    if (reading.state === was.state && JSON.stringify(reading.loop) === JSON.stringify(was.loop)
      && JSON.stringify(reading.voices) === JSON.stringify(was.voices) && JSON.stringify(reading.grid) === JSON.stringify(was.grid)) return;
    this.reading = reading;
    announce();
  }

  /** The unit's clip (the loop cut to Length, its keys) and a voices model's other dimensions' clips; nothing while Idle or not ready. */
  private send(): void {
    const playing = !this.bypass && this.reading.state === 'ready';
    const voices = this.voiceClips;
    const clip = !playing ? null : voices ? voices.here : clipOf(this.reading.loop, this.values, this.entry, this.dimension, this.window, this.swing);
    const key = clip ? JSON.stringify(clip) : '';
    if (key !== this.sentKey) {
      this.sentKey = key;
      this.sink.setLatent(clip);
    }
    const sent = playing && voices ? voices.sent : NO_SENT;
    const sentKey = JSON.stringify([...sent]);
    if (sentKey === this.sentKey2) return;
    this.sentKey2 = sentKey;
    this.sink.setSent?.(sent);
  }

}

/** A voice's loop with its keys: drums as hits, chords as their tones (held pad), a line on its own base key. */
function keyedVoice(spec: VoiceSpec, decoded: VoiceLoop, root: number, minor: boolean, octave: number, mask: number | null): LatentReading['loop'] {
  if (decoded.kind === 'drums') return { kind: 'drums', hits: decoded.hits };
  if (decoded.kind === 'chords') {
    const qualities = qualitiesOf(spec);
    return { kind: 'melody', notes: decoded.chords.flatMap(([s, len, token, vel]) => chordKeys(token, root, minor, octave, qualities).map((key): LatentNote => [s, len, key, vel])) };
  }
  const fit = mask === null ? undefined : (key: number) => snap('down', root, mask, key).key;
  return { kind: 'melody', notes: decoded.notes.map(([s, len, token, vel]): LatentNote => [s, len, tokenKey(token, root, minor, octave, fit, spec.baseMidi ?? 48), vel]) };
}

/**
 * A voices model's clips by the numeral of the dimension they play in: each dimension's voices together,
 * each with its own feel (swing on lines only), at the generator's Rate and Length.
 */
export function voiceClips(
  voices: readonly LatentVoiceReading[], values: ParamValues, entry: ModelEntry | null, dimension: string, window: number, swing: number,
  grid: readonly number[] = voiceGrid(voices, stepsOf(values, window)),
): Map<string, SentVoices> {
  const found = new Map<string, { notes: ClipProgramNote[]; loopLength: number; drums: boolean }>();
  for (const voice of voices) {
    if (!voice.to || !voice.loop) continue;
    const clip = clipOf(voice.loop, values, entry, '', window, voice.kind === 'line' ? swing : 0);
    if (!clip) continue;
    const at = found.get(voice.to) ?? { notes: [], loopLength: clip.loopLength, drums: true };
    // Ids stay `<step>.<…>` (the clock reads a note's step, a drum's lane, from them): drums as made
    // (`<step>.<lane>`), the others with their voice after, so two voices on one key stay apart.
    at.notes.push(...clip.notes.map((n) => (voice.kind === 'drums' ? n : { ...n, id: `${n.id}.${voice.id}` })));
    at.drums &&= voice.kind === 'drums';
    found.set(voice.to, at);
  }
  return new Map([...found].map(([numeral, at]) => [numeral, {
    clip: { notes: at.notes.sort((a, b) => a.start - b.start), loopStart: 0, loopLength: at.loopLength, looping: true, seed: 0, dimension: siblingDimension(dimension, numeral), grid },
    drums: at.drums,
  }]));
}

/** Drum hits as notes on their lane keys (a dimension that plays the drums with other voices). */
function drumNotes(hits: readonly LatentHit[], values: ParamValues, entry: ModelEntry | null): LatentNote[] {
  return hits.map(([s, lane, vel]): LatentNote => [s, 1, Math.round(Number(values[noteKey(lane)] ?? entry?.classes?.[lane]?.gmPitch ?? GM_KEYS[lane] ?? 36)), vel]);
}

/**
 * The loops as the piano rolls keep them (To piano roll), by the dimension that plays each: the same
 * notes the note layer plays, editable. A one-voice model's is `dimension`'s; a voices model's, every
 * dimension it sends to (its own included), so each piano roll plays on once the generator is Idle.
 */
export function latentClips(
  reading: LatentReading, values: ParamValues, entry: ModelEntry | null, dimension = '', plays: (numeral: string) => boolean = () => true,
): Map<string, Clip> {
  const window = reading.steps ?? STEPS;
  // Only where the voices play (`plays`): a dimension that can't take them keeps its piano roll.
  const programs: Array<[string, ClipProgram | null]> = reading.voices
    ? [...voiceClips(reading.voices, values, entry, dimension, window, Number(entry?.swing) || 0)]
      .filter(([numeral]) => numeral === dimensionNumeral(dimension) || plays(numeral))
      .map(([numeral, sent]) => [siblingDimension(dimension, numeral), sent.clip])
    : [[dimension, clipOf(reading.loop, values, entry, '', window, reading.swing ?? 0)]];
  const clips = new Map<string, Clip>();
  for (const [at, program] of programs) {
    const clip = program && pianoClip(program);
    if (clip) clips.set(at, clip);
  }
  return clips;
}

/** A clip program as the piano roll keeps it: velocities 1 … 127. */
function pianoClip(program: ClipProgram): Clip | null {
  const notes = program.notes.map((n, i): ClipNote => ({
    id: `latent-${i + 1}`, pitch: n.pitch, start: n.start, length: n.length, velocity: Math.max(1, Math.min(127, Math.round(n.velocity * 127))),
  }));
  return { notes, loopStart: 0, loopLength: program.loopLength };
}

/** A step of the loop, in beats: its Rate's note value (a sixteenth, as made, by default). */
const stepOf = (values: ParamValues): number => {
  const value = noteValueAt(values.rate);
  return value.n / value.d;
};

/**
 * A loop as the note layer plays it: a clip from beat 0, as long as its Length (in its window), every
 * note on every pass. A drum hit early on the first step (its timing below 0) plays at the end of the
 * loop before. `swing` (a voices model's lines): a note starting or ending on the 16th before a beat
 * moves by that many steps there.
 */
export function clipOf(loop: LatentReading['loop'], values: ParamValues, entry: ModelEntry | null, dimension = '', window = STEPS, swing = 0): ClipProgram | null {
  if (!loop) return null;
  const steps = stepsOf(values, window);
  const step = stepOf(values);
  const loopLength = steps * step;
  const notes: ClipProgramNote[] = [];
  if (loop.kind === 'drums') {
    for (const [s, lane, vel, off = 0] of loop.hits) {
      if (s >= steps) continue;
      const fallback = entry?.classes?.[lane]?.gmPitch ?? GM_KEYS[lane] ?? 36;
      const pitch = Math.round(Number(values[noteKey(lane)] ?? fallback));
      let start = (s + off) * step;
      if (start < 0) start += loopLength;
      notes.push({ id: `${s}.${lane}`, pitch, start, length: step, velocity: vel / 127, chance: 1 });
    }
  } else {
    const swung = (at: number) => (swing && at % 4 === 3 ? at + swing : at);
    for (const [s, len, key, vel = 100] of loop.notes) {
      if (s >= steps) continue;
      const start = swung(s);
      const end = swung(Math.min(s + len, steps));
      notes.push({ id: `${s}.${key}`, pitch: key, start: start * step, length: Math.max(end - start, 0) * step, velocity: vel / 127, chance: 1 });
    }
  }
  notes.sort((a, b) => a.start - b.start);
  return { notes, loopStart: 0, loopLength, looping: true, seed: 0, dimension };
}
