/**
 * @file src/input/bodySelect.ts
 * @description The events the keys fire on `document` for the Studio: Q, W, E when they pick a body
 * (the World, the Moon or the Star), so the Studio, when open, picks the body it edits too; and 1, 2, 3
 * before they switch the World's dimension, so a Studio editing the Moon or the Star picks that
 * body's dimension instead (and cancels the event: the World's stays as it is).
 */

export type BodyKeyName = 'world' | 'moon' | 'star';

export interface BodySelectDetail {
  body: BodyKeyName;
  /** The voices the key was aimed at. */
  voiceIds: string[];
}

export const BODY_SELECT_EVENT = 'orbiters:body-select';

export interface DimensionSelectDetail {
  /** 0 for I, 1 for II, 2 for III. */
  index: number;
  /** The voices the key was aimed at. */
  voiceIds: string[];
  /**
   * Who took the key for a Moon or Star dimension: a voice's stage adds its voice (only that voice's
   * World keeps its dimension; a key aimed at several voices still switches the others'), a stage
   * with no voice id (a single Orbiter) adds null: every voice's World keeps it.
   */
  taken: (string | null)[];
}

/** Fired before 1, 2, 3 switch the World's dimension: a listener that takes the key says so in `taken`. */
export const DIMENSION_SELECT_EVENT = 'orbiters:dimension-select';
