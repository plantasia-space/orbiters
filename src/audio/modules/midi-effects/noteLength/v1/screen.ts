/**
 * Note Length's screen, Lengths: one row per note. A dashed outline is the note as played, the solid
 * bar inside it the note out (the accent while it sounds). Stopped (no notes), three example notes
 * struck together, C4 held a sixteenth, C3 a beat, C2 two beats, so the lengths compare row by row.
 * Playing, the four newest, newest on top, 3 beats of past and 1 of future, now at ¾. Key up: the bar
 * starts where the outline ends; too quiet after Decay, a ring with a slash on the key-up. Latched or
 * still open: the bar fades at the right edge. Faint dots on the bottom line are the beats.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, NoteTap, ParamValues } from '../../../schema';
import { noteName } from '../../../../notes/noteNames';
import { noteValueAt } from '../../../../notes/timing';
import { DEFAULT_RATE, fixedSec, isNeutral, lengths, secText, settingsOf, type NoteIn, type NoteOut } from './lengths';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

// Every distinct style is one path: keep the list short.
const S = {
  played: { ink: 'muted', w: 1, op: 0.75, dash: '2 2.5' },
  out: { ink: 'fg', w: 1.2, op: 0.9, fill: 'fg', fillOp: 0.55 },
  now: { ink: 'accent', w: 1.4, fill: 'accent', fillOp: 0.7 },
  ring: { ink: 'muted', w: 1, op: 0.75 },
  rule: { ink: 'muted', w: 1, op: 0.5 },
  beat: { ink: 'none', fill: 'fg', fillOp: 0.28 },
} as const satisfies Record<string, Partial<Item>>;

/** The newest notes drawn while playing. */
const ROWS = 4;
const pct = (v: number) => `${Math.round(v)} %`;

const box = (x0: number, x1: number, y0: number, y1: number, style: Partial<Item>): Item => ({
  pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], close: true, ...style,
});

/** The notes to draw, seconds with now at 0: the newest reaching the module, or the three examples. */
export function notesOf(notesIn: readonly NoteTap[] | undefined, tempo?: number | null): { live: boolean; notes: NoteIn[] } {
  if (notesIn?.length) {
    const newest = [...notesIn].sort((a, b) => a.t - b.t).slice(0, ROWS);
    return { live: true, notes: newest.map((n) => ({ k: n.k, v: n.v, on: -n.t, off: n.rel === undefined ? null : -n.rel })) };
  }
  const beat = 60 / settingsOf({}, tempo).bpm;
  return { live: false, notes: ([[72, 0.25], [60, 1], [48, 2]] as const).map(([k, b]) => ({ k, v: 100, on: 0, off: b * beat })) };
}

/** The newest note and what it plays as. */
const newestOf = (notes: NoteIn[], outs: NoteOut[]) => {
  const i = notes.reduce((best, n, j) => (n.on > notes[best].on ? j : best), 0);
  return { n: notes[i], o: outs[i] };
};

export function lengthsScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const off = !!options.bypassed;
  const tempo = context.tempo;
  const s = settingsOf(values, tempo);
  const beat = 60 / s.bpm;
  const neutral = isNeutral(values);
  // Playing, 3 beats past and 1 ahead: a note shows while its played note or its output reaches in.
  const heard = notesOf(context.notesIn, tempo);
  const heardOuts = lengths(values, heard.notes, tempo);
  const shown = heard.notes.map((n, i) => ({ n, o: heardOuts[i] })).filter(({ n, o }) => n.off === null || n.off > -3 * beat
    || (o.why === '' && (o.end === null || o.end > -3 * beat)));
  const live = heard.live && shown.length > 0;
  const { notes } = live ? { notes: shown.map(({ n }) => n) } : notesOf(undefined, tempo);
  const outs = live ? shown.map(({ o }) => o) : lengths(values, notes, tempo);
  // Stopped, from just before the strike to almost 4 beats after it.
  const t0 = live ? -3 * beat : -0.25 * beat;
  const t1 = live ? beat : 3.75 * beat;

  const scene = (frame: ModuleScreenSceneFrame): Item[] => {
    const px = (p: number) => p / Math.max(1, frame.unit);
    const xa = -frame.half + px(14);
    const xb = frame.half - px(12);
    const xOf = (t: number) => xa + (xb - xa) * Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    const sc: Item[] = [];
    for (let t = Math.ceil(t0 / beat) * beat; t <= t1 + 1e-6; t += beat) sc.push({ c: [xOf(t), 0.06], r: 1.2, ...S.beat });
    if (live) sc.push({ pts: [[xOf(0), 0.1], [xOf(0), 0.96]], ...S.rule });
    const rows = Math.max(3, notes.length);
    const top = 0.94;
    const rh = (top - 0.14) / rows;
    notes.forEach((n, r) => {
      const o = outs[r];
      const y1 = top - r * rh - rh * 0.12;
      const y0 = top - (r + 1) * rh + rh * 0.12;
      const m = (y1 - y0) * 0.22;
      sc.push(box(xOf(n.on), xOf(n.off === null ? (live ? 0 : t1) : n.off), y0, y1, S.played));
      if (o.why === 'quiet') {
        const c: P = [xOf(o.start!), (y0 + y1) / 2];
        const q = px(4.5);
        sc.push({ c, r: 3, ...S.ring }, { pts: [[c[0] - q, c[1] - q], [c[0] + q, c[1] + q]], ...S.ring });
        return;
      }
      if (o.why === 'wait' || o.start === null) return;
      const open = o.end === null;
      const end = open ? t1 : o.end!;
      const sounding = live && !off && o.start <= 0 && (open || end > 0);
      const style: Partial<Item> = { ...(sounding ? S.now : S.out), ...(open ? { fade: [xOf(t1) - 0.3, xOf(t1), 1, 0] as const } : {}) };
      sc.push(box(xOf(o.start), Math.max(xOf(o.start) + px(2), xOf(end)), y0 + m, y1 - m, style));
    });
    return sc;
  };

  // The readouts: the length setting, then the newest note in → out (stopped: the example held one beat).
  const { n, o } = live ? newestOf(notes, outs) : { n: notes[1], o: outs[1] };
  const rate = noteValueAt(values.rate, DEFAULT_RATE);
  const gateText = s.gate !== 1 ? ` · Gate ${pct(s.gate * 100)}` : '';
  const length = s.latch ? 'Latch'
    : s.mode === 'played' ? `As played${s.gate > 1 ? ` · Gate ${pct(s.gate * 100)}` : ''}`
      : `${s.mode === 'sync' ? `${rate.id} · ` : ''}${secText(fixedSec(values, 60, tempo, 1)!)}${gateText}`;
  const played = n.off === null ? 'held' : secText(n.off - n.on);
  const out = o.why === 'wait' ? 'on key-up' : o.why === 'quiet' ? 'silent' : o.end === null ? (s.latch ? 'latched' : 'held') : secText(o.end - o.start!);
  const latched = outs.filter((x) => x.end === null && x.why === '').length;
  const stateLabel = neutral ? 'Neutral · as played'
    : s.latch ? (latched && live ? `Latched · ${latched}` : 'Latch · waits for a chord')
      : !live ? 'Example · ¼, 1 and 2 beats held'
        : s.trigger === 'up' ? 'Key up' : s.mode === 'played' ? `Longer by ${pct((s.gate - 1) * 100)}` : 'Fixed length';
  return {
    label: 'Lengths',
    state: off ? 'bypassed' : neutral ? 'neutral' : 'engaged',
    stateLabel,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    readouts: [
      { label: '', value: `${s.trigger === 'up' ? 'Key up · ' : ''}${length}`, ...(neutral ? {} : { tone: 'accent' as const }) },
      { label: '', value: `${live ? `${noteName(n.k)} · ` : ''}${played} → ${out}` },
    ],
  };
}
