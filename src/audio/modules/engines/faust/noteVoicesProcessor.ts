/**
 * Notes on the audio thread: our layer inside the Faust worklet runtime for a `notes` instrument.
 *
 * A notes instrument's DSP is N note voices fed by lanes (`gate`, `key`, `vel` + index, inside a
 * `lanes` group — see `instruments/noteTest/v1/noteTest.dsp`). A chain of note modules in front has
 * a `beat` per lane too: the beat each note started on, the one its sender stamped (`beat` on a note,
 * on the voice's grid), else where the transport is on its frame. Random and Velocity draw from it. This wraps its processor so notes
 * arrive as port messages, the allocator (`src/audio/notes/noteVoices.ts`) picks and steals lanes
 * right here, beside the DSP, and every lane write lands on its own frame through the runtime's
 * timed-event queue. The main thread never decides a lane.
 *
 * A DSP with no lanes gets its processor back untouched.
 *
 * A note module whose Rate follows another dimension's hits gets them here (`clockPlayer.ts`): the
 * source's player runs silent beside the head, and each hit is written into the module's clock
 * controls on its own frame.
 *
 * It also plays the piano roll's clip and a Latent Generator's loop (`clipPlayer.ts`) and a Drum Sequencer (`drumPlayer.ts`): they
 * and the transport arrive as port messages, and each block's notes join the queue as notes of their
 * own source.
 *
 * And it reads the program's taps (`ps_notes.lib`, `tap`) after every block: what changed on a lane
 * since the last block goes to the main thread as the notes leaving that note module, so its meters
 * and screens show what really passes. Only changes are posted;
 * the runtime's own bargraph posting leaves the taps out.
 *
 * A kit (`notesMode: 'kit'`) has lane controls of its own beside the entry's: each pad's values, in the
 * instrument (`<name><lane>`, tagged `ps_notes:lane`, outside the `lanes` group). The unit sends the
 * pads (`kit`); a strike writes its pad's values into the lanes it reaches, and a pad changed while it
 * rings is written to them at once. A MIDI effect that adds lanes puts copy c of entry lane i at
 * c · n + i (ps_notes.lib), so every instrument lane j ≡ i (mod n) plays entry lane i's pad. Each
 * block's strikes go back to the main thread (`KIT_HITS_MESSAGE_TYPE`), so a screen lights its pads
 * whoever struck them (a Drum Sequencer strikes here, never on the main thread).
 *
 * A note may carry a tune beside its key (a Drum Sequencer's Tunings: the same sound, higher or lower).
 * A kit strikes the key's pad and moves that pad's pitch by it, as the pad says its lanes take one
 * (`KitPad.pitch`). An instrument with a tune control per lane (`tune<lane>`, tagged `ps_notes:tune`)
 * takes it there while the unit says so (`mode`, `tuned`: a Sampler playing a kit, where the key picks
 * the sound). Any other instrument plays the key moved by the tune.
 *
 * Runs inside the AudioWorkletGlobalScope: no imports but the allocator, the players and the
 * transport helpers, which are pure.
 */
import { beatTick, nextKeyTick, NoteVoices, TICKS_PER_BEAT, tunedPitch, type KeyStamp, type LaneControl, type LaneWrite } from '../../../notes/noteVoices';
import type { KitPad } from '../../schema';
import { MAX_TUNE } from '../../../../rack/drumPattern';
import {
  ClipPlayer, CLIP_MESSAGE_TYPE, CLIP_NOTES_MESSAGE_TYPE, CLIP_SWAP_MESSAGE_TYPE, type ClipSwapMessage, CLIP_SOURCE, LATENT_MESSAGE_TYPE, LATENT_SOURCE,
  type ClipMessage, type ClipNoteEvent, type ClipOp, type ClipProgram, type LatentMessage,
} from './clipPlayer';
import { DrumPlayer, DRUMS_MESSAGE_TYPE, DRUMS_SOURCE, type DrumOp, type DrumsMessage } from './drumPlayer';
import { CLOCK_MESSAGE_TYPE, CLOCK_READING_TYPE, LATENT_CLOCK_SLOT, ClockPlayer, clockAddresses, loopOnset, type ClockMessage, type ClockReadingMessage, type ClockWrite } from './clockPlayer';
import { dspWriter } from './musicalTimeProcessor';
import { beatsAt, isTransportMessage, PS_LFO_MESSAGE_TYPE, PS_TIME_MESSAGE_TYPE, PS_TIME_OPTION, type TransportMessage } from './musicalTime';

export const NOTE_MESSAGE_TYPE = 'ps-note';

/** The notes the taps saw change in one block, posted to the main thread (display only). */
export const TAP_MESSAGE_TYPE = 'ps-taps';
/**
 * A place in the chain: after the note module at that slot index, or the entry (`in`), which has no
 * tap (the main thread knows what it sends in).
 */
export type TapPlace = 'in' | number;
export interface TapEvent { place: TapPlace; lane: number; op: 'on' | 'off'; key: number; vel: number }
export interface TapMessage {
  type: typeof TAP_MESSAGE_TYPE;
  /** The context's time the block began. */
  time: number;
  events: TapEvent[];
}

/** A kit's strikes in one block, posted to the main thread (display only): `[key, velocity 0 … 1, time]`. */
export const KIT_HITS_MESSAGE_TYPE = 'ps-kit-hits';
export interface KitHitsMessage {
  type: typeof KIT_HITS_MESSAGE_TYPE;
  hits: Array<[number, number, number]>;
}

/** What the layer is asked to do. Times are audio-context seconds; at or before now means now. */
export type NoteOp =
  | { op: 'on'; id: string; pitch: number; velocity: number; time: number; source: string; dimension: string; tune?: number; beat?: number }
  | { op: 'off'; id: string; time: number; generation?: number }
  | { op: 'source'; source: string; time: number }
  | { op: 'allOff'; time: number }
  | { op: 'release'; seconds: number; tail?: number }
  | { op: 'mode'; mono?: boolean; legato?: boolean; tuned?: boolean }
  | { op: 'kit'; pads: readonly KitPad[] };

/** The ops that set the allocator up rather than play: they apply on arrival. */
type SetupOp = Extract<NoteOp, { op: 'release' | 'mode' | 'kit' }>;
type TimedOp = Exclude<NoteOp, SetupOp>;

/** A note op as a port message. */
export type NoteMessage = { type: typeof NOTE_MESSAGE_TYPE } & NoteOp;

/**
 * A released head's controls that stay fixed while it plays (`fixedControls.ts`): their paths, in the
 * program's `dspMeta` under this key. They are not AudioParams (Chrome prepares every AudioParam of a
 * worklet each block, changed or not, about 0.7 µs each); their values arrive as `ValueMessage`s.
 */
export const FIXED_META = 'psFixed';

/**
 * Values of fixed controls, the ops of one main-thread turn together. Each is held to its control's
 * range, as its AudioParam was (a DSP clamps nothing). With no `frame`, it applies on arrival, between
 * two blocks. With one, on that sample, before the note
 * layer's writes of the same frame (as an AudioParam's change went first). `cancel` drops what is
 * planned for a path from frame `from` on (a pattern switch planned again).
 */
export const VALUE_MESSAGE_TYPE = 'ps-value';
export type ValueOp = { path: string; value: number; frame?: number } | { cancel: string; from: number };
export interface ValueMessage { type: typeof VALUE_MESSAGE_TYPE; ops: ValueOp[] }

interface UiItem { type?: string; label?: string; address?: string; items?: UiItem[]; meta?: Array<Record<string, string>>; min?: number; max?: number }

/** The fixed controls a program lists (`FIXED_META`): read the same way on both threads. */
export function fixedPaths(dspMeta: unknown): string[] {
  const listed = (dspMeta as Record<string, unknown> | null | undefined)?.[FIXED_META];
  return Array.isArray(listed) ? listed.filter((path): path is string => typeof path === 'string') : [];
}

/** Each fixed control's range, by path: a slider's own, 0..1 for a switch. */
function fixedRanges(dspMeta: { ui?: UiItem[] } & Record<string, unknown>): Map<string, [number, number]> {
  const paths = new Set(fixedPaths(dspMeta));
  const ranges = new Map<string, [number, number]>();
  if (!paths.size) return ranges;
  const walk = (items: UiItem[]) => items.forEach((item) => {
    if (item.items) walk(item.items);
    if (!item.address || !paths.has(item.address)) return;
    const toggle = item.type === 'checkbox' || item.type === 'button';
    // The range its AudioParam had (the runtime's descriptor: `min || 0`, `max || 0`, a switch 0..1).
    ranges.set(item.address, toggle ? [0, 1] : [Number(item.min) || 0, Number(item.max) || 0]);
  });
  walk(dspMeta.ui ?? []);
  return ranges;
}

/** Every panic count of a program (`ps_notes.lib`, `panic`): one per note module that holds notes. */
export function panicAddresses(ui: UiItem[] | null | undefined): string[] {
  const found: string[] = [];
  const walk = (items: UiItem[]) => items.forEach((item) => {
    if (item.items) walk(item.items);
    if (item.address && item.meta?.some((entry) => entry.ps_notes === 'panic')) found.push(item.address);
  });
  walk(ui ?? []);
  return found;
}

/** A tap's lane: where it sits and its bargraph's address. */
export interface TapAddress { place: TapPlace; lane: number; address: string }
const TAP_GROUP = /^tap(\d+)$/;
const TAP_LANE = /^lane(\d+)$/;

/** Every tap lane of a composed head, in the order they are read; empty without taps. */
export function tapAddresses(ui: UiItem[] | null | undefined): TapAddress[] {
  const found: TapAddress[] = [];
  const walk = (items: UiItem[], place: TapPlace | null) => items.forEach((item) => {
    const group = item.items ? TAP_GROUP.exec(item.label ?? '') : null;
    if (item.items) walk(item.items, group ? Number(group[1]) : place);
    const lane = place !== null && item.address && item.type?.endsWith('bargraph') ? TAP_LANE.exec(item.label ?? '') : null;
    if (lane) found.push({ place: place!, lane: Number(lane[1]), address: item.address! });
  });
  walk(ui ?? [], null);
  // In chain order, lane by lane.
  return found.sort((a, b) => (a.place as number) - (b.place as number) || a.lane - b.lane);
}

/** A tap's number, unpacked (`ps_notes.lib`, `tap`). */
const onsetsOf = (v: number) => Math.floor(v / 32768);
const gateOf = (v: number) => Math.floor(v / 16384) % 2;
const keyOf = (v: number) => Math.floor(v / 128) % 128;
const velOf = (v: number) => v % 128;

/**
 * What changed on a tap lane between two reads: the note that ended, the one that began (both, for a
 * note that came and went within the block).
 */
export function tapChanges(was: number, now: number, place: TapPlace, lane: number, out: TapEvent[]): void {
  if (was === now) return;
  const began = onsetsOf(now) !== onsetsOf(was);
  const wasOn = gateOf(was) === 1;
  const isOn = gateOf(now) === 1;
  // Held on, at another key without a new onset (legato): the old one ends, the new one begins.
  const moved = wasOn && isOn && !began && keyOf(now) !== keyOf(was);
  if (wasOn && (began || !isOn || moved)) out.push({ place, lane, op: 'off', key: keyOf(was), vel: velOf(was) });
  if (began || moved) {
    out.push({ place, lane, op: 'on', key: keyOf(now), vel: velOf(now) });
    if (!isOn) out.push({ place, lane, op: 'off', key: keyOf(now), vel: velOf(now) });
  }
}

interface WorkletScope { currentFrame: number; sampleRate: number }

/** What the layer uses of Faust's processor: its port, its timed queue, and one control write. */
interface FaustProcessor {
  port: MessagePort;
  process(inputs: unknown, outputs: unknown, parameters: unknown): boolean;
  atTime(message: { frame: number }, apply: () => void): void;
  setParamValue(path: string, value: number): void;
  /** The runtime's DSP: its bargraph reads, and the outputs it posts on its own every few blocks. */
  fDSPCode?: { getParamValue(path: string): number; fOutputsItems?: string[] };
  /** The note modules' DSP when the head plays as two programs (`frontProcessor.ts`): the taps are its. */
  fFront?: { fOutputsItems?: string[] };
}
type FaustProcessorClass = { parameterDescriptors: Array<{ name: string }> } & (new (...args: never[]) => unknown);

/** Frames per render quantum. */
const BLOCK = 128;
const LANE = /^(gate|key|vel|beat)(\d+)$/;

/** A lane's control addresses: `beat` only in front of note modules. */
type LaneAddresses = Record<LaneControl, string> & { beat?: string };

/** Every lane's control addresses, by lane index; null when the DSP has none (or a gap). */
export function laneAddresses(ui: UiItem[] | null | undefined): LaneAddresses[] | null {
  const lanes: Array<Partial<LaneAddresses>> = [];
  const walk = (items: UiItem[], inLanes: boolean) => items.forEach((item) => {
    if (item.items) walk(item.items, inLanes || item.label === 'lanes');
    const match = inLanes && item.address ? LANE.exec(item.label ?? '') : null;
    if (match) (lanes[Number(match[2])] ??= {})[match[1] as keyof LaneAddresses] = item.address;
  });
  walk(ui ?? [], false);
  if (lanes.length === 0) return null;
  for (let i = 0; i < lanes.length; i += 1) {
    const lane = lanes[i];
    if (!lane?.gate || !lane.key || !lane.vel) throw new Error(`[noteVoices] lane ${i} lacks gate, key or vel`);
  }
  return lanes as LaneAddresses[];
}

const PAD_LANE = /^([A-Za-z]+)(\d+)$/;

/** Two pads' lane values alike. */
function sameLanes(a: KitPad, b: KitPad | undefined): boolean {
  if (!b) return false;
  for (const name in a.lanes) if (a.lanes[name] !== b.lanes[name]) return false;
  return true;
}

/**
 * A kit's lane controls (`ps_notes:lane`, outside the entry's `lanes` group): by instrument lane, each
 * control's address by name. Null when the program has none (not a kit).
 */
export function padLaneAddresses(ui: UiItem[] | null | undefined): Array<Record<string, string>> | null {
  const lanes: Array<Record<string, string>> = [];
  const walk = (items: UiItem[], inEntry: boolean) => items.forEach((item) => {
    if (item.items) walk(item.items, inEntry || item.label === 'lanes');
    if (inEntry || !item.address || !item.meta?.some((entry) => entry.ps_notes === 'lane')) return;
    const match = PAD_LANE.exec(item.label ?? '');
    if (match) (lanes[Number(match[2])] ??= {})[match[1]] = item.address;
  });
  walk(ui ?? [], false);
  if (lanes.length === 0) return null;
  for (let i = 0; i < lanes.length; i += 1) if (!lanes[i]) throw new Error(`[noteVoices] the kit has no lane controls for lane ${i}`);
  return lanes;
}

const TUNE_LANE = /^tune(\d+)$/;

/** An instrument's own tune controls (`ps_notes:tune`), by instrument lane; null when it has none. */
export function tuneLaneAddresses(ui: UiItem[] | null | undefined): string[] | null {
  const lanes: string[] = [];
  const walk = (items: UiItem[]) => items.forEach((item) => {
    if (item.items) walk(item.items);
    const match = item.address && item.meta?.some((entry) => entry.ps_notes === 'tune') ? TUNE_LANE.exec(item.label ?? '') : null;
    if (match) lanes[Number(match[1])] = item.address!;
  });
  walk(ui ?? []);
  if (lanes.length === 0) return null;
  for (let i = 0; i < lanes.length; i += 1) if (!lanes[i]) throw new Error(`[noteVoices] no tune control for lane ${i}`);
  return lanes;
}

/** A hit's tune, at most, either way (semitones): the table below reaches it. */
const MAX_PAD_TUNE = MAX_TUNE;
/** 2^(st / 12) for every whole tune, made once: a strike reads it, never computes it. */
const TUNE_RATIOS = Float64Array.from({ length: 2 * MAX_PAD_TUNE + 1 }, (_, i) => 2 ** ((i - MAX_PAD_TUNE) / 12));
/** A resonator past this angle (rad a sample) is too near Nyquist to ring: it is left out. */
const TURN_LIMIT = 0.9 * Math.PI;

/**
 * A pad's lane values at a tune (semitones, whole, not 0), as its `pitch` says they move; the pad's own
 * when it has no pitch (pure noise plays untuned). Each (pad, tune) is worked out once and kept for as
 * long as the pad is: a new kit message brings new pads.
 */
const tunedPads = new WeakMap<KitPad, Map<number, Readonly<Record<string, number>>>>();
export function tunedLanes(pad: KitPad, tune: number): Readonly<Record<string, number>> {
  const pitch = pad.pitch;
  const st = Math.min(MAX_PAD_TUNE, Math.max(-MAX_PAD_TUNE, Math.round(tune)));
  if (!pitch || !st) return pad.lanes;
  let made = tunedPads.get(pad);
  if (!made) tunedPads.set(pad, (made = new Map()));
  let lanes = made.get(st);
  if (!lanes) {
    const ratio = TUNE_RATIOS[st + MAX_PAD_TUNE];
    const out: Record<string, number> = { ...pad.lanes };
    for (const name of pitch.keys ?? []) out[name] += st;
    for (const name of pitch.rates ?? []) out[name] *= ratio;
    for (const turn of pitch.turns ?? []) {
      const angle = turn.angle * ratio;
      const rings = angle < TURN_LIMIT;
      out[turn.lane] = rings ? turn.amp * Math.cos(angle) : 0;
      out[turn.gain] = rings ? turn.level : 0;
      out[turn.ring] = rings ? turn.decay : 0;
    }
    made.set(st, (lanes = out));
  }
  return lanes;
}

/** The release the allocator assumes until the unit says otherwise: the envelopes' own default. */
const DEFAULT_RELEASE_SECONDS = 0.2;

/** How long a stopped head stays silent, with no lane sounding, before it sleeps (`quiet`). */
const SLEEP_SECONDS = 0.5;
/** Below this, a sample is silence (-100 dB). */
const SILENCE = 1e-5;

/** Every sample of every port below {@link SILENCE}. */
function silent(ports: unknown): boolean {
  for (const output of ports as Float32Array[][]) {
    for (const channel of output) {
      for (let i = 0; i < channel.length; i += 1) if (channel[i] > SILENCE || channel[i] < -SILENCE) return false;
    }
  }
  return true;
}

export function withNoteVoices<P extends FaustProcessorClass>(
  Processor: P,
  dspMeta: { ui?: UiItem[] } & Record<string, unknown>,
  scope: WorkletScope = globalThis as unknown as WorkletScope,
): P {
  const lanes = laneAddresses(dspMeta?.ui);
  if (!lanes) return Processor;
  const padLanes = padLaneAddresses(dspMeta?.ui);
  const tuneLanes = tuneLaneAddresses(dspMeta?.ui);

  // The base class is only known at runtime, so the subclass is written against the interface.
  const Base = Processor as unknown as new (options: unknown) => FaustProcessor;
  const panics = panicAddresses(dspMeta?.ui);
  // The panic counts are the layer's too: written on an all-off's own sample, never automated.
  const owned = new Set([...lanes.flatMap((lane) => Object.values(lane)), ...(padLanes ?? []).flatMap((lane) => Object.values(lane)), ...(tuneLanes ?? []), ...panics]);
  const taps = tapAddresses(dspMeta?.ui);
  const hasBeats = lanes.every((lane) => lane.beat !== undefined);
  const tapped = new Set(taps.map((tap) => tap.address));
  const sleepBlocks = Math.ceil((SLEEP_SECONDS * scope.sampleRate) / BLOCK);
  const fixed = fixedRanges(dspMeta ?? {});
  const clockControls = clockAddresses(dspMeta?.ui);
  class NoteVoicesProcessor extends Base {
    /**
     * The lanes (and the panic counts) are the layer's alone: not AudioParams, so nothing else can automate them and
     * the runtime doesn't scan 3 × polyphony automation arrays every block. A released head's fixed
     * controls are not either: their values come as messages (`ValueMessage`).
     */
    static get parameterDescriptors(): Array<{ name: string }> {
      return Processor.parameterDescriptors.filter((descriptor) => !owned.has(descriptor.name) && !fixed.has(descriptor.name));
    }

    /** Fixed controls' values due on a later frame, by frame: queued at the top of the block they fall in. */
    readonly pendingValues: Array<{ frame: number; path: string; value: number }> = [];

    receiveValues(message: ValueMessage): void {
      if (!Array.isArray(message.ops)) return;
      for (const op of message.ops) {
        if ('cancel' in op) {
          for (let i = this.pendingValues.length - 1; i >= 0; i -= 1) {
            if (this.pendingValues[i].path === op.cancel && this.pendingValues[i].frame >= op.from) this.pendingValues.splice(i, 1);
          }
          continue;
        }
        const range = fixed.get(op.path);
        if (!range || !Number.isFinite(op.value)) continue;
        // As an AudioParam held it: within its range, in single precision.
        const value = Math.fround(Math.min(range[1], Math.max(range[0], op.value)));
        if (!Number.isFinite(op.frame) || op.frame! <= scope.currentFrame) {
          this.setParamValue(op.path, value);
          continue;
        }
        const frame = Math.round(op.frame!);
        let i = this.pendingValues.length;
        while (i > 0 && this.pendingValues[i - 1].frame > frame) i -= 1;
        this.pendingValues.splice(i, 0, { frame, path: op.path, value });
      }
    }

    readonly noteVoices = new NoteVoices({
      polyphony: lanes!.length,
      sampleRate: scope.sampleRate,
      releaseSeconds: DEFAULT_RELEASE_SECONDS,
      kit: !!padLanes,
    });

    /** A kit's pads as the unit last sent them, in pad order, and by key. */
    pads: readonly KitPad[] = [];
    padByKey = new Map<number, KitPad>();
    /** A kit: the tune each entry lane's last strike had, so a pad changed while it rings stays tuned. */
    readonly laneTunes = new Int8Array(lanes!.length);
    /** A kit's strikes this block: [key, velocity, time]. */
    hits: Array<[number, number, number]> = [];

    readonly clip = new ClipPlayer();
    /** A Latent Generator's loop: a clip of its own source. */
    readonly latent = new ClipPlayer(LATENT_SOURCE);
    /** The loop as last sent: a clocked Latent Generator plays its onsets on the hits. */
    latentClip: ClipProgram | null = null;
    /** Its clocked notes' count, for their ids. */
    latentStruck = 0;

    readonly drums = new DrumPlayer();
    /** The note modules whose Rate follows another dimension's hits. */
    readonly clocks = new ClockPlayer();
    /** Each tap lane's last read. */
    readonly tapValues = new Float64Array(taps.length);
    /** All-offs so far: what the panic counts read (they wrap well inside their range). */
    panicCount = 0;
    /** The transport last heard: where a note with no stamp started. */
    transport: TransportMessage | null = null;
    /** By key, what the players' last strike of it was stamped with (`beatOf`). */
    readonly playerStamps = new Map<string, KeyStamp>();

    constructor(options: unknown) {
      super(options);
      // Anything arriving wakes a sleeping head (`quiet`), but a value only read when it next plays: a
      // release time, a mode, the LFO bank (held until a block runs), a fixed control's value (as an
      // AudioParam's change never woke it). An axis moving one of them
      // while stopped would keep the head awake for nothing.
      this.port.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { type?: string; op?: string } | null;
        if (data?.type === PS_LFO_MESSAGE_TYPE || data?.type === VALUE_MESSAGE_TYPE || (data?.type === NOTE_MESSAGE_TYPE && (data.op === 'release' || data.op === 'mode'))) return;
        this.quiet = 0;
      });
      // The taps are read and posted here, on change only: never in the runtime's every-few-blocks round.
      for (const dsp of [this.fDSPCode, this.fFront]) {
        if (taps.length && dsp?.fOutputsItems) dsp.fOutputsItems = dsp.fOutputsItems.filter((path) => !tapped.has(path));
      }
      const initial = (options as { processorOptions?: Record<string, unknown> } | null)?.processorOptions?.[PS_TIME_OPTION];
      if (isTransportMessage(initial)) {
        this.transport = initial;
        this.clip.receive(initial);
        this.latent.receive(initial);
        this.drums.receive(initial);
        this.clocks.receiveTransport(initial);
      }
      this.port.addEventListener('message', (event: MessageEvent) => {
        const message = event.data as NoteMessage | ValueMessage | ClipMessage | LatentMessage | DrumsMessage | ClockMessage | { type: typeof PS_TIME_MESSAGE_TYPE; message: unknown } | null;
        if (message?.type === NOTE_MESSAGE_TYPE) this.receiveNote(message);
        else if (message?.type === VALUE_MESSAGE_TYPE) this.receiveValues(message);
        else if (message?.type === CLIP_MESSAGE_TYPE) this.receiveClip(message);
        else if (message?.type === LATENT_MESSAGE_TYPE) {
          this.latentClip = message.clip;
          this.queueLatent(this.latent.setClip(message.clip, scope.currentFrame));
        }
        else if (message?.type === DRUMS_MESSAGE_TYPE) this.receiveDrums(message);
        else if (message?.type === CLOCK_MESSAGE_TYPE) this.clocks.receive(message, scope.currentFrame);
        else if (message?.type === PS_TIME_MESSAGE_TYPE && isTransportMessage(message.message)) {
          this.transport = message.message;
          this.clip.receive(message.message);
          this.latent.receive(message.message);
          this.drums.receive(message.message);
          this.clocks.receiveTransport(message.message);
        }
      });
    }

    /** The clip: in force at once, or waiting for its beat (a launch), or a launch taken back. */
    receiveClip(message: ClipMessage): void {
      if ('cancel' in message) this.clip.cancelSwap();
      else if (message.swap) this.clip.swapClip(message.clip, message.swap.at, message.swap.ticket);
      else this.queueClip(this.clip.setClip(message.clip, scope.currentFrame));
    }

    receiveDrums(message: DrumsMessage): void {
      const frame = scope.currentFrame;
      if ('drums' in message) this.queueDrums(this.drums.setDrums(message.drums, frame));
      else if ('values' in message) this.drums.setValues(message.values);
      else if ('pattern' in message) this.drums.setPattern(message.pattern);
      else this.queueDrums(this.drums.setBypass(message.bypass, frame));
    }

    /** The Drum Sequencer's ops: notes from its own source (its strikes reported back as the clip's are). */
    queueDrums(ops: DrumOp[]): void {
      this.queuePlayed(ops, DRUMS_SOURCE, this.drums.dimension);
    }

    /** The clip's ops: notes from the clip's own source. */
    queueClip(ops: ClipOp[]): void {
      this.queuePlayed(ops, CLIP_SOURCE, this.clip.dimension);
    }

    /** A Latent Generator's ops: notes from its own source. */
    queueLatent(ops: ClipOp[]): void {
      this.queuePlayed(ops, LATENT_SOURCE, this.latent.dimension);
    }

    /**
     * A note-layer player's ops (the clip's, the Drum Sequencer's) join the note queue as notes from its
     * own source, and go back to the main thread with that source (once per block that has any), so the
     * screens and meters see what it plays, and a release ends only its own notes there too.
     */
    queuePlayed(ops: Array<ClipOp | DrumOp>, source: string, dimension: string): void {
      if (!ops.length) return;
      const seen: ClipNoteEvent[] = [];
      for (const op of ops) {
        const at = op.frame / scope.sampleRate;
        if (op.op === 'on') {
          const tune = 'tune' in op ? op.tune : undefined;
          this.receiveNote({ type: NOTE_MESSAGE_TYPE, op: 'on', id: op.id, pitch: op.pitch, velocity: op.velocity, time: at, source, dimension, tune, beat: op.beat });
          // The screens read what sounds: the pad or the sound of the key where the tune stays apart, else the pitch.
          const pitch = padLanes || this.noteVoices.tuned || !tune ? op.pitch : tunedPitch(op.pitch, tune);
          seen.push({ op: 'on', time: at, id: op.id, pitch, velocity: op.velocity });
        } else if (op.op === 'off') {
          this.receiveNote({ type: NOTE_MESSAGE_TYPE, op: 'off', id: op.id, time: at });
          seen.push({ op: 'off', time: at, id: op.id });
        } else {
          this.receiveNote({ type: NOTE_MESSAGE_TYPE, op: 'source', source, time: at });
          seen.push({ op: 'release', time: at });
        }
      }
      this.port.postMessage({ type: CLIP_NOTES_MESSAGE_TYPE, source, notes: seen });
    }

    /**
     * Note ops waiting for their block, sorted by frame. The allocator takes them in frame order, not
     * in arrival order: a note scheduled ahead and a live note sent after it must still claim lanes in
     * the order they sound, or one's queued writes land on the other's lane.
     */
    readonly pendingNotes: Array<{ frame: number; op: TimedOp }> = [];

    receiveNote(message: NoteMessage): void {
      if (message.op === 'release') {
        this.noteVoices.setRelease(message.seconds, message.tail ?? 0);
        return;
      }
      if (message.op === 'mode') {
        if (message.mono !== undefined) this.noteVoices.setMono(message.mono);
        if (message.legato !== undefined) this.noteVoices.setLegato(message.legato);
        if (message.tuned !== undefined) {
          const on = message.tuned && !!tuneLanes;
          // Off, nothing writes a lane's tune any more: none may be left behind from the last strike.
          if (!on && this.noteVoices.tuned) tuneLanes!.forEach((path) => this.setParamValue(path, 0));
          this.noteVoices.setTuned(on);
        }
        return;
      }
      if (message.op === 'kit') {
        this.setPads(message.pads);
        return;
      }
      // A note played live (not a player's): Roll repeats it while held.
      if (message.op === 'on' && message.source !== CLIP_SOURCE && message.source !== DRUMS_SOURCE && message.source !== LATENT_SOURCE) this.drums.liveOn(message.id, message.pitch, message.velocity, message.tune);
      else if (message.op === 'off') this.drums.liveOff(message.id);
      else if (message.op === 'allOff') this.drums.liveOff(null);
      const { type: _type, ...op } = message;
      const frame = Number.isFinite(op.time) ? Math.round(op.time * scope.sampleRate) : 0;
      // After every op already due on the same frame: arrival order breaks ties.
      let i = this.pendingNotes.length;
      while (i > 0 && this.pendingNotes[i - 1].frame > frame) i -= 1;
      this.pendingNotes.splice(i, 0, { frame, op: op as TimedOp });
    }

    /**
     * Blocks in a row a stopped head has had nothing to play and put out silence. Past `sleepBlocks` it
     * sleeps: its blocks are silence, its DSP isn't run. A message of any kind (a note, the transport, a
     * value, its end) or sound at its input wakes it on that block, and the block runs with the
     * controls as they stand. Every note module plays only while the transport runs, and an instrument
     * sounds only from its lanes, so a stopped head with no lane sounding has nothing of its own to
     * make: a control moved meanwhile (a knob, an axis, a sensor) changes nothing anyone hears.
     */
    quiet = 0;

    /** Still asleep this block: nothing came in. */
    asleep(inputs: unknown): boolean {
      if (this.quiet < sleepBlocks) return false;
      if (silent(inputs)) return true;
      this.quiet = 0;
      return false;
    }

    process(inputs: unknown, outputs: unknown, parameters: unknown): boolean {
      // Fixed values due in this block, queued first: on a shared frame they go before the lanes' writes.
      // One due while the head slept lands at the top of the next block it runs.
      while (this.pendingValues.length && this.pendingValues[0].frame < scope.currentFrame + BLOCK) {
        const { frame, path, value } = this.pendingValues.shift()!;
        this.atTime({ frame: Math.max(frame, scope.currentFrame) }, () => this.setParamValue(path, value));
      }
      if (this.asleep(inputs)) {
        for (const output of outputs as Float32Array[][]) for (const channel of output) channel.fill(0);
        return true;
      }
      // Everything due in this block is allocated now, before the runtime drains its timed queue,
      // so every lane write still lands on its own sample. A late op plays at the top of the block.
      const end = scope.currentFrame + BLOCK;
      const voices = this.noteVoices;
      this.queueClip(this.clip.block(scope.currentFrame, BLOCK, scope.sampleRate));
      const swapped = this.clip.takeSwapped();
      if (swapped.length) this.port.postMessage({ type: CLIP_SWAP_MESSAGE_TYPE, made: swapped } satisfies ClipSwapMessage);
      const writes = this.clocks.active ? this.clocks.block(scope.currentFrame, BLOCK, scope.sampleRate) : [];
      // A clocked Latent Generator steps on the hits: its loop's own starts yield (what sounds ends).
      // Playing on hits, its loop plays on, each note only where a hit lands inside its step.
      const loop = this.latent.block(scope.currentFrame, BLOCK, scope.sampleRate);
      const clocks = this.clocks;
      if (clocks.isOn(LATENT_CLOCK_SLOT)) this.queueLatent(loop.filter((op) => op.op !== 'on'));
      else if (clocks.gated(LATENT_CLOCK_SLOT)) this.queueLatent(loop.filter((op) => op.op !== 'on' || clocks.meets(LATENT_CLOCK_SLOT, op.beat)));
      else this.queueLatent(loop);
      const drums = this.drums.block(scope.currentFrame, BLOCK, scope.sampleRate);
      this.queueDrums(drums.ops);
      if (drums.reading) this.port.postMessage(drums.reading);
      if (writes.length) {
        for (const write of writes) {
          if (write.slot !== LATENT_CLOCK_SLOT) this.writeClock(write);
          else this.queueLatent(loopOnset(this.latentClip, write, scope.sampleRate / (this.latent.transport?.beatsPerSec || 2), `${LATENT_SOURCE}:clock:${(this.latentStruck++).toString(36)}`));
        }
        // The screens read the last hit of each slot: the step it plays, from where, for how long.
        const last = new Map(writes.map((w) => [w.slot, w]));
        this.port.postMessage({
          type: CLOCK_READING_TYPE,
          slots: [...last.values()].map((w) => [w.slot, w.count, w.tick / 24, w.span]),
        } satisfies ClockReadingMessage);
      }
      while (this.pendingNotes.length && this.pendingNotes[0].frame < end) {
        const { frame: due, op } = this.pendingNotes.shift()!;
        const frame = Math.max(due, scope.currentFrame);
        if (op.op === 'on') this.writeLanes(voices.noteOn({ ...op, frame, beat: this.beatOf(op.source, op.pitch, op.beat, frame) }));
        else if (op.op === 'off') this.writeLanes(voices.noteOff({ id: op.id, frame, generation: op.generation }));
        else if (op.op === 'source') this.writeLanes(voices.releaseSource(op.source, frame));
        else {
          this.writeLanes(voices.allNotesOff(frame));
          this.raisePanic(frame);
        }
      }
      if (this.hits.length) {
        this.port.postMessage({ type: KIT_HITS_MESSAGE_TYPE, hits: this.hits } satisfies KitHitsMessage);
        this.hits = [];
      }
      const block = scope.currentFrame;
      const playing = super.process(inputs, outputs, parameters);
      if (taps.length) this.readTaps(block);
      this.quiet = !this.pendingNotes.length && !this.transport?.running && !voices.due(end) && silent(outputs) && silent(inputs) ? this.quiet + 1 : 0;
      return playing;
    }

    /** A kit's pads changed: kept for the next strikes, and written now to every lane ringing one. */
    setPads(pads: readonly KitPad[]): void {
      if (!padLanes) return;
      const was = this.padByKey;
      this.pads = pads;
      this.padByKey = new Map(pads.map((pad) => [pad.key, pad]));
      const frame = scope.currentFrame;
      // A pad gone (made Empty) while it rings fades out.
      this.writeLanes(this.noteVoices.setKit(pads.map(({ key, busy, choke }) => ({ key, busySeconds: busy, choke })), frame));
      // Only a pad whose values changed is written again (messages arrive as copies: compare values).
      for (const { lane, key } of this.noteVoices.soundingPads(frame)) {
        const pad = this.padByKey.get(key);
        if (pad && !sameLanes(pad, was.get(key))) this.writePad(lane, key, frame, undefined, this.laneTunes[lane]);
      }
    }

    /**
     * Pad `key`'s values into every instrument lane that entry lane `lane` reaches (its copies, at
     * c · n + lane). The values are the pad's when the write applies, not when it was queued: a strike
     * delayed by a steal's fade still takes a pad changed meanwhile. A pad gone by then (made Empty)
     * plays as it was queued, and fades (setKit). `fresh` (a strike only) tells the lane whether the
     * pad is new to it (`fresh<lane>`, when the instrument has one). `tune` moves the pad's pitch
     * (`tunedLanes`).
     */
    writePad(lane: number, key: number, frame: number, fresh?: boolean, tune = 0): void {
      const queued = this.padByKey.get(key);
      const stride = lanes!.length;
      for (let j = lane; j < padLanes!.length; j += stride) {
        const controls = padLanes![j];
        this.atTime({ frame }, () => {
          const pad = this.padByKey.get(key) ?? queued;
          if (!pad) return;
          const values = tune ? tunedLanes(pad, tune) : pad.lanes;
          for (const name in values) {
            const path = controls[name];
            if (path !== undefined) this.setParamValue(path, values[name]);
          }
          if (fresh !== undefined && controls.fresh !== undefined) this.setParamValue(controls.fresh, fresh ? 1 : 0);
        });
      }
    }

    /** What the taps saw change in the block that began at `frame`, posted once if anything did. */
    readTaps(frame: number): void {
      const dsp = this.fDSPCode;
      if (!dsp) return;
      let events: TapEvent[] | null = null;
      for (let i = 0; i < taps.length; i += 1) {
        const now = dsp.getParamValue(taps[i].address);
        const was = this.tapValues[i];
        if (now === was) continue;
        this.tapValues[i] = now;
        tapChanges(was, now, taps[i].place, taps[i].lane, (events ??= []));
      }
      if (events?.length) this.port.postMessage({ type: TAP_MESSAGE_TYPE, time: frame / scope.sampleRate, events });
    }

    /**
     * A note's beat as the tick it started on: its stamp, else the transport on its frame. Only a
     * chain of note modules reads it, and draws from it with the key. A live note's stamp already
     * tells a key struck again within a tick apart (the router's); a player here (the clip, the Drum
     * Sequencer's rolls and ratchets) is the same on every peer, so its key struck again on one tick
     * moves on a tick here, and draws afresh; a loop's next pass plays it as before.
     */
    beatOf(source: string, pitch: number, stamp: number | undefined, frame: number): number | undefined {
      if (!hasBeats) return undefined;
      const beat = stamp !== undefined && Number.isFinite(stamp) ? stamp : this.transport ? beatsAt(this.transport, frame, scope.sampleRate) : 0;
      if (source !== CLIP_SOURCE && source !== DRUMS_SOURCE && source !== LATENT_SOURCE) return beatTick(beat);
      // The clip and the Drum Sequencer together: one key struck by both on one tick draws apart too.
      const t = this.transport;
      const framesPerTick = t && t.running && t.beatsPerSec > 0 ? scope.sampleRate / (TICKS_PER_BEAT * t.beatsPerSec) : Infinity;
      return nextKeyTick(this.playerStamps, String(pitch), beat, frame, framesPerTick);
    }

    /** A hit (or the clock going off) into its slot's clock controls, on its frame. */
    writeClock({ frame, slot, hit, count, span, tick, origin, gated }: ClockWrite): void {
      const controls = clockControls.get(slot);
      if (!controls) return;
      this.atTime({ frame: Math.max(frame, scope.currentFrame) }, () => {
        if (controls.clockSpan) this.writeTime(controls.clockSpan, span);
        if (span <= 0) return;
        if (controls.clockCount) this.writeTime(controls.clockCount, count);
        if (controls.clockTick) this.writeTime(controls.clockTick, tick);
        if (controls.clockOrigin) this.writeTime(controls.clockOrigin, origin);
        if (controls.clockGated) this.writeTime(controls.clockGated, gated);
        if (controls.clockHit) this.writeTime(controls.clockHit, hit);
      });
    }

    /** The clock controls' writers, straight into the DSP as the time layer writes its own (resolved on first use). */
    private readonly timeWriters = new Map<string, (value: number) => void>();
    private writeTime(path: string, value: number): void {
      let write = this.timeWriters.get(path);
      if (!write) {
        const direct = dspWriter(this, path);
        if (!direct) return this.setParamValue(path, value);
        this.timeWriters.set(path, (write = direct));
      }
      write(value);
    }

    /** An all-off, on its own sample: every module holding notes past their key-up lets them go. */
    raisePanic(frame: number): void {
      if (!panics.length) return;
      const count = (this.panicCount = (this.panicCount + 1) % 1048576);
      this.atTime({ frame }, () => panics.forEach((path) => this.setParamValue(path, count)));
    }

    writeLanes(writes: LaneWrite[]): void {
      for (const { frame, lane, control, value, fresh, tune } of writes) {
        if (control === 'tune') {
          // Every instrument lane the entry lane reaches (a lanes-adding effect's copies, at c · n + lane).
          for (let j = lane; tuneLanes && j < tuneLanes.length; j += lanes!.length) {
            const path = tuneLanes[j];
            this.atTime({ frame }, () => this.setParamValue(path, value));
          }
          continue;
        }
        if (control === 'pad') {
          const pad = this.pads[value];
          if (pad) {
            this.laneTunes[lane] = Math.min(MAX_PAD_TUNE, Math.max(-MAX_PAD_TUNE, Math.round(tune ?? 0)));
            this.writePad(lane, pad.key, frame, !!fresh, tune);
            this.hits.push([pad.key, 0, frame / scope.sampleRate]);
          }
          continue;
        }
        // The strike's velocity, for the hit it belongs to (written right after its pad).
        if (control === 'vel' && padLanes && this.hits.length && value > 0) {
          const last = this.hits[this.hits.length - 1];
          if (last[1] === 0 && last[2] === frame / scope.sampleRate) last[1] = value / 127;
        }
        const path = lanes![lane][control];
        if (path === undefined) continue;
        this.atTime({ frame }, () => this.setParamValue(path, value));
      }
    }
  }
  return NoteVoicesProcessor as unknown as P;
}
