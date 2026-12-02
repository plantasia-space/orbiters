/**
 * The pure drift math behind shared timecode: folding a raw difference into the only comparison a
 * wrapping playhead can honestly make, and picking the gentlest rung that will absorb it.
 *
 * The rules worth pinning are the ones that are easy to get subtly wrong: the fold is signed and
 * symmetric (so "behind" and "ahead" survive a loop boundary), the median makes one glitched read
 * unable to move a decision on its own, and a loop too short for the fold to distinguish "far
 * behind" from "nearly a lap ahead" must NOT be offered the hard-realign rung.
 */
import { describe, it, expect } from 'vitest';
import {
  foldDriftMs,
  medianOf,
  decideDriftAction,
  DRIFT_TRIM_RATIO,
  DRIFT_IGNORE_MS,
  DRIFT_REALIGN_MS,
  DRIFT_TRIM_CLEAR_MS,
} from '../../src/sync/drift';

describe('foldDriftMs', () => {
  it('leaves a small difference alone, signed', () => {
    expect(foldDriftMs(40, 4000)).toBe(40);
    expect(foldDriftMs(-40, 4000)).toBe(-40);
  });

  it('folds across the wrap: 10 ms before the end vs 10 ms after the start is 20 ms, not a lap', () => {
    // actual just after the loop start, expected just before its end → −3980 raw.
    expect(foldDriftMs(-3980, 4000)).toBe(20);
    expect(foldDriftMs(3980, 4000)).toBe(-20);
  });

  it('folds to ±period/2 and keeps the boundary on the positive side', () => {
    expect(foldDriftMs(2000, 4000)).toBe(2000); // exactly half a period stays positive
    expect(foldDriftMs(2001, 4000)).toBe(-1999);
  });

  it('is periodic — a whole number of laps is zero drift', () => {
    expect(foldDriftMs(12_000, 4000)).toBe(0);
    expect(foldDriftMs(-8000, 4000)).toBe(0);
  });

  it('refuses to answer without a usable period (unresolved duration, no engaged loop)', () => {
    expect(foldDriftMs(50, 0)).toBeNull();
    expect(foldDriftMs(50, null)).toBeNull();
    expect(foldDriftMs(NaN, 4000)).toBeNull();
  });
});

describe('medianOf', () => {
  it('takes the middle of a three-sample window — one glitch cannot move it', () => {
    expect(medianOf([30, 5000, 34])).toBe(34);
    expect(medianOf([-30, -34, -5000])).toBe(-34);
  });

  it('averages the middle pair for an even window, and ignores non-finite reads', () => {
    expect(medianOf([10, 20, 30, 40])).toBe(25);
    expect(medianOf([10, NaN, 30])).toBe(20);
  });

  it('has nothing to say about an empty window', () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf(null)).toBeNull();
  });
});

describe('decideDriftAction', () => {
  const PERIOD = 60_000; // a long track — the realign rung is available

  it('does nothing inside the tolerance, and holds a trim that is still working', () => {
    const held = DRIFT_TRIM_RATIO;
    const decision = decideDriftAction({ medianMs: DRIFT_IGNORE_MS - 1, periodMs: PERIOD, trim: held });
    expect(decision).toEqual({ rung: 'none', trim: held });
  });

  it('drops the trim only once converged — hysteresis, so it cannot oscillate on the gate', () => {
    const held = DRIFT_TRIM_RATIO;
    expect(decideDriftAction({ medianMs: DRIFT_TRIM_CLEAR_MS - 1, periodMs: PERIOD, trim: held }))
      .toEqual({ rung: 'none', trim: 0 });
    // Between the clear gate and the ignore gate the trim is KEPT, not dropped and not re-applied.
    expect(decideDriftAction({ medianMs: DRIFT_TRIM_CLEAR_MS + 1, periodMs: PERIOD, trim: held }))
      .toEqual({ rung: 'none', trim: held });
  });

  it('trims in the direction that closes the gap: behind speeds up, ahead slows down', () => {
    expect(decideDriftAction({ medianMs: -60, periodMs: PERIOD })).toEqual({
      rung: 'trim',
      trim: DRIFT_TRIM_RATIO,
    });
    expect(decideDriftAction({ medianMs: 60, periodMs: PERIOD })).toEqual({
      rung: 'trim',
      trim: -DRIFT_TRIM_RATIO,
    });
  });

  it('escalates to a hard re-align past the trim ceiling, holding the trim meanwhile', () => {
    const held = -DRIFT_TRIM_RATIO;
    expect(decideDriftAction({ medianMs: DRIFT_REALIGN_MS + 1, periodMs: PERIOD, trim: held }))
      .toEqual({ rung: 'realign', trim: held });
  });

  it('never offers the realign rung when the fold period is too short to trust the sign', () => {
    // A 200 ms loop folds to ±100 ms: "150 ms behind" and "50 ms ahead" are the same reading, so a
    // hard re-align would be a coin flip. Trim only.
    expect(decideDriftAction({ medianMs: DRIFT_REALIGN_MS + 50, periodMs: 200 }).rung).toBe('trim');
    // Exactly at the limit the fold can still separate them, so the rung is available again.
    expect(decideDriftAction({ medianMs: DRIFT_REALIGN_MS + 50, periodMs: DRIFT_REALIGN_MS * 2 }).rung)
      .toBe('realign');
  });

  it('holds everything when there is no median to judge', () => {
    const held = DRIFT_TRIM_RATIO;
    expect(decideDriftAction({ medianMs: null, periodMs: PERIOD, trim: held }))
      .toEqual({ rung: 'none', trim: held });
  });
});
