/**
 * @file src/input/surfaceNotes.ts
 * @description The notes the instrument's surface plays (Keys, by finger, mouse or computer
 * keyboard), and its wheels' bend and modulation, handed to whoever routes notes. The surface only
 * reports; the router decides which Orbiter and dimension sounds them.
 *
 * Each note carries an `id`, and its off names the on it ends, so two sources holding the same
 * pitch never cut each other off.
 */

export interface SurfaceNoteEvent {
  type: 'on' | 'off';
  /** Unique per sounding note; an off carries its on's id. */
  id: string;
  /** MIDI note number, 0–127. */
  pitch: number;
  /**
   * Semitones away from the key's own pitch (a Drum Sequencer's Tunings pad), absent for none: the key
   * still says which sound, so a kit plays that pad higher or lower.
   */
  tune?: number;
  /** 0 … 1 (an off carries 0). */
  velocity: number;
  /** Audio-context seconds when it should sound; 0 means now. */
  time: number;
  /** `audition`: an editor's own note (a piano roll's key tap or note drag), heard but never recorded. */
  source: 'keyboard' | typeof AUDITION_SOURCE;
  /** The voice whose surface played it. */
  voiceId: string | null;
}

/** An editor's own notes: heard, never recorded by REC. */
export const AUDITION_SOURCE = 'audition';

type Listener = (event: SurfaceNoteEvent) => void;

const listeners = new Set<Listener>();

/** Hear every note a surface plays. Returns the unsubscribe. */
export function subscribeSurfaceNotes(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitSurfaceNote(event: SurfaceNoteEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.warn('[surfaceNotes] a listener failed', error);
    }
  }
}

/** The wheels beside the keys: pitch bend −1 … 1 (springs back to 0) and modulation 0 … 1. */
export interface SurfaceExpressionEvent {
  bend?: number;
  mod?: number;
  voiceId: string | null;
}

const expressionListeners = new Set<(event: SurfaceExpressionEvent) => void>();

/** Hear the wheels. Returns the unsubscribe. */
export function subscribeSurfaceExpression(listener: (event: SurfaceExpressionEvent) => void): () => void {
  expressionListeners.add(listener);
  return () => {
    expressionListeners.delete(listener);
  };
}

export function emitSurfaceExpression(event: SurfaceExpressionEvent): void {
  for (const listener of expressionListeners) {
    try {
      listener(event);
    } catch (error) {
      console.warn('[surfaceNotes] an expression listener failed', error);
    }
  }
}
