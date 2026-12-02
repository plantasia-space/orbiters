/**
 * The Arpeggiator's screen, the Vine on the staff: the line is a vine climbing through a five-line
 * staff. Each note is a leaf that is also its notehead, on its line or space (ledger lines once it
 * leaves the staff), as long as the note (Gate) and as wide as it is loud. The step playing is the
 * leaf in the accent; leaves behind it are filled, the vine ahead is dashed. The held notes are seeds
 * before the first bar line (a latched one dashed, with a root). A rest is a bare node, a chord step
 * a whorl of leaves on one stalk; over 100 % Gate a tendril curls from each leaf to the next. Ticks
 * under the staff mark the beats; with the Grid on, the bar ends on a repeat sign at its Length. The
 * numeral is how many notes are held.
 *
 * Drawn for play's landscape box (1.5 to 3:1): the staff fills the plot's height (a faint solid under
 * its lines, the notes on a scale that fits their range), each waiting leaf faintly filled, the beat
 * ticks a fixed length under the staff, the staff centred between the rails.
 *
 * What it draws comes from arp.ts, the unit's arithmetic, so the step it lights is the one the unit
 * plays.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { figureBox, hull, ring, screenNumeral } from '../../../screenKit';
import { noteName, signed } from '../../../../notes/noteNames';
import {
  ORDER_LABELS, ORDERS, arpEvent, gridLength, rankHeld, stepNow, type ArpEvent, type HeldLane,
} from './arp';
import { noteValueAt } from '../../../../notes/timing';

type Item = ModuleScreenSceneItem;
type P = [number, number];

const mod = (a: number, n: number) => ((a % n) + n) % n;
const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Number(value) : fallback);

const S = {
  rule: { ink: 'muted', w: 1, op: 0.45 },
  dash: { ink: 'muted', w: 1, op: 0.45, dash: '2 3' },
  ink: { ink: 'fg', w: 1.2, op: 0.85 },
  thin: { ink: 'fg', w: 1, op: 0.55 },
  fill: { ink: 'none', fill: 'fg', fillOp: 0.85 },
  hollow: { ink: 'fg', w: 1, op: 0.5 },
  faint: { ink: 'none', fill: 'fg', fillOp: 0.22 },
  latched: { ink: 'accent', w: 1, dash: '1.5 1.5' },
  bar: { ink: 'fg', w: 1, op: 0.6 },
  solid: { ink: 'none', fill: 'fg', fillOp: 0.07 },
} as const satisfies Record<string, Partial<Item>>;

/** The held notes as the screen gets them, on lanes in the order they came. */
export function heldLanes(context: PanelContext): (HeldLane & { latched: boolean })[] {
  return (context.held ?? []).map((note, lane) => ({ lane, key: note.key, vel: note.vel, latched: !!note.latched }));
}

/** A key's place on the staff: its letter, counted in naturals from C-2. */
const LETTER = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const diatonic = (k: number) => 7 * Math.floor(k / 12) + LETTER[mod(k, 12)];

/** The window the picture shows: one grid loop (Grid on) or 16 steps from the origin, and the step playing. */
export function arpWindow(values: ParamValues, context: PanelContext) {
  const held = heldLanes(context);
  const ctx = { held, tonality: context.tonality, room: context.room ?? 0, slot: context.slot ?? 0, bar: context.transport?.bar };
  const { s } = stepNow(context.transport, values.rate);
  const ev = arpEvent(values, s, ctx);
  const n = values.grid === 'on' ? gridLength(values) : 16;
  const s0 = s - mod(ev.d, n);
  return { s, n, s0, now: s - s0, ev, list: Array.from({ length: n }, (_, j) => arpEvent(values, s0 + j, ctx)) };
}

const gateText = (gate: number) => `${Math.round(gate)} %${gate > 100 ? ' legato' : ''}`;

/** "+12 st × 2 · 3 octaves" · "+2 deg × 3" · "Inversions × 2". */
function shiftText(values: ParamValues): string {
  const steps = Math.round(num(values.steps, 0));
  if (values.shiftMode === 'inversions') return `Inversions × ${steps}`;
  if (values.shiftMode === 'degrees') return `${signed(num(values.distanceDeg, 7))} deg × ${steps}`;
  const d = Math.round(num(values.distance, 12));
  return `${signed(d)} st × ${steps}${steps && d && d % 12 === 0 ? ` · ${1 + (steps * Math.abs(d)) / 12} octaves` : ''}`;
}

const eventWord = (ev: ArpEvent) => (ev.rest ? (ev.why === 'repeats' ? 'Rest · repeats done' : 'Rest') : `${noteName(ev.notes[0].key)}${ev.chord ? ' chord' : ''}`);

export function vineScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const w = arpWindow(values, context);
  const held = rankHeld(heldLanes(context)) as (HeldLane & { latched: boolean })[];
  const running = !!context.transport?.running;
  const live = running && held.length > 0;
  const gate = num(values.gate, 50);
  const swing = num(values.swing, 0) / 100;
  const per = Math.max(1, Math.round(1 / Math.min(1, noteValueAt(values.rate).n / noteValueAt(values.rate).d)));
  const order = ORDERS.includes(values.order as never) ? values.order as (typeof ORDERS)[number] : 'up';

  const scene = (frame: ModuleScreenSceneFrame): Item[] => {
    const px = (n: number) => n / Math.max(1, frame.unit);
    // The staff between the rails, centred on the box like every figure.
    const right = figureBox(frame.half, frame.unit).right;
    const sc: Item[] = [];
    // The number: how many notes are held, faint while nothing plays, in the left rail.
    const text = String(held.length);
    sc.push(...screenNumeral(text, frame.half, frame.unit, live));

    const ds = held.map((h) => diatonic(h.key));
    w.list.forEach((ev) => ev.notes.forEach((n) => ds.push(diatonic(n.key))));
    const lo = ds.length ? Math.min(...ds) : 30;
    const hi = ds.length ? Math.max(...ds) : 38;
    const mid = ds.length ? Math.round((lo + hi) / 2) : 34;
    const span = Math.max(hi - mid, mid - lo, 4) + 2;
    const h = Math.min(0.075, 0.4 / span);
    const yd = (d: number) => 0.52 + (d - mid) * h;
    const xs = figureBox(frame.half, frame.unit).left;
    const seedW = held.length ? px(18) : 0;
    const x0 = xs + seedW + px(8);
    const cw = (right - x0) / w.n;

    // The staff, a faint solid under its five lines, then its bar lines.
    sc.push({ pts: hull([[xs, yd(mid - 4)], [right, yd(mid - 4)], [right, yd(mid + 4)], [xs, yd(mid + 4)]]), close: true, ...S.solid });
    for (let l = -2; l <= 2; l += 1) sc.push({ pts: [[xs, yd(mid + 2 * l)], [right, yd(mid + 2 * l)]], ...S.rule });
    const bar = (x: number, width = 1) => sc.push({ pts: [[x, yd(mid - 4)], [x, yd(mid + 4)]], ...S.bar, w: width });
    const ledgers = (x: number, d: number, r: number) => {
      for (let q = mid + 6; q <= d; q += 2) sc.push({ pts: [[x - r, yd(q)], [x + r, yd(q)]], ...S.rule });
      for (let q = mid - 6; q >= d; q -= 2) sc.push({ pts: [[x - r, yd(q)], [x + r, yd(q)]], ...S.rule });
    };
    // Beats: a tick under the staff, longer on the bar.
    for (let j = 0; j < w.n; j += per) {
      const x = x0 + cw * j;
      sc.push({ pts: [[x, yd(mid - 4) - 0.02], [x, yd(mid - 4) - (j % (per * 4) === 0 ? 0.06 : 0.04)]], ...S.rule });
    }
    // The seeds: the held chord, before the first bar line.
    const seedX = xs + px(9);
    const sr = Math.max(px(2.4), h * 0.9);
    held.forEach((note) => {
      const d = diatonic(note.key);
      const y = yd(d);
      ledgers(seedX, d, sr * 1.8);
      sc.push({ pts: ring(seedX, y, sr, 10).map(([x, y0]) => [x, y + (y0 - y) * 0.75] as P), close: true, curve: true, ...(note.latched ? S.latched : S.fill) });
      if (note.latched) sc.push({ pts: [[seedX - sr * 0.8, y - sr * 0.4], [seedX - sr * 2.2, y - sr * 1.6]], ...S.latched });
    });
    if (held.length) bar(xs + seedW);

    // The vine and its leaves.
    const past: P[] = [[seedX, yd(diatonic(held[0]?.key ?? 60))]];
    const ahead: P[] = [];
    let tip: P | null = null;
    w.list.forEach((ev, j) => {
      if (!held.length) return;
      const x = x0 + cw * (j + ((w.s0 + j) % 2 ? swing * 0.5 : 0)) + cw * 0.18;
      const now = live && j === w.now;
      const done = live && j < w.now;
      const last = (ahead.length ? ahead : past)[(ahead.length ? ahead : past).length - 1];
      if (ev.rest || !ev.notes.length) {
        const pt: P = [x, last[1]];
        (done || now ? past : ahead).push(pt);
        sc.push({ c: pt, r: 1.8, ...(done ? S.fill : S.faint) });
        tip = null;
        return;
      }
      const dd = ev.notes.map((n) => diatonic(n.key));
      const top = Math.max(...dd);
      const low = Math.min(...dd);
      const pt: P = [x, yd(low)];
      if (done || now) past.push(pt);
      else {
        if (!ahead.length) ahead.push(past[past.length - 1]);
        ahead.push(pt);
      }
      if (top !== low) sc.push({ pts: [[x, yd(low)], [x, yd(top)]], ...(done || now ? S.ink : S.dash) });
      ev.notes.forEach((n, i) => {
        const d = dd[i];
        const y = yd(d);
        const L = Math.max(h * 2.2, Math.min(cw * 1.7, cw * 0.95 * Math.min(1.5, n.length) + h));
        const W = Math.max(px(1.6), h * (0.45 + (0.7 * n.vel) / 127));
        ledgers(x + L * 0.45, d, L * 0.75);
        const end: P = [x + L, y + h * 0.55];
        sc.push({
          pts: [[x, y], [x + L * 0.45, y + W], end, [x + L * 0.55, y - W * 0.8]], curve: true, close: true,
          ...(now ? { ink: 'accent', w: 1.2, fill: 'accent', fillOp: 1 } : done ? { ink: 'fg', w: 1, fill: 'fg', fillOp: 0.55 } : { ...S.hollow, fill: 'fg', fillOp: 0.07 }),
        });
        if (i === 0 && gate > 100 && tip) sc.push({ pts: [tip, [(tip[0] + x) / 2, Math.max(tip[1], y) + h * 2.2], [x + L * 0.2, y + h * 0.8]], curve: true, ...S.thin });
        if (i === 0) tip = end;
      });
    });
    if (past.length > 1) sc.push({ pts: past, curve: true, ...S.ink });
    if (ahead.length > 1) sc.push({ pts: ahead, curve: true, ...S.dash });
    if (values.grid === 'on') {
      bar(right - px(3));
      bar(right, 2.4);
      sc.push({ c: [right - px(7), yd(mid + 1)], r: 1.5, ...S.fill }, { c: [right - px(7), yd(mid - 1)], r: 1.5, ...S.fill });
    } else bar(right);
    return sc;
  };

  const grid = values.grid === 'on' ? ` · grid ${gridLength(values)}` : '';
  return {
    label: 'Vine on the staff',
    state: options.bypassed ? 'bypassed' : live ? 'engaged' : 'neutral',
    stateLabel: !held.length ? 'No notes held' : !running ? 'Waits for Play · keys play plain' : eventWord(w.ev),
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    readouts: [
      { label: '', value: `${ORDER_LABELS[order]} · ${noteValueAt(values.rate).id} · ${gateText(gate)}${grid}`, ...(live ? { tone: 'accent' as const } : {}) },
      { label: '', value: `${shiftText(values)}${values.hold === 'on' ? ' · Hold' : ''}` },
    ],
  };
}
