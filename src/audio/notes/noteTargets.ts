/**
 * Where notes can sound changed: a note head was built, rebuilt or stopped. Told by the engine;
 * heard by whoever holds notes that had nowhere to sound yet (a room's notes for a deck still
 * loading, or its head still compiling).
 */
const listeners = new Set<() => void>();

export function noteTargetsChanged(): void {
  listeners.forEach((listener) => listener());
}

/** Returns the unsubscribe. */
export function onNoteTargetsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Where Hold is on may have changed: a generator's latch value, its bypass, a rack. Told by the
 * engine's note heads; heard by the note router, which ends the latched notes nothing holds any more.
 */
const holdListeners = new Set<() => void>();

export function noteHoldsChanged(): void {
  holdListeners.forEach((listener) => listener());
}

export function onNoteHoldsChanged(listener: () => void): () => void {
  holdListeners.add(listener);
  return () => holdListeners.delete(listener);
}

export type NoteTransportState = 'playing' | 'paused' | 'stopped';

/** A voice's transport played, paused or stopped: latched notes follow it (the engine tells; the router hears). */
const transportListeners = new Set<(engine: object, state: NoteTransportState) => void>();

export function noteTransportChanged(engine: object, state: NoteTransportState): void {
  transportListeners.forEach((listener) => listener(engine, state));
}

export function onNoteTransportChanged(listener: (engine: object, state: NoteTransportState) => void): () => void {
  transportListeners.add(listener);
  return () => transportListeners.delete(listener);
}

/** What a note module plays on its instrument's own controls (Axis Notes' mod wheel and pressure); null: back to rest. */
export interface ModuleExpression { mod: number; pressure: number }

/**
 * A note module's expression changed, in a dimension of an engine's voice (the engine's note heads
 * tell; the note router hears and merges it, the one owner of a dimension's wheels).
 */
const expressionListeners = new Set<(engine: object, dimensionId: string, value: ModuleExpression | null) => void>();

export function noteModuleExpression(engine: object, dimensionId: string, value: ModuleExpression | null): void {
  expressionListeners.forEach((listener) => listener(engine, dimensionId, value));
}

export function onNoteModuleExpression(listener: (engine: object, dimensionId: string, value: ModuleExpression | null) => void): () => void {
  expressionListeners.add(listener);
  return () => expressionListeners.delete(listener);
}
