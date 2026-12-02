/**
 * Pitch's screen, the Stairs: one octave as a staircase. In semitones, twelve even steps
 * from C; in degrees, the Orbiter's scale from its root, each step as tall as its interval. The ring
 * is the note that came in, the accent ball where it lands, the arc the move. The numeral is the
 * shift, in the unit of the switch; Range mode sits under it, and the right rail's ladders are the
 * highest note let out (Lowest + Range) and Lowest.
 *
 * Drawn for play's landscape box (1.5 to 3:1): the staircase fills most of the plot's height, centred
 * between the rails, a faint fill under its profile and the step the note lands on lit.
 */
import type { ModulePanelScreen, ModuleScreenCorner, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, NoteTap, PanelContext, ParamValues } from '../../../schema';
import { figureBox, screenNumeral } from '../../../screenKit';
import { noteName, signed } from '../../../../notes/noteNames';
import { maskIntervals } from '../../../../../sync/tonality';
import { tonalityName } from '../../scale/v1/notes';
import { pitchOut } from './notes';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

const MODE_WORDS: Readonly<Record<string, string>> = { block: 'Block', fold: 'Fold', limit: 'Limit' };
const HOW_WORDS: Readonly<Record<string, string>> = { in: 'In range', fold: 'Folded', limit: 'Limited', block: 'Blocked' };
/** The Range light stays lit this much of a note's settle after Block drops it. */
const FLASH = 0.4;
/** The staircase's height and depth, in scene units; its width and place follow the box. */
const Y0 = 0.17;
const H = 0.55;
const BASE = 0.1;
const DX = 0.05;
const DY = 0.045;
/** The staircase is at most this wide. */
const W_MAX = 0.96;

const lastNote = (context: PanelContext): NoteTap | null => {
  const notes = context.notesIn ?? [];
  return notes.length ? notes[notes.length - 1] : null;
};

/** The Range light: a note was dropped a moment ago (any of a chord). */
export function blockedNow(values: ParamValues, context: PanelContext): boolean {
  return (context.notesIn ?? []).some((note) => note.age < FLASH && pitchOut(values, context.tonality, note.k).blocked);
}

export function pitchScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const note = lastNote(context);
  const live = !!note;
  const k = note ? note.k : 60;
  const o = pitchOut(values, context.tonality, k);
  const intervals = o.degrees ? maskIntervals(o.mask) : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const n = intervals.length;
  const text = `${o.shift < 0 ? '-' : ''}${Math.abs(o.shift)}`;

  const build = (half: number, unit?: number): Item[] => {
    // The staircase centred on the box at its own width, the number in the left rail.
    const box = figureBox(half, unit);
    const width = W_MAX;
    const X0 = box.cx - width / 2;
    const X1 = X0 + width;
    const w = width / n;
    const top = (i: number) => Y0 + (H * intervals[i]) / 12;
    const stepOf = (key: number) => {
      const r = (((key - o.root) % 12) + 12) % 12;
      let i = 0;
      for (let j = 0; j < n; j += 1) if (intervals[j] <= r) i = j;
      return { i, off: r - intervals[i] };
    };
    const at = (key: number): P => {
      const { i, off } = stepOf(key);
      return [X0 + (i + 0.5 + (off ? 0.32 : 0)) * w, top(i) + 0.06 + (off ? 0.035 : 0)];
    };

    const scene: Item[] = [];
    // The stairs: the front profile (faintly filled), the back edge and the treads' depth lines.
    const front: P[] = [[X0, BASE]];
    const back: P[] = [];
    for (let i = 0; i < n; i += 1) {
      front.push([X0 + i * w, top(i)], [X0 + (i + 1) * w, top(i)]);
      back.push([X0 + i * w + DX, top(i) + DY], [X0 + (i + 1) * w + DX, top(i) + DY]);
    }
    front.push([X1, BASE]);
    scene.push({ pts: front, close: true, ink: 'fg', w: 1.2, fill: 'fg', fillOp: 0.07 }, { pts: back, ink: 'muted', w: 1, op: 0.45 });
    for (let i = 0; i < n; i += 1) scene.push({ pts: [[X0 + i * w, top(i)], [X0 + i * w + DX, top(i) + DY]], ink: 'muted', w: 1, op: 0.45 });
    scene.push({ pts: [[X1, top(n - 1)], [X1 + DX, top(n - 1) + DY]], ink: 'muted', w: 1, op: 0.45 });

    // The note: in (ring), out (ball), the arc between; the step it lands on is lit.
    const pin = at(k);
    const dest = o.blocked ? o.shifted : o.key;
    const pout = at(dest);
    if (!o.blocked) {
      const i = stepOf(dest).i;
      scene.push({ pts: [[X0 + i * w, BASE], [X0 + i * w, top(i)], [X0 + (i + 1) * w, top(i)], [X0 + (i + 1) * w, BASE]], close: true, ink: 'none', fill: 'accent', fillOp: 0.12 });
    }
    scene.push({ c: pin, r: 3.2, ink: 'fg', w: 1, op: live ? 0.6 : 0.35 });
    if (dest !== k) {
      const up = o.shifted >= k;
      const same = Math.abs(pin[0] - pout[0]) < 1e-6;
      const peak = (y: number) => Math.min(0.9, y);
      const arc: P[] = same
        ? [pin, [pin[0] - 0.1, peak(pin[1] + (up ? 0.24 : -0.14))], [pin[0] + 0.1, peak(pin[1] + (up ? 0.24 : -0.14))], pout]
        : [pin, [(pin[0] + pout[0]) / 2, up ? peak(Math.max(pin[1], pout[1]) + 0.2) : Math.max(0.12, Math.min(pin[1], pout[1]) - 0.16)], pout];
      scene.push({ pts: arc, curve: true, ink: 'accent', w: 1, op: live ? 0.85 : 0.5, ...(o.blocked ? { dash: '2 2' } : {}) });
    }
    if (o.blocked) {
      scene.push(
        { c: pout, r: 3.2, ink: 'muted', w: 1, op: 0.7, dash: '1.5 1.5' },
        { pts: [[pout[0] - 0.04, pout[1] - 0.04], [pout[0] + 0.04, pout[1] + 0.04]], ink: 'muted', w: 1, op: 0.7 },
        { pts: [[pout[0] - 0.04, pout[1] + 0.04], [pout[0] + 0.04, pout[1] - 0.04]], ink: 'muted', w: 1, op: 0.7 },
      );
    } else {
      scene.push({ c: pout, r: 3.4, fill: 'accent', ink: 'none' });
    }

    // The numeral, left of the staircase.
    scene.push(...screenNumeral(text, half, unit, o.shift !== 0));
    return scene;
  };

  // The right rail's top ladder: the highest note let out, Lowest + Range (the manifest names the rest).
  const range = options.mappings?.range ? undefined : (at: number) => ({ range: Math.max(0, Math.min(127, Math.round(at * 127) - o.lo)) });
  const top: ModuleScreenCorner = {
    label: 'Top',
    value: noteName(o.hi),
    hint: 'The highest note let out: Lowest plus Range.',
    control: {
      kind: 'drag', at: o.hi / 127, reset: 1, steps: 127, part: 'ladder',
      ...(range && options.onParamChange ? { onChange: (at: number) => options.onParamChange!('range', range(at).range) } : {}),
      ...(range && options.onParamCommit ? { onCommit: (at: number) => options.onParamCommit!('range', range(at).range) } : {}),
    },
  };
  const neutral = o.shift === 0 && o.lo === 0 && o.hi === 127;
  const unit = o.degrees ? ' deg' : ' st';
  return {
    label: o.degrees ? `Degrees · ${tonalityName(context.tonality)}` : 'Semitones',
    state: options.bypassed ? 'bypassed' : neutral ? 'neutral' : 'engaged',
    stateLabel: neutral ? 'Neutral' : live ? HOW_WORDS[o.how] : '',
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => build(frame.half, frame.unit),
    readouts: [
      { label: '', value: signed(o.shift) + unit, ...(o.shift !== 0 ? { tone: 'accent' as const } : {}) },
      { label: '', value: `${MODE_WORDS[String(values.rangeMode ?? 'fold')]} · ${noteName(o.lo)} … ${noteName(o.hi)}` },
    ],
    corners: { topRight: top },
  };
}
