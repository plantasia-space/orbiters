/**
 * The Latent Generator's screen, the Loop: the loop playing (its Length: up to 4 bars), between the
 * rails (the number and meter at the left, Z's ladder at the right), never under them. Drums are 9 lanes
 * × 32 steps, each hit a dot as big as it is loud; a melody is its notes over the 2 bars, higher up the
 * higher they are. The playhead is a lit column and what it strikes turns to the accent. Where the point
 * is in the space is the faint crosshair over the loop (the manifest's), dragged to move X and Y; the
 * loop changes as it moves. The rails: Temperature the number, Density (drums) or Accent (melody) the
 * meter, Z the right ladder; the free corner holds the Spots' tiles, as a sequencer's holds its patterns
 * (the readouts, X, Y and Variation, show where a host draws no corners). While the model isn't ready (SPEC §8), the loop's place
 * says why. A voices model draws every voice at once (Clock SPEC §10): a band each, top to bottom in
 * the model's order (the drums twice as tall), each ending in the dimension it plays in as strokes
 * (I one, II two, III three); a voice that's Off is faint.
 */
import { createElement } from 'react';
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { figureBox, screenMeter, screenNumeral } from '../../../screenKit';
import { spotAt } from './place';
import { DRUM_LANES, STATE_WORDS, STEPS, kindOf, latentOf, modelOf, modelTitle, playingStep, signedPct, stepsOf, unitOf } from './loop';
import { DIMENSION_IDS } from '../../../../../rack/constants';

type Item = ModuleScreenSceneItem;

// Every distinct style is one path: keep the list short.
const S = {
  bar: { ink: 'muted', w: 1, op: 0.55 },
  beat: { ink: 'muted', w: 1, op: 0.25, dash: '2 3' },
  dot: { ink: 'none', fill: 'fg', fillOp: 0.85 },
  nowFill: { ink: 'none', fill: 'accent' },
  now: { ink: 'accent' },
  note: { ink: 'fg', op: 0.85 },
  head: { ink: 'none', fill: 'accent', fillOp: 0.18 },
  dotOff: { ink: 'none', fill: 'fg', fillOp: 0.25 },
  noteOff: { ink: 'fg', op: 0.25 },
  mark: { ink: 'fg', w: 1.5, op: 0.8 },
} as const satisfies Record<string, Partial<Item>>;

/** The loop's height: a little under the label row and over the readouts. */
const TOP = 0.95;
const BOTTOM = 0.05;

export function loopScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const off = !!options.bypassed;
  const model = modelOf(values);
  const { state, loop } = latentOf(values, context.latent);
  const running = !!context.transport?.running && !off;
  const window = context.latent?.steps ?? STEPS;
  const steps = stepsOf(values, window);
  const voices = state === 'ready' ? context.latent?.voices : undefined;
  // A voices model's playhead walks its shared grid under a clock, as every voice it sends does.
  const step = state === 'ready' ? playingStep(running ? context.transport : undefined, values, loop, window, context.latent?.grid) : -1;
  const temperature = Math.round(Number(values.temperature ?? 50));
  const drums = loop ? loop.kind === 'drums' : kindOf(values) === 'drums';
  const shape = drums ? (unitOf(values.density) + 1) / 2 : Math.max(0, Math.min(1, Number(values.accent ?? 100) / 100));

  const scene = (frame: ModuleScreenSceneFrame): Item[] => {
    // Between the rails' inner edges: the number, the meter and Z's ladder stay clear of the notes.
    const { left, right } = figureBox(frame.half, frame.unit);
    const x0 = left;
    const px = Math.max(1, frame.unit);
    // A voices model keeps a last column for where each voice plays (its strokes): every step narrows.
    const mark = 3 / px;
    const room = voices?.length ? 4 * mark + 2 / px : 0;
    const sw = (right - left - room) / steps;
    const xOf = (s: number) => x0 + s * sw;
    const sc: Item[] = [];
    // The steps: a line per bar, a faint one per beat.
    for (let s = 0; s <= steps; s += 4) sc.push({ pts: [[xOf(s), BOTTOM], [xOf(s), TOP]], ...(s % 16 === 0 ? S.bar : S.beat) });
    if (step >= 0) sc.push({ pts: [[xOf(step), BOTTOM], [xOf(step + 1), BOTTOM], [xOf(step + 1), TOP], [xOf(step), TOP]], close: true, ...S.head });
    /** A loop between `bottom` and `top`, `wide` a step's width: drums as dots by lane, notes as lines by key. */
    const draw = (part: typeof loop, bottom: number, top: number, faint: boolean) => {
      const xAt = xOf;
      const wide = sw;
      if (part?.kind === 'drums') {
        const lh = (top - bottom) / DRUM_LANES.length;
        // A dot never wider than its cell, as big as the hit is loud.
        const most = (Math.min(wide, lh) * px) * 0.42;
        for (const [s, lane, vel] of part.hits) {
          sc.push({ c: [xAt(s + 0.5), top - (lane + 0.5) * lh], r: Math.max(0.8, most * (0.35 + (0.65 * vel) / 127)), ...(faint ? S.dotOff : s === step ? S.nowFill : S.dot) });
        }
      } else if (part?.kind === 'melody' && part.notes.length) {
        const keys = part.notes.map((n) => n[2]);
        const lo = Math.min(...keys) - 2;
        const hi = Math.max(...keys) + 2;
        const ph = (top - bottom) / (hi - lo + 1);
        const w = Math.max(1.4, Math.min(6, ph * px * 0.8));
        const gap = 0.6 / px;
        for (const [s, len, key] of part.notes) {
          const y = top - (hi - key + 0.5) * ph;
          const lit = step >= s && step < s + len;
          sc.push({ pts: [[xAt(s) + gap, y], [xAt(s + len) - gap, y]], w, ...(faint ? S.noteOff : lit ? S.now : S.note) });
        }
      }
    };
    if (voices?.length) {
      // A band each, the drums twice as tall; the last column holds where each plays, as strokes.
      const weight = (kind: string) => (kind === 'drums' ? 2 : 1);
      const total = voices.reduce((n, v) => n + weight(v.kind), 0);
      let top = TOP;
      voices.forEach((voice, i) => {
        const h = ((TOP - BOTTOM) * weight(voice.kind)) / total;
        const bottom = top - h;
        if (i) sc.push({ pts: [[x0, top], [xOf(steps), top]], ...S.beat });
        draw(latentOf(values, { state: 'ready', loop: voice.loop, steps: window }).loop, bottom + h * 0.1, top - h * 0.1, !voice.to);
        const strokes = voice.to ? (DIMENSION_IDS as readonly string[]).indexOf(voice.to) + 1 : 0;
        for (let k = 0; k < strokes; k++) {
          const x = right - (k + 0.5) * mark;
          sc.push({ pts: [[x, bottom + h * 0.3], [x, top - h * 0.3]], ...S.mark });
        }
        top = bottom;
      });
    } else draw(loop, BOTTOM, TOP, false);
    // The number: Temperature; the meter: Density or Accent.
    sc.push(...screenNumeral(String(temperature), frame.half, frame.unit, running && state === 'ready'));
    sc.push(...screenMeter(frame.half, frame.unit, shape, { lit: !off && state === 'ready' }));
    return sc;
  };

  const words = STATE_WORDS[state];
  const spots = context.spots;
  const here = { x: Math.round(Number(values.x) || 0), y: Math.round(Number(values.y) || 0), z: Math.round(Number(values.z) || 0) };
  const current = spots ? spotAt(spots.at, here) : -1;
  // As on the surface's strip: usable while Idle, not while the model isn't ready.
  const writeAll = state === 'ready' ? options.onParamsCommit : undefined;
  const spotsCorner = spots ? {
    label: 'Spot',
    value: current >= 0 ? String(current + 1) : '–',
    hint: 'Goes back to a stored place. Store, then a Spot (or Ctrl + click) keeps where the point is',
    control: {
      kind: 'tiles' as const, count: spots.at.length, playing: current, filled: spots.at.map(Boolean),
      ...(writeAll ? {
        onPick: (i: number) => {
          const go = spots.onPick(i, here);
          if (go) writeAll({ x: go.x, y: go.y, z: go.z });
        },
      } : {}),
    },
  } : null;
  const x = unitOf(values.x);
  const y = unitOf(values.y);
  return {
    label: modelTitle(model, kindOf(values)),
    state: off ? 'bypassed' : running && state === 'ready' ? 'engaged' : 'neutral',
    stateLabel: off ? 'Idle · the piano roll plays' : state === 'ready' ? (running ? 'Playing' : 'Stopped') : state === 'loading' ? 'Loading' : 'Silent',
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    // Why nothing plays, where the loop would be.
    ...(words ? {
      children: createElement('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: '0 25%', boxSizing: 'border-box', textAlign: 'center', fontSize: 12, lineHeight: 1.35, opacity: 0.75 },
      }, words),
    } : {}),
    // The free corner holds the Spots, as a sequencer's holds its patterns: a tap on a stored one goes
    // back there; with Store waiting (or Ctrl), a tap keeps where the point is.
    ...(spotsCorner ? { corners: { bottomRight: spotsCorner } } : {}),
    readouts: [
      { label: '', value: `X ${signedPct(x)} · Y ${signedPct(y)}`, ...(running ? { tone: 'accent' as const } : {}) },
      { label: '', value: `Variation ${Math.round(Number(values.variation) || 1)}` },
    ],
  };
}
