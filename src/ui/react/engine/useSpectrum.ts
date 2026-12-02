import { useEffect, useRef, useState } from 'react';
import type { EngineTap } from './engineTypes';
import type { TrackReading } from '../../../audio/modules/schema';
import { pictureFrame, subscribeGraphicsPreset } from '../../../config/performance';
import { PERF_BUILD, perfCount, perfSample } from '../../../perf/perf';

/**
 * How often a module screen's feeds are read, ms: the screens' one frame rate, set by the graphics
 * tier (15 / 24 / 30 fps, `pictureFrame`), on a timer, never per animation frame. A screen redraws when
 * what it reads changes, so this is its frame rate too. Follows the tier when it changes.
 */
export function usePictureFrameMs(): number {
  const [ms, setMs] = useState(() => pictureFrame().ms);
  useEffect(() => subscribeGraphicsPreset(() => setMs(pictureFrame().ms)), []);
  return ms;
}

/**
 * Values a screen draws while the voice moves them on its own (an axis driving a parameter): they
 * follow `values` at most once per picture frame, the last one always landing; a change of `own` (a
 * hand on the module's own values) passes at once.
 */
export function usePictureRate<T>(values: T, own: unknown): T {
  const frameMs = usePictureFrameMs();
  const held = useRef({ values, at: 0 });
  const lastOwn = useRef(own);
  const [, tick] = useState(0);
  const handMoved = lastOwn.current !== own;
  lastOwn.current = own;
  const now = performance.now();
  if (held.current.values !== values && (handMoved || now - held.current.at >= frameMs)) held.current = { values, at: now };
  const behind = held.current.values !== values;
  useEffect(() => {
    if (!behind) return undefined;
    const timer = setTimeout(() => tick((n) => n + 1), Math.max(0, held.current.at + frameMs - performance.now()));
    return () => clearTimeout(timer);
  });
  return held.current.values;
}

/**
 * A module screen's probe reading: `open` makes the probe, which lives while `active` (a voice or a
 * source plays and the panel is mounted) and is read on a slow timer. A reading `same` as the last
 * is dropped, so a steady signal doesn't re-render; nothing to read clears it. Pass a stable `open`
 * (memoized), or the probe is rebuilt on every render.
 */
function useTap<T>(open: (() => EngineTap<T> | null) | null, active: boolean, same: (a: T, b: T) => boolean): T | null {
  const [reading, setReading] = useState<T | null>(null);
  const frameMs = usePictureFrameMs();
  const tap = useRef<EngineTap<T> | null>(null);
  // Whether a probe is open: the timer below runs only then.
  const [tapped, setTapped] = useState(false);
  // The probe lives while the screen reads it; a new frame rate only restarts the timer below.
  useEffect(() => {
    if (!open || !active) return undefined;
    const opened = open();
    if (!opened) return undefined;
    tap.current = opened;
    setTapped(true);
    return () => {
      tap.current = null;
      opened.dispose();
      setTapped(false);
      setReading(null);
    };
  }, [open, active]);
  useEffect(() => {
    if (!tapped) return undefined;
    let last: T | null = null;
    const timer = setInterval(() => {
      const started = PERF_BUILD ? performance.now() : 0;
      const next = tap.current?.read() ?? null;
      if (PERF_BUILD) {
        perfCount('screen.tap.read');
        perfSample('screen.tap.read.ms', performance.now() - started);
      }
      if (next && last && same(next, last)) return;
      if (PERF_BUILD) perfCount('screen.tap.update');
      last = next;
      setReading(next);
    }, frameMs);
    return () => clearInterval(timer);
  }, [tapped, same, frameMs]);
  return open && active ? reading : null;
}

/** Within half a dB at every frequency. */
const sameSpectrum = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.5);
/** Exactly the same values: a reading is already quantised by the unit. */
const sameReadings = (a: Record<string, number>, b: Record<string, number>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

/** The output spectrum, dBFS per frequency, for a module screen. */
export function useSpectrum(open: (() => EngineTap<number[]> | null) | null, active: boolean): number[] | null {
  return useTap(open, active, sameSpectrum);
}

/** What a unit reports, by label (a definition's `readings`), for a module screen. */
export function useReadings(open: (() => EngineTap<Record<string, number>> | null) | null, active: boolean): Record<string, number> | null {
  return useTap(open, active, sameReadings);
}

/** Paused, nothing moves: the same playhead and no grains is the same reading. */
const sameTrack = (a: TrackReading, b: TrackReading): boolean =>
  a.playheadSec === b.playheadSec && a.durationSec === b.durationSec && a.grains.length === 0 && b.grains.length === 0;

/** The voice's track as an instrument reads it, and the grains it sounds, for a module screen. */
export function useTrackReading(open: (() => EngineTap<TrackReading> | null) | null, active: boolean): TrackReading | null {
  return useTap(open, active, sameTrack);
}

/** How long a note takes to settle on a MIDI effect's screen (its drop and slide), ms. */
export const NOTE_SETTLE_MS = 600;
/** How long an earlier landing stays on a MIDI effect's screen, fading, ms. */
export const NOTE_HISTORY_MS = 2400;
/** How long a released note stays in a MIDI effect's `notesIn` (a length drawn past its key-up), ms. */
export const NOTE_RELEASED_MS = 4000;
/** A note held longer than this stops moving the screens (a key that never reports its release). */
export const NOTE_HELD_MS = 60000;

/** A note struck on a head, as the screens read it: its key, velocity and how long since it sounded (ms). */
export interface HeadNote {
  key: number;
  velocity: number;
  ms: number;
  /** Ms since its key went up; absent while held. */
  rel?: number;
}

/**
 * The last notes struck on a dimension's note head, newest last, for its MIDI effects' screens: read
 * on the same timer as the other probes while `read` is given, and passed on only while
 * something moves (a note settling or fading, a new one), so a quiet head re-renders nothing. A note
 * scheduled ahead appears when it sounds.
 */
export function useHeadNotes(read: (() => readonly { key: number; velocity: number; at: number; off?: number }[]) | null, released = false): readonly HeadNote[] | null {
  const [notes, setNotes] = useState<readonly HeadNote[] | null>(null);
  const frameMs = usePictureFrameMs();
  useEffect(() => {
    if (!read) return undefined;
    let quiet = false;
    let lastAt = -1;
    let lastOffs = 0;
    const timer = setInterval(() => {
      const now = typeof performance === 'undefined' ? Date.now() : performance.now();
      const sounding = read().filter(({ at }) => at <= now);
      const newest = sounding.length ? sounding[sounding.length - 1].at : -1;
      // A key-up stamped since wakes a screen that draws notes past it.
      const offs = released ? sounding.filter(({ off }) => off !== undefined && off <= now).length : 0;
      if (quiet && newest === lastAt && offs === lastOffs) return;
      lastAt = newest;
      lastOffs = offs;
      const next = sounding.map(({ key, velocity, at, off }): HeadNote => (off !== undefined && off <= now
        ? { key, velocity, ms: now - at, rel: now - off }
        : { key, velocity, ms: now - at }));
      // Quiet once every note has settled and faded; a screen that draws notes past their key-up
      // (`released`) moves on while one is held or was let go a moment ago.
      quiet = next.every(({ ms, rel }) => ms >= NOTE_HISTORY_MS
        && (!released || (rel === undefined ? ms >= NOTE_HELD_MS : rel >= NOTE_RELEASED_MS)));
      setNotes(next);
    }, frameMs);
    return () => {
      clearInterval(timer);
      setNotes(null);
    };
  }, [read, frameMs, released]);
  return read ? notes : null;
}

/** The transport as a generator's screen draws it: the beat, whether it runs, the meter. */
export interface TransportReading {
  beats: number;
  running: boolean;
  bar: { n: number; d: number };
  /** The Orbiter's launch grid in bars (0, or absent: none): a pattern switch waits for it. */
  launchGridBars?: number;
  /** The lowest key held on the note head (it transposes a step sequencer), or null. */
  lowestHeld: number | null;
  /** The notes held on the note head (an arpeggiator plays them), and whether Hold keeps each. */
  held: readonly { key: number; vel: number; latched: boolean }[];
}

const sameHeld = (a: TransportReading['held'], b: TransportReading['held']) =>
  a.length === b.length && a.every((n, i) => n.key === b[i].key && n.vel === b[i].vel && n.latched === b[i].latched);

/**
 * The voice's beat, read on the probes' timer while the transport runs; stopped, it is read once and
 * holds (nothing moves). Null while `read` is.
 */
export function useTransport(read: (() => TransportReading | null) | null): TransportReading | null {
  const [reading, setReading] = useState<TransportReading | null>(null);
  const frameMs = usePictureFrameMs();
  useEffect(() => {
    if (!read) return undefined;
    let last: TransportReading | null = null;
    const take = () => {
      const next = read();
      // Stopped and where it was: no new render.
      if (last && next && !next.running && !last.running && next.beats === last.beats && sameHeld(next.held, last.held)) return;
      last = next;
      setReading(next);
    };
    take();
    const timer = setInterval(take, frameMs);
    return () => {
      clearInterval(timer);
      setReading(null);
    };
  }, [read, frameMs]);
  return read ? reading : null;
}
