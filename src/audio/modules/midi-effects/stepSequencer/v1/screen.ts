/**
 * Ephemeris' screen, the Orbit: the loop is one orbit of the World round the Sun (the root). One tick
 * per step, clockwise from the top, longer on the beats. Each step that plays is a Moon on its day's
 * ray: further out the higher it is, its lit part its velocity, its rim dashed under 100 % chance, a
 * tail along the staff for its length. A rest leaves the day empty. The World goes round with the
 * transport; the Moon it lines up with turns to the accent. A lane with its own length is a smaller
 * ring inside, with its own marker. The orbit is the editor: a tap on an empty day adds a Moon on the
 * ring tapped (an octave each); a Moon dragged in or out changes its note, dragged around moves it to
 * another day (onto a Moon, the two swap); a tap on a Moon removes it. The rails: Length the number,
 * Direction under it, Rate at the right over the 16 patterns (the drum sequencer's beat tiles).
 *
 * What it lights comes from steps.ts, the unit's arithmetic, so it is the step the unit plays.
 *
 * Drawn for the landscape box (the drawer's column, 1.5 times as wide as tall) and play's square
 * generator tile: the Orbit stands in the middle at the plot's full height, the corner words beside it
 * in the box's free width. The finish:
 * the staff a faint solid disc, the loop ring a second, the beat ticks as the ring's ruler, the World
 * and its trail the one lit accent.
 *
 * The screen has the surface's two modes and follows its switch. Notes is the Orbit. Patterns shows the
 * 16 patterns as rings with their numbers (the design library's PatternPads, 4 × 4): a tap picks one,
 * as on the surface's pads, and the line under the screen names the one playing and the one waiting.
 */
import { createElement } from 'react';
import { DOUBLE_TAP_MS, PatternPads, SCREEN_RAIL, SCREEN_RAIL_MIN_PX } from 'plantasia.space-design/react/module-components';
import type { ModulePanelScreen, ModuleScreenCorner, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { noteName } from '../../../../notes/noteNames';
import { isScaleId, type Tonality } from '../../../../../sync/tonality';
import { tonalityName } from '../../scale/v1/notes';
import { ring, screenNumeral } from '../../../screenKit';
import {
  DIRECTIONS, LANES, STEP_COUNT, STEP_FIELDS, euclidOf, euclidRow, laneLength, patternKey, stepEvent, stepNow, stepValue, tonalityInUse, type StepEvent,
} from './steps';
import { noteValueAt } from '../../../../notes/timing';
import { clockWords } from '../../../../notes/clock';
import { patternsView, pickPattern } from './patternsView';
import { playingPattern, storePattern } from '../../../../../rack/stepPatterns';

type Item = ModuleScreenSceneItem;
type P = [number, number];

const DIRECTION_WORDS: Readonly<Record<string, string>> = { forward: 'Forward', backward: 'Backward', pingpong: 'Ping-pong', random: 'Random' };
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const mod = (a: number, n: number) => ((a % n) + n) % n;
/** The Orbit's scale: its outermost Moon ends inside y 0.01 to 0.99, the plot's full height. */
const K = 0.96;

// Every distinct style is one path: keep the list short.
const S = {
  rule: { ink: 'muted', w: 1, op: 0.45 },
  ruleDash: { ink: 'muted', w: 1, op: 0.45, dash: '2 3' },
  ink: { ink: 'fg', w: 1.4, op: 0.85 },
  hollow: { ink: 'fg', w: 1, op: 0.85 },
  dot: { ink: 'none', fill: 'fg', fillOp: 0.85 },
  now: { ink: 'accent', w: 1.4 },
  nowFill: { ink: 'none', fill: 'accent' },
  trail: { ink: 'accent', w: 1, op: 0.45 },
} as const satisfies Record<string, Partial<Item>>;

/** The lit part of a moon at phase f (0 new … 1 full), its lit side turned towards angle a. */
function litToward(cx: number, cy: number, r: number, f: number, a: number): P[] {
  const k = 1 - 2 * clamp01(f);
  const half: P[] = [];
  for (let i = 0; i <= 8; i += 1) { const t = -Math.PI / 2 + (Math.PI * i) / 8; half.push([r * Math.cos(t), r * Math.sin(t)]); }
  for (let i = 8; i >= 0; i -= 1) { const t = -Math.PI / 2 + (Math.PI * i) / 8; half.push([k * r * Math.cos(t), r * Math.sin(t)]); }
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  return half.map(([x, y]) => [cx + x * ca - y * sa, cy + x * sa + y * ca]);
}

/** A moon: its rim (dashed under 100 % chance) and its lit part (velocity), in the accent while it sounds. */
function moon(c: P, r: number, vel: number, chance: number, toward: number, now: boolean): Item[] {
  return [
    { pts: ring(c[0], c[1], r, 14), close: true, ...(now ? S.now : chance < 100 ? S.ruleDash : S.hollow) },
    { pts: litToward(c[0], c[1], r, vel / 127, toward), close: true, ...(now ? S.nowFill : S.dot) },
  ];
}

/** A stored step's pitch above the root, as drawn (its own octave and the global one; no keys). */
function drawnPitch(values: ParamValues, i: number, context: ModuleScreenOptions['context']): number {
  const { root } = tonalityInUse(values, context?.tonality);
  const key = stepEvent({ ...values, start: i + 1, length: 1, octLength: 0, direction: 'forward' }, 0, { tonality: context?.tonality }).key;
  return key - (60 + root);
}

/**
 * The Moon removed last: a double tap's second tap lands on the rings drawn where it was, and must not
 * bring it back on a ring's note.
 */
let removed: { i: number; at: number } | null = null;
const justRemoved = (i: number) => !!removed && removed.i === i && performance.now() - removed.at < DOUBLE_TAP_MS;

/** Its own root and scale, while not following. */
const ownTonality = (values: ParamValues): Tonality => ({ root: tonalityInUse(values).root, scale: isScaleId(values.scale) ? values.scale : null });

/** What the corner says: stopped, a rest, or the note sounding. */
function cornerWord(running: boolean, ev: StepEvent): string {
  if (!running) return 'Stopped';
  if (!ev.plays) return 'Rest';
  return noteName(ev.key);
}

/**
 * The view drawn last: the screen is asked for every frame of a running transport, and the 16 rings
 * only change with the set, the values, or the beat (the beats left count down).
 */
let viewed: { content: unknown; values: ParamValues; running: boolean; beat: number; view: ReturnType<typeof patternsView> } | null = null;
function viewOf(content: Parameters<typeof patternsView>[0], values: ParamValues, clock: Parameters<typeof patternsView>[2]): ReturnType<typeof patternsView> {
  const running = !!clock?.running;
  const beat = clock ? Math.floor(clock.beats) : 0;
  if (viewed && viewed.content === content && viewed.values === values && viewed.running === running && viewed.beat === beat) return viewed.view;
  const view = patternsView(content, values, clock);
  viewed = { content, values, running, beat, view };
  return view;
}

/**
 * The right rail's foot: the 16 patterns, as the drum sequencer's beats, and the switch to the other
 * view. A tap picks one, as on the surface's pads (it waits for the launch grid, or switches at once
 * when stopped); Ctrl or ⌘ stores. `away`: the Patterns view, where only the switch back shows.
 */
function patternsCorner(values: ParamValues, options: ModuleScreenOptions, away: boolean): ModuleScreenCorner | null {
  const context = options.context ?? {};
  if (!context.patterns) return null;
  const transport = context.transport ?? null;
  const content = context.patterns.content ?? null;
  const view = viewOf(content, values, transport);
  const set = options.onParamCommit;
  const write = options.onParamsCommit ?? (set && ((changes: Readonly<Record<string, number | string>>) => Object.entries(changes).forEach(([key, value]) => set(key, value))));
  const onView = context.patterns.onView;
  return {
    label: 'Pattern',
    value: String(view.playing),
    hint: `Picks the pattern that plays${write && context.patterns.store ? '. Ctrl or ⌘ + click keeps what plays now in that pattern' : ''}`,
    control: {
      kind: 'tiles', count: view.pads.length, playing: view.playing - 1,
      ...(view.queued ? { waiting: view.queued.pattern - 1 } : {}),
      filled: view.pads.map((pad) => pad.state !== 'empty'),
      ...(write ? {
        onPick: (i: number) => {
          if (context.patterns?.onPick?.(i + 1)) return;
          // No editor to hear it: Ctrl or ⌘ keeps what plays in that pattern, as on the surface's pads (never a launch).
          if (context.patterns?.store?.()) {
            context.patterns.onStore?.(storePattern(content, values, i + 1).patterns);
            return;
          }
          const changes = pickPattern(content, values, i + 1, transport, !!context.patterns?.shift);
          if (changes) write(changes as Record<string, number | string>);
        },
      } : {}),
      swap: { away, label: away ? 'Show the orbit' : 'Show the 16 patterns', ...(onView ? { onSwap: () => onView(away ? 'notes' : 'patterns') } : {}) },
    },
  };
}

/** The 16 patterns in place of the Orbit: rings and numbers, the name on hover. */
function patternsScreen(values: ParamValues, options: ModuleScreenOptions): ModulePanelScreen {
  const context = options.context ?? {};
  const clock = context.transport ?? null;
  const content = context.patterns?.content ?? null;
  const view = viewOf(content, values, clock);
  const back = patternsCorner(values, options, true);
  const write = options.onParamsCommit ?? (options.onParamCommit && ((changes: Readonly<Record<string, number | string>>) => {
    Object.entries(changes).forEach(([key, value]) => options.onParamCommit!(key, value));
  }));
  const onPick = write ? (n: number) => {
    if (context.patterns?.onPick?.(n)) return;
    const changes = pickPattern(content, values, n, clock, !!context.patterns?.shift);
    if (changes) write(changes as Record<string, number | string>);
  } : undefined;
  return {
    label: 'Patterns',
    state: options.bypassed ? 'bypassed' : clock?.running ? 'engaged' : 'neutral',
    stateLabel: String(view.playing),
    range: { min: 0, max: 1 },
    layers: [],
    // Between the rails (0.3 plot heights, at least 60 px), centred: a ring sizes to its cell, so four rows fit.
    children: createElement('div', { style: { containerType: 'size', boxSizing: 'border-box', width: '100%', height: '100%' } },
      createElement('div', { style: { display: 'grid', alignContent: 'center', boxSizing: 'border-box', height: '100%', margin: '0 auto', padding: 4, width: `min(max(50cqw, calc(100cqw - 2 * max(${SCREEN_RAIL_MIN_PX + 4}px, calc(${SCREEN_RAIL * 100}cqh + 4px)))), 100cqh)` } },
        createElement(PatternPads, { pads: view.pads, columns: 4, text: false, onPick }))),
    readouts: [
      { label: '', value: view.plays, tone: 'accent' as const },
      ...(view.waits ? [{ label: '', value: view.waits }] : []),
    ],
    // The rails stay as on the Orbit (the manifest's, Length the number); the pattern corner holds only the way back.
    scene: (frame: ModuleScreenSceneFrame) => screenNumeral(String(Math.round(Number(values.length) || 16)), frame.half, frame.unit, !!clock?.running),
    ...(back ? { corners: { bottomRight: back } } : {}),
  };
}

export function orbitScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  if (options.context?.patterns?.view === 'patterns') return patternsScreen(values, options);
  const context = options.context ?? {};
  const transport = context.transport;
  const running = !!transport?.running;
  const rate = Number(values.rate);
  const { s, u } = stepNow(transport, rate);
  const ev = stepEvent(values, s, { tonality: context.tonality, room: context.room ?? 0, slot: context.slot ?? 0, running, lowestHeld: context.lowestHeld ?? null });
  const L = laneLength(values, 'pitch');
  const start = Math.round(Number(values.start) || 1) - 1;
  const direction = String(values.direction ?? 'forward');
  const own = LANES.slice(1).filter((lane) => laneLength(values, lane.id) !== L);
  const set = options.onParamCommit;
  const editable = !!set;
  const playing = running && ev.plays ? ev.position.pitch : -1;
  const gate = (Number(values.gate) || 100) / 100;

  // The days that play: the stored On row, or Euclid's rhythm while that plays in its place.
  const euclid = euclidOf(values).on ? euclidRow(values) : null;
  const isOn = (i: number) => (euclid ? euclid[i] : stepValue(values, 'on', i) > 0);

  const cx = 0;
  const cy = 0.5;
  const R0 = 0.225 * K;
  const angle = (j: number) => Math.PI / 2 - (2 * Math.PI * j) / L;
  const at = (a: number, r: number): P => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  // Further out the higher: an octave below the root at the inner staff line, three above at the outer.
  const radius = (rel: number) => K * (0.265 + 0.215 * clamp01((rel + 12) / 48));
  const moonR = Math.max(0.012, Math.min(0.03, ((Math.PI * 0.27 * K) / L) * 0.8));

  const sc: Item[] = [];
  // Each drawn step's pitch above the root, kept for its handle (the screen is rebuilt every frame while it runs).
  const pitchOf = new Map<number, number>();
  {
    sc.push({ pts: ring(cx, cy, 0.47 * K, 40), close: true, ink: 'none', fill: 'fg', fillOp: 0.07 });
    [0.29, 0.335, 0.38, 0.425, 0.47].forEach((r) => sc.push({ pts: ring(cx, cy, r * K, 40), close: true, ...S.ruleDash }));
    sc.push({ pts: ring(cx, cy, R0, 40), close: true, ink: 'fg', w: 1.4, op: 0.85, fill: 'fg', fillOp: 0.07 });
    for (let j = 0; j < L; j += 1) {
      const beat = j % 4 === 0;
      if (L > 16 && !beat) continue;
      const d = (beat ? 0.028 : 0.014) * K;
      sc.push({ pts: [at(angle(j), R0 - d), at(angle(j), R0 + d)], ...(j === 0 ? S.now : S.ink) });
    }
    // The Sun: the root.
    sc.push({ pts: ring(cx, cy, 0.04 * K, 12), close: true, ...S.hollow }, { c: [cx, cy], r: 2, ...S.dot });
    for (let j = 0; j < L; j += 1) {
      const i = mod(start + j, STEP_COUNT);
      if (!isOn(i)) continue;
      const a = angle(j);
      const rel = pitchOf.get(i) ?? drawnPitch(values, i, context);
      pitchOf.set(i, rel);
      const r = radius(rel);
      const c = at(a, r);
      const length = stepValue(values, 'len', i) * gate;
      if (length > 1) {
        const span = Math.min(4, length) - 0.6;
        sc.push({ pts: Array.from({ length: 7 }, (_, k) => at(a - (2 * Math.PI * (0.35 + (span * k) / 6)) / L, r)), ...S.rule });
      }
      sc.push(...moon(c, moonR, stepValue(values, 'vel', i), stepValue(values, 'chance', i), a + Math.PI, j === playing));
    }
    // The World: smooth between steps forward and backward, on its step otherwise.
    const glide = running && direction === 'forward' ? u : running && direction === 'backward' ? -u : 0;
    const world = at(angle(ev.position.pitch + glide), R0);
    if (playing >= 0) sc.push({ pts: [[cx, cy], at(angle(playing), radius(ev.key - 60 - tonalityInUse(values, context.tonality).root))], ...S.trail });
    sc.push({ c: world, r: 3.2, ...(running ? S.nowFill : S.dot) });
    own.forEach((lane, n) => {
      const Ln = laneLength(values, lane.id);
      const rr = (0.075 + n * 0.034) * K;
      const a = Math.PI / 2 - (2 * Math.PI * ev.position[lane.id]) / Ln;
      sc.push({ pts: ring(cx, cy, rr, 24), close: true, ...S.rule }, { pts: [[cx, cy + rr - 0.01], [cx, cy + rr + 0.01]], ...S.rule });
      sc.push({ c: at(a, rr), r: 2, ...(running ? S.nowFill : S.dot) });
    });
  }

  // The orbit is the pattern's editor (the stored row, so not while Euclid plays in its place). A tap on
  // an empty day adds a Moon on the ring tapped (an octave each, the root's note); a Moon's own drag
  // moves its note in or out, or (around) to another day, the two swapping onto a Moon; a tap removes it.
  const writeAll = editable ? (options.onParamsCommit ?? ((changes: Readonly<Record<string, number | string>>) => Object.entries(changes).forEach(([key, value]) => set!(key, value)))) : undefined;
  const live = editable ? options.onParamChange : undefined;
  const octaveShift = Math.round(Number(values.octaveShift) || 0);
  // A pitch above the root, semitones (−12 … 36 on the orbit), as the step's note and octave.
  const stored = (rel: number): { note: number; oct: number } => {
    const oct = Math.max(-3, Math.min(3, Math.floor(rel / 12) - octaveShift));
    return { note: Math.max(0, Math.min(24, rel - 12 * (oct + octaveShift))), oct };
  };
  const relAt = (t: number) => Math.round(clamp01(t) * 48) - 12;
  // The rings a step can reach: its note (0 … 24) and its octave (±3), after the global Octave.
  const RINGS = [-12, 0, 12, 24, 36].filter((rel) => rel >= 12 * (octaveShift - 3) && rel <= 24 + 12 * (octaveShift + 3));
  const taps = writeAll && !euclid ? (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => Array.from({ length: L }, (_, j) => j).flatMap((j) => {
    const i = mod(start + j, STEP_COUNT);
    if (stepValue(values, 'on', i) > 0) return [];
    return RINGS.map((rel): ModuleScreenTap => {
      const { note, oct } = stored(rel);
      return {
        c: at(angle(j), radius(rel)),
        r: Math.max(6, Math.min(9, 0.022 * K * frame.unit)),
        label: `Add a note on step ${i + 1}, ${rel < 0 ? 'an octave below' : rel === 0 ? 'on' : `${rel / 12} octave${rel > 12 ? 's' : ''} above`} the root`,
        onTap: () => { if (!justRemoved(i)) writeAll({ [patternKey('on', i)]: 1, [patternKey('note', i)]: note, [patternKey('oct', i)]: oct }); },
      };
    });
  }) : [];
  // Each Moon's fields, moved to another day: the two days swap all they hold.
  const swap = (i: number, k: number) => Object.fromEntries(STEP_FIELDS.flatMap((field) => [
    [patternKey(field, k), stepValue(values, field, i)],
    [patternKey(field, i), stepValue(values, field, k)],
  ]));
  const sliders: ModuleScreenSlider[] = writeAll && !euclid ? Array.from({ length: L }, (_, j) => j).flatMap((j) => {
    const i = mod(start + j, STEP_COUNT);
    if (stepValue(values, 'on', i) <= 0) return [];
    const a = angle(j);
    const rel = pitchOf.get(i) ?? drawnPitch(values, i, context);
    const c = at(a, radius(rel));
    const pad = moonR * 1.8;
    const write = (t: number) => { const { note, oct } = stored(relAt(t)); return { [patternKey('note', i)]: note, [patternKey('oct', i)]: oct }; };
    return [{
      id: `moon-${i}`,
      label: `Step ${i + 1}`,
      value: noteName(60 + tonalityInUse(values, context.tonality).root + rel),
      hint: `Step ${i + 1}'s note (a tap rests it): out is higher, around is another step, onto a Moon the two swap`,
      from: at(a, radius(-12)),
      to: at(a, radius(36)),
      at: clamp01((rel + 12) / 48),
      steps: 48,
      area: [c[0] - pad, c[1] - pad, c[0] + pad, c[1] + pad],
      onTap: () => { removed = { i, at: performance.now() }; writeAll({ [patternKey('on', i)]: 0 }); },
      ...(live ? { onChange: (t: number) => Object.entries(write(t)).forEach(([key, value]) => live(key, value)) } : {}),
      onCommit: (t: number) => writeAll(write(t)),
      around: { center: [cx, cy] as const, count: L, index: j, onCommit: (jj: number) => { if (jj !== j) writeAll(swap(i, mod(start + jj, STEP_COUNT))); } },
    }];
  }) : [];

  const patterns = patternsCorner(values, options, false);

  const rateWord = clockWords(values.clock, context.clockSources ?? [])?.label ?? noteValueAt(rate).id;
  const directionWord = DIRECTION_WORDS[direction] ?? DIRECTION_WORDS[DIRECTIONS[0]];
  return {
    // Once the slot keeps patterns, the one that plays, by its number (its name is on the surface).
    label: context.patterns?.content ? `Orbit · ${playingPattern(values)}` : 'Orbit',
    state: options.bypassed ? 'bypassed' : running ? 'engaged' : 'neutral',
    stateLabel: cornerWord(running, ev),
    range: { min: 0, max: 1 },
    layers: [],
    // The rails: Length the number (the manifest's places; Direction under it, Rate at the right).
    scene: (frame: ModuleScreenSceneFrame) => [...sc, ...screenNumeral(String(Math.round(Number(values.length) || 16)), frame.half, frame.unit, running)],
    taps,
    sliders,
    ...(patterns ? { corners: { bottomRight: patterns } } : {}),
    readouts: [
      { label: '', value: `${rateWord} · ${directionWord}`, ...(running ? { tone: 'accent' as const } : {}) },
      { label: '', value: tonalityName(values.followTonality !== 'off' ? context.tonality : ownTonality(values)).replace(', no scale', '') },
    ],
  };
}
