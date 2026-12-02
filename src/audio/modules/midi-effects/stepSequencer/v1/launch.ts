/**
 * When a tapped pattern starts: on the Orbiter's launch grid, as a beat does in the Drum Sequencer,
 * and what Shift makes of it. Pure: the surface, the module's screen and the tests share it.
 *
 * A tap follows the grid: with a grid set it waits for the grid's next boundary, counted from beat 0
 * (so every peer of a room names the same beat); with the grid off, or stopped, it switches at once.
 * Shift flips what a tap does: with a grid set, at once; with the grid off, on the next bar.
 */
import { nextLaunchStep } from '../../drumSequencer/v1/drums';
import type { Bar } from './steps';

/** What the launch rule reads of the transport. */
export interface LaunchClock {
  running: boolean;
  beats: number;
  bar?: Bar;
  /** The Orbiter's launch grid in bars (0: none). */
  launchGridBars?: number;
}

export interface LaunchPlan {
  /** The beat the switch starts on; null: at once. */
  at: number | null;
  /** The grid it waits for, in bars (0 with `at` null). */
  bars: number;
}

const FOUR_FOUR: Bar = { n: 4, d: 1 };

/** What a tap does now. */
export function launchPlan(clock: LaunchClock | null | undefined, shift: boolean): LaunchPlan {
  if (!clock?.running) return { at: null, bars: 0 };
  const grid = Math.max(0, Number(clock.launchGridBars) || 0);
  // Shift inverts the grid: set, it is skipped; off, a bar stands in for it.
  const bars = shift ? (grid > 0 ? 0 : 1) : grid;
  if (!(bars > 0)) return { at: null, bars: 0 };
  const at = nextLaunchStep(clock.beats * 4, bars, clock.bar ?? FOUR_FOUR) / 4;
  // On the boundary this very moment: nothing to wait for. Before the grid's first beat (a playhead
  // ahead of the track's grid marker) there is no boundary to name yet: at once too.
  return at > clock.beats + 1e-6 && at > 0 ? { at, bars } : { at: null, bars };
}

/** A grid's size in words: "1 bar", "2 bars", "1/2 bar". */
export function barsWord(bars: number): string {
  if (bars >= 1) return `${Math.round(bars * 100) / 100} bar${bars === 1 ? '' : 's'}`;
  const part = Math.round(1 / bars);
  return `1/${part} bar`;
}

/** The "Tap launches …" readout: what a tap does now, Shift counted in. */
export function launchWords(clock: LaunchClock | null | undefined, shift: boolean): string {
  if (!clock?.running) return 'now';
  const grid = Math.max(0, Number(clock.launchGridBars) || 0);
  const bars = shift ? (grid > 0 ? 0 : 1) : grid;
  return bars > 0 ? `in ${barsWord(bars)}` : 'now';
}

/** The beats left before a waiting switch, counted down as Play counts in: 1 at the least. */
export function beatsLeft(at: number, clock: LaunchClock | null | undefined): number {
  return Math.max(1, Math.ceil(at - (clock?.beats ?? 0) - 1e-9));
}
