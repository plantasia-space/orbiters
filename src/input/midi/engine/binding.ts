/**
 * @file src/input/midi/engine/binding.ts
 * @description What a learned MIDI control IS, how an incoming control event finds it, and how it is
 * stored. The one model every MIDI path shares: the runtime maps, the slice store, the save, the load.
 *
 * ## The kinds of control
 *
 * - `cc` — a 7-bit Control Change (128 steps).
 * - `cc14` — a 14-bit Control Change pair: the coarse half on CC 0–31, the fine half on CC 32–63
 *   (16,384 steps). `number` is the coarse CC.
 * - `nrpn` — a Non-Registered Parameter Number (CC 99/98 select it, CC 6/38 carry the value): up to
 *   16,384 parameters of 16,384 steps each. `number` is the 14-bit parameter number.
 * - `note` — a key or pad.
 *
 * An endless encoder sends steps, not a position. It is a `cc` with an `encoding`: how its steps are
 * counted, of the three ways controllers do it (`RELATIVE_ENCODINGS`). Learn tells which from the values
 * it hears (`learn.ts`).
 *
 * A binding with NO type is one saved before types existed. Back then a note and a CC shared one number
 * space, and nothing recorded which of the two was learned, so such a binding answers both, exactly as
 * it always has. Every new learn records its type.
 *
 * ## The field names
 *
 * At runtime the number lives in `cc`, the name every map, the feedback bridge and the indicators have
 * always read. Channels are 0-based at runtime.
 *
 * ## Stored shape
 *
 * Version 2: `{ v: 2, type, channel (0-based), number, encoding? }`. It names its version so that a reader never
 * has to guess the channel's base: the version-less shape saved channels 1-based, and the server capped
 * them at 15, which made a channel-16 control come back on channel 15. A version 2 channel is 0–15,
 * which that cap leaves alone. The version-less shape is still read (channel − 1, untyped); nothing new
 * is written in it.
 */

export type MidiControlType = 'cc' | 'cc14' | 'nrpn' | 'note';

/**
 * How an endless encoder counts its steps, in 7 bits:
 * - `twos`: two's complement. 1 … 63 up, 127 … 65 down (127 is one step down).
 * - `offset`: around 64. 65 is one step up, 63 one step down.
 * - `sign`: a sign bit. 1 … 63 up, 65 … 127 down (65 is one step down).
 */
export type RelativeEncoding = 'twos' | 'offset' | 'sign';
export const RELATIVE_ENCODINGS: readonly RelativeEncoding[] = ['twos', 'offset', 'sign'];

/** A learned control, as the runtime maps hold it. */
export interface MidiBinding {
  /** 0-based. */
  channel: number;
  /** The control's number: the CC, the coarse CC of a pair, the NRPN parameter, or the note. */
  cc: number;
  /** Absent: an untyped binding saved before types existed (answers a note or a 7-bit CC). */
  type?: MidiControlType;
  /** An endless encoder's step counting (a `cc` only). Absent: the control sends a position. */
  encoding?: RelativeEncoding;
}

/** One control moving, as the decoder reads it off the wire. */
export interface MidiControlEvent {
  type: MidiControlType;
  /** 0-based. */
  channel: number;
  number: number;
  /** The position, 0–1, at the control's own resolution. */
  value: number;
  /** The same position on the 0–127 scale the switch-like targets read (a kick's edge, a select's step). */
  midiValue: number;
  /** A note's velocity, 0–127 (0 for its release). */
  velocity?: number;
}

export interface StoredMidiBindingV2 {
  v: 2;
  type: MidiControlType;
  channel: number;
  number: number;
  encoding?: RelativeEncoding;
  deviceId?: string;
}

const TYPES: ReadonlySet<string> = new Set<MidiControlType>(['cc', 'cc14', 'nrpn', 'note']);
const MAX_NUMBER: Record<MidiControlType, number> = { cc: 127, cc14: 31, nrpn: 16383, note: 127 };

const isMidiControlType = (value: unknown): value is MidiControlType => typeof value === 'string' && TYPES.has(value);

/** Does this binding answer this event? */
export function bindingMatches(binding: MidiBinding, event: Pick<MidiControlEvent, 'type' | 'channel' | 'number'>): boolean {
  if (binding.channel !== event.channel || binding.cc !== event.number) return false;
  if (binding.type) return binding.type === event.type;
  return event.type === 'cc' || event.type === 'note';
}

/** A binding from loose parts, or null when they don't make one. */
export function makeBinding({ channel, cc, type, encoding }: { channel?: unknown; cc?: unknown; type?: unknown; encoding?: unknown }): MidiBinding | null {
  const ch = Number(channel);
  const number = Number(cc);
  if (!Number.isInteger(ch) || ch < 0 || ch > 15 || !Number.isInteger(number) || number < 0) return null;
  if (type === undefined || type === null) return number <= 127 ? { channel: ch, cc: number } : null;
  if (!isMidiControlType(type) || number > MAX_NUMBER[type]) return null;
  if (type === 'cc' && isRelativeEncoding(encoding)) return { channel: ch, cc: number, type, encoding };
  return { channel: ch, cc: number, type };
}

const isRelativeEncoding = (value: unknown): value is RelativeEncoding =>
  typeof value === 'string' && (RELATIVE_ENCODINGS as readonly string[]).includes(value);

/**
 * How many encoder steps cross a parameter's whole travel: twice the 7-bit steps, so an encoder is
 * finer than a fader. A fast turn sends bigger steps, so it still crosses quickly.
 */
export const ENCODER_STEPS_PER_RANGE = 256;

/** Where an endless encoder's message takes a position (0–1): from `current`, by the steps it sent. */
export function stepPosition(current: number, encoding: RelativeEncoding, value: number): number {
  return Math.min(1, Math.max(0, current + relativeSteps(encoding, value) / ENCODER_STEPS_PER_RANGE));
}

/**
 * An endless encoder's step, in steps (signed), from the 7-bit value it sent, read the way it counts.
 *
 * A turn one way while learning cannot always tell two ways of counting apart (`encodingOf`): 1, 1, 1
 * is two's complement or sign bit, 65, 65, 65 offset or sign bit. Where the guess may be wrong, the
 * value the other way would send for a small step is read as that small step, never as the huge one
 * the guess would make of it: so turning back never jumps across the range. Elsewhere each way's own
 * reading stands, big accelerated steps included.
 */
export function relativeSteps(encoding: RelativeEncoding, value: number): number {
  const v = value & 0x7f;
  switch (encoding) {
    case 'twos':
      // Maybe sign bit: 65–79 is a small step down (two's complement would read 63–49 down).
      if (v >= 65 && v <= 79) return -(v - 64);
      return v < 64 ? v : v - 128;
    case 'offset':
      // Maybe sign bit turned down: 1–15 is a small step up, and 113–127 a two's-complement step down
      // (offset would read 63–49 down and 49–63 up).
      if (v >= 1 && v <= 15) return v;
      if (v >= 113) return v - 128;
      return v - 64;
    case 'sign':
      return v < 64 ? v : -(v - 64);
  }
}

/** The badge's kind label: what the CH/… indicator names the control. */
export function bindingLabel(binding: Pick<MidiBinding, 'type'>): string {
  return binding.type ?? 'cc';
}

/**
 * The stored form of a binding. An untyped binding (only ever loaded, never learned now) is written as
 * the 7-bit CC it has always behaved as for knobs.
 */
export function encodeBinding(binding: MidiBinding, deviceId?: string | null): StoredMidiBindingV2 {
  const stored: StoredMidiBindingV2 = { v: 2, type: binding.type ?? 'cc', channel: binding.channel, number: binding.cc };
  if (binding.encoding) stored.encoding = binding.encoding;
  if (deviceId) stored.deviceId = deviceId;
  return stored;
}

/** A stored binding (either version) as the runtime holds it, or null when it is not one. */
export function decodeBinding(stored: unknown): MidiBinding | null {
  if (!stored || typeof stored !== 'object') return null;
  const record = stored as Record<string, unknown>;
  if (record.v === 2) return makeBinding({ channel: record.channel, cc: record.number, type: record.type, encoding: record.encoding });
  // Version-less: channel saved 1-based (0 from older writers reads as channel 1), untyped.
  const channelRaw = Number(record.channel);
  return makeBinding({ channel: Number.isFinite(channelRaw) ? Math.max(0, channelRaw - 1) : 0, cc: record.cc });
}
