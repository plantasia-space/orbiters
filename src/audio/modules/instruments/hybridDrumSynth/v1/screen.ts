/**
 * The Hybrid Drum Synth's screen, in the drawer (beside the kit's sections) and in a monitor (play):
 * the kit as a honeycomb between the rails, sixteen hexagons in 4 × 4, each holding a line drawing of
 * its pad's real instrument (a bass drum, a snare and its sticks, a tom on its mount …), drawn from the
 * pad's type and values. The corners (the manifest's `screen`): the kit's Tune the number, Decay the
 * meter, Tone and High-pass the right rail's ladders, which can be played for a moment (Shift as they're
 * let go, or tap then drag, glides them back).
 *
 * - Idle: the drawing at 85 %, the hexagon faint. Selected: the accent outline. Sounding: the
 *   hexagon fills in the accent with the pad's own envelope, three steps, and its edge ripples with
 *   the pad's sound: the oscillator a few smooth lobes, the body its modes, the noise grain, each
 *   layer fading at its own length (the noise first, the body ringing on). Muted: dashed and faint,
 *   never lit.
 * - Tap a pad: it is selected (the pad editor shows it) and auditioned. Shift-tap, or hold it still:
 *   it mutes, or sounds again.
 * - Press a pad and slide it onto another: the two exchange their sounds, keys stay (`swapPads`).
 *   While held it lifts, a size up, and follows the pointer; its place goes dashed; the pad under it
 *   gets a dashed accent outline; both flash once on the drop.
 *
 * A picture, not the DSP: the envelope and the ripple read here are the pad's shape, for the light.
 */
import type { ModulePanelScreen, ModuleScreenDrag, ModuleScreenSceneFrame, ModuleScreenSceneItem, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { KIT_PAD_PAGE, findParam, isNumberParam, type ModuleScreenOptions, type PanelContext, type ParamValues } from '../../../schema';
import { AUDITION_VELOCITY, figureBox, screenMeter, screenNumeral, tuneText } from '../../../screenKit';
import { positionOf } from '../../../screenControls';
import { MODULE_MANIFEST } from './manifest';
import { noteName } from '../../../../notes/noteNames';
import { PAD_COUNT, PAD_KNOBS, PADS, muteKey, nn, num, padKey, padLengths, padMuted, padNow, padType, swapPads, type DrumType, type PadNow } from './voice';

type P = readonly [number, number];
type Item = ModuleScreenSceneItem;

/** The pad's name as the keymap gives it: GM's (the kit's own word for it) while it keeps its default type, else its type's. */
export function padName(values: ParamValues, pad: number): string {
  const t = padType(values, pad);
  return t.id === PADS[pad - 1].type ? PADS[pad - 1].name : t.name;
}
export function padShort(values: ParamValues, pad: number): string {
  const t = padType(values, pad);
  return t.id === PADS[pad - 1].type ? PADS[pad - 1].short : t.short;
}

/** A length, ms then seconds. */
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`);

/** A level falling to −60 dB over L ms, at `age` ms. */
const envAt = (age: number, L: number) => (age < 0 || L <= 0 ? 0 : Math.exp(-6.9 * age / Math.max(1, L)));
/** The clap's air: four bursts 9 ms apart (τ 3 ms), then the tail over L. */
function airAt(age: number, L: number) {
  if (age < 0) return 0;
  let b = 0;
  for (let i = 0; i < 4; i += 1) { const a = age - 9 * i; if (a >= 0) b = Math.max(b, Math.exp(-a / 3)); }
  return Math.max(b, age > 27 ? 0.55 * envAt(age - 27, L) : 0);
}
/** Each layer's level `age` ms after a pad's strike, 0 … 1 (its share of the pad's balance in it): what the light and the ripple read. */
export function padLayersAt(p: PadNow, age: number): { osc: number; body: number; noise: number } {
  const t = p.type;
  const lengths = padLengths(p);
  const osc = t.osc ? envAt(age, lengths.osc) : 0;
  const body = t.body ? envAt(age, t.bodyShare * p.length) * p.body : 0;
  const noise = !t.noise ? 0
    : t.noise === 'click' ? envAt(age, 2 * p.snap)
      : t.noise === 'air' ? airAt(age, p.length)
        : t.noise === 'shake' ? Math.min(1, age / 15) * envAt(age - 15, p.length)
          : envAt(age, t.noiseShare * p.length);
  return { osc, body, noise: noise * p.noise };
}
/** How loud a pad is `age` ms after its strike, 0 … 1 (the loudest of its layers): the light's level. */
export function padLevelAt(p: PadNow, age: number): number {
  const l = padLayersAt(p, age);
  return Math.min(1, Math.max(l.osc, l.body, l.noise));
}

/** Each pad's level now, 0 … 1, and ms since its strike, from the notes sounding on the instrument (display only). */
function padLevels(values: ParamValues, context: PanelContext | undefined): { level: number[]; age: number[]; now: Array<PadNow | undefined> } {
  const level = new Array<number>(PAD_COUNT).fill(0);
  const age = new Array<number>(PAD_COUNT).fill(Infinity);
  const now = new Array<PadNow | undefined>(PAD_COUNT);
  for (const voice of context?.voices ?? []) {
    const pad = PADS.findIndex((p) => p.key === voice.key);
    if (pad < 0) continue;
    const p = (now[pad] ??= padNow(values, pad + 1));
    const a = padLevelAt(p, voice.t * 1000);
    if (a > level[pad]) {
      level[pad] = a;
      age[pad] = voice.t * 1000;
    }
  }
  return { level, age, now };
}

const ell = (cx: number, cy: number, rx: number, ry: number, a0 = 0, a1 = 2 * Math.PI, n = 22): P[] => {
  const out: P[] = [];
  for (let i = 0; i <= n; i += 1) { const a = a0 + (a1 - a0) * i / n; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
  return out;
};
/** A lens: a cymbal seen from the side, w wide, t thick, tilted by a. */
const lens = (cx: number, cy: number, w: number, t: number, a = 0): P[] =>
  ([[-w, 0], [-w * 0.5, t * 0.8], [0, t], [w * 0.5, t * 0.8], [w, 0], [w * 0.5, -t * 0.25], [0, -t * 0.35], [-w * 0.5, -t * 0.25]] as const)
    .map(([x, y]): P => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);

/** The clap's open hand, fingers up: a broad palm, four rounded fingers, the thumb out to the left. */
const HAND: readonly P[] = [[-0.32, -0.95], [-0.4, -0.45], [-0.66, -0.2], [-0.7, -0.08], [-0.6, -0.04], [-0.38, -0.2], [-0.36, 0.38], [-0.33, 0.47], [-0.24, 0.47], [-0.2, 0.36],
  [-0.17, 0.02], [-0.15, 0.6], [-0.12, 0.68], [-0.02, 0.68], [0.02, 0.58], [0.04, 0.02], [0.08, 0.54], [0.12, 0.62], [0.21, 0.61], [0.24, 0.52], [0.24, 0.0], [0.28, 0.36], [0.32, 0.43], [0.4, 0.41], [0.42, 0.33], [0.4, -0.38], [0.24, -0.95]];

/**
 * One instrument, drawn in a box of half-size s around (cx, cy), from its type and the pad's stored
 * values (`pv`: tune, decay, body …). Every stroke takes the style `st` (the pad's ink); 2 … 6 items.
 */
export function instrument(t: DrumType, pv: Record<string, unknown>, cx: number, cy: number, s: number, st: Partial<Item>): Item[] {
  const X = (x: number) => cx + x * s;
  const Y = (y: number) => cy + y * s;
  const P2 = (x: number, y: number): P => [X(x), Y(y)];
  // A closed outline carries the faint solid fill of the finish (not on the front hand, which hides the one behind).
  const it = (o: Partial<Item>): Item => ({ w: 1.2, ...st, ...(o.close && !o.fill && st.ink === 'fg' ? { fill: 'fg' as const, fillOp: 0.07 } : {}), ...o }) as Item;
  const pts = (a: readonly (readonly [number, number])[]) => a.map(([x, y]) => P2(x, y));
  const drum = (rx: number, top: number, bot: number, ry: number) => [
    it({ pts: ell(X(0), Y(top), rx * s, ry * s), close: true }),
    it({ pts: [P2(-rx, top), ...ell(X(0), Y(bot), rx * s, ry * s, Math.PI, 2 * Math.PI), P2(rx, top)] }),
    it({ pts: pts([[-rx, (top + bot) / 2], [rx, (top + bot) / 2]]), dash: '1 3', w: 2 }),
  ];
  const stand = (top: number) => [it({ pts: pts([[0, top], [0, -0.62]]) }), it({ pts: pts([[-0.55, -1], [0, -0.62], [0.55, -1]]) })];
  switch (t.id) {
    case 'kick': // a bass drum from the front: hoop, head, port, two spurs
      return [it({ pts: ell(X(0), Y(0.08), 0.92 * s, 0.92 * s, 0, 2 * Math.PI, 28), close: true, w: 2 }), it({ pts: ell(X(0), Y(0.08), 0.7 * s, 0.7 * s, 0, 2 * Math.PI, 24), close: true }),
        it({ pts: ell(X(0.32), Y(-0.22), 0.16 * s, 0.16 * s, 0, 2 * Math.PI, 12), close: true }), it({ pts: pts([[-0.62, -0.62], [-0.92, -1]]) }), it({ pts: pts([[0.62, -0.62], [0.92, -1]]) })];
    case 'snare': // a snare, three-quarter: head, shell, lugs, two crossed sticks
      return [...drum(0.92, 0.12, -0.42, 0.3), it({ pts: pts([[-0.8, 0.95], [0.35, 0.28]]) }), it({ pts: pts([[0.8, 0.95], [-0.35, 0.28]]) })];
    case 'tom': { // a tom: a deeper shell on its mount; tuned lower, it draws bigger
      const k = Math.max(0.7, Math.min(1.1, 1 - num(pv.tune, 0) / 30));
      return [...drum(0.72 * k, 0.5, -0.62, 0.24 * k), it({ pts: pts([[0.72 * k, 0.1], [0.98, 0.42], [0.98, 0.95]]) })];
    }
    case 'rim': // a side stick: a snare with a stick laid across its rim
      return [it({ pts: ell(X(0), Y(-0.05), 0.92 * s, 0.32 * s), close: true }), it({ pts: [P2(-0.92, -0.05), ...ell(X(0), Y(-0.55), 0.92 * s, 0.32 * s, Math.PI, 2 * Math.PI), P2(0.92, -0.05)] }),
        it({ pts: pts([[-1.0, -0.12], [0.95, 0.62]]), w: 2 })];
    case 'clap': { // two open hands, one in front of the other, and three strokes of the clap
      const hand = (ox: number, oy: number, a: number, k: number, front: boolean) => it({
        pts: HAND.map(([x, y]) => P2(ox + (x * Math.cos(a) - y * Math.sin(a)) * k, oy + (x * Math.sin(a) + y * Math.cos(a)) * k)),
        close: true, curve: true, ...(front ? { fill: 'bg' as const, fillOp: 1 } : {}),
      });
      return [hand(0.12, 0.02, -0.42, 0.8, false), hand(-0.12, -0.05, -0.25, 0.95, true),
        it({ pts: pts([[0.42, 0.78], [0.5, 0.98]]), w: 2 }), it({ pts: pts([[0.62, 0.7], [0.78, 0.86]]), w: 2 }), it({ pts: pts([[0.72, 0.5], [0.94, 0.56]]), w: 2 })];
    }
    case 'hat': { // a hi-hat: two cymbals on a stand; the gap opens with a long Decay
      const gap = num(pv.decay, 1) >= 2 ? 0.28 : 0.1;
      return [it({ pts: lens(X(0), Y(0.3 + gap), 0.95 * s, 0.16 * s), curve: true, close: true }), it({ pts: lens(X(0), Y(0.3), 0.95 * s, 0.16 * s), curve: true, close: true }), ...stand(0.75)];
    }
    case 'cymbal': { // a ride, crash or splash: a tilted cymbal and its bell on a stand; tuned higher, it draws smaller
      const k = Math.max(0.62, Math.min(1.05, 1 - num(pv.tune, 0) / 24));
      return [it({ pts: lens(X(0), Y(0.42), k * s, 0.2 * s, -0.12), curve: true, close: true }), it({ pts: ell(X(0.02 * k), Y(0.5), 0.2 * k * s, 0.1 * s, 0.1, Math.PI - 0.1, 8) }), ...stand(0.42)];
    }
    case 'shaker': { // jingles on (Body above off): a tambourine; off: a pair of maracas
      if (num(pv.body, 0) > -60) {
        const out = [it({ pts: ell(X(0), Y(0), 0.9 * s, 0.9 * s, 0, 2 * Math.PI, 28), close: true, w: 2 }), it({ pts: ell(X(0), Y(0), 0.66 * s, 0.66 * s, 0, 2 * Math.PI, 24), close: true })];
        [0.4, 1.97, 3.54, 5.11].forEach((a) => out.push(it({ pts: pts([[0.78 * Math.cos(a) - 0.16 * Math.sin(a), 0.78 * Math.sin(a) + 0.16 * Math.cos(a)], [0.78 * Math.cos(a) + 0.16 * Math.sin(a), 0.78 * Math.sin(a) - 0.16 * Math.cos(a)]]), w: 2 })));
        return out;
      }
      const maraca = (side: number) => [it({ pts: ell(X(side * 0.38), Y(0.38), 0.42 * s, 0.5 * s), close: true }), it({ pts: pts([[side * 0.2, -0.08], [side * -0.12, -0.98]]), w: 2 })];
      return [...maraca(-1), ...maraca(1)];
    }
    case 'wood': // a wood block in three-quarter, its slot, a mallet
      return [it({ pts: pts([[-0.9, -0.55], [0.6, -0.55], [0.6, 0.15], [-0.9, 0.15]]), close: true }), it({ pts: pts([[-0.9, 0.15], [-0.6, 0.45], [0.9, 0.45], [0.9, -0.25], [0.6, -0.55]]) }),
        it({ pts: pts([[-0.7, -0.2], [0.4, -0.2]]), w: 2 }), it({ pts: pts([[0.15, 0.62], [0.95, 0.98]]) })];
    case 'bell': // a hand bell: the bell, its handle and the clapper
      return [it({ pts: pts([[-0.12, 0.42], [-0.42, 0.25], [-0.55, -0.35], [-0.85, -0.62], [0.85, -0.62], [0.55, -0.35], [0.42, 0.25], [0.12, 0.42]]), curve: true, close: true }),
        it({ pts: pts([[0, 0.42], [0, 0.82]]), w: 2 }), it({ pts: ell(X(0), Y(0.9), 0.12 * s, 0.12 * s, 0, 2 * Math.PI, 10), close: true }), it({ pts: ell(X(0.08), Y(-0.78), 0.12 * s, 0.12 * s, 0, 2 * Math.PI, 10), close: true })];
    default: // empty: a faint plus
      return [it({ pts: pts([[-0.3, 0], [0.3, 0]]), ink: 'muted', op: 0.6 }), it({ pts: pts([[0, -0.3], [0, 0.3]]), ink: 'muted', op: 0.6 })];
  }
}

/** The honeycomb between the rails (scene units; the plot's height is 1): each pad's centre and the radius. */
export function honeycomb(half: number, unit?: number): { r: number; at: (pad: number) => P } {
  const { left, right, edge } = figureBox(half, unit);
  const cx = (left + right) / 2;
  // Pointy-top hexagons: 4.5 widths across (odd rows shifted half a width), 6.5 radii tall.
  const r = Math.max(0, Math.min((right - left) / (4.5 * Math.sqrt(3)), (1 - 2 * edge) / 6.5));
  const hw = Math.sqrt(3) * r;
  const y0 = 0.5 + 2.25 * r;
  const x0 = cx - 2.25 * hw + hw / 2;
  return { r, at: (pad) => { const i = pad - 1; const row = Math.floor(i / 4); return [x0 + (i % 4) * hw + (row % 2 ? hw / 2 : 0), y0 - row * 1.5 * r]; } };
}
const hexagon = (c: P, r: number): P[] => [0, 1, 2, 3, 4, 5].map((k): P => [c[0] + r * 0.93 * Math.cos(Math.PI / 6 + k * Math.PI / 3), c[1] + r * 0.93 * Math.sin(Math.PI / 6 + k * Math.PI / 3)]);
/** The light in three steps: few distinct paths. */
const step3 = (a: number) => (a > 0.66 ? 0.75 : a > 0.33 ? 0.5 : 0.3);
/** Points round a rippling hexagon, and how far its edge moves, × the radius. */
const RIPPLE_POINTS = 96;
// 0.06 keeps the edge's furthest push (1.2 ×) inside half the spacing to the next pad.
const RIPPLE = 0.06;
/** A grain of the noise at a point of the edge: a fixed hash, so it holds still between two seeds. */
const grain = (k: number) => { const x = Math.sin(k * 127.1 + 311.7) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };

/**
 * The pad's sound round an edge, a function of the angle (about −1 … 1), made once per pad and frame:
 * the oscillator a few smooth lobes (more as it is tuned up; the metal squared off), the body its
 * modes (each its ratio in lobes, Tone lifting the high ones), the noise grain that moves with `seed`.
 */
export function soundShape(p: PadNow, l: { osc: number; body: number; noise: number }, seed: number): (th: number) => number {
  const t = p.type;
  const metal = t.osc === 'metal';
  const lobes = !l.osc ? 0 : metal ? 9 : Math.max(2, Math.min(9, Math.round(2 + Math.log2(Math.max(1, t.oscHz * 2 ** (p.tune / 12)) / 50))));
  const m = t.body;
  const modes = l.body && m ? Array.from({ length: t.modes }, (_, i) => ({
    gain: l.body * m.gains[i] * 0.55 * 2 ** (p.tone * 2 * (i / Math.max(1, t.modes - 1) - 0.3)),
    lobes: Math.round(m.ratios[i] * 3 * 2 ** (p.tune / 24)),
    phase: i * 1.7,
  })) : [];
  const grains = 48 * (1 + Math.max(0, p.tone));
  return (th) => {
    let s = 0;
    if (lobes) { const w = Math.sin(lobes * th); s += l.osc * (metal ? Math.sign(w) * 0.7 : w); }
    for (const mode of modes) s += mode.gain * Math.sin(mode.lobes * th + mode.phase);
    if (l.noise) s += l.noise * 0.55 * grain(Math.floor(th / (2 * Math.PI) * grains) + seed);
    return Math.max(-1.2, Math.min(1.2, s));
  };
}

/** A hexagon whose edge is pushed out and in by the pad's sound `age` ms after its strike. */
function ripple(c: P, r: number, p: PadNow, age: number, seed: number): P[] {
  const sound = soundShape(p, padLayersAt(p, age), seed);
  const sector = Math.PI / 3;
  const flat = r * 0.93 * Math.cos(Math.PI / 6);
  return Array.from({ length: RIPPLE_POINTS }, (_, k): P => {
    const th = (k / RIPPLE_POINTS) * 2 * Math.PI;
    // The hexagon's own edge at this angle (pointy-top: corners at 30° + k·60°), then the sound on it.
    const a = (((th - Math.PI / 6) % sector) + sector) % sector - sector / 2;
    const rr = (flat / Math.cos(a)) * (1 + RIPPLE * sound(th));
    return [c[0] + rr * Math.cos(th), c[1] + rr * Math.sin(th)];
  });
}

/** Decay's factor as its knob stands, 0 … 1 on its own curve: where the meter's needle points. */
const DECAY = findParam(MODULE_MANIFEST, 'decay');
const decayAt = (values: ParamValues): number => (DECAY && isNumberParam(DECAY) ? positionOf(DECAY, num(values.decay, Number(DECAY.default))) : 0.5);
/** A pad's stored values as its drawing reads them. */
const storedOf = (values: ParamValues, pad: number) => Object.fromEntries(PAD_KNOBS.map((base) => [base, values[padKey(base, pad)]]));

/** The kit as a scene, for the selected pad, its lights and a drag (display only), with the number (Tune) and the meter (Decay). */
export function kitScene(values: ParamValues, selected: number, lights: { level: readonly number[]; age: readonly number[]; now?: ReadonlyArray<PadNow | undefined> }, frame: ModuleScreenSceneFrame): Item[] {
  const { half, unit } = frame;
  const { r, at } = honeycomb(half, unit);
  const drag: ModuleScreenDrag | null = frame.drag ?? null;
  const scene: Item[] = [];
  let lifted: { pad: number; c: P } | null = null;
  for (let pad = 1; pad <= PAD_COUNT; pad += 1) {
    const c = at(pad);
    const muted = padMuted(values, pad);
    const a = muted ? 0 : lights.level[pad - 1] ?? 0;
    const lit = a > 0.04;
    const isLifted = !!drag && !drag.done && drag.from === pad - 1;
    const over = !!drag && !drag.done && drag.over === pad - 1;
    const flash = !!drag && !!drag.done && (drag.from === pad - 1 || drag.over === pad - 1);
    // While it rings the noise moves twenty times a second.
    const age = lights.age[pad - 1] ?? Infinity;
    const edge = lit && !isLifted ? ripple(c, r, lights.now?.[pad - 1] ?? padNow(values, pad), age, Math.floor(age / 50) * 7 + pad * 13) : hexagon(c, r);
    scene.push({
      pts: edge, close: true, ink: lit ? 'accent' : 'fg', w: lit ? 1.4 : 1, op: lit ? 1 : isLifted || muted ? 0.2 : 0.3,
      fill: lit || flash ? 'accent' : 'fg', fillOp: flash ? 0.3 : lit ? step3(a) : 0.05,
      ...(isLifted || muted ? { dash: isLifted ? '3 3' : '2 3' } : {}),
    });
    if (over) scene.push({ pts: hexagon(c, r), close: true, ink: 'accent', w: 2, dash: '4 3' });
    else if (pad === selected && !isLifted) scene.push({ pts: hexagon(c, r), close: true, ink: 'accent', w: 2 });
    if (isLifted) lifted = { pad, c };
    else scene.push(...instrument(padType(values, pad), storedOf(values, pad), c[0], c[1] - r * 0.02, r * 0.5, lit ? { ink: 'fg' } : { ink: 'fg', op: muted ? 0.4 : 0.85 }));
  }
  if (lifted) {
    // The held pad, a size up, following the pointer.
    const c = drag?.at ?? lifted.c;
    const R = r * 1.15;
    scene.push({ pts: hexagon(c, R), close: true, ink: 'accent', w: 2, fill: 'bg', fillOp: 1 });
    scene.push(...instrument(padType(values, lifted.pad), storedOf(values, lifted.pad), c[0], c[1] - R * 0.02, R * 0.5, { ink: 'fg' }));
  }
  const tune = num(values.tune, 0);
  scene.push(...screenNumeral(tuneText(tune), half, unit, Math.round(tune * 10) !== 0));
  scene.push(...screenMeter(half, unit, decayAt(values)));
  return scene;
}

/** The pad group's id: its page is the selected pad. */
export const PAD_GROUP = KIT_PAD_PAGE;

export function hybridDrumScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, pages = {}, onPageChange, onParamCommit, onParamsCommit, onAudition, context } = options;
  const selected = Math.max(1, Math.min(PAD_COUNT, Math.round(num(pages[PAD_GROUP], 0)) + 1));
  const lights = padLevels(values, context);
  const p = padNow(values, selected);
  const taps = (frame: ModuleScreenSceneFrame): ModuleScreenTap[] => {
    const { r, at } = honeycomb(frame.half, frame.unit);
    return Array.from({ length: PAD_COUNT }, (_, i): ModuleScreenTap => {
      const muted = padMuted(values, i + 1);
      return {
      c: at(i + 1),
      // At least 12 px, never past half the spacing to the next pad.
      r: Math.round(Math.max(Math.min(12, r * frame.unit * 0.86), r * frame.unit * 0.8)),
      label: `Pad ${nn(i + 1)} · ${padName(values, i + 1)}${muted ? ' (muted)' : ''}. Tap to play it, Shift-tap or hold still to ${muted ? 'unmute' : 'mute'}, slide onto another pad to swap their sounds`,
      plays: true,
      onTap: () => {
        onPageChange?.(PAD_GROUP, i);
        if (!muted && padType(values, i + 1).id !== 'empty') onAudition?.(PADS[i].key, AUDITION_VELOCITY);
      },
      ...(onParamCommit ? { onAlt: () => onParamCommit(muteKey(i + 1), muted ? 0 : 1) } : {}),
      // Dropped on another pad: the two exchange their sounds in one commit (one undo step, one room batch).
      ...(onParamsCommit ? {
        onDrop: (target: number) => {
          const swapped = swapPads(values, i + 1, target + 1);
          if (Object.keys(swapped).length) onParamsCommit(swapped);
        },
      } : {}),
      };
    });
  };
  return {
    label: 'Kit',
    state: bypassed ? 'bypassed' : 'engaged',
    stateLabel: `${padName(values, selected)} · pad ${nn(selected)} · ${noteName(PADS[selected - 1].key)}${padMuted(values, selected) ? ' · muted' : ''}`,
    range: { min: 0, max: 1 },
    layers: [],
    scene: (frame: ModuleScreenSceneFrame) => kitScene(values, selected, lights, frame),
    taps,
    readouts: [
      { label: 'Pad', value: `${nn(selected)} ${padShort(values, selected)}`, tone: 'accent' },
      { label: 'Length', value: ms(padLengths(p).ring) },
    ],
  };
}
