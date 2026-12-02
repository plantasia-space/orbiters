/**
 * Random's screen, Dream (after Méliès, A Trip to the Moon, 1902): one reading, where the last note
 * went among the moves it could take. The crescent moon with its dreamer is the note in; one small
 * star per move across the sky, at its real height (an octave a third of the sky; wider moves shrink
 * to fit); the move taken is the big star held up on a staff from the rocks, reached by an arc from
 * the moon; Saturn lights when the note stayed. Alternate draws the walk's order as a constellation
 * (the order only, never the next move). The numeral is Chance; the right rail holds Direction and Mode.
 *
 * Drawn for play's landscape box (1.5 to 3:1): the moon, the sky of stars, Saturn and the rocks are one
 * figure, about 0.6 of the plot's height, centred in the room right of the numeral (it narrows, never
 * shrinks, in a narrow box). The finish: a faint fill under the crescent and the ringed planet (the
 * planet is a solid disc, the ring round it), the held star and Saturn when it stayed the lit accent.
 *
 * The screen never draws: what each note became is read from the taps before and after the module
 * (`notesIn`, `notesOut`). The moon rocks and the held star twinkles only while notes play, redrawn
 * on the notes' own timer (the central picture frame rate).
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, NoteTap, PanelContext, ParamValues } from '../../../schema';
import { figureBox, hull, kick, panelTime, sway, screenNumeral } from '../../../screenKit';
import { noteName, signed } from '../../../../notes/noteNames';
import { tonalityName } from '../../scale/v1/notes';
import { following, intervalOf, movesOf, moveKey } from './notes';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

const MODE_WORDS: Readonly<Record<string, string>> = { random: 'Random', alternate: 'Alternate' };
const SIGN_WORDS: Readonly<Record<string, string>> = { up: '+', down: '−', both: '±' };
/** A note's outcome lights this much of its settle. */
const FRESH = 0.6;
/** Motion lasts this long after the newest note began, s (a MIDI effect screen's history). */
const PLAYING_S = 2.4;
/**
 * Starts this close are one note, s: taps report a note on its block's time, the entry (no tap before
 * a first MIDI effect) on the time it was sent for, a block and the clocks' jitter apart.
 */
const SAME_START_S = 0.03;

interface Pair { k: number; out: number | null; age: number; t: number }

/**
 * The last note in and what the module let out: the newest of `notesIn`, and the newest note of
 * `notesOut` that began with it (a chord's notes begin together: the newest of each). `out` is null
 * while the tap after it hasn't shown that note: the screen then claims nothing about it.
 */
export function lastPair(context: PanelContext): Pair | null {
  const ins = context.notesIn ?? [];
  if (!ins.length) return null;
  const last = ins[ins.length - 1];
  const outs = (context.notesOut ?? []).filter((n: NoteTap) => Math.abs(n.t - last.t) < SAME_START_S);
  return { k: last.k, out: outs.length ? outs[outs.length - 1].k : null, age: last.age, t: last.t };
}

/** A note just in, whose way out is known. */
const fresh = (pair: Pair | null): pair is Pair & { out: number } => !!pair && pair.out !== null && pair.age < FRESH;

/** The Draw group's light: the last note was moved, in its first part of settling. */
export function movedNow(_values: ParamValues, context: PanelContext): boolean {
  const pair = lastPair(context);
  return fresh(pair) && pair.out !== pair.k;
}

/** An n-point star around c, outer radius R. */
function starPts(c: P, R: number, n: number): P[] {
  const pts: P[] = [];
  for (let i = 0; i < 2 * n; i += 1) {
    const a = Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 ? R * 0.38 : R;
    pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  }
  return pts;
}

const turn = (c: P, a: number) => (q: P): P => [
  c[0] + (q[0] - c[0]) * Math.cos(a) - (q[1] - c[1]) * Math.sin(a),
  c[1] + (q[0] - c[0]) * Math.sin(a) + (q[1] - c[1]) * Math.cos(a),
];

/** A crescent cupped upwards (the dreamer's seat), tilted by a. */
function crescent(c: P, R: number, a: number): P[] {
  const pts: P[] = [];
  for (let i = 0; i <= 12; i += 1) {
    const t = Math.PI * (1.06 + (0.88 * i) / 12);
    pts.push([c[0] + R * Math.cos(t), c[1] + R * Math.sin(t)]);
  }
  for (let i = 12; i >= 0; i -= 1) {
    const t = Math.PI * (1.06 + (0.88 * i) / 12);
    pts.push([c[0] + 0.8 * R * Math.cos(t), c[1] + 0.35 * R + 0.8 * R * Math.sin(t)]);
  }
  return pts.map(turn(c, a));
}

export function dreamScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const pair = lastPair(context);
  const live = fresh(pair);
  const chance = Math.round(Number(values.chance ?? 0)) || 0;
  const deg = following(values);
  const k = pair ? pair.k : 60;
  const list = movesOf(values);
  const offs = list.map((m) => moveKey(values, context.tonality, k, m) - k);
  const span = Math.max(12, ...offs.map(Math.abs));
  const shown = !!pair && pair.age < 1;
  const idx = pair && pair.out !== null && shown && pair.out !== pair.k ? offs.indexOf(pair.out - pair.k) : -1;
  const stayed = live && pair.out === pair.k && chance > 0;
  const playing = !!pair && pair.t < PLAYING_S;
  const t = playing ? panelTime() : 0;
  const L = offs.length;

  const text = String(chance);
  const draw = (half: number, unit: number): Item[] => {
    const scene: Item[] = [];
    // The figure centred on the box at its own width.
    const box = figureBox(half, unit);
    const wd = 1.05;
    const k = 1;
    const left = box.cx - wd / 2;
    const at = (u: number) => left + wd * u;
    const moon: P = [at(0.0) + 0.29 * k, 0.43];
    const mr = 0.29 * k;
    const sat: P = [at(1) - 0.2 * k, 0.28];
    const sr = 0.085 * k;
    // The sky between the rocks and the numeral's height: 0.40 … 0.80.
    const y = (o: number) => 0.6 + (0.2 * o) / span;
    // The rocks along the bottom, fixed.
    scene.push({ pts: Array.from({ length: 26 }, (_, i) => [left + (wd * i) / 25, 0.13 + (0.06 * ((i * 7) % 5)) / 4] as P), ink: 'muted', w: 1.1 });
    // One star per move; Alternate's walk as a constellation.
    const sx = (i: number) => at(0.64 + 0.32 * (L > 1 ? i / (L - 1) : 0.5));
    const R = Math.max(0.022, Math.min(0.045, 0.45 / Math.max(1, L)));
    if (values.mode === 'alternate' && L > 1) scene.push({ pts: offs.map((o, i) => [sx(i), y(o)] as P), ink: 'muted', w: 1, dash: '1.5 2.5' });
    offs.forEach((o, i) => { if (i !== idx) scene.push({ pts: starPts([sx(i), y(o)], R, 4), close: true, ink: 'muted', w: 1 }); });
    // Saturn: the note stayed. A solid disc, the ring round it.
    const disc: P[] = Array.from({ length: 16 }, (_, i) => [sat[0] + sr * Math.cos((i * Math.PI) / 8), sat[1] + sr * Math.sin((i * Math.PI) / 8)] as P);
    const ring: P[] = Array.from({ length: 17 }, (_, i) => turn(sat, -0.28)([sat[0] + 2.1 * sr * Math.cos((i * Math.PI) / 8), sat[1] + 0.45 * sr * Math.sin((i * Math.PI) / 8)]));
    const planet: Partial<Item> = stayed ? { ink: 'accent', w: 1.4 } : { ink: 'muted', w: 1.1 };
    scene.push(
      { pts: disc, close: true, ink: 'none', fill: stayed ? 'accent' : 'fg', fillOp: stayed ? 0.5 : 0.07 },
      { pts: disc, close: true, ...planet } as Item,
      { pts: ring, ...planet } as Item,
    );
    // The moon and its dreamer: the note coming in.
    const cres = crescent(moon, mr, sway(t, playing, 0.08, 0.3));
    scene.push(
      { pts: hull(cres), close: true, ink: 'none', fill: 'fg', fillOp: 0.07 },
      { pts: cres, close: true, ink: 'fg', w: 1.2 },
      { c: [moon[0], moon[1] - 0.03], r: 2.4, fill: 'fg', ink: 'none' },
    );
    // The move taken: the star held up on its staff, and the arc from the moon.
    if (idx >= 0) {
      const c: P = [sx(idx), y(offs[idx])];
      const big = 0.1 * (1 + 0.15 * kick(t, playing, 0.5, 0.12));
      scene.push(
        { pts: [[c[0], 0.2], [c[0], c[1] - big * 0.4]], ink: 'accent', w: 1, op: 0.85 },
        { pts: [[moon[0] + mr * 0.5, moon[1] + 0.06], [(moon[0] + c[0]) / 2, Math.max(moon[1], c[1]) + 0.12], [c[0] - big * 0.6, c[1]]], curve: true, ink: 'accent', w: 1, op: 0.85 },
        { pts: starPts(c, big, 5), close: true, fill: 'accent', ink: 'none' },
      );
    }
    // The numeral, left of the figure on the 8 px margin, growing with the plot and never into the figure.
    scene.push(...screenNumeral(text, half, unit, chance > 0));
    return scene;
  };

  const iv = intervalOf(values);
  const unit = deg ? ' deg' : ' st';
  const moved = live ? `${idx >= 0 ? signed(list[idx] * iv) + unit : `${signed(pair.out - pair.k)} st`} · ${noteName(pair.out)}` : '';
  const stateLabel = !chance ? 'Neutral' : live ? (pair.out === pair.k ? `Stayed · ${noteName(pair.out)}` : moved) : MODE_WORDS[String(values.mode ?? 'random')];
  const n = Math.round(Number(values.choices ?? 1)) || 1;
  return {
    label: deg ? `Degrees · ${tonalityName(context.tonality)}` : 'Semitones',
    state: options.bypassed ? 'bypassed' : chance ? 'engaged' : 'neutral',
    stateLabel,
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => draw(frame.half, frame.unit),
    readouts: [
      { label: '', value: `${chance} %`, ...(chance ? { tone: 'accent' as const } : {}) },
      { label: '', value: `${SIGN_WORDS[String(values.sign ?? 'both')]} ${n} × ${iv}${unit}` },
    ],
  };
}
