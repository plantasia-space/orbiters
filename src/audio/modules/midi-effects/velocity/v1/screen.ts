/**
 * Velocity's screen: a plot of the velocity in (x, 1 … 127) against the velocity out (y, 1 … 127).
 * The faint diagonal is before (in = out), the solid line the curve (Gate leaves it through the
 * floor), two faint lines ± Random, grey zones outside the input window. The handles under the plot
 * are Lowest and Lowest + Range, the ones on the left Out low and Out high (a double-click resets
 * them). A dot on the curve for each note just played.
 */
import type { ModulePanelScreen, ModuleScreenMarker, ModuleScreenSpan } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { numberCorner } from '../../../screenControls';
import { MODE_WORDS, curveOf, isNeutral, modeOf, velocityOut, windowOf } from './curve';
import { MODULE_MANIFEST } from './manifest';

/** The plot's x samples: every velocity 1 … 127. */
const XS = Object.freeze(Array.from({ length: 127 }, (_, i) => i + 1));
/** Below the plot's floor: Gate's line leaves through it. */
const OFF = -20;
/** The newest notes drawn as dots. */
const DOTS = 4;

const num = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function curveScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const { lo, hi } = windowOf(values);
  const mode = modeOf(values);
  const random = num(values.random, 0);
  const outLow = num(values.outLow, 1);
  const outHigh = num(values.outHigh, 127);
  const neutral = isNeutral(values);
  const ys = XS.map((v) => curveOf(values, v) ?? OFF);

  const layers: NonNullable<ModulePanelScreen['layers']>[number][] = [{ role: 'reference', samples: XS }];
  if (random > 0) [-1, 1].forEach((s) => layers.push({ role: 'part', samples: ys.map((y) => (y === OFF ? OFF : clamp(y + s * random, 1, 127))) }));
  // The newest notes, the newest first.
  const notes = [...(context.notesIn ?? [])].reverse().slice(0, DOTS);
  const last = notes[0] ?? null;
  const lastOut = last ? velocityOut(values, last.v) : null;
  layers.push({
    role: 'signal',
    samples: ys,
    dots: notes.filter((note) => curveOf(values, note.v) !== null).map((note) => clamp(Math.round(note.v), 1, 127) - 1),
  });

  const at = (v: number) => (v - 1) / 126;
  const spans: ModuleScreenSpan[] = [];
  if (lo > 1) spans.push({ from: 0, to: at(lo), tone: 'muted' });
  if (hi < 127) spans.push({ from: at(hi), to: 1, tone: 'muted' });

  const set = options.onParamChange;
  const commit = options.onParamCommit;
  // A handle writes its parameters live while dragged, and commits them when let go.
  const handle = (write: (v: number) => Record<string, number>) => ({
    ...(set ? { onValueChange: (v: number) => Object.entries(write(v)).forEach(([key, value]) => set(key, value)) } : {}),
    ...(commit ? { onValueCommit: (v: number) => Object.entries(write(v)).forEach(([key, value]) => commit(key, value)) } : {}),
  });
  const markers: ModuleScreenMarker[] = [
    {
      id: 'lowest', axis: 'x', value: lo, min: 1, max: 127, step: 1, default: 1, label: 'Lowest', tag: 'Lowest',
      format: (v) => String(Math.round(v)),
      ...handle((v) => {
        const next = clamp(Math.round(v), 1, hi);
        return { lowest: next, range: hi - next };
      }),
    },
    {
      id: 'highest', axis: 'x', value: hi, min: 1, max: 127, step: 1, default: 127, label: 'Lowest + Range', tag: 'Top', tagSide: 'end',
      format: (v) => String(Math.round(v)),
      ...handle((v) => ({ range: clamp(Math.round(v) - lo, 0, 126) })),
    },
    {
      id: 'outLow', axis: 'y', value: outLow, min: 1, max: 127, step: 1, default: 1, label: 'Out low',
      format: (v) => String(Math.round(v)),
      ...handle((v) => ({ outLow: clamp(Math.round(v), 1, 127) })),
    },
    {
      id: 'outHigh', axis: 'y', value: outHigh, min: 1, max: 127, step: 1, default: 127, label: 'Out high',
      format: (v) => String(Math.round(v)),
      ...handle((v) => ({ outHigh: clamp(Math.round(v), 1, 127) })),
    },
  ];

  const fixed = Math.round(num(values.fixed, 100));
  const readouts = [
    {
      label: '',
      value: last ? `${Math.round(last.v)} → ${lastOut === null ? 'dropped' : lastOut}` : `In ${lo} … ${hi}`,
      ...(last && !neutral ? { tone: 'accent' as const } : {}),
    },
    { label: '', value: `Out ${outLow} … ${outHigh}${random ? ` · ±${Math.round(random)}` : ''}` },
  ];
  const stateLabel = neutral ? 'Neutral'
    : last && lastOut === null ? 'Gate · dropped'
      : mode === 'fixed' ? `Fixed · ${Math.round(num(values.fixed, 100))}`
        : MODE_WORDS[mode];
  return {
    label: 'In → out',
    state: options.bypassed ? 'bypassed' : neutral ? 'neutral' : 'engaged',
    stateLabel,
    range: { min: 1, max: 127 },
    layers,
    spans,
    markers,
    readouts,
    // The manifest's Mode and Random are the label row's captions; with Fixed, its value stands where
    // Random was. The bottom row stays the readings.
    corners: {
      ...(mode === 'fixed' ? { topRight: numberCorner(MODULE_MANIFEST, 'fixed', fixed, String(fixed), options, true) } : {}),
      bottomLeft: { label: '', value: readouts[0].value },
      bottomRight: { label: '', value: readouts[1].value },
    },
  };
}
