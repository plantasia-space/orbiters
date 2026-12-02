/**
 * @file src/input/notes/noteInputs.ts
 * @description Each head dimension's MIDI From (which input and channel its notes come from), as
 * it is stored and read.
 *
 * It is saved beside the learned MIDI bindings, in the same slice (`orbiter:<id>`, or the
 * collection's stage when the collection holds the mappings), under `noteInput:<dimensionId>`. So it
 * loads, copies and follows the Orbiter / Collection choice exactly as the learned bindings do.
 *
 * The store is `MIDIController`'s; it installs itself here, so the router and the UI read and write
 * MIDI From without importing the controller.
 */
import { DEFAULT_NOTE_INPUT, type NoteDestination, type NoteInput } from './noteRouter';

export const NOTE_INPUT_PREFIX = 'noteInput:';

/** The binding key a dimension's MIDI From is stored under (before any stage qualifier). */
export const noteInputKey = (dimensionId: string) => `${NOTE_INPUT_PREFIX}${dimensionId}`;
export const isNoteInputKey = (key: string) => key.startsWith(NOTE_INPUT_PREFIX);

/**
 * On the wire: `{ input, inputChannel }`, the channel 1 … 16 and absent for All Channels. Not
 * `channel`: the server clamps a binding's `channel` to 0 … 15, which would turn Ch. 16 into 15.
 */
export interface StoredNoteInput {
  input: string;
  inputChannel?: number;
}

export function encodeNoteInput(from: NoteInput): StoredNoteInput {
  return from.channel === null ? { input: from.input } : { input: from.input, inputChannel: from.channel + 1 };
}

export function decodeNoteInput(stored: unknown): NoteInput | null {
  if (!stored || typeof stored !== 'object') return null;
  const { input, inputChannel } = stored as Record<string, unknown>;
  if (typeof input !== 'string' || !input) return null;
  const channel = Number.isInteger(inputChannel) && (inputChannel as number) >= 1 && (inputChannel as number) <= 16 ? (inputChannel as number) - 1 : null;
  return { input, channel };
}

export const isDefaultNoteInput = (from: NoteInput) => from.input === DEFAULT_NOTE_INPUT.input && from.channel === DEFAULT_NOTE_INPUT.channel;

// ── The store bridge ────────────────────────────────────────────────────────

export interface NoteInputStore {
  read(destination: NoteDestination): NoteInput;
  /** Save a dimension's MIDI From (the default removes the stored entry). */
  write(destination: NoteDestination, from: NoteInput): void;
  /** The MIDI inputs connected now, by name: what the Input selector offers. */
  devices(): string[];
  /** A MIDI From changed, a slice loaded, or a device came or went. */
  subscribe(listener: () => void): () => void;
}

let store: NoteInputStore | null = null;

/** The controller installs its store. Returns the uninstall. */
export function installNoteInputStore(next: NoteInputStore): () => void {
  store = next;
  return () => {
    if (store === next) store = null;
  };
}

/** A dimension's MIDI From; the default until the store answers. */
export const getNoteInput = (destination: NoteDestination): NoteInput => store?.read(destination) ?? DEFAULT_NOTE_INPUT;

export function setNoteInput(destination: NoteDestination, from: NoteInput): void {
  store?.write(destination, from);
}

const NO_DEVICES: string[] = [];
export const connectedMidiInputs = (): string[] => store?.devices() ?? NO_DEVICES;

export const subscribeNoteInputs = (listener: () => void): (() => void) => store?.subscribe(listener) ?? (() => {});
