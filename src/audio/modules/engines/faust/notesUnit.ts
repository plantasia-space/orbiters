/**
 * A FAUST instrument that plays notes, as a running unit: the main-thread side of its note port.
 *
 * It decides nothing about lanes. Every note goes to the worklet as a timed message, where the note
 * layer (`noteVoicesProcessor.ts`) allocates, steals and writes lanes on their own frames. What stays
 * here is what only the main thread knows: which keys are still down, so a rebuilt program can strike
 * them again.
 *
 * The artifact is the instrument alone, or a composed note head (`noteHead.ts`): its generator and
 * MIDI effects and the instrument in one program, each in its slot group. Then `instrumentSlot` says
 * where the instrument's own controls are, and `setSlotParam` reaches a note module's (its `bypass`
 * too).
 */
import type { DrumPattern, ParamValue, ParamValues } from '../../../../rack/types';
import type { InstrumentLocks, NoteExpression, NoteOff, NoteOn, NotesInstrumentUnit } from '../../instrumentHost';
import type { FaustArtifact, FaustUiItem } from './faustArtifact';
import { createFaustNode, disposeFaustNode, type FaustContext } from './faustHost';
import type { MusicalTimeFeed } from './musicalTimeFeed';
import { createTimedWrites, type TimedParam, type TimedWrite } from './timedWrites';
import { notesRoomSeed, onNotesRoomSeed } from '../../../notes/notesRoom';
import { tunedPitch } from '../../../notes/noteVoices';
import { DEFAULT_TONALITY, scaleMask, type Tonality } from '../../../../sync/tonality';
import { slotGroupId } from 'entangled-worlds-orbiters-shared/faust';
import { LEGATO_KEY, MONO_KEY, RELEASE_KEY } from '../../schema';
import {
  fixedPaths, KIT_HITS_MESSAGE_TYPE, NOTE_MESSAGE_TYPE, TAP_MESSAGE_TYPE, tapAddresses, VALUE_MESSAGE_TYPE,
  type KitHitsMessage, type NoteOp, type TapMessage, type TapPlace, type ValueMessage, type ValueOp,
} from './noteVoicesProcessor';
import type { KitPad } from '../../schema';
import {
  CLIP_MESSAGE_TYPE, CLIP_NOTES_MESSAGE_TYPE, CLIP_SOURCE, CLIP_SWAP_MESSAGE_TYPE, LATENT_MESSAGE_TYPE, type ClipNotesMessage, type ClipProgram, type ClipSwapMessage,
} from './clipPlayer';
import { DRUMS_MESSAGE_TYPE, DRUMS_READING_TYPE, type DrumsReading } from './drumPlayer';
import { drumParams, drumProgram, slotNumber } from '../../midi-effects/drumSequencer/v1/drums';
import { CLOCK_MESSAGE_TYPE, CLOCK_READING_TYPE, type ClockLead, type ClockReadingMessage, type ClockSetup } from './clockPlayer';
import { clipHitsBetween, drumHitsBefore, stepsHitBeats, walkKey, type ClockLanes } from '../../../notes/clock';
import { beatsAt } from './musicalTime';
import { SAMPLES_READY_TYPE, type SamplesMessage, type SamplesReady } from './samplesProcessor';

/** Every notes instrument's amplitude envelope has a Release, in ms: the allocator counts it. */

const NO_LOCKS: InstrumentLocks = Object.freeze({});
/** The bypass fade, as a time constant (seconds). */
const FADE = 0.01;

export interface FaustNotesUnitOptions {
  context: FaustContext;
  artifact: FaustArtifact;
  /** The head dimension it plays in: the note ledger records it. */
  dimension: string;
  values?: ParamValues;
  /** A composed note head: the instrument's slot index in it. Absent = the artifact is the instrument. */
  instrumentSlot?: number;
  /** The voice's transport, for a generator that steps on it (`ps_time.lib`). */
  musicalTime?: MusicalTimeFeed | null;
  /** The tonality the voice plays in (Deck.tonality), for a module that follows it; `setTonality` after. */
  tonality?: Tonality;
  /** More options for the node's processor (a Sampler's capacity, `samplesProcessor.ts`). */
  processorOptions?: Record<string, unknown>;
  /** The instrument's release times (ms keys; default the kit's `release`): a voice is busy for the longest. */
  releaseKeys?: readonly string[];
  /** The processor failed (it could not be built, or threw while rendering): the node is silent for good. */
  onProcessorError?: () => void;
}

/** The controls the engine writes with this `ps_notes` tag (`room`: one seed per module that draws). */
function taggedItems(ui: readonly FaustUiItem[] | undefined, tag: string): FaustUiItem[] {
  const found: FaustUiItem[] = [];
  const walk = (items: readonly FaustUiItem[]) => items.forEach((item) => {
    if (item.items) walk(item.items);
    const meta = item.meta as Array<Record<string, string>> | undefined;
    if (item.address && meta?.some((entry) => entry.ps_notes === tag)) found.push(item);
  });
  walk(ui ?? []);
  return found;
}

/** A carried state's counts per slot (Velocity's pitch classes), and where each wraps (ps_notes.lib, `carry`). */
const CARRY_COUNTS = 12;
const CARRY_WRAP = 4096;

/** The tonality pair's labels in ps_notes.lib. */
const TONALITY_ROOT = 'psTonalityRoot';
const TONALITY_MASK = 'psTonalityMask';

export interface FaustNotesUnit extends NotesInstrumentUnit {
  /** The notes still held, oldest first: what a rebuild strikes again in the new program. */
  heldNotes(): NoteOn[];
  /**
   * What sounds on it now, for the screens: the notes held plus the clip's, which the worklet plays
   * and reports (a rebuild never strikes those again: the clip plays on in the new program).
   */
  soundingNotes(): NoteOn[];
  /** A composed note head: one of a note module's controls (or its `bypass`), by slot index. */
  setSlotParam(slot: number, key: string, value: number): void;
  /**
   * Some of a note module's controls, written together from beat `atBeat` on (a pattern switch on the
   * launch grid): on the sample while the transport runs, at once while it is stopped or the beat is
   * behind. `done` is called once they are in force. Null takes back the write still waiting.
   */
  launchSlot(slot: number, values: Readonly<Record<string, number>> | null, atBeat?: number, done?: (inForce?: boolean) => void): void;
  /** The tonality changed: every module that follows it plays in it from its next note. */
  setTonality(tonality: Tonality): void;
  /** The last few notes struck on it, oldest first, stamped with when they sound: display only. */
  recentNotes(): readonly RecentNote[];
  /** A note held across a rebuild, struck again in the new program: it plays, but is no new note. */
  restrike(note: NoteOn): void;
  /** The piano roll's clip, played from the transport's beat on the audio thread; null stops it. A swap waiting stays. */
  setClip(clip: ClipProgram | null): void;
  /**
   * A launch: `clip` takes over from beat `atBeat` on, on the sample (at once when the beat is behind or
   * the transport is stopped; null: a stop). `done` once it is in force, or with false when it is let go
   * unmade (replaced, taken back, or the unit gone). One waits at a time.
   */
  swapClip(clip: ClipProgram | null, atBeat: number, done?: (inForce?: boolean, fromBeat?: number) => void): void;
  /** The launch waiting, taken back. */
  cancelClipSwap(): void;
  /** A Latent Generator's loop, played as a clip of its own; null stops it. */
  setLatent(clip: ClipProgram | null): void;
  /** A Drum Sequencer leading the head (its slot, beats, values and power), or none. */
  setDrums(drums: DrumsSlot | null): void;
  /** Some of its values changed. */
  setDrumValues(values: ParamValues): void;
  setDrumPattern(pattern: DrumPattern): void;
  setDrumBypass(bypass: boolean): void;
  /**
   * The note module at `slot` steps on another dimension's hits (its Rate's clock): the source (a Drum
   * Sequencer, a clip or a Latent loop, a Step Sequencer), the lanes it clocks on, and the module's own
   * note value in beats (the span when no hit comes within two bars). Null: it steps on its note value.
   */
  setClock(slot: number, clock: ClockSlot | null): void;
  /** The clock source's values, beats, power or clip changed (the source's own unit is told separately). */
  setClockValues(slot: number, values: ParamValues): void;
  setClockPattern(slot: number, pattern: DrumPattern): void;
  setClockBypass(slot: number, bypass: boolean): void;
  setClockClip(slot: number, clip: ClipProgram | null): void;
  /** A clocked module's last hit (its step, the beat it struck on, the span to the next), or null off the clock. Display only. */
  clockReading(slot: number): ClockReading | null;
  /** What its player last read back (the step playing, the voices struck), or null. Display only. */
  drumsReading(): DrumsView | null;
  /**
   * The notes at a point of the chain, as the program's taps report them: after the note module at
   * that slot index. Null where the program has no tap (the entry, an instrument alone on its own
   * artifact): the main thread knows what it sends in.
   */
  hopNotes(place: TapPlace): HopNotes | null;
  /**
   * The counts its note modules carry into a room (ps_notes.lib, `carry`: Velocity's notes per pitch
   * class), by slot index, as the unit last reported them. Empty when none keeps any.
   */
  carried(): Readonly<Record<number, readonly number[]>>;
  /** Set a slot's carried counts (a join snapshot's, or the old program's across a rebuild): it reads on from them. */
  carry(slot: number, counts: readonly number[]): void;
  /**
   * A Sampler's instrument for the node (its buffers are handed over, not copied). Resolves with null
   * once it plays, or why it doesn't.
   */
  loadSamples(message: SamplesMessage): Promise<string | null>;
  /**
   * How long a voice may sound after its note-off beyond its release (a one-shot plays to the end of
   * its zone): the allocator keeps it busy that much longer.
   */
  setVoiceTail(seconds: number): void;
  /**
   * A kit's pads (`notesMode: 'kit'`): what each strike writes into its lane, its busy time and choke
   * group. From the first call the unit plays one-shots: nothing is held, a strike sounds for its pad's
   * busy time, and the worklet reports every strike (a Drum Sequencer's too) for the screens.
   */
  setKit(pads: readonly KitPad[]): void;
  /**
   * Its keys are sounds, not pitches (a Sampler playing a kit): a note's tune then stays apart from its
   * key, which still picks the sound. Only an instrument with a tune control per lane takes it.
   */
  setTuned(on: boolean): void;
  /** What it sounds now: a kit's struck pads for their busy time; otherwise `soundingNotes()`. Display only. */
  ringingNotes(): NoteOn[];
  /** A kit: the longest its strikes ring now (seconds); 0 for any other instrument. */
  kitRing(): number;
  /** A rebuild or a removal: its Drum Sequencer stops; a kit takes no more strikes and lets its ring out, any other instrument releases its notes. */
  retire(): void;
}

/** A Drum Sequencer's reading as a screen takes it (`performance.now()` times). */
export interface DrumsView {
  beat: number;
  step: number;
  /**
   * The voices struck lately (within {@link DRUMS_STRUCK_MS}), kept across readings: a strike's block
   * can be followed a few ms later by a step's reading with none, and a screen reads far less often.
   */
  hits: number[];
  /** When each of `hits` struck, in the same order. */
  hitAt: number[];
  mutes: number;
  /** When the last of them struck. */
  at: number;
}

/** How long a voice struck stays in the readings. */
export const DRUMS_STRUCK_MS = 160;

/** A Drum Sequencer as the head runs it. */
export interface DrumsSlot {
  slotId: string;
  pattern: DrumPattern;
  values: ParamValues;
  bypass: boolean;
}

/** A clocked module's last hit, as its screen reads it: the step, the beat it struck on, the span in beats. */
export interface ClockReading { count: number; beat: number; span: number }

/** A clock's source as the head knows it: a Drum Sequencer, a clip or a Latent loop, a Step Sequencer. */
export type ClockSourceSlot =
  | { kind: 'drums'; drums: DrumsSlot }
  | { kind: 'clip'; clip: ClipProgram | null }
  /** `slot`: its place among its head's note modules (its draws' stream, the composed `SLOT`). */
  | { kind: 'steps'; values: ParamValues; slot: number; bypass: boolean };

/** A note module's clock as the head runs it: its source and the lanes it follows. */
export interface ClockSlot {
  /** The source's dimension. */
  dimension: string;
  source: ClockSourceSlot;
  lanes: ClockLanes;
  /** The follower's note value, in beats. */
  fallbackBeats: number;
  /** The follower's restart line, in beats (the Arpeggiator's Restart); 0 none. */
  windowBeats: number;
  /** A following Step Sequencer's values: the hits walk its steps that are on. */
  walk?: ParamValues | null;
  /** Play on hits: its own note value, each step only where a hit lands inside it. */
  gate?: boolean;
}

/** Which source a clock follows: the same key, the same source (its data may change). */
const clockKey = ({ dimension, source, lanes, gate }: ClockSlot) =>
  `${gate ? 'gate|' : ''}${dimension}|${source.kind}|${source.kind === 'drums' ? source.drums.slotId : source.kind === 'steps' ? source.slot : ''}|${lanes === 'notes' ? lanes : lanes.join()}`;

/** The notes at one point of the chain: those sounding there now, and the last few that began. */
export interface HopNotes {
  sounding: readonly RecentNote[];
  recent: readonly RecentNote[];
}

/**
 * A note as a MIDI effect's screen sees it arrive: its key into the head, its velocity (0 … 1) and
 * when it sounds (ms on `performance.now()`'s clock; a note scheduled ahead is stamped ahead).
 */
export interface RecentNote {
  key: number;
  velocity: number;
  at: number;
  /** When its key went up (ms, the same clock), once known; absent while it is held. */
  off?: number;
}

/** Two pad lists alike: the same keys in the same order, every lane value, busy time and choke equal. */
export function samePads(was: ReadonlyMap<number, KitPad>, next: readonly KitPad[]): boolean {
  if (was.size !== next.length) return false;
  return next.every((pad) => {
    const old = was.get(pad.key);
    // A definition that keeps an unchanged pad's object: alike at a glance.
    if (old === pad) return true;
    if (!old || old.busy !== pad.busy || old.choke !== pad.choke) return false;
    const keys = Object.keys(pad.lanes);
    return keys.length === Object.keys(old.lanes).length && keys.every((k) => old.lanes[k] === pad.lanes[k]);
  });
}

/**
 * How many notes a head remembers for the screens (the Strip shows the last three landings): enough
 * for every voice of a drum step reported in one block (a screen reads far less often).
 */
const RECENT = 32;

export function createFaustNotesUnit({
  context, artifact, dimension, values = {}, instrumentSlot, musicalTime = null, tonality = DEFAULT_TONALITY, processorOptions,
  releaseKeys = [RELEASE_KEY], onProcessorError,
}: FaustNotesUnitOptions): FaustNotesUnit {
  const node = createFaustNode(context, artifact, { musicalTime: musicalTime?.current(), lfoBank: musicalTime?.lfoBank(), processorOptions });
  // Every notes instrument hears the transport: its note layer plays the clip from the beat.
  const detachTime = musicalTime?.attach(node, artifact.dspMeta, { always: true }) ?? (() => {});
  const output = context.createGain();
  node.connect(output);
  const held = new Map<string, NoteOn>();
  const recent: RecentNote[] = [];
  /** The remembered notes still held, by id: their key-up is stamped on them. */
  const recentHeld = new Map<string, RecentNote>();
  /**
   * The clip's notes sounding, as the worklet reports them. A note's off is reported with its on, at
   * the frame it will end: kept as `endsAt` (context seconds), so the note reads held until then.
   */
  const clipHeld = new Map<string, NoteOn & { endsAt?: number }>();
  /** By place in the chain: the notes sounding on each lane there, and the last few that began. */
  const hops = new Map<TapPlace, { lanes: Map<number, RecentNote>; recent: RecentNote[]; read: HopNotes | null }>();
  // Every place the program taps, known from the start: quiet until a note passes.
  tapAddresses(artifact.dspMeta?.ui).forEach(({ place }) => {
    if (!hops.has(place)) hops.set(place, { lanes: new Map(), recent: [], read: null });
  });
  let bypass = 0;
  let disposed = false;
  /** A kit's pads by key, once it is one; and each pad's last strike, sounding until `endsAt` (context seconds). */
  let kitPads: Map<number, KitPad> | null = null;
  /** A note's tune stays apart from its key (`setTuned`), where the program has tune controls. */
  let tuned = false;
  const takesTunes = taggedItems(artifact.dspMeta?.ui, 'tune').length > 0;
  /** The pitch a note sounds at, for the screens: its key where the tune stays apart, else the key moved by it. */
  const soundsAt = (note: NoteOn): number => (note.tune && !(tuned && takesTunes) ? tunedPitch(note.pitch, note.tune) : note.pitch);
  const kitSounding = new Map<number, NoteOn & { endsAt: number }>();
  let kitHitCount = 0;

  const now = () => context.currentTime;
  const wallAt = (time: number) => (typeof performance === 'undefined' ? Date.now() : performance.now()) + (time - now()) * 1000;
  const remember = (id: string, pitch: number, velocity: number, time: number) => {
    const note: RecentNote = { key: pitch, velocity, at: wallAt(Math.max(time, now())) };
    recent.push(note);
    // The same id struck again with no off between: the earlier note ends here.
    const earlier = recentHeld.get(id);
    if (earlier) earlier.off = note.at;
    recentHeld.delete(id);
    recentHeld.set(id, note);
    if (recent.length > RECENT) {
      // A note pushed off the screens is no longer followed.
      const gone = recent.shift();
      recentHeld.forEach((held, heldId) => { if (held === gone) recentHeld.delete(heldId); });
    }
  };
  /** A remembered note's key went up at `time` (context seconds); null: every one. */
  const released = (id: string | null, time: number) => {
    const off = wallAt(Math.max(time, now()));
    if (id === null) {
      recentHeld.forEach((note) => { note.off = off; });
      recentHeld.clear();
      return;
    }
    const note = recentHeld.get(id);
    if (!note) return;
    note.off = off;
    recentHeld.delete(id);
  };
  // The clip's notes, struck on the audio thread: remembered for the screens like the keys' notes.
  const onClipNotes = (event: MessageEvent) => {
    const message = event.data as ClipNotesMessage | null;
    if (message?.type !== CLIP_NOTES_MESSAGE_TYPE) return;
    const source = message.source ?? CLIP_SOURCE;
    // Notes past their end leave here too, so nothing piles up while no screen reads them.
    const at = now();
    clipHeld.forEach((held, id) => { if (held.endsAt !== undefined && held.endsAt <= at) clipHeld.delete(id); });
    for (const note of message.notes) {
      if (note.op === 'on') {
        clipHeld.set(note.id, { id: note.id, pitch: note.pitch, velocity: note.velocity, time: note.time, source });
        // A kit's strikes are remembered as the worklet reports them (a key that is no pad never sounds).
        if (!kitPads) remember(note.id, note.pitch, note.velocity, note.time);
      } else if (note.op === 'off') {
        released(note.id, note.time);
        const sounding = clipHeld.get(note.id);
        if (sounding && note.time > now()) sounding.endsAt = note.time;
        else clipHeld.delete(note.id);
      } else {
        // A player's release ends its own notes only (the clip stopping leaves the drums sounding).
        clipHeld.forEach((held, id) => {
          if (held.source !== source) return;
          released(id, note.time);
          clipHeld.delete(id);
        });
      }
    }
  };
  node.port.addEventListener('message', onClipNotes);
  // A launch: one waits at a time, answered by its ticket once the worklet has made it.
  let clipTicket = 0;
  type ClipSwapTicket = { ticket: number; done?: (inForce?: boolean, fromBeat?: number) => void };
  let clipSwap: ClipSwapTicket | null = null;
  // The launches newer ones replaced: the worklet may have made one already, its answer still on its
  // way. If that answer comes, it is said (it plays until the newer one is made); older ones go with it.
  const supersededSwaps = new Map<number, ClipSwapTicket>();
  const letSwapGo = () => {
    const was = clipSwap;
    clipSwap = null;
    supersededSwaps.clear();
    was?.done?.(false);
  };
  const onClipSwapped = (event: MessageEvent) => {
    const message = event.data as ClipSwapMessage | null;
    if (message?.type !== CLIP_SWAP_MESSAGE_TYPE) return;
    for (const [ticket, beat] of message.made) {
      const superseded = supersededSwaps.get(ticket);
      if (superseded) {
        for (const older of [...supersededSwaps.keys()]) if (older <= ticket) supersededSwaps.delete(older);
        superseded.done?.(true, beat);
      } else if (clipSwap?.ticket === ticket) {
        const { done } = clipSwap;
        clipSwap = null;
        supersededSwaps.clear();
        done?.(true, beat);
      }
    }
  };
  node.port.addEventListener('message', onClipSwapped);
  // What the taps saw change: kept per place for the meters and screens.
  const onTaps = (event: MessageEvent) => {
    const message = event.data as TapMessage | null;
    if (message?.type !== TAP_MESSAGE_TYPE) return;
    const at = wallAt(message.time);
    for (const { place, lane, op, key, vel } of message.events) {
      const hop = hops.get(place);
      if (!hop) continue;
      hop.read = null;
      if (op === 'off') {
        const ended = hop.lanes.get(lane);
        if (ended) ended.off = at;
        hop.lanes.delete(lane);
        continue;
      }
      const note = { key, velocity: vel / 127, at };
      hop.lanes.set(lane, note);
      hop.recent.push(note);
      if (hop.recent.length > RECENT) hop.recent.shift();
    }
  };
  node.port.addEventListener('message', onTaps);
  // A kit's strikes, wherever they came from (keys, the clip, a Drum Sequencer): what its screen lights.
  const onKitHits = (event: MessageEvent) => {
    const message = event.data as KitHitsMessage | null;
    if (message?.type !== KIT_HITS_MESSAGE_TYPE || !kitPads) return;
    for (const [key, velocity, time] of message.hits) {
      // A pad made Empty since its strike was queued: nothing to light.
      if (!kitPads.has(key)) continue;
      const id = `kit:${kitHitCount += 1}`;
      remember(id, key, velocity, time);
      released(id, time);
      // A strike chokes the rest of its group: they go dark with it.
      const choke = kitPads.get(key)?.choke ?? 0;
      if (choke) kitSounding.forEach((_, other) => { if (other !== key && kitPads!.get(other)?.choke === choke) kitSounding.delete(other); });
      kitSounding.set(key, { id, pitch: key, velocity, time, source: 'kit', endsAt: time + (kitPads.get(key)?.busy ?? 0) });
    }
  };
  node.port.addEventListener('message', onKitHits);
  node.port.start();
  // A processor that throws goes silent for good: say so, and end any load waiting on it.
  let broken: string | null = null;
  const stopped = new Set<(reason: string) => void>();
  node.addEventListener?.('processorerror', (event) => {
    broken = 'the audio node stopped';
    console.warn('[notesUnit] the worklet processor failed', event);
    stopped.forEach((end) => end(broken!));
    stopped.clear();
    if (!disposed) onProcessorError?.();
  });
  // A released head's fixed controls are not AudioParams (`FIXED_META`): their values go as one message
  // per turn of the main thread, applied as it arrives between two blocks (a render callback or so after
  // an AudioParam's change would land: nothing in play moves them) or on a planned frame, to the sample,
  // and held to range in the worklet.
  const fixed = new Set(fixedPaths(artifact.dspMeta));
  let valueOps: ValueOp[] = [];
  const flushValues = () => {
    if (!valueOps.length) return;
    const ops = valueOps;
    valueOps = [];
    if (!disposed) node.port.postMessage({ type: VALUE_MESSAGE_TYPE, ops } satisfies ValueMessage);
  };
  // Every other message the unit posts goes after the values queued before it: a note struck right
  // after a write (a rebuild strikes its held notes again) plays with them.
  const post = (message: unknown, transfer?: Transferable[]) => {
    flushValues();
    if (transfer) node.port.postMessage(message, transfer);
    else node.port.postMessage(message);
  };
  const send = (op: NoteOp) => {
    if (!disposed) post({ type: NOTE_MESSAGE_TYPE, ...op });
  };
  // The allocator counts a voice busy for its release, plus a one-shot's tail.
  let releaseSeconds: number | null = null;
  // Each release key's last value: a second amp's release counts as much as the first's.
  const releases = new Map<string, number>();
  let tailSeconds = 0;
  const sendRelease = () => { if (releaseSeconds !== null || tailSeconds > 0) send({ op: 'release', seconds: (releaseSeconds ?? 0.2) + tailSeconds, tail: tailSeconds }); };
  const slotAddress = (slot: number, key: string) => `/${artifact.dspName}/${slotGroupId(slot)}/${key}`;
  const address = (key: string) => (instrumentSlot === undefined ? `/${artifact.dspName}/${key}` : slotAddress(instrumentSlot, key));
  const sendValue = (op: ValueOp) => {
    if (disposed) return;
    if (!valueOps.length) queueMicrotask(flushValues);
    valueOps.push(op);
  };
  const setAt = (path: string, value: number) => {
    if (fixed.has(path)) sendValue({ path, value });
    else node.parameters.get(path)?.setValueAtTime(value, now());
  };
  /** A fixed control written on a beat: the plan of `timedWrites`, carried out on its frame by the worklet. */
  const timedValue = (path: string): TimedParam => ({
    setValueAtTime: (value, time) => sendValue({ path, value, frame: Math.round(time * context.sampleRate) }),
    cancelScheduledValues: (time) => sendValue({ cancel: path, from: Math.round(time * context.sampleRate) }),
  });
  // Values due on a beat (a pattern switch): planned from the transport's message, again when it changes.
  const timed = createTimedWrites({ now, sampleRate: () => context.sampleRate, message: () => musicalTime?.current() ?? null });
  const stopTimed = musicalTime?.subscribe?.(() => timed.replan()) ?? (() => {});
  const write = (key: string, value: number) => {
    // Mono and Legato (0 / 1) are the allocator's alone: no control in the DSP.
    if (key === MONO_KEY || key === LEGATO_KEY) {
      send(key === MONO_KEY ? { op: 'mode', mono: value >= 0.5 } : { op: 'mode', legato: value >= 0.5 });
      return;
    }
    setAt(address(key), value);
    if (releaseKeys.includes(key)) {
      releases.set(key, value / 1000);
      releaseSeconds = Math.max(...releases.values());
      sendRelease();
    }
  };
  const apply = (next: ParamValues) => {
    Object.entries(next).forEach(([key, value]) => { if (typeof value === 'number') write(key, value); });
  };
  const allNotesOff = () => {
    held.clear();
    // A kit's rings fade with it.
    kitSounding.clear();
    released(null, now());
    send({ op: 'allOff', time: now() });
  };
  /** Plays a note on the worklet; false while bypassed (it takes none). */
  const strike = (note: NoteOn): boolean => {
    if (bypass > 0) return false;
    // A kit's strike is a one-shot: nothing to hold, nothing to strike again after a rebuild.
    if (kitPads) {
      send({ op: 'on', ...note, dimension });
      return true;
    }
    held.delete(note.id);
    held.set(note.id, note);
    send({ op: 'on', ...note, dimension });
    return true;
  };
  apply(values);
  // Every peer of a room draws the same numbers (ps_notes.lib, the seed).
  const seeds = taggedItems(artifact.dspMeta?.ui, 'room').map((item) => item.address!);
  const writeSeed = (seed: number) => seeds.forEach((path) => setAt(path, seed));
  const stopSeed = seeds.length ? onNotesRoomSeed(writeSeed) : () => {};
  if (seeds.length) writeSeed(notesRoomSeed());
  // The Orbiter's tonality, for every module that plays in it (ps_notes.lib, the tonality).
  const tonalityControls = taggedItems(artifact.dspMeta?.ui, 'tonality');
  // A Drum Sequencer's player: what it was last sent (the seed rides along), and what it reads back.
  let drums: DrumsSlot | null = null;
  let reading: DrumsView | null = null;
  // Each voice's last strike, so a reading after it still names it.
  const struck = new Map<number, number>();
  let lastStrike = 0;
  const postDrums = (body: Record<string, unknown>) => {
    if (!disposed) post({ type: DRUMS_MESSAGE_TYPE, ...body });
  };
  const sendDrums = () => postDrums({
    drums: drums ? { ...drums, seed: notesRoomSeed(), slot: slotNumber(drums.slotId), dimension } : null,
  });
  const onReading = (event: MessageEvent) => {
    const data = event.data as DrumsReading | null;
    if (data?.type !== DRUMS_READING_TYPE) return;
    const now = performance.now();
    for (const [voice] of data.hits) struck.set(voice, now);
    if (data.hits.length) lastStrike = now;
    for (const [voice, at] of struck) if (now - at > DRUMS_STRUCK_MS) struck.delete(voice);
    reading = { beat: data.beat, step: data.step, hits: [...struck.keys()], hitAt: [...struck.values()], mutes: data.mutes, at: lastStrike };
  };
  // Listened to only while a Drum Sequencer leads the head; with it, the room's seed.
  let stopDrums: (() => void) | null = null;
  const listenToDrums = (on: boolean) => {
    if (on && !stopDrums) {
      node.port.addEventListener('message', onReading);
      // A port listened to with addEventListener delivers nothing until it is started.
      node.port.start();
      const stopSeedFollow = onNotesRoomSeed(() => { if (drums) sendDrums(); });
      stopDrums = () => {
        node.port.removeEventListener('message', onReading);
        stopSeedFollow();
      };
    } else if (!on && stopDrums) {
      stopDrums();
      stopDrums = null;
    }
  };
  // The clocks of its note modules, by slot: what each was sent, so the counts can be worked out again.
  const clocks = new Map<number, ClockSlot>();
  const postClock = (slot: number, body: Record<string, unknown>) => {
    if (!disposed) post({ type: CLOCK_MESSAGE_TYPE, slot, ...body });
  };
  /** The source as the note layer plays it. */
  const leadOf = ({ dimension, source }: ClockSlot): ClockLead => {
    if (source.kind === 'drums') return { kind: 'drums', drums: { ...source.drums, seed: notesRoomSeed(), slot: slotNumber(source.drums.slotId), dimension } };
    if (source.kind === 'clip') return { kind: 'clip', clip: source.clip };
    return { kind: 'steps', steps: { values: source.values, seed: notesRoomSeed(), slot: source.slot, bypass: source.bypass } };
  };
  const walkOf = (clock: ClockSlot, slot: number) => (clock.walk ? { values: clock.walk, seed: notesRoomSeed(), slot } : null);
  const setupOf = (clock: ClockSlot, slot: number): ClockSetup => ({
    lead: leadOf(clock), lanes: clock.lanes, fallbackBeats: clock.fallbackBeats, windowBeats: clock.windowBeats, anchors: anchorsOf(clock), anchorsEpoch: musicalTime?.current()?.epoch, walk: walkOf(clock, slot), gate: !!clock.gate,
  });
  /**
   * The source's hits before the beats the follower may land on next: where the transport is, and its
   * loop's start. The note layer counts on from them after a seek, a start or a wrap.
   */
  const anchorsOf = (clock: ClockSlot): Array<[number, number]> => {
    const m = musicalTime?.current() ?? null;
    const beats = new Set<number>([0]);
    if (m) {
      beats.add(beatsAt(m, Math.round(now() * context.sampleRate), context.sampleRate));
      if (m.loop) beats.add(m.loop.start);
    }
    const { source, lanes } = clock;
    if (source.kind === 'drums') {
      const params = drumParams(source.drums.values);
      const drums = {
        program: drumProgram(source.drums.pattern, params.pads), params,
        context: { seed: notesRoomSeed(), slot: slotNumber(source.drums.slotId) }, voices: new Set(lanes === 'notes' ? [] : lanes),
      };
      // The drums count in sixteenths.
      return [...beats].map((beat) => Math.floor(beat * 4)).map((step) => [step / 4, drumHitsBefore(drums, step)]);
    }
    if (source.kind === 'clip') return [...beats].map((beat) => [beat, clipHitsBetween(source.clip, lanes, 0, beat)]);
    const lead = { values: source.values, seed: notesRoomSeed(), slot: source.slot, bypass: source.bypass };
    return [...beats].map((beat) => [beat, stepsHitBeats(lead, m?.bar ?? { n: 4, d: 1 }, 0, beat).length]);
  };
  /**
   * The counts again (a scan from beat 0), once the writes settle: on the next task for a seek or a
   * start, `wait` ms after the last of a stream of value writes (an axis writes every frame). Meanwhile
   * the note layer counts on from its last hit.
   */
  const recounts = new Map<number, ReturnType<typeof setTimeout>>();
  const recount = (slot: number, wait = 0) => {
    clearTimeout(recounts.get(slot));
    recounts.set(slot, setTimeout(() => {
      recounts.delete(slot);
      const clock = clocks.get(slot);
      if (clock && !disposed) postClock(slot, { anchors: anchorsOf(clock), anchorsEpoch: musicalTime?.current()?.epoch, fallbackBeats: clock.fallbackBeats });
    }, wait));
  };
  /** How long a stream of the source's value writes must rest before the counts are worked out again, ms. */
  const VALUES_SETTLE_MS = 250;
  // A seek, a start or a new loop moves where the follower lands: counted there (a tempo steer moves nothing).
  let transportKey = '';
  const stopClockTime = musicalTime?.subscribe?.(() => {
    const m = musicalTime.current();
    const key = m ? `${m.epoch}:${m.running}:${m.loop?.start}:${m.loop?.end}` : '';
    if (key === transportKey) return;
    transportKey = key;
    clocks.forEach((_, slot) => recount(slot));
  }) ?? (() => {});
  // The last hit of each clocked slot, as the note layer reports it.
  const clockReadings = new Map<number, ClockReading>();
  const onClockReading = (event: MessageEvent) => {
    const message = event.data as ClockReadingMessage | null;
    if (message?.type !== CLOCK_READING_TYPE) return;
    for (const [slot, count, beat, span] of message.slots) {
      if (span > 0) clockReadings.set(slot, { count, beat, span });
      else clockReadings.delete(slot);
    }
  };
  node.port.addEventListener('message', onClockReading);
  const stopClockSeed = onNotesRoomSeed(() => clocks.forEach((clock, slot) => {
    postClock(slot, { clock: setupOf(clock, slot) });
  }));

  // The counts a note module carries into a room: the offsets written, and what the unit reports
  // (each bargraph reaches the port every few blocks, as any other).
  const carryInputs = new Set<string>();
  taggedItems(artifact.dspMeta?.ui, 'carry').forEach((item) => { if (!item.type?.endsWith('bargraph')) carryInputs.add(item.address!); });
  const carriedReported = new Map<number, number[]>();
  const carryOffsets = new Map<number, number[]>();
  const CARRIED = /\/s(\d+)\/carried(\d+)$/;
  const onCarried = (event: MessageEvent) => {
    const { type, path, value } = (event.data ?? {}) as { type?: string; path?: string; value?: number };
    const at = type === 'out-param' && typeof path === 'string' && typeof value === 'number' ? CARRIED.exec(path) : null;
    if (!at) return;
    const slot = Number(at[1]);
    const counts = carriedReported.get(slot) ?? new Array<number>(CARRY_COUNTS).fill(0);
    counts[Number(at[2])] = value!;
    carriedReported.set(slot, counts);
  };
  if (carryInputs.size) {
    node.port.addEventListener('message', onCarried);
    node.port.start();
  }
  const writeTonality = (next: Tonality) => tonalityControls.forEach((item) => {
    setAt(item.address!, item.label === TONALITY_ROOT ? next.root : item.label === TONALITY_MASK ? scaleMask(next.scale) : 0);
  });
  writeTonality(tonality);

  return {
    output,
    setParam(key: string, value: ParamValue) {
      if (typeof value === 'number') write(key, value);
    },
    restore: apply,
    setBypass(next: number) {
      const level = Math.min(1, Math.max(0, next));
      // Bypassing an instrument releases every note, then fades, and it takes no note until it is
      // fully back: nothing held at a half bypass can sound on afterwards.
      if (level > 0 && bypass === 0) allNotesOff();
      bypass = level;
      output.gain.setTargetAtTime(1 - level, now(), FADE);
    },
    locks: () => NO_LOCKS,
    noteOn(note: NoteOn) {
      if (!strike(note)) return;
      // A kit's strikes come back from the worklet, remembered there.
      if (!kitPads) remember(note.id, soundsAt(note), note.velocity, note.time);
    },
    restrike(note: NoteOn) {
      strike(note);
    },
    noteOff(note: NoteOff) {
      held.delete(note.id);
      released(note.id, note.time);
      send({ op: 'off', id: note.id, time: note.time });
    },
    allNotesOff,
    // An instrument with no such control ignores it. A field left out keeps its value (a module's
    // expression sets the mod wheel and pressure, never the bend).
    setExpression({ bend, mod, pressure }: Partial<NoteExpression>) {
      if (bend !== undefined) write('bend', bend);
      if (mod !== undefined) write('mod', mod);
      if (pressure !== undefined) write('pressure', pressure);
    },
    heldNotes: () => [...held.values()],
    ringingNotes() {
      if (!kitPads) return this.soundingNotes();
      const at = now();
      kitSounding.forEach((note, key) => { if (note.endsAt <= at) kitSounding.delete(key); });
      return [...kitSounding.values()].map(({ endsAt: _endsAt, ...note }) => note);
    },
    kitRing: () => (kitPads ? Math.max(0, ...[...kitPads.values()].map((pad) => pad.busy)) : 0),
    retire() {
      this.setDrums(null);
      // A kit holds nothing: it takes no more strikes and lets those ringing ring out. Anything else
      // releases what is held.
      if (kitPads) {
        bypass = 1;
        this.setClip(null);
      } else allNotesOff();
    },
    soundingNotes() {
      // Display only: a held note reads at the pitch it sounds (`heldNotes` keeps its key and tune, to strike it again).
      const live = [...held.values()].map((note) => (note.tune ? { ...note, pitch: soundsAt(note) } : note));
      if (!clipHeld.size) return live;
      const at = now();
      clipHeld.forEach((note, id) => { if (note.endsAt !== undefined && note.endsAt <= at) clipHeld.delete(id); });
      return [...live, ...[...clipHeld.values()].map(({ endsAt: _endsAt, ...note }) => note)];
    },
    hopNotes(place: TapPlace) {
      const hop = hops.get(place);
      if (!hop) return null;
      // One reading per change: the same object until a tap moves.
      return (hop.read ??= { sounding: [...hop.lanes.values()], recent: hop.recent.slice() });
    },
    setSlotParam: (slot, key, value) => setAt(slotAddress(slot, key), value),
    launchSlot(slot, values, atBeat = 0, done) {
      const id = `slot:${slot}`;
      if (!values) {
        timed.cancel(id);
        return;
      }
      const writes: TimedWrite[] = [];
      Object.entries(values).forEach(([key, value]) => {
        const path = slotAddress(slot, key);
        const param = fixed.has(path) ? timedValue(path) : node.parameters.get(path);
        if (param) writes.push([param, value]);
      });
      timed.set(id, writes, atBeat, done);
    },
    setTonality: writeTonality,
    recentNotes: () => recent.slice(),
    setClip(clip: ClipProgram | null) {
      if (!disposed) post({ type: CLIP_MESSAGE_TYPE, clip });
    },
    swapClip(clip, atBeat, done) {
      if (disposed) {
        done?.(false);
        return;
      }
      if (clipSwap) supersededSwaps.set(clipSwap.ticket, clipSwap);
      clipTicket += 1;
      clipSwap = { ticket: clipTicket, done };
      post({ type: CLIP_MESSAGE_TYPE, clip, swap: { at: atBeat, ticket: clipTicket } });
    },
    cancelClipSwap() {
      supersededSwaps.clear();
      if (disposed || !clipSwap) return;
      clipSwap = null;
      post({ type: CLIP_MESSAGE_TYPE, cancel: true });
    },
    setLatent(clip: ClipProgram | null) {
      if (!disposed) post({ type: LATENT_MESSAGE_TYPE, clip });
    },
    setDrums(next) {
      if (!next && !drums) return;
      // The same slot as it was: nothing to send (a resend would cost a pattern's copy).
      if (next && drums && next.slotId === drums.slotId && next.pattern === drums.pattern && next.bypass === drums.bypass
        && Object.keys(next.values).every((key) => next.values[key] === drums!.values[key])) return;
      drums = next ? { ...next } : null;
      if (!drums) reading = null;
      listenToDrums(!!drums);
      sendDrums();
    },
    setDrumValues(values) {
      if (!drums) return;
      drums.values = { ...drums.values, ...values };
      postDrums({ values });
    },
    setDrumPattern(pattern) {
      if (!drums || drums.pattern === pattern) return;
      drums.pattern = pattern;
      postDrums({ pattern });
    },
    setDrumBypass(bypass) {
      if (!drums || drums.bypass === bypass) return;
      drums.bypass = bypass;
      postDrums({ bypass });
    },
    clockReading: (slot) => (clocks.has(slot) ? clockReadings.get(slot) ?? null : null),
    setClock(slot, clock) {
      const was = clocks.get(slot);
      if (!clock) {
        if (!was) return;
        clocks.delete(slot);
        clockReadings.delete(slot);
        postClock(slot, { clock: null });
        return;
      }
      // The same source and lanes: only what changed goes (its data by the calls below).
      if (was && clockKey(was) === clockKey(clock)) {
        if (was.fallbackBeats !== clock.fallbackBeats) {
          was.fallbackBeats = clock.fallbackBeats;
          recount(slot);
        }
        if (was.windowBeats !== clock.windowBeats) {
          was.windowBeats = clock.windowBeats;
          postClock(slot, { windowBeats: clock.windowBeats });
        }
        if (walkKey(was.walk ?? {}) !== walkKey(clock.walk ?? {}) || !was.walk !== !clock.walk) {
          was.walk = clock.walk;
          postClock(slot, { walk: walkOf(was, slot) });
        }
        return;
      }
      const source: ClockSourceSlot = clock.source.kind === 'drums' ? { ...clock.source, drums: { ...clock.source.drums } } : { ...clock.source };
      const next = { ...clock, source };
      clocks.set(slot, next);
      postClock(slot, { clock: setupOf(next, slot) });
    },
    setClockValues(slot, values) {
      const clock = clocks.get(slot);
      const source = clock?.source;
      if (!source || source.kind === 'clip') return;
      const held = source.kind === 'drums' ? source.drums.values : source.values;
      // Only what changed: a head sync resends every value.
      const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => held[key] !== value));
      if (!Object.keys(changed).length) return;
      if (source.kind === 'drums') source.drums.values = { ...held, ...changed };
      else source.values = { ...held, ...changed };
      postClock(slot, { values: changed });
      recount(slot, VALUES_SETTLE_MS);
    },
    setClockPattern(slot, pattern) {
      const source = clocks.get(slot)?.source;
      if (source?.kind !== 'drums' || source.drums.pattern === pattern) return;
      source.drums.pattern = pattern;
      postClock(slot, { pattern });
      recount(slot);
    },
    setClockBypass(slot, bypass) {
      const source = clocks.get(slot)?.source;
      if (!source || source.kind === 'clip') return;
      const was = source.kind === 'drums' ? source.drums.bypass : source.bypass;
      if (was === bypass) return;
      if (source.kind === 'drums') source.drums.bypass = bypass;
      else source.bypass = bypass;
      postClock(slot, { bypass });
      recount(slot);
    },
    setClockClip(slot, clip) {
      const source = clocks.get(slot)?.source;
      if (source?.kind !== 'clip' || source.clip === clip) return;
      source.clip = clip;
      postClock(slot, { clip });
      recount(slot);
    },
    drumsReading: () => reading,
    loadSamples(message) {
      if (disposed) return Promise.resolve('the unit is gone');
      if (broken) return Promise.resolve(broken);
      return new Promise((resolve) => {
        const end = (reason: string | null) => {
          node.port.removeEventListener('message', onReady);
          stopped.delete(end);
          resolve(reason);
        };
        const onReady = (event: MessageEvent) => {
          const data = event.data as SamplesReady | null;
          if (data?.type === SAMPLES_READY_TYPE && data.id === message.id) end(data.error);
        };
        stopped.add(end);
        node.port.addEventListener('message', onReady);
        node.port.start();
        post(message, [message.audio.buffer, message.starts.buffer, message.lengths.buffer, message.tables.buffer]);
      });
    },
    setKit(pads) {
      // The same pads again (a reconcile, a value that changed none): nothing to send.
      if (kitPads && samePads(kitPads, pads)) return;
      kitPads = new Map(pads.map((pad) => [pad.key, pad]));
      // A pad made Empty fades: it goes dark.
      kitSounding.forEach((_, key) => { if (!kitPads!.has(key)) kitSounding.delete(key); });
      send({ op: 'kit', pads });
    },
    setTuned(on) {
      if (on === tuned) return;
      tuned = on;
      send({ op: 'mode', tuned: on });
    },
    setVoiceTail(seconds) {
      if (seconds === tailSeconds) return;
      tailSeconds = seconds;
      sendRelease();
    },
    carried: () => Object.fromEntries([...carriedReported].map(([slot, counts]) => [slot, [...counts]])),
    carry(slot: number, counts: readonly number[]) {
      const offsets = carryOffsets.get(slot) ?? new Array<number>(CARRY_COUNTS).fill(0);
      // What it reports is its own count plus the offset; not reported yet, its own is 0.
      const reported = carriedReported.get(slot) ?? offsets;
      const wanted = Array.from({ length: CARRY_COUNTS }, (_, c) => ((Math.round(Number(counts[c]) || 0) % CARRY_WRAP) + CARRY_WRAP) % CARRY_WRAP);
      const next = offsets.map((offset, c) => ((((offset + wanted[c] - (reported[c] ?? offset)) % CARRY_WRAP) + CARRY_WRAP) % CARRY_WRAP));
      next.forEach((value, c) => {
        const path = slotAddress(slot, `carry${c}`);
        if (carryInputs.has(path)) setAt(path, value);
      });
      carryOffsets.set(slot, next);
      carriedReported.set(slot, wanted);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      held.clear();
      clipHeld.clear();
      node.port.removeEventListener('message', onCarried);
      node.port.removeEventListener('message', onClipNotes);
      node.port.removeEventListener('message', onClipSwapped);
      letSwapGo();
      node.port.removeEventListener('message', onTaps);
      node.port.removeEventListener('message', onKitHits);
      kitSounding.clear();
      hops.clear();
      stopSeed();
      stopTimed();
      stopClockTime();
      stopClockSeed();
      node.port.removeEventListener('message', onClockReading);
      recounts.forEach((timer) => clearTimeout(timer));
      recounts.clear();
      clocks.clear();
      timed.dispose();
      listenToDrums(false);
      detachTime();
      disposeFaustNode(node);
      output.disconnect();
    },
  };
}

/**
 * A structural edit rebuilt the program. Every lane of the old one is released (its envelopes run
 * their release, then it goes); the new one starts silent and strikes again the keys still down.
 * Returns the new unit; the old one is disposed once its release has run.
 */
export function rebuildNotesUnit(previous: FaustNotesUnit, next: FaustNotesUnit, releaseSeconds: number): FaustNotesUnit {
  const stillDown = previous.heldNotes();
  // Its Drum Sequencer stops at once: the new program plays the beat from here.
  previous.retire();
  setTimeout(() => previous.dispose(), Math.ceil(releaseSeconds * 1000) + 50);
  stillDown.forEach((note) => next.restrike({ ...note, time: 0 }));
  return next;
}
