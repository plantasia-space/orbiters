/**
 * Axis Notes' screen, the Columns: one keyboard column a voice that plays, on one pitch axis, so each
 * column stands where its range is. Its rungs are the range's notes of the tonality (the root's
 * across), the note it plays lit, brighter for a moment when just played.
 *
 * A tap on a column picks the voice it edits (the panel's Ranges tab follows). The picked voice's
 * six range ends are on the screen (module design laws, law 5, no rails): its Low and High notes are
 * the two lines across the pitch axis, dragged up and down, and the point in its column's middle moves
 * both together; its velocity range is the top corners,
 * its length range the bottom corners.
 */
import type { ModulePanelScreen, ModuleScreenMarker, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { numberCorner } from '../../../screenControls';
import { noteName } from '../../../../notes/noteNames';
import { MODULE_MANIFEST } from './manifest';
import { MAX_VOICES, keyIn, tonalityOf, voiceOf, voiceOn, type Voice } from './notes';

type Item = ModuleScreenSceneItem;

/**
 * The pitch axis, keys at the plot's bottom and top (C3 = 60): fixed, so a note line dragged stays under
 * the pointer (an axis fitted to the ranges would grow as the line moves). Every default range fits; a
 * range past it is drawn clipped at the edge, and set exactly in the panel.
 */
const KEY_LO = 40;
const KEY_HI = 104;
/** One column's width and the gap between two, in plot heights. */
/** A column's width in plot heights, and how far apart the columns' centres stand, as a share of the plot's width. */
const COL = 0.22;
const SPREAD = 0.24;

const num = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const steps = (v: number) => (v >= 1 ? `${+v.toFixed(2)}` : `1/${Math.round(1 / v)}`);

export function axisNotesScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const tonality = tonalityOf(values, context.tonality);
  const p = num(values.pitch, 50) / 100;
  const voices: Voice[] = Array.from({ length: MAX_VOICES }, (_, v) => voiceOf(values, v, tonality));
  const picked = Math.max(0, Math.min(MAX_VOICES - 1, options.pages?.ranges ?? 0));
  // The voices that play, and the picked one even while it is off (drawn dashed), in voice order.
  const shown = voices.map((_, v) => v).filter((v) => voiceOn(values, v) || v === picked);
  const keys = voices.map((voice) => keyIn(voice, p));
  const yOf = (key: number) => Math.max(0, Math.min(1, (key - KEY_LO) / (KEY_HI - KEY_LO)));
  const fresh = new Map((context.notesOut ?? []).filter((note) => note.age < 1).map((note) => [note.k, note.age]));
  // Each column's centre at a fixed share of the plot's width, so a handle on it is placed without the
  // frame (a plain list of markers, which every version of the design library takes).
  const centreOf = (i: number) => 0.5 + (i - (shown.length - 1) / 2) * SPREAD;
  const leftOf = (i: number, half: number) => (2 * centreOf(i) - 1) * half - COL / 2;

  const build = (half: number): Item[] => {
    const scene: Item[] = [];
    shown.forEach((v, i) => {
      const voice = voices[v];
      const on = voiceOn(values, v);
      const left = leftOf(i, half);
      const right = left + COL;
      const lo = yOf(Math.min(voice.low, voice.high));
      const hi = yOf(Math.max(voice.low, voice.high));
      const mine = v === picked;
      const edge = { ink: mine ? 'fg' : 'muted', w: mine ? 1.4 : 1, op: mine ? 0.95 : 0.35, ...(on ? {} : { dash: '2 2' }) } as const;
      // The column's outline: closed at Low and High whatever note they fall on.
      scene.push({ pts: [[left, lo], [left, hi], [right, hi], [right, lo]], close: true, ...edge });
      voice.notes.forEach((key) => {
        const root = (((key - tonality.root) % 12) + 12) % 12 === 0;
        const inset = root ? 0 : COL * 0.22;
        scene.push({ pts: [[left + inset, yOf(key)], [right - inset, yOf(key)]], ink: mine ? 'fg' : 'muted', w: 1, op: mine ? (root ? 0.85 : 0.5) : (root ? 0.45 : 0.25) });
      });
      if (!on) return;
      const age = fresh.get(keys[v]);
      const band = 0.006;
      scene.push({ rect: [left, yOf(keys[v]) - band, right, yOf(keys[v]) + band], ink: 'none', fill: 'accent', fillOp: (age === undefined ? 0.55 : 1 - 0.45 * age) * (mine ? 1 : 0.6) });
    });
    return scene;
  };

  const editable = !!(options.onParamChange || options.onParamCommit);
  // A tap on a column picks its voice: the panel's Ranges tab follows.
  // The picked column has none: its middle is the handle that moves its range.
  const taps = (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => (options.onPageChange ? shown.flatMap((v, i) => {
    if (v === picked) return [];
    const left = leftOf(i, frame.half);
    return [{ c: [left + COL / 2, 0.5] as const, rect: [left - 0.05, 0, left + COL + 0.05, 1] as const, label: `Edit voice ${v + 1}`, onTap: () => options.onPageChange!('ranges', v) }];
  }) : []);

  const voice = voices[picked];
  const n = picked + 1;
  // The picked voice's notes: two lines across the pitch axis, dragged up and down.
  const noteLine = (id: 'low' | 'high', key: number, label: string): ModuleScreenMarker => ({
    id, axis: 'y', value: key, min: KEY_LO, max: KEY_HI, step: 1, default: Number(MODULE_MANIFEST.groups[1].params.find((q) => q.key === `${id}${n}`)?.default ?? key),
    label: `Voice ${n} · ${label}`, tag: noteName(key), tagSide: 'end', format: (k: number) => noteName(Math.round(k)),
    ...(editable && options.onParamChange ? { onValueChange: (k: number) => options.onParamChange!(`${id}${n}`, Math.round(k)) } : {}),
    ...(editable && options.onParamCommit ? { onValueCommit: (k: number) => options.onParamCommit!(`${id}${n}`, Math.round(k)) } : {}),
  });
  // The middle of the picked column moves its whole range up and down, Low and High the same distance
  // apart, as the bar of a range slider does. Its x is the column's centre across the plot.
  const mid = (voice.low + voice.high) / 2;
  const shiftTo = (pick: 'onParamChange' | 'onParamCommit') => (at: { x: number; y: number }) => {
    const write = options[pick];
    if (!write) return;
    const lo = Math.min(voice.low, voice.high);
    const hi = Math.max(voice.low, voice.high);
    // A whole semitone of travel either way before the range moves (the handle may sit on a half step).
    const d = Math.max(-lo, Math.min(127 - hi, Math.trunc(at.y - mid)));
    if (d === 0 && pick === 'onParamChange') return;
    write(`low${n}`, voice.low + d);
    write(`high${n}`, voice.high + d);
  };
  const moveAll = (): ModuleScreenMarker | null => {
    const i = shown.indexOf(picked);
    if (i < 0 || !editable) return null;
    return {
      id: 'range', axis: 'xy', label: `Voice ${n} · move the range`,
      x: { value: centreOf(i), min: 0, max: 1 },
      y: { value: mid, min: KEY_LO, max: KEY_HI },
      line: false,
      format: () => `${noteName(voice.low)} … ${noteName(voice.high)}`,
      onValueChange: shiftTo('onParamChange'),
      onValueCommit: shiftTo('onParamCommit'),
    };
  };
  const range = moveAll();
  const corner = (key: string, value: number, text: string, label: string) => numberCorner(MODULE_MANIFEST, `${key}${n}`, value, text, options, editable, label);

  return {
    label: `Voice ${n}`,
    state: options.bypassed ? 'bypassed' : 'engaged',
    stateLabel: keys.filter((_, v) => voiceOn(values, v)).map(noteName).join(' · '),
    range: { min: KEY_LO, max: KEY_HI },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => build(frame.half),
    taps,
    markers: [noteLine('high', voice.high, 'High note'), noteLine('low', voice.low, 'Low note'), ...(range ? [range] : [])],
    // No rails: each corner is its caption in the label and readouts rows, nothing over the plot.
    cornersInRows: true,
    corners: {
      topLeft: corner('velLow', voice.velLow, String(voice.velLow), 'Low velocity'),
      topRight: corner('velHigh', voice.velHigh, String(voice.velHigh), 'High velocity'),
      bottomLeft: corner('lenLow', voice.lenLow, steps(voice.lenLow), 'Low length'),
      bottomRight: corner('lenHigh', voice.lenHigh, steps(voice.lenHigh), 'High length'),
    },
  };
}
