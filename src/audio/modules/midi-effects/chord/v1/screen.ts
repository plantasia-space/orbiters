/**
 * Chord's screen, Keys: two octaves of the screens' keyboard (screenKit), following the chord, under a
 * row of the set's twelve chords and as wide as it.
 * The keys show one chord: the last note's while it plays, else the chord being edited on its own key
 * at full level (so a Level of 0 % still shows the shape). The key played gets a tick under it; the notes that come out are accent dots, larger when louder (Tilt reads as dot
 * size); an open accent ring is a note the strum hasn't reached yet; a dashed ring one that won't sound
 * (past Notes, off the keyboard, too quiet); an arrow at an edge, chord notes beyond the drawn keys.
 * The row: one cell per note of the octave from the root (a line under the root's), a bar at each
 * cell's foot for its chord's size; the cell playing filled, the one edited outlined, ringed in the
 * accent while Capture is armed. The screen is played: a cell plays its chord and picks it to edit, a
 * key plays through the chord; Shift-tap or hold a key adds or takes away that note, one undo step
 * each. The meter is Level, the right rail Strum and Tilt (the manifest's places).
 */
import type { ModulePanelScreen, ModuleScreenArtPlot, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, NoteTap, PanelContext, ParamValues } from '../../../schema';
import { MAX_NOTE_LANES } from '../../../../../rack/constants';
import { AUDITION_VELOCITY, figureBox, screenKeys, screenMeter, screenNumeral } from '../../../screenKit';
import { noteName, pitchClassName } from '../../../../notes/noteNames';
import { chordCells, chordOf, editedOf, inKey, keyOf, notesOf, shapeOf, strumMs, toggleCell, type ChordNote } from './chord';
import { MAX_NOTES, OFFSET_MAX, OFFSET_MIN } from './shapes';
import { tonalityName } from '../../scale/v1/notes';

type Item = ModuleScreenSceneItem;

// Every distinct style is one path: keep the list short.
const S = {
  white: { ink: 'muted', w: 1, op: 0.55 },
  on: { ink: 'none', fill: 'accent' },
  wait: { ink: 'accent', w: 1.2 },
  ghost: { ink: 'muted', w: 1, op: 0.7, dash: '1.5 2' },
  edit: { ink: 'fg', w: 1.4, op: 0.9 },
  tick: { ink: 'accent', w: 1.6 },
  dim: { ink: 'fg', w: 1, op: 0.85 },
  input: { ink: 'fg', w: 1.4, op: 0.95 },
  arrow: { ink: 'none', fill: 'fg', fillOp: 0.7 },
} as const satisfies Record<string, Partial<Item>>;

/** A note is followed this long after it began, s: then the keys go back to the chord being edited. */
const FOLLOWED = 3;

const mod12 = (n: number) => ((n % 12) + 12) % 12;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const pct = (v: number) => `${Math.round(v)} %`;
const num = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};

/** The newest note reaching the module. */
const lastIn = (notes: readonly NoteTap[] | undefined): NoteTap | null => (notes?.length ? notes[notes.length - 1] : null);

/** The lanes the chord takes: Voices (after the modules before it) × Notes, and Voices before lane fitting. */
export function lanesOf(values: ParamValues, lanes: PanelContext['lanes']) {
  const N = notesOf(values);
  if (!lanes) return null;
  const used = lanes.voices * lanes.upstream * N;
  return { used, text: `${used} of ${MAX_NOTE_LANES} lanes${lanes.was ? ` · Voices ${lanes.was} → ${lanes.voices}` : ''}` };
}

/** The keys' top, and the most they may take under the cells. */
const KEYS_TOP = 0.64;
const KEYS_MAX_H = 0.6;
/** Between the rails and the cells and keys: the arrows for notes beyond the keys, plot heights. */
const ARROW_ROOM = 0.08;
/**
 * In Set, the octave arrows' row under the keys (as the MIDI monitor's): this far under them, plot heights,
 * and at least OCTAVE_GAP_PX (an arrow's touch and the lowest key's never overlap), over the readouts.
 */
const ROW_OCTAVE = 0.12;
const OCTAVE_GAP_PX = 17;
const OCTAVE_ROW_MIN = 0.12;
/** An octave arrow's place in from the keys' ends, plot heights. */
const OCTAVE_INSET = 0.03;

export function keysScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  const off = !!options.bypassed;
  const set = options.onParamCommit;
  const setMany = options.onParamsCommit;
  const editable = !!set && !inKey(values);
  const { root } = keyOf(context.tonality);
  const n = lastIn(context.notesIn);
  const live = !off && !!n && n.t < FOLLOWED;
  const capturing = values.capture === 'on' && !inKey(values);
  const edited = editedOf(values);
  // The chord on show: the last note's while it plays, else the edited chord on its key around C3.
  const keyOn = (cell: number) => 60 + mod12(root + cell) - (mod12(root + cell) > 7 ? 12 : 0);
  const idleKey = keyOn(edited);
  const k = live && n ? n.k : idleKey;
  const v = live && n ? n.v : 100;
  const age = live && n ? n.t : Infinity;
  const j = mod12(k - root);
  const editing = live && !capturing ? j : edited;
  const sampleRate = context.sampleRate ?? 48000;
  // Idle, the chord as it would play at full level, so the shape reads.
  const chord = chordOf(live ? values : { ...values, level: 100 }, context.tonality, k, v, sampleRate);
  const sounding = chord.filter((e) => e.sounds);
  const lanes = lanesOf(values, context.lanes);
  // Two octaves from the C under the chord's lowest note: they follow the chord, arrows show the rest.
  // In Set, while nothing plays, the octave arrows step them from there (Octave: the step, as the MIDI
  // monitor's), as far as a chord note may sit from the key (OFFSET_MIN … OFFSET_MAX).
  const oct = 2;
  const cOf = (key: number) => key - mod12(key);
  const top = cOf(127 - 12 * oct);
  const followOf = (list: readonly ChordNote[]) => clamp(cOf(Math.min(k, ...list.flatMap((e) => (e.k === null || e.why === 'empty' ? [] : [e.k])))), 0, top);
  const follow = followOf(chord);
  const arrows = editable && !live;
  const minLo = Math.min(follow, Math.max(0, cOf(k + OFFSET_MIN)));
  // The lowest C whose two octaves reach k + OFFSET_MAX.
  const maxLo = Math.max(follow, Math.min(top, cOf(k + OFFSET_MAX - 12 * oct + 11)));
  const lo = clamp(follow + 12 * (arrows ? clamp(Math.round(num(values.octave, 0)), -4, 4) : 0), minLo, maxLo);
  const shift = (lo - follow) / 12;
  const canDown = lo - 12 >= minLo;
  const canUp = lo + 12 <= maxLo;
  const hi = lo + 12 * oct;
  const N = notesOf(values);

  // Scene, taps and words read one layout per frame size, built once.
  let kept: { key: string; value: ReturnType<typeof layout> } | null = null;
  const geometry = (frame: { half: number; unit?: number }) => {
    const key = `${frame.half}|${frame.unit}`;
    if (kept?.key !== key) kept = { key, value: layout(frame) };
    return kept.value;
  };
  function layout(frame: { half: number; unit?: number }) {
    // The cells and the keys centred on the box, between the rails, the keys as wide as the cells (the C
    // two octaves up included), both short of the rails so the arrows beyond the keys have room.
    const box = figureBox(frame.half, frame.unit);
    const xa = box.left + ARROW_ROOM;
    const xb = box.right - ARROW_ROOM;
    const gap = Math.max(ROW_OCTAVE, OCTAVE_GAP_PX / (frame.unit && frame.unit > 20 ? frame.unit : 115));
    const keys = screenKeys(lo, oct, xa, xb, KEYS_TOP, arrows ? Math.min(KEYS_MAX_H, KEYS_TOP - OCTAVE_ROW_MIN - gap) : KEYS_MAX_H, undefined, true);
    const arrowY = keys.bot - gap;
    return { box, xa, xb, ka: xa, kz: xb, keys, cw: (xb - xa) / 12, arrowY, down: [xa + OCTAVE_INSET, arrowY] as const, up: [xb - OCTAVE_INSET, arrowY] as const };
  }

  const scene = (frame: ModuleScreenSceneFrame): Item[] => {
    const { xa, ka, kz, keys, cw, down, up } = geometry(frame);
    const sc: Item[] = [...keys.items];
    // Set: the octave arrows at both ends of the keys, under them; dim at the end of the reach.
    if (arrows) {
      const octaveArrow = ([x, y]: readonly [number, number], dir: number, can: boolean): Item => ({ pts: [[x + dir * 0.026, y], [x, y + 0.024], [x, y - 0.024]], close: true, ...S.arrow, ...(can ? {} : { fillOp: 0.2 }) });
      sc.push(octaveArrow(down, -1, canDown), octaveArrow(up, 1, canUp));
    }
    // The set row: twelve cells from the root.
    for (let jj = 0; jj < 12; jj += 1) {
      const a = xa + jj * cw + 0.012;
      const b = xa + (jj + 1) * cw - 0.012;
      const playing = live && jj === j;
      const look = playing ? S.on : capturing && jj === edited ? S.wait : !live && jj === editing ? S.edit : S.white;
      sc.push({ rect: [a, 0.72, b, 0.9], ...look });
      const size = Math.min(N, inKey(values) ? shapeOf(values).degrees.length : chordCells(values, jj).length);
      if (!playing) sc.push({ pts: [[a + 0.012, 0.74], [a + 0.012 + ((b - a - 0.024) * size) / MAX_NOTES, 0.74]], ...S.dim });
    }
    sc.push({ pts: [[xa + cw * 0.2, 0.935], [xa + cw * 0.8, 0.935]], ...S.tick });
    // The chord on the keys.
    const r = 3.2;
    for (const e of chord) {
      const at = e.k === null ? undefined : keys.at.get(e.k);
      if (!at) continue;
      if (!e.sounds) {
        if (e.why !== 'empty') sc.push({ c: at, r: r * 0.8, ...S.ghost });
        continue;
      }
      sc.push({ c: at, r: r * (0.75 + (0.35 * e.v) / 127), ...(age >= e.delay ? S.on : S.wait) });
    }
    // Beyond the drawn keys: an arrow at that edge, filled when one of them sounds.
    const out = chord.filter((e) => e.k !== null && e.why !== 'empty');
    const arrow = (list: ChordNote[], x: number, dir: number) => {
      if (!list.length) return;
      const y = (keys.bot + keys.top) / 2;
      sc.push({ pts: [[x + dir * 0.045, y], [x, y + 0.07], [x, y - 0.07]], close: true, ...(list.some((e) => e.sounds) ? S.on : S.ghost) });
    };
    arrow(out.filter((e) => e.k! < lo), ka - 0.02, -1);
    arrow(out.filter((e) => e.k! > hi), kz + 0.02, 1);
    // The key played: a tick under it.
    const played = keys.at.get(k);
    if (played) sc.push({ pts: [[played[0] - keys.ww * 0.3, keys.bot - 0.04], [played[0] + keys.ww * 0.3, keys.bot - 0.04]], ...S.input });
    sc.push(...screenNumeral(String(sounding.length), frame.half, frame.unit, live && sounding.length > 1 && !off));
    // The meter: Level, the added notes' loudness.
    sc.push(...screenMeter(frame.half, frame.unit, clamp(num(values.level, 0) / 100, 0, 1), { lit: num(values.level, 0) > 0 && !off, tick: S.white, needle: S.dim }));
    return sc;
  };

  // Taps: the screen is played. A cell plays its chord (its note through the module) and picks it to
  // edit; a key plays through the chord. Shift-tap or hold a key adds or takes away that note in the
  // chord being edited, one undo step each. In Set, the octave arrows step the keys.
  const audition = off ? undefined : options.onAudition;
  const taps = audition || editable ? (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => {
    const { xa, keys, cw, down, up } = geometry(frame);
    const list: ModuleScreenTap[] = [
      ...(editable && arrows && canDown ? [{ c: down, r: 9, label: 'Keys an octave down', onTap: () => set!('octave', shift - 1) }] : []),
      ...(editable && arrows && canUp ? [{ c: up, r: 9, label: 'Keys an octave up', onTap: () => set!('octave', shift + 1) }] : []),
    ];
    // A Shift-tap or hold edits the chord picked in the cells, on its own key, even while a played note
    // (one of these keys' own) has the keys following it.
    const home = keyOn(edited);
    for (const [key, at] of keys.at) {
      const offset = key - home;
      const has = chordCells(values, edited).includes(offset);
      const edits = editable && offset >= OFFSET_MIN && offset <= OFFSET_MAX;
      list.push({
        c: at, r: 7, plays: true,
        label: `Play ${noteName(key)}${edits ? `. Shift-tap or hold to ${has ? 'take it from' : 'add it to'} the chord on ${pitchClassName(root + edited)}` : ''}`,
        onTap: () => audition?.(key, AUDITION_VELOCITY),
        ...(edits ? {
          onAlt: () => {
            const toggled = toggleCell(values, edited, offset);
            if (!toggled) return;
            // A note under (or the lowest taken from) the chord moves where the keys follow from: the step
            // moves with it, in the same commit, so the keys stay where they are.
            const next = arrows ? clamp((lo - followOf(chordOf({ ...values, ...toggled, level: 100 }, context.tonality, home, 100, sampleRate))) / 12, -4, 4) : shift;
            const cells = next === shift ? toggled : { ...toggled, octave: next };
            if (setMany) setMany(cells);
            else Object.entries(cells).forEach(([cell, value]) => set!(cell, value));
          },
        } : {}),
      });
    }
    for (let jj = 0; jj < 12; jj += 1) {
      list.push({
        c: [xa + (jj + 0.5) * cw, 0.81], r: 8, plays: true, label: `Play the chord on ${pitchClassName(root + jj)} and edit it`,
        onTap: () => {
          // Another chord brings the keys back to following it.
          if (editable) { if (setMany) setMany({ editChord: jj, octave: 0 }); else set!('editChord', jj); }
          audition?.(keyOn(jj), AUDITION_VELOCITY);
        },
      });
    }
    return list;
  } : [];

  const level = num(values.level, 0);
  const ms = strumMs(values);
  const stateLabel = off ? 'Bypassed'
    : capturing ? `Capture · hold a chord for ${pitchClassName(root + edited)}`
      : level <= 0 ? 'Level 0 % · played note only'
        : live ? (ms ? `Strum ${Math.round(ms)} ms ${values.strumOrder === 'down' ? 'down' : 'up'}` : `Playing ${pitchClassName(k)}`)
          : inKey(values) ? `${shapeOf(values).name} in ${tonalityName(context.tonality)}`
            : `Editing ${pitchClassName(root + edited)} · tap keys`;
  const notesText = [...sounding].sort((a, b) => a.k! - b.k!).map((e) => noteName(e.k!)).join(' ') || '–';
  return {
    label: 'Keys',
    state: off ? 'bypassed' : level > 0 ? 'engaged' : 'neutral',
    stateLabel,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    taps,
    // Set: the keys' range between the octave arrows, as the MIDI monitor writes it.
    ...(arrows ? {
      art: (plot: ModuleScreenArtPlot) => {
        const half = plot.width > 0 && plot.height > 0 ? plot.width / (2 * plot.height) : 1.05;
        const { arrowY } = geometry({ half, unit: plot.height || undefined });
        return { tags: [{ x: 0.5, y: Math.min(0.99, 1 - arrowY) + 0.005, t: `${noteName(lo)} – ${noteName(hi - 1)}${shift ? ` · ${shift > 0 ? '+' : '−'}${Math.abs(shift)} oct` : ''}`, anchor: 'middle' as const }] };
      },
    } : {}),
    readouts: [
      { label: '', value: notesText, ...(live && level > 0 ? { tone: 'accent' as const } : {}) },
      { label: '', value: lanes ? lanes.text : `${N} notes · Level ${pct(level)}` },
    ],
  };
}
