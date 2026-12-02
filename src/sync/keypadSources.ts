/**
 * @file src/sync/keypadSources.ts
 * @description Where a keypad's numbers can come from: the musical lengths and the world's bodies,
 * each converted into the unit of the target it feeds.
 *
 * The keypad has two targets: the VALUE (in its parameter's unit) and the GLIDE (milliseconds). A
 * body is a rate, so it becomes a tempo for a BPM (one cycle = one bar), a period for a time and
 * itself for a rate. A musical length is a duration at the current tempo, so it becomes a time, or
 * its inverse for a rate; a tempo has no length. Bodies move only by octaves, landing in the octave
 * nearest the target's current number, so the harmonic relation is kept and the music moves as
 * little as possible. A tempo can also be tapped in: the average gap between taps is a beat. Any
 * other unit (dB, degrees, …) has no source: digits only.
 */
import type { KeypadSource } from 'plantasia.space-design/react';
import { bodyTempo, nearestOctave } from './bodyTempo';

/** A body of the loaded world (or its star), as the Cosmic LFO reads it. */
export interface BodyRate {
  id: string;
  label: string;
  icon?: string;
  hz: number;
}

/** A musical length, in beats. */
export interface MusicalLength {
  label: string;
  beats: number;
}

/** The musical source's name and icon (the keypad's glide row uses the same). */
export interface MusicalSourceInfo {
  label: string;
  icon?: string;
}

/** The tap pad's name and icon (tempo only). */
export interface TapSourceInfo {
  label: string;
  icon?: string;
}

/** The ◀ ▶ step for a body: one octave, as the Cosmic LFO's ×½ / ×2. */
export const BODY_STEP = 2;

type Kind = 'tempo' | 'time' | 'rate';

/** What a source means in each unit it can feed, and the unit's size against its base (s, Hz). */
const UNITS: ReadonlyMap<string, { kind: Kind; perBase: number }> = new Map([
  ['bpm', { kind: 'tempo', perBase: 1 }],
  ['s', { kind: 'time', perBase: 1 }],
  ['ms', { kind: 'time', perBase: 1000 }],
  ['hz', { kind: 'rate', perBase: 1 }],
]);

const usable = (x: number) => Number.isFinite(x) && x > 0;

/** The tempo for an average gap between taps, one beat per tap. */
export const tapTempo = (intervalMs: number) => (usable(intervalMs) ? 60000 / intervalMs : null);

/** Digits a readout of a rate keeps: three significant, as the Cosmic LFO shows them. */
const hzText = (hz: number) => `${Number(hz.toPrecision(3))} Hz`;

/**
 * The VALUE row's sources for a parameter in `unit`, within [min, max].
 * `msPerBeat` null = no tempo yet, so no musical lengths.
 */
export function valueSources({
  unit,
  bodies,
  lengths,
  msPerBeat,
  musical,
  tap,
  min = 0,
  max = Infinity,
}: {
  unit: string | null | undefined;
  bodies: readonly BodyRate[];
  lengths: readonly MusicalLength[];
  msPerBeat: number | null;
  musical: MusicalSourceInfo;
  /** The tap pad, offered first for a tempo. Absent = none. */
  tap?: TapSourceInfo;
  min?: number;
  max?: number;
}): KeypadSource[] {
  const def = unit ? UNITS.get(unit.toLowerCase()) : undefined;
  if (!def) return [];
  const sources: KeypadSource[] = [];

  if (def.kind === 'tempo' && tap) sources.push({ id: 'tap', label: tap.label, icon: tap.icon, tap: tapTempo });

  if (def.kind !== 'tempo' && msPerBeat != null && usable(msPerBeat)) {
    const options = lengths.flatMap(({ label, beats }) => {
      const seconds = (beats * msPerBeat) / 1000;
      const value = def.kind === 'time' ? seconds * def.perBase : 1 / seconds;
      return Number.isFinite(value) && value >= min && value <= max ? [{ label, value }] : [];
    });
    if (options.length) sources.push({ id: 'musical', label: musical.label, icon: musical.icon, options });
  }

  for (const body of bodies) {
    if (!usable(body.hz)) continue;
    const resolve =
      def.kind === 'tempo'
        ? (current: number) => bodyTempo(body.hz, current, min, max)
        : def.kind === 'time'
          ? (current: number) => nearestOctave(def.perBase / body.hz, current, min, max)
          : (current: number) => nearestOctave(body.hz, current, min, max);
    sources.push({ id: body.id, label: body.label, icon: body.icon, detail: hzText(body.hz), resolve, stepFactor: BODY_STEP });
  }
  return sources;
}

/**
 * The GLIDE row's body sources (milliseconds): each body's period, in the octave nearest the glide
 * already set (its own period when the glide is 0), no longer than `maxMs`.
 */
export function glideBodySources(bodies: readonly BodyRate[], maxMs: number): KeypadSource[] {
  return bodies.flatMap((body) => {
    if (!usable(body.hz)) return [];
    const period = 1000 / body.hz;
    return [{
      id: body.id,
      label: body.label,
      icon: body.icon,
      detail: hzText(body.hz),
      resolve: (currentMs: number) => nearestOctave(period, currentMs, 0, maxMs),
      stepFactor: BODY_STEP,
    }];
  });
}
