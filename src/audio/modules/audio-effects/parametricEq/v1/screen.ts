/**
 * What the Parametric EQ screen draws: the `ModuleScreen` props for a set of parameter values
 * (plantasia.space-design/react/module-components), from the design's parametric-eq.js.
 *
 * The curves are the analog prototypes of what `parametricEq.dsp` builds (a TPT state-variable
 * stage keeps the analog response, prewarped at the band frequency), with the same 24 dB cut
 * stages. `tests/audio/modules/parametricEq/parametricEq.test.ts` pins them to the compiled unit.
 */
import type {
  ModuleScreenCorner, ModuleScreenCorners, ModuleScreenLayer, ModuleScreenPointMarker, ModuleScreenProps,
} from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues, ScreenParamSink } from '../../../schema';
import { formatHz } from '../../../panel';
import { choicePick, numberCorner } from '../../../screenControls';
import { BANDS, BAND_DEFAULTS, MODULE_MANIFEST, NO_GAIN, SHAPES, type Shape } from './manifest';
import { dbText } from '../../../screenKit';

const F0 = 20;
const F1 = 20000;
const POINTS = 180;
/** The plot's dB range: ±15 dB points never touch an edge. */
export const RANGE = { min: -18, max: 18 } as const;
/**
 * Where the output spectrum sits on the plot: its dBFS per point, raised so program material fills
 * the lower half and stays under the curve (a quiet fill, not a meter).
 */
const SPECTRUM_LIFT_DB = 42;
/** The flat 0 dB reference, one array for every screen (the plot keeps its path). */
const FLAT: readonly number[] = Object.freeze(Array.from({ length: POINTS + 1 }, () => 0));
/** The strip group, whose selected page is the selected band. */
export const BAND_GROUP = 'band';
/** A 4th-order Butterworth's two stage Qs, and the Q at which a 24 dB cut is exactly one (as the .dsp). */
const BW1 = 0.5412;
const BW2 = 1.3066;
const Q0 = 0.7071;

export const kHz = formatHz;
export { dbText } from '../../../screenKit';
export const qText = (v: number): string => (v < 10 ? v.toFixed(2) : v.toFixed(1));
export const shapeName = (shape: string): string => SHAPES.find((s) => s.value === shape)?.name ?? 'Bell';
export const usesGain = (shape: string): boolean => !NO_GAIN.includes(shape as Shape);

const num = (v: unknown, d: number): number => (v === undefined || v === null || Number.isNaN(Number(v)) ? d : Number(v));
/** |c − a·w² + j·b·w| */
const mag2 = (a: number, b: number, c: number, w: number): number => Math.hypot(c - a * w * w, b * w);
const db = (m: number): number => 20 * Math.log10(Math.max(m, 1e-6));

/** One band's magnitude, dB, at f: the analog prototype of its shape at centre fc. */
export function bandDb(shape: string, f: number, fc: number, gain: number, q: number): number {
  const w = f / fc;
  const A = 10 ** (gain / 40);
  const sA = Math.sqrt(A);
  const q2 = (BW2 * q) / Q0;
  switch (shape) {
    case 'bell': return db(mag2(1, A / q, 1, w) / mag2(1, 1 / (A * q), 1, w));
    case 'lowShelf': return db((A * mag2(1, sA / q, A, w)) / mag2(A, sA / q, 1, w));
    case 'highShelf': return db((A * mag2(A, sA / q, 1, w)) / mag2(1, sA / q, A, w));
    case 'notch': return db(Math.abs(1 - w * w) / mag2(1, 1 / q, 1, w));
    case 'lowCut12': return db((w * w) / mag2(1, 1 / q, 1, w));
    case 'highCut12': return db(1 / mag2(1, 1 / q, 1, w));
    case 'lowCut24': return db(w ** 4 / (mag2(1, 1 / BW1, 1, w) * mag2(1, 1 / q2, 1, w)));
    default: return db(1 / (mag2(1, 1 / BW1, 1, w) * mag2(1, 1 / q2, 1, w)));
  }
}

/** Q ↔ bandwidth in octaves (the bell's definition), for the width brackets. */
export const bwOf = (q: number): number => (2 / Math.LN2) * Math.asinh(1 / (2 * q));
export const qOf = (bw: number): number => 1 / (2 * Math.sinh((Math.LN2 / 2) * bw));

/** The log-frequency grid the curves are sampled on, 20 Hz – 20 kHz. */
export const FREQS: readonly number[] = Array.from({ length: POINTS + 1 }, (_, i) => F0 * (F1 / F0) ** (i / POINTS));

export type Band = { n: number; key: string; on: boolean; shape: string; gainUsed: boolean; freq: number; gain: number; q: number };

export function band(values: ParamValues, n: number): Band {
  const key = `band${n}`;
  const d = BAND_DEFAULTS[n - 1];
  const shape = String(values[`${key}Shape`] ?? d.shape);
  return {
    n, key, on: (values[`${key}On`] ?? d.on) === 'on', shape, gainUsed: usesGain(shape),
    freq: num(values[`${key}Freq`], d.freq), gain: num(values[`${key}Gain`], 0), q: num(values[`${key}Q`], d.q),
  };
}

/** The settled response, dB, at f: every on band (gains scaled), plus trim. */
export function responseDb(values: ParamValues, f: number): number {
  const scale = num(values.scale, 100) / 100;
  return BANDS.reduce((sum, n) => {
    const b = band(values, n);
    return b.on ? sum + bandDb(b.shape, f, b.freq, b.gainUsed ? b.gain * scale : 0, b.q) : sum;
  }, num(values.trim, 0));
}

const r3 = (v: number): number => Number.parseFloat(v.toPrecision(3));
/** Q on its manifest step (0.01), so the knob and the screen agree on what is stored. */
const rq = (v: number): number => Math.round(v * 100) / 100;

/**
 * The bands and their curves for the last set of values: while only the spectrum moves, a playing
 * screen reuses them instead of redrawing eight curves a few times a second. Keyed on the values
 * themselves, since the host builds a fresh object on every render.
 */
type Curves = { bands: Band[]; parts: Array<number[] | null>; sum: number[] };
/** A few recent sets (several EQs can play at once), oldest dropped first. */
const curvesCache = new Map<string, Curves>();
const CURVES_KEPT = 4;
const CURVE_KEYS = [...BANDS.flatMap((n) => ['On', 'Shape', 'Freq', 'Gain', 'Q'].map((k) => `band${n}${k}`)), 'scale', 'trim'];
function curvesOf(values: ParamValues): Curves {
  const key = CURVE_KEYS.map((k) => values[k]).join('|');
  const cached = curvesCache.get(key);
  if (cached) return cached;
  const scale = num(values.scale, 100) / 100;
  const bands = BANDS.map((n) => band(values, n));
  const parts = bands.map((b) => (b.on ? FREQS.map((f) => bandDb(b.shape, f, b.freq, b.gainUsed ? b.gain * scale : 0, b.q)) : null));
  const sum = FREQS.map((_, i) => parts.reduce((a, s) => a + (s ? s[i] : 0), num(values.trim, 0)));
  const out = { bands, parts, sum };
  if (curvesCache.size >= CURVES_KEPT) curvesCache.delete(curvesCache.keys().next().value!);
  curvesCache.set(key, out);
  return out;
}

/**
 * The four corners, all on the selected band (picked on its point), all dragged the same way (or
 * keyed): its shape, its frequency, its gain and its Q. Fine moves for what the points move coarsely on the plot. A value an
 * axis drives, or none to write to, is a reading.
 */
function bandCorners(S: Band, options: ModuleScreenOptions, live: boolean): ModuleScreenCorners {
  const { onParamCommit, mappings = {} } = options;
  const value = (suffix: 'Freq' | 'Gain' | 'Q', text: string): ModuleScreenCorner =>
    numberCorner(MODULE_MANIFEST, `${S.key}${suffix}`, suffix === 'Freq' ? S.freq : suffix === 'Gain' ? S.gain : S.q, text, options, live, suffix);
  // The type: every shape in a row, stepped through; each step changes the sound, so each is kept.
  const shapeKey = `${S.key}Shape`;
  const shapeAt = Math.max(0, SHAPES.findIndex((sh) => sh.value === S.shape));
  const last = SHAPES.length - 1;
  const pick = choicePick(SHAPES.map((sh) => sh.value), S.shape, onParamCommit ? (v) => onParamCommit(shapeKey, v) : undefined);
  return {
    topLeft: {
      label: `Band ${S.n}`,
      value: `${shapeName(S.shape)}${S.on ? '' : ' · off'}`,
      ...(live && pick && !mappings[shapeKey] ? { control: { kind: 'drag' as const, at: shapeAt / last, steps: last, onChange: pick, onCommit: pick } } : {}),
    },
    topRight: value('Freq', kHz(S.freq)),
    // Cuts and the notch have no gain: the corner says so and takes nothing.
    bottomLeft: S.gainUsed ? value('Gain', dbText(S.gain)) : { label: 'Gain', value: '—' },
    bottomRight: value('Q', qText(S.q)),
  };
}

/** The screen for a set of stored values (missing keys read as the default). */
export function parametricEqScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModuleScreenProps {
  const { bypassed = false, onParamChange, onParamCommit, pages = {}, onPageChange, mappings = {}, spectrum = null } = options;
  const scale = num(values.scale, 100) / 100;
  const trim = num(values.trim, 0);
  const { bands, parts, sum } = curvesOf(values);
  const sel = Math.max(0, Math.min(BANDS.length - 1, Math.round(pages[BAND_GROUP] ?? 0)));
  const S = bands[sel];

  if (bypassed) {
    // Bypassed: the untouched input only, no accent, no points, empty readouts.
    return {
      label: 'Response', grid: 'log-frequency', range: RANGE, ticks: [-9, 0, 9],
      state: 'bypassed', stateLabel: 'Bypassed',
      layers: [{ role: 'signal', samples: FLAT }],
      markers: [],
      readouts: [{ value: '' }, { value: '' }],
      corners: bandCorners(S, options, false),
      cornersInRows: true,
    };
  }

  const both = (key: string, v: number | string, commit: boolean): void => {
    onParamChange?.(key, v);
    if (commit) onParamCommit?.(key, v);
  };
  const editable = !!(onParamChange || onParamCommit);

  const layers: ModuleScreenLayer[] = [];
  // The analyser tap exists only in the edit runtime: no spectrum, no layer.
  if (spectrum && spectrum.length > 1) layers.push({ role: 'spectrum', samples: spectrum.map((v) => v + SPECTRUM_LIFT_DB) });
  layers.push({ role: 'reference', samples: FLAT });
  parts.forEach((s, i) => {
    const b = bands[i];
    // A flat bell or shelf adds nothing to see.
    if (s && (!b.gainUsed || Math.abs(b.gain * scale) > 0.05)) layers.push({ role: 'part', samples: s, tone: i === sel ? 'accent' : undefined });
  });
  // The plot clamps to its range; the cached array is passed as it is, so its path is kept too.
  layers.push({ role: 'signal', samples: sum });

  const markers = bands.map((b, i): ModuleScreenPointMarker => {
    const yKey = `${b.key}${b.gainUsed ? 'Gain' : 'Q'}`;
    const move = (v: { x: number; y: number }, commit: boolean): void => {
      both(`${b.key}Freq`, r3(v.x), commit);
      both(yKey, b.gainUsed ? Math.round(v.y * 10) / 10 : rq(v.y), commit);
    };
    // A parameter an axis drives belongs to the axis: its point (or its width) can't be dragged.
    const drivenPoint = !!mappings[`${b.key}Freq`] || !!mappings[yKey];
    const drivenQ = !!mappings[`${b.key}Q`];
    const mapFreq = mappings[`${b.key}Freq`];
    const mapGain = b.gainUsed ? mappings[`${b.key}Gain`] : undefined;
    const travel = mapFreq?.range || mapGain?.range
      ? { x: mapFreq?.range, y: mapGain?.range, tag: (mapGain ?? mapFreq)?.axis }
      : undefined;
    return {
      id: b.key,
      axis: 'xy',
      text: String(b.n),
      label: `Band ${b.n} · ${shapeName(b.shape)}${b.on ? '' : ' · off'}`,
      format: ({ x, y }) => `${kHz(x)}, ${b.gainUsed ? dbText(y) : `Q ${qText(y)}`}`,
      selected: i === sel,
      off: !b.on,
      line: true,
      active: true,
      // circle: its height is the gain · diamond: its height is Q (cuts, notch)
      shape: b.gainUsed ? 'circle' : 'diamond',
      x: { value: b.freq, min: F0, max: F1, scale: 'log' },
      y: b.gainUsed ? { value: b.gain, min: -15, max: 15, step: 0.1 } : { value: b.q, min: 0.1, max: 18, step: 0.01, scale: 'log' },
      // A cut sits on its own corner (−3 dB at Q 0.71, higher as Q rises); the notch on the 0 dB line.
      plotY: b.gainUsed ? undefined : b.shape === 'notch' ? 0 : Math.max(RANGE.min + 2, Math.min(RANGE.max - 2, bandDb(b.shape, b.freq, b.freq, 0, b.q))),
      yRel: !b.gainUsed,
      width: b.gainUsed && editable ? {
        value: bwOf(b.q), min: bwOf(18), max: bwOf(0.1),
        onValueChange: drivenQ ? undefined : (o) => both(`${b.key}Q`, rq(qOf(o)), false),
        onValueCommit: drivenQ ? undefined : (o) => both(`${b.key}Q`, rq(qOf(o)), true),
      } : undefined,
      travel,
      onSelect: onPageChange ? () => onPageChange(BAND_GROUP, i) : undefined,
      // Double-tap switches the band on or off (EQ Eight); it glides in its .dsp, never a click.
      onDouble: editable ? () => both(`${b.key}On`, b.on ? 'off' : 'on', true) : undefined,
      onValueChange: editable && !drivenPoint ? (v) => move(v, false) : undefined,
      onValueCommit: editable && !drivenPoint ? (v) => move(v, true) : undefined,
    };
  });

  const flat = bands.every((b) => !b.on || (b.gainUsed && Math.abs(b.gain * scale) < 0.05)) && !trim;
  const tail = `${S.gainUsed ? `${dbText(S.gain)} · ` : ''}Q ${qText(S.q)}${scale !== 1 ? ` · Scale ${Math.round(scale * 100)} %` : ''}${trim ? ` · Level ${dbText(trim)}` : ''}`;
  return {
    label: 'Response',
    grid: 'log-frequency',
    state: flat ? 'neutral' : 'engaged',
    stateLabel: `Band ${S.n} · ${shapeName(S.shape)}${S.on ? '' : ' · off'}`,
    range: RANGE,
    ticks: [-9, 0, 9],
    layers,
    markers,
    readouts: [{ label: 'Freq', value: kHz(S.freq), tone: 'accent' }, { value: tail }],
    corners: bandCorners(S, options, true),
    cornersInRows: true,
  };
}

export type { ScreenParamSink };
export default parametricEqScreen;
