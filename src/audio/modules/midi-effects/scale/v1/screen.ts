/**
 * Scale's screen, the Keys: one octave of the screens' keyboard (screenKit), C to C; the scale's notes
 * an accent dot on their keys, the root ringed. A note comes in above its key, drops (Transpose),
 * slides sideways to the key it lands on (the snap) and lights it; the last three landings stay lit
 * and fade. Block leaves a cross; a note outside Acts on stays grey above. The number is Transpose.
 * A tap on a key plays it through the Scale; Shift-tap or hold flips that note into a User scale
 * (never the root, never while following). The right rail's top is the Scale, its first entry the
 * Orbiter's (Follow); Root stands under the number, Snap at the right rail's foot.
 */
import type { ModulePanelScreen, ModuleScreenCorner, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { findParam, type ModuleScreenOptions, type NoteTap, type ParamValues, type PanelContext } from '../../../schema';
import { AUDITION_VELOCITY, figureBox, screenKeys, screenNumeral } from '../../../screenKit';
import { noteName, pitchClassName, signed } from '../../../../notes/noteNames';
import { SCALE_IDS } from '../../../../../sync/tonality';
import { choicePick, hintOf } from '../../../screenControls';
import MODULE_MANIFEST, { SCALE_NAMES, USER_SCALE } from './manifest';
import { scaleInUse, scaleOut, type ScaleInUse } from './notes';

type Item = ModuleScreenSceneItem;
type P = readonly [number, number];

const mod12 = (n: number) => ((n % 12) + 12) % 12;
const DIRECTION_WORDS: Readonly<Record<string, string>> = { nearest: 'Nearest', down: 'Down', up: 'Up', block: 'Block' };
/** How much of the screen the drop and slide take, of a note's settle (age 0 … 1). */
const TRAVEL = 0.5;

/** The keyboard's top, the most it may take, and the line a note slides along above it. */
const KEYS_TOP = 0.62;
const KEYS_MAX_H = 0.56;
const SLIDE_Y = 0.7;

/** One octave of keys, C to C, centred between the rails; `look` lights a key. */
function keyboard(frame: ModuleScreenSceneFrame, look?: (k: number) => Partial<Item> | undefined) {
  const box = figureBox(frame.half, frame.unit);
  return screenKeys(0, 1, box.left, box.right, KEYS_TOP, KEYS_MAX_H, look, true);
}

/** A pitch class's key on the keyboard: the C above for a C reached from the right. */
const keyOf = (pc: number, fromRight = false) => (pc === 0 && fromRight ? 12 : pc);

/** A point part-way along a polyline, and the part drawn so far. */
function along(pts: readonly P[], s: number): { head: P; sub: P[] } {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    lengths.push(d);
    total += d;
  }
  let rest = total * Math.max(0, Math.min(1, s));
  const sub: P[] = [pts[0]];
  for (let i = 1; i < pts.length; i += 1) {
    if (rest >= lengths[i - 1]) {
      sub.push(pts[i]);
      rest -= lengths[i - 1];
      continue;
    }
    const f = lengths[i - 1] ? rest / lengths[i - 1] : 0;
    sub.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]);
    break;
  }
  return { head: sub[sub.length - 1], sub };
}

const cross = (c: P, d = 0.035): Item[] => [
  { pts: [[c[0] - d, c[1] - d], [c[0] + d, c[1] + d]], ink: 'muted', w: 1, op: 0.75 },
  { pts: [[c[0] - d, c[1] + d], [c[0] + d, c[1] - d]], ink: 'muted', w: 1, op: 0.75 },
];

/** The Keys' drawing for a frame. */
function strip(values: ParamValues, context: PanelContext, u: ScaleInUse, frame: ModuleScreenSceneFrame, last: NoteTap | null): Item[] {
  const inScale = (pc: number) => ((u.mask >> mod12(pc - u.root)) & 1) === 1;
  // The keys lit: the last landing in full once it has landed, the three before it fading.
  const lit = new Map<number, number>();
  (context.history ?? []).filter((h) => h.ago >= 1 && h.ago < 4).forEach((h) => {
    const o = scaleOut(values, context.tonality, h.k);
    if (o.blocked || o.how === 'pass') return;
    lit.set(mod12(o.key), Math.max(lit.get(mod12(o.key)) ?? 0, [0.55, 0.3, 0.15][Math.floor(h.ago) - 1] * (h.fade ?? 1)));
  });
  const o = last ? scaleOut(values, context.tonality, last.k) : null;
  const landed = !!last && !!o && !o.blocked && o.how !== 'pass' && last.age >= TRAVEL;
  if (landed) lit.set(mod12(o!.key), 1);
  const keys = keyboard(frame, (k) => {
    const f = lit.get(mod12(k));
    return f === undefined ? undefined : { ink: 'bg', w: 1, fill: 'accent', fillOp: Math.round(f * 20) / 20 };
  });
  const x = (k: number) => keys.at.get(k)![0];
  const scene: Item[] = [...keys.items];
  // The scale: a dot on each of its keys, the root's ringed.
  for (let k = 0; k <= 12; k += 1) {
    if (u.none || !inScale(k)) continue;
    const at = keys.at.get(k)!;
    scene.push({ c: at, r: 2.6, fill: 'accent', ink: 'none' });
    if (mod12(k - u.root) === 0) scene.push({ c: at, r: 4.6, ink: 'accent', w: 1.2 });
  }
  if (last && o) {
    const from = mod12(last.k);
    const to = mod12(o.t);
    const pin: P = [x(from), 0.88];
    if (o.how === 'pass') {
      scene.push({ c: pin, r: 2.6, ink: 'muted', w: 1, op: 0.7 });
    } else if (o.blocked) {
      const at: P = [x(keyOf(to, x(from) > 0)), SLIDE_Y];
      scene.push(
        { pts: [pin, at], ink: 'muted', w: 1, op: 0.6, dash: '2 2' },
        ...cross(at),
        { c: pin, r: 2.6, fill: 'fg', ink: 'none', fillOp: Math.max(0.2, Math.round((1 - last.age) * 5) / 5) },
      );
    } else {
      const tx = x(keyOf(to, x(from) > 0));
      const ox = x(keyOf(mod12(o.key), tx > 0));
      const path: P[] = [pin, [tx, SLIDE_Y], [ox, SLIDE_Y], [ox, KEYS_TOP]];
      const a = along(path, Math.min(1, last.age / TRAVEL));
      scene.push({ c: pin, r: 2.4, ink: 'fg', w: 1, op: 0.55 }, { pts: a.sub, ink: 'accent', w: 1, op: 0.85, dash: '2 2' });
      if (!landed) scene.push({ c: a.head, r: 2.8, fill: 'fg', ink: 'none' });
    }
  }
  return scene;
}

export function scaleScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const u = scaleInUse(values, context.tonality);
  const notesIn = context.notesIn ?? [];
  const last = notesIn.length ? notesIn[notesIn.length - 1] : null;
  const o = last ? scaleOut(values, context.tonality, last.k) : null;
  const moved = o && !o.blocked ? o.moved : 0;
  const transpose = Math.round(Number(values.transpose) || 0);
  // The state line names the note that plays (D♯3), Blocked when dropped, the direction before any note.
  const word = !o ? DIRECTION_WORDS[String(values.direction ?? 'nearest')] : o.blocked ? 'Blocked' : noteName(o.key);
  const off = !!options.bypassed;
  const commit = options.onParamsCommit;
  const audition = off ? undefined : options.onAudition;
  return {
    label: 'Notes',
    state: options.bypassed ? 'bypassed' : u.none ? 'neutral' : 'engaged',
    stateLabel: u.none ? 'No scale' : word,
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => [
      ...strip(values, context, u, frame, last),
      // The number: Transpose, the primary.
      ...screenNumeral(String(transpose), frame.half, frame.unit, transpose !== 0),
    ],
    taps: audition || commit ? (frame: ModuleScreenSceneFrame) => keyTaps(u, frame, audition, u.follow ? undefined : commit && ((mask) => commit({ scale: USER_SCALE, userScale: mask }))) : [],
    readouts: [
      { label: '', value: `${signed(moved)} st`, ...(moved ? { tone: 'accent' as const } : {}) },
      { label: '', value: u.name },
    ],
    corners: { topRight: scaleCorner(values, u, commit), bottomLeft: rootCorner(u, commit) },
  };
}

/** The Scale corner: the Orbiter's (Follow on), then each scale, then User; a step writes Follow and the scale together. */
const PICKS = ['orbiter', ...SCALE_IDS, USER_SCALE] as const;
function scaleCorner(values: ParamValues, u: ScaleInUse, commit: ((changes: Record<string, string>) => void) | undefined): ModuleScreenCorner {
  const id = u.follow ? 'orbiter' : String(values.scale ?? 'major');
  const index = Math.max(0, PICKS.indexOf(id as (typeof PICKS)[number]));
  const word = (pick: string) => (pick === 'orbiter' ? 'Orbiter' : pick === USER_SCALE ? 'User' : SCALE_NAMES[pick as keyof typeof SCALE_NAMES] ?? pick);
  const step = choicePick([...PICKS], id, commit && ((pick) => commit(pick === 'orbiter' ? { followTonality: 'on' } : { followTonality: 'off', scale: pick })));
  return {
    label: 'Scale',
    value: word(id),
    hint: "Its scale: Orbiter plays in the Orbiter's tonality and follows it; any other, its own.",
    control: { kind: 'drag', at: index / (PICKS.length - 1), steps: PICKS.length - 1, part: 'ladder', ...(step ? { onChange: step, onCommit: step } : {}) },
  };
}

/** The Root corner: its own root's twelve dots; the Orbiter's root, a reading, while following. */
function rootCorner(u: ScaleInUse, commit: ((changes: Record<string, string | number>) => void) | undefined): ModuleScreenCorner {
  if (u.follow) return { label: 'Root', value: pitchClassName(u.root), hint: "The Orbiter's root, while following its tonality." };
  return {
    label: 'Root',
    value: pitchClassName(u.root),
    ...hintOf(findParam(MODULE_MANIFEST, 'root')),
    control: { kind: 'list', index: u.root, count: 12, ...(commit ? { onPick: (i: number) => commit({ root: i }) } : {}) },
  };
}


/**
 * The thirteen keys, where the Keys draws them: a tap plays that key, around C3, through the Scale; a
 * Shift-tap or a hold flips its note of the User scale (never the root's), when `flip` is given.
 */
function keyTaps(u: ScaleInUse, frame: ModuleScreenSceneFrame, audition: ((key: number, velocity: number) => void) | undefined, flip: ((mask: number) => void) | undefined): ModuleScreenTap[] {
  const keys = keyboard(frame);
  return Array.from({ length: 13 }, (_, k) => {
    const c = mod12(k - u.root);
    const flips = !!flip && c !== 0;
    return {
      c: keys.at.get(k)!,
      r: Math.max(6, (keys.ww * frame.unit) / 2),
      plays: true,
      label: `Play ${pitchClassName(k)}${flips ? `. Shift-tap or hold to ${(u.mask >> c) & 1 ? 'take it out of' : 'add it to'} the scale` : ''}`,
      onTap: () => audition?.(60 + k, AUDITION_VELOCITY),
      ...(flips ? { onAlt: () => flip!((u.mask ^ (1 << c)) | 1) } : {}),
    };
  });
}
