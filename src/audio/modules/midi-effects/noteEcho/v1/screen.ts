/**
 * Note Echo's screen, Bounce: the note lands on the left and bounces once per repeat. Time runs left
 * to right on the beat, shown as a ruler under the bounce (a tick per beat, a longer one per bar, 1, 2
 * or 4 beats then whole bars up to 4); each landing is a repeat, a Delay after the last. The arc before a landing is as high as
 * that repeat is loud, so Feedback reads as bounces dying away (under 100 %) or growing (over). Pitch
 * moves each landing up or down from the line by its semitones (Repeats × ±12 st fills the screen, so
 * the scale never moves). A repeat that won't sound keeps its place as a dashed ghost: muted (a ring
 * with a bar), past the echo window (right of the dashed window line), off the keyboard (a ring with a
 * slash) or too quiet (a ring). A tap on a landing mutes that repeat; on the first, the played note
 * (Input). The numeral is the repeats that sound, the meter Level.
 *
 * Drawn for play's landscape box (1.5 to 3:1): the bounce fills about 0.55 of the plot's height, each
 * arc a solid (a faint fill between it and the ruler, the one the ball is on in the accent), each
 * sounding repeat a stem up from the ruler as bright as its level, the ruler ticked on the real beat.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, NoteTap, ParamValues } from '../../../schema';
import { figureBox, screenMeter, screenNumeral } from '../../../screenKit';
import { noteName, signed } from '../../../../notes/noteNames';
import { WINDOW, delayOf, echoes, isMuted, muteKey, repeatsOf, type Copy } from './echo';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

// Every distinct style is one path: keep the list short.
const S = {
  ruleDash: { ink: 'muted', w: 1, op: 0.45, dash: '2 3' },
  ink: { ink: 'fg', w: 1.2, op: 0.85 },
  ghost: { ink: 'muted', w: 1, op: 0.55, dash: '1.5 2.5' },
  dot: { ink: 'none', fill: 'fg', fillOp: 0.85 },
  ring: { ink: 'muted', w: 1, op: 0.7 },
  now: { ink: 'accent', w: 1.4 },
  nowFill: { ink: 'none', fill: 'accent' },
  tick: { ink: 'muted', w: 1, op: 0.55 },
  stem: { ink: 'fg', w: 1, op: 0.45 },
  under: { ink: 'none', fill: 'fg', fillOp: 0.07 },
  underNow: { ink: 'none', fill: 'accent', fillOp: 0.12 },
} as const satisfies Record<string, Partial<Item>>;

/** The landings' line, how far a landing may move off it, and the ruler under the bounce. */
const MID = 0.36;
const REACH = 0.1;
const RULER = 0.13;
/** Spans of the time line, in beats: as many as the last repeat needs. */
const SPANS = [1, 2, 4, 8, 12, 16];
/** A landing glows this long after the repeat starts, s. */
const LANDED = 0.18;
/**
 * The notes reaching a MIDI effect are read for a few seconds after the last one (the screen feeds):
 * the ball moves while they are, then the picture keeps the train, named.
 */
const FOLLOWED = 2.3;

const pct = (v: number) => `${Math.round(v)} %`;
const num = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};

/** A parabola from a to b peaking h above the higher end, as a polyline. */
function arc(a: P, b: P, h: number, n = 10): P[] {
  const top = Math.max(a[1], b[1]) + h;
  const lift = top - (a[1] + b[1]) / 2;
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = i / n;
    return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s + 4 * lift * s * (1 - s)] as const;
  });
}
const arcAt = (pts: readonly P[], f: number): P => {
  const x = f * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(x));
  const r = x - i;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r];
};
const heightOf = (vel: number) => 0.1 + (0.32 * Math.max(0, Math.min(127, vel))) / 127;

/** The newest note reaching the module. */
const lastIn = (notes: readonly NoteTap[] | undefined): NoteTap | null => (notes?.length ? notes[notes.length - 1] : null);

export function bounceScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const off = !!options.bypassed;
  const set = options.onParamCommit;
  const editable = !!set;
  const n = lastIn(context.notesIn);
  const k = n ? n.k : 60;
  const v = n ? n.v : 100;
  const d = delayOf(values, context.tempo);
  const R = repeatsOf(values);
  const sampleRate = context.sampleRate ?? 48000;
  const list = echoes(values, k, v, context.tempo, sampleRate);
  const st = Math.round(num(values.pitch, 0));
  const level = num(values.level, 0);
  const sounding = list.filter((e) => e.c > 0 && e.sounds).length;
  const span = SPANS.find((b) => b >= R * d.beats - 1e-6) ?? SPANS[SPANS.length - 1];

  // Live: how far the newest note's train has run, and the arc the ball is on.
  const age = n ? n.t : -1;
  const total = R * d.sec;
  const live = !off && !!n && age >= 0 && age < Math.min(total + 0.25, FOLLOWED) && d.sec > 0;
  const seg = live ? Math.floor(age / d.sec) + 1 : -1;
  const frac = live ? (age % d.sec) / d.sec : 0;
  const landed = (e: Copy) => !off && !!n && age >= e.t && age - e.t < LANDED;

  // Where each copy lands, for a screen `half` wide.
  const geometry = (frame: ModuleScreenSceneFrame) => {
    const px = (p: number) => p / Math.max(1, frame.unit);
    // The bounce centred on the box, between the rails (the number above the left one).
    const box = figureBox(frame.half, frame.unit);
    const xa = box.left;
    const xb = box.right;
    const xOf = (b: number) => xa + (xb - xa) * Math.min(1, b / span);
    const at = list.map((e): P => [xOf(e.beats), MID + (REACH * e.c * st) / (12 * R)]);
    return { px, xOf, at };
  };

  const scene = (frame: ModuleScreenSceneFrame): Item[] => {
    const { px, xOf, at } = geometry(frame);
    const sc: Item[] = [];
    const NF = off ? S.dot : S.nowFill;
    const NW = off ? S.ink : S.now;
    // The ruler: the beat on its real scale, a tick per step, a longer one per beat, the longest per bar.
    const tick = span <= 2 ? 0.25 : span <= 8 ? 1 : 4;
    sc.push({ pts: [[xOf(0), RULER], [xOf(span), RULER]], ...S.tick });
    for (let b = 0; b <= span + 1e-6; b += tick) {
      const bar = Math.abs(b % 4) < 1e-6;
      const beat = Math.abs(b % 1) < 1e-6;
      sc.push({ pts: [[xOf(b), RULER], [xOf(b), RULER - (bar ? 0.06 : beat ? 0.04 : 0.025)]], ...S.tick });
    }
    // The echo window, when the span reaches past it.
    const windowBeats = ((WINDOW - 1) / sampleRate) * (d.bpm / 60);
    if (windowBeats < span) sc.push({ pts: [[xOf(windowBeats), 0.04], [xOf(windowBeats), 0.95]], ...S.ruleDash });
    list.forEach((e, c) => {
      const p = at[c];
      if (c > 0 && d.sec > 0) {
        const pts = arc(at[c - 1], p, heightOf(e.sounds ? e.v : e.ghost));
        const now = live && seg === c;
        if (e.sounds) sc.push({ pts: [...pts, [p[0], RULER], [at[c - 1][0], RULER]], close: true, ...(now && !off ? S.underNow : S.under) });
        sc.push({ pts, ...(e.sounds ? (now ? NW : S.ink) : S.ghost) });
        if (live && seg === c) sc.push({ c: arcAt(pts, frac), r: 3.2, ...NF });
      }
      if (e.sounds) {
        sc.push({ pts: [[p[0], RULER], p], ...S.stem, op: Math.round((0.25 + (0.5 * (c ? e.v : v)) / 127) * 4) / 4 });
        sc.push({ c: p, r: 2 + (2.4 * (c ? e.v : v)) / 127, ...(landed(e) ? NF : S.dot) });
        return;
      }
      sc.push({ c: p, r: 2.6, ...(e.why === 'window' ? S.ruleDash : S.ring) });
      const r = px(4.5);
      if (e.why === 'mute' || e.why === 'input') sc.push({ pts: [[p[0] - r, p[1]], [p[0] + r, p[1]]], ...S.ring });
      if (e.why === 'range') sc.push({ pts: [[p[0] - r, p[1] - r], [p[0] + r, p[1] + r]], ...S.ring });
    });
    // The number: the repeats that sound (a reading), in the left rail.
    const text = String(sounding);
    sc.push(...screenNumeral(text, frame.half, frame.unit, sounding > 0 && !off));
    // The meter: Level, the first repeat's loudness, at the foot of the left rail.
    sc.push(...screenMeter(frame.half, frame.unit, Math.min(1, Math.max(0, level / 100)), { lit: level > 0 && !off }));
    return sc;
  };

  // A tap on a landing mutes that repeat; on the first, the played note.
  const taps = editable ? (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => {
    const { at } = geometry(frame);
    return list.map((_, c) => {
      const muted = c ? isMuted(values, c) : values.input === 'mute';
      return {
        c: at[c],
        r: 9,
        label: c ? `${muted ? 'Unmute' : 'Mute'} repeat ${c}` : `${muted ? 'Play' : 'Mute'} the played note`,
        onTap: () => (c ? set!(muteKey(c), muted ? 0 : 1) : set!('input', muted ? 'thru' : 'mute')),
      };
    });
  } : [];

  const cur = live ? list[Math.min(seg, R)] : null;
  const stateLabel = level <= 0 ? 'Level 0 % · dry only'
    : d.sec === 0 ? '0 ms · one chord'
      : cur ? (cur.sounds ? `Repeat ${cur.c} of ${R} · ${noteName(cur.k)}` : `Repeat ${cur.c} · silent`)
        : n ? noteName(k) : 'Waits for a note';
  return {
    label: 'Bounce',
    state: off ? 'bypassed' : sounding ? 'engaged' : 'neutral',
    stateLabel,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    taps,
    readouts: [
      { label: '', value: d.label + (d.sync ? ` · ${Math.round(d.sec * 1000)} ms` : ''), ...(sounding ? { tone: 'accent' as const } : {}) },
      { label: '', value: `Level ${pct(level)} · Feedback ${pct(num(values.feedback, 100))}${st ? ` · ${signed(st)} st` : ''}` },
      // Lane fitting lowered the instrument's Voices for these repeats (MIDI standard §2).
      ...(context.lanes?.was ? [{ label: '', value: `Voices ${context.lanes.was} → ${context.lanes.voices}` }] : []),
    ],
  };
}
