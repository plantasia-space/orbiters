/**
 * @file src/input/midi/engine/noteInputSlices.ts
 * @description Each head dimension's MIDI From, kept in the same slices as the learned bindings: the
 * Orbiter's, or the collection stage's when the collection holds the mappings.
 */
import { encodeNoteInput, installNoteInputStore, isDefaultNoteInput, noteInputKey } from '../../notes/noteInputs';
import { DEFAULT_NOTE_INPUT, type NoteInput } from '../../notes/noteRouter';
import { clearMidiBinding, saveMidiBinding } from '../midiSliceSource';
import { parseScopeKey } from '../sliceKeys';
import type { MidiScope } from './scope';

interface NoteInputStore {
  hasLoaded(scopeKey: string): boolean;
  noteInputsFor(scopeKey: string): Map<string, NoteInput> | null;
  setNoteInput(scopeKey: string, paramKey: string, from: NoteInput | null): void;
}

export interface NoteInputDeps {
  scope: MidiScope;
  slices: NoteInputStore;
  loadOnce(scopeKey: string): Promise<void>;
  /** The connected inputs, as the ports report them. */
  inputs(): Array<{ name?: string | null; id?: string | null; state?: string | null }>;
}

export interface NoteInputSlices {
  /** Tell the readers (the header) something changed: a slice, a port. */
  notify(): void;
  /** Forget which slices were fetched for a MIDI From (a reload, a change of person). */
  forgetFetches(): void;
  uninstall(): void;
}

export function installNoteInputSlices(deps: NoteInputDeps): NoteInputSlices {
  const listeners = new Set<() => void>();
  const fetched = new Set<string>();
  let names: string[] = [];

  /** Where a dimension's MIDI From is kept, or null until its voice knows its Orbiter. */
  const slotOf = (voiceId: string | null, dimensionId: string) => {
    const descriptor = { voiceId: deps.scope.noteInputVoice(voiceId) };
    const scopeKey = deps.scope.scopeKeyFor(descriptor);
    if (!scopeKey) return null;
    return { scopeKey, paramKey: deps.scope.sliceKeyFor(descriptor, noteInputKey(dimensionId)) as string };
  };

  const notify = () =>
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.warn('[MIDI] A MIDI From listener failed:', error);
      }
    });

  const uninstall = installNoteInputStore({
    read: ({ voice, dimension }: { voice: string | null; dimension: string }) => {
      const slot = slotOf(voice, dimension);
      if (!slot) return DEFAULT_NOTE_INPUT;
      if (!deps.slices.hasLoaded(slot.scopeKey) && !fetched.has(slot.scopeKey)) {
        // Fetched once (this runs on every note), and the readers are told when it lands.
        fetched.add(slot.scopeKey);
        void deps.loadOnce(slot.scopeKey).then(notify, () => {});
      }
      return deps.slices.noteInputsFor(slot.scopeKey)?.get(slot.paramKey) ?? DEFAULT_NOTE_INPUT;
    },
    write: ({ voice, dimension }: { voice: string | null; dimension: string }, from: NoteInput) => {
      const slot = slotOf(voice, dimension);
      const scope = slot && parseScopeKey(slot.scopeKey);
      if (!slot || !scope) return;
      const reset = isDefaultNoteInput(from);
      // Local first, as a learn is: the next note obeys it, and a fetch that raced it is discarded.
      deps.slices.setNoteInput(slot.scopeKey, slot.paramKey, reset ? null : from);
      const target = { scope: scope.scope, entityId: scope.entityId, parameterId: slot.paramKey };
      Promise.resolve(reset ? clearMidiBinding(target) : saveMidiBinding({ ...target, binding: encodeNoteInput(from) })).catch((error) => {
        console.warn('[MIDI] Could not save a MIDI From:', error);
      });
    },
    // One name per connected input, the same array until a port comes or goes.
    devices: () => {
      const next = [...new Set(deps.inputs().filter((port) => port.state !== 'disconnected').map((port) => port.name || port.id).filter(Boolean))] as string[];
      if (next.join('\u0000') !== names.join('\u0000')) names = next;
      return names;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });

  return { notify, forgetFetches: () => fetched.clear(), uninstall };
}
