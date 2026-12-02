/**
 * @file src/input/notes/noteChanges.ts
 * @description Every note that starts or ends, where it went, as the note router tells it: for whoever
 * listens without loading the router (a voice's REC writes what it hears into a clip).
 */
import type { NoteChange } from './noteRouter';

/** The source of a room player's notes: `room:<clientId>` (roomNotes.ts). */
export const ROOM_SOURCE_PREFIX = 'room:';

const listeners = new Set<(change: NoteChange) => void>();

/** Listen to every note change. Returns the unsubscribe. */
export function onNoteChange(listener: (change: NoteChange) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The router's: a note started or ended. */
export function emitNoteChange(change: NoteChange): void {
  listeners.forEach((listener) => listener(change));
}
