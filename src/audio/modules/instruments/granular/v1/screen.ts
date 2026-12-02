// Granular's screen: the whole track, still. Only the playhead, the reading point and the sounding
// grains move, so it stays cheap and calm on a phone. The grey line is the playhead, the accent line
// the reading point (tagged Follow or Hold); the accent box around it is Spray (width) by Spread
// (height); the squares are the grains as the time-stretch engine reported them, hollow backwards.
// In Hold, Position is a handle on the track. The wheel zooms around the pointer, and the zoomed
// view follows the reading point once it leaves it; the screen keeps its size. The controls (the
// manifest's `screen`): Density and Size above, Pitch and Dry/wet below, and the box's two as a
// crosshair, Spray across and Spread up.

import type { ModulePanelScreen, ModuleScreenLineMarker } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues, TrackWindow } from '../../../schema';
import { OVERLAP_CAP } from './overlay';

/** Levels across the track: enough for a phone's width, few enough to redraw nothing when still. */
const WAVE_POINTS = 180;
/** The plot's y range: pans −1 … 1 with a little room. */
const RANGE = { min: -1.15, max: 1.15 } as const;
/** At track scale spray is under a pixel: the box is drawn at least this share of the view wide. */
const MIN_BOX = 0.003;
/** How much one wheel notch zooms. */
const ZOOM_STEP = 1.25;
/** The closest zoom: this many seconds of track across the screen. */
const MIN_VIEW_SEC = 1;

const num = (value: ParamValues[string] | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const sign = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '');

/** "1:27.8". */
export const timeText = (sec: number): string => {
  const minutes = Math.floor(sec / 60);
  const rest = sec - minutes * 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
};
/** "8.5 /s", "12 /s". */
export const densityText = (value: number): string => `${value < 10 ? value.toFixed(1) : Math.round(value)} /s`;

/** Density as it plays: above the overlap cap it is lowered to cap / size. */
export function playedDensity(values: ParamValues): { set: number; played: number; capped: boolean } {
  const set = num(values.grainDensity, 12);
  const played = Math.min(set, OVERLAP_CAP / (num(values.grainSize, 120) / 1000));
  return { set, played, capped: played < set - 1e-6 };
}

/**
 * The timeline's peaks over [from, from + span] of the track as WAVE_POINTS levels 0 … 1, scaled to
 * the whole track's loudest. The last one per peaks array is kept: a still view recomputes nothing,
 * and a following one only when it has moved a column (its start lands on columns).
 */
const waves = new WeakMap<readonly number[], { top: number; key: string; wave: readonly number[] }>();
function waveOf(peaks: readonly number[] | null | undefined, from: number, span: number): readonly number[] | undefined {
  if (!peaks || peaks.length < 2) return undefined;
  let kept = waves.get(peaks);
  if (!kept) {
    let top = 1e-6;
    for (const peak of peaks) top = Math.max(top, Math.abs(peak));
    kept = { top, key: '', wave: [] };
    waves.set(peaks, kept);
  }
  const key = `${from}|${span}`;
  if (kept.key !== key) {
    const n = peaks.length;
    const per = (span * n) / WAVE_POINTS;
    const start = from * n;
    kept.wave = Array.from({ length: WAVE_POINTS }, (_, i) => {
      const a = Math.floor(start + i * per);
      const b = Math.max(a + 1, Math.floor(start + (i + 1) * per));
      let peak = 0;
      for (let j = a; j < b && j < n; j += 1) peak = Math.max(peak, Math.abs(peaks[j]));
      return peak / kept!.top;
    });
    kept.key = key;
  }
  return kept.wave;
}

/**
 * The part of the track shown: the stored window while the reading point is inside it, else one of
 * the same span centred on the reading point. Its start lands on columns, so the waveform under a
 * following view moves a column at a time.
 */
export function viewOf(stored: TrackWindow | null | undefined, at: number | null): TrackWindow {
  if (!stored || !(stored.span < 1)) return { from: 0, span: 1 };
  const span = Math.max(1e-4, stored.span);
  let from = stored.from;
  if (at !== null && (at < from || at > from + span)) from = at - span / 2;
  const column = span / WAVE_POINTS;
  from = Math.round(Math.min(1 - span, Math.max(0, from)) / column) * column;
  return { from: Math.min(1 - span, Math.max(0, from)), span };
}

/** A wheel's steps at `at` (0 … 1 across the view): the point under the pointer stays put. */
export function zoomed(view: TrackWindow, steps: number, at: number, lengthSec: number | null): TrackWindow | null {
  const closest = lengthSec ? Math.min(1, MIN_VIEW_SEC / lengthSec) : 0.005;
  const span = Math.min(1, Math.max(closest, view.span / ZOOM_STEP ** steps));
  if (span >= 0.999) return null;
  const point = view.from + at * view.span;
  return { from: Math.min(1 - span, Math.max(0, point - at * span)), span };
}

export function granularScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { locks = {}, bypassed = false, onParamChange, onParamCommit, track = null } = options;
  const streamed = locks.mix?.unlock === 'load-full-track';
  const mix = num(values.mix, 75);
  const hold = values.grainHold === 'hold';
  const seek = num(values.grainSeek, 0);
  const on = !locks.mix && mix > 0;
  const reading = track?.reading ?? null;
  const length = reading && reading.durationSec > 0 ? reading.durationSec : null;
  const density = playedDensity(values);

  // Where the grains read: the last grain's pointer while they sound; else where the mode puts it.
  const position = num(values.grainPosition, 50) / 100;
  const pointerSec = length === null ? null
    : on && reading?.pointerSec != null && reading.grains.length > 0 ? reading.pointerSec
      : hold ? position * length : reading!.playheadSec;

  const at = pointerSec !== null && length !== null ? pointerSec / length : null;
  // Zoom needs a track to be in; without one the screen shows it all.
  // Held still, the view keeps to Position itself, not to where sprayed grains land, so a drag of
  // the handle never makes it jump.
  const anchor = hold && seek === 0 ? position : at;
  const view = length !== null ? viewOf(track?.window, anchor) : { from: 0, span: 1 };
  const zoom = 1 / view.span;
  /** A place in the track (0 … 1 of it) across the view (0 … 1 of the screen). */
  const x = (t: number) => (t - view.from) / view.span;
  const shown = (v: number) => v >= 0 && v <= 1;

  const markers: ModuleScreenLineMarker[] = [];
  if (length !== null && shown(x(reading!.playheadSec / length))) {
    markers.push({ id: 'playhead', axis: 'x', live: true, tone: 'muted', value: x(reading!.playheadSec / length), min: 0, max: 1 });
  }
  if (hold && !locks.grainPosition && shown(x(position))) {
    // Fine enough for the closest zoom: a thousandth of a percent of the track.
    const land = (v: number) => Math.round(Math.min(1, Math.max(0, view.from + v * view.span)) * 1e5) / 1e3;
    markers.push({
      id: 'position', axis: 'x', active: true, value: x(position), min: 0, max: 1, label: 'Position',
      format: (v) => `${land(v).toFixed(1)} %`,
      onValueChange: onParamChange ? (v) => onParamChange('grainPosition', land(v)) : undefined,
      onValueCommit: onParamCommit ? (v) => onParamCommit('grainPosition', land(v)) : undefined,
    });
  }
  if (at !== null && (!hold || seek !== 0) && shown(x(at))) {
    markers.push({ id: 'pointer', axis: 'x', live: true, ...(on ? {} : { tone: 'muted' as const }), tag: hold ? 'Hold' : 'Follow', value: x(at), min: 0, max: 1 });
  }

  const spray = Math.max(num(values.grainSpray, 40) / 1000 / (length ?? 1) / view.span, MIN_BOX);
  const spread = num(values.grainSpread, 30) / 100;
  const grains = on && reading && length !== null
    ? reading.grains.flatMap((grain) => {
      const travelled = Math.max(0, reading.nowSec - grain.bornSec) * grain.pitch;
      const start = grain.reversed ? grain.positionSec + grain.durationSec : grain.positionSec;
      const x0 = x(start / length);
      const x1 = x((start + (grain.reversed ? -travelled : travelled)) / length);
      return shown(x0) || shown(x1) ? [{ x0, x1, y: grain.pan, rev: grain.reversed }] : [];
    })
    : [];
  const onWindow = track?.onWindow;

  const mixWord = mix <= 0 ? 'Dry: the track only' : mix >= 100 ? 'Wet: grains only' : `Wet ${Math.round(mix)} %`;
  return {
    label: zoom > 1.01 ? `Track · ${zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×` : 'Track',
    state: bypassed ? 'bypassed' : on ? 'engaged' : 'neutral',
    stateLabel: streamed ? 'Needs the full track' : `${mixWord}${seek ? ` · Seek ${sign(seek)}${Math.abs(seek).toFixed(2)} ×` : ''}`,
    range: RANGE,
    layers: [],
    wave: waveOf(track?.wave, view.from, view.span),
    spans: on && at !== null && shown(x(at)) ? [{ from: x(at) - spray, to: x(at) + spray, y0: -spread, y1: spread }] : [],
    ...(onWindow && length !== null ? {
      onZoom: (steps: number, place: number) => {
        // At a limit the wheel is the page's: nothing to zoom, so it scrolls.
        const closest = Math.min(1, MIN_VIEW_SEC / length);
        if ((steps < 0 && view.span >= 1) || (steps > 0 && view.span <= closest + 1e-9)) return false;
        onWindow((stored) => zoomed(viewOf(stored, anchor), steps, place, length));
        return true;
      },
    } : {}),
    grains,
    markers,
    // A streamed track has no grains: Dry/wet says why it can't move.
    ...(streamed ? { corners: { bottomRight: { label: 'Dry/wet', value: 'Needs the full track' } } } : {}),
    readouts: [
      { label: 'Density', value: `${densityText(density.played)}${density.capped ? ` of ${densityText(density.set)} · cap` : ''}`, ...(density.capped ? { tone: 'accent' as const } : {}) },
      { label: hold ? 'Hold' : 'Follow', value: pointerSec !== null && length !== null ? `${timeText(pointerSec)} of ${timeText(length)}` : hold ? `${(position * 100).toFixed(1)} %` : 'the playhead' },
    ],
  };
}
