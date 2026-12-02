/**
 * The room's part of every note module's seed (`ps_notes.lib`: a draw comes from room, slot and
 * step). One whole number per room, the same on every peer because it comes from the room's id;
 * 0 alone. The notes units write it into each control tagged `ps_notes:room`.
 */

/** `psNotesRoom`'s range in ps_notes.lib: 24 bits, exact in a float32. */
const ROOM_SEED_MASK = 0xffffff;

/** A room id to its seed: FNV-1a over its characters, folded to 24 bits. */
export function roomSeedOf(roomId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < roomId.length; i += 1) {
    hash ^= roomId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // 0 is "alone": a room never draws as if it were.
  return (hash & ROOM_SEED_MASK) || 1;
}

let seed = 0;
/** Who set the seed: only they may take it back. */
let owner: object | null = null;
const listeners = new Set<(seed: number) => void>();

/** The seed the notes units draw with now. */
export const notesRoomSeed = (): number => seed;

function setSeed(next: number): void {
  if (next === seed) return;
  seed = next;
  listeners.forEach((listener) => listener(seed));
}

/**
 * Joining a room: its id. Returns the leave, scoped to this join, so a room torn down late can't
 * reset the seed of the one that replaced it.
 */
export function joinNotesRoom(roomId: string): () => void {
  const token = {};
  owner = token;
  setSeed(roomSeedOf(roomId));
  return () => {
    if (owner !== token) return;
    owner = null;
    setSeed(0);
  };
}

/** Follow the seed. Returns the unsubscribe. */
export function onNotesRoomSeed(listener: (seed: number) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
