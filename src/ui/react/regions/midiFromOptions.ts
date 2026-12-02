/**
 * @file src/ui/react/regions/midiFromOptions.ts
 * @description A dimension's MIDI From (Input and Channel) as its choices, for every place it is
 * set: the MIDI learn header (the focused dimension) and the Studio's MIDI in tile (its own). One
 * setting, read and written through `noteInputs`, so a change in either place shows in the other.
 */
import { useSyncExternalStore } from 'react';
import { connectedMidiInputs, getNoteInput, setNoteInput, subscribeNoteInputs } from '../../../input/notes/noteInputs';
import { ALL_INS, COMPUTER_KEYBOARD, DEFAULT_NOTE_INPUT, NO_INPUT, deviceInput, deviceNameOf, type NoteDestination, type NoteInput } from '../../../input/notes/noteRouter';
import { getT } from '../../../i18n/index';

export type MidiFromOption = { value: string; label: string };

const CHANNELS = Array.from({ length: 16 }, (_, i) => i);
const ALL_CHANNELS = 'all';

/** A destination's MIDI From, and a way to change one half of it (`destination()` is read each time). */
export function useNoteInput(destination: () => NoteDestination | null): [NoteInput, (next: Partial<NoteInput>) => void] {
  const from = useSyncExternalStore(subscribeNoteInputs, () => {
    const at = destination();
    return at ? getNoteInput(at) : DEFAULT_NOTE_INPUT;
  });
  const change = (next: Partial<NoteInput>) => {
    const at = destination();
    if (at) setNoteInput(at, { ...from, ...next });
  };
  return [from, change];
}

/** Where notes come from: All Ins, the Computer Keyboard, each device, or No Input. A saved device that isn't plugged in stays listed, and says so. */
export function useInputOptions(input: string): MidiFromOption[] {
  const t = getT();
  const devices = useSyncExternalStore(subscribeNoteInputs, connectedMidiInputs);
  const saved = deviceNameOf(input);
  const offline = saved !== null && !devices.includes(saved) ? [saved] : [];
  return [
    { value: ALL_INS, label: t('midiFrom.input.all') },
    { value: COMPUTER_KEYBOARD, label: t('midiFrom.input.keyboard') },
    ...devices.map((name) => ({ value: deviceInput(name), label: name })),
    ...offline.map((name) => ({ value: deviceInput(name), label: t('midiFrom.input.offline', { name }) })),
    { value: NO_INPUT, label: t('midiFrom.input.none') },
  ];
}

/** Which channel plays: All Channels or 1 … 16. */
export function channelOptions(): MidiFromOption[] {
  const t = getT();
  return [
    { value: ALL_CHANNELS, label: t('midiFrom.channel.all') },
    ...CHANNELS.map((n) => ({ value: String(n), label: t('midiFrom.channel.one', { n: n + 1 }) })),
  ];
}

/** The channel as its option's value, and back. */
export const channelValue = (channel: number | null): string => (channel === null ? ALL_CHANNELS : String(channel));
export const channelOf = (value: string): number | null => (value === ALL_CHANNELS ? null : Number(value));
