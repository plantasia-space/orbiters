/**
 * The Pitch shifter's screen, Root & bloom: the ground line is the original's pitch, a seed on it.
 * Shifted up, a stem rises by the interval to a flower; down, a root goes into the earth to a bulb.
 * A picture of the parameters, not the DSP, drawn for play's landscape box (1.5 to 3:1): the flower
 * (or bulb) as large as the plot allows, its petals a faint solid under their edges, the first copy's
 * heart the one lit accent, the stem's scale a ruler ticked every 6 semitones (longer at the octaves).
 *
 *   Pitch, Fine  how far the stem (or root) goes: about 0.3 of the screen at ±24 st, dotted levels at the
 *                octaves; higher is smaller, lower bigger. Never shorter than 0.1, so cents read as a sprout
 *   Window       the petals' edges and the bulb's root hairs: smooth at 90 ms and up, ragged as it shortens
 *   Spread       two stems (or roots) leaning apart; Spread alone is two short sprouts
 *   Feedback     side shoots one interval further each, alternating sides, fading
 *   Dry/wet      the dial bottom left; the seed dims at 100 % (the dry has left the mix)
 *   the numeral  top left, the interval in semitones (a bar for down)
 *
 * The seed and the copy pulse on one beat and sway together while sound plays (the shifter keeps the
 * timing, only the pitch moves), from the unit's `clock` reading: about 9 times a second, still at rest.
 */
import type { ModulePanelScreen, ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, PanelContext, ParamValues } from '../../../schema';
import { liveClock, sway, screenNumeral, screenMeter, figureBox } from '../../../screenKit';

type SceneItem = ModuleScreenSceneItem;
type Point = readonly [number, number];
type Ink = NonNullable<SceneItem['ink']>;
type Look = { ink: Ink; op: number; w: number };

const TAU = 2 * Math.PI;
const num = (value: unknown, fallback: number): number =>
  (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
/** Opacities in quarters, so a slow change redraws in few steps. */
const q4 = (v: number): number => Math.round(clamp(v, 0, 1) * 4) / 4;
const sign = (v: number): string => (v > 0 ? '+' : v < 0 ? '−' : '');

export const stText = (v: number): string => `${sign(Math.round(v))}${Math.abs(Math.round(v))} st`;
export const ctText = (v: number): string => `${sign(Math.round(v))}${Math.abs(Math.round(v))} ct`;
/** Spread reads Off at 0, else the detune either side: `±12 ct`, `±2.5 ct`. */
export const spreadText = (v: number): string => (v <= 0 ? 'Off' : `±${v < 10 ? v.toFixed(1) : Math.round(v)} ct`);
const msText = (v: number): string => `${Math.round(v)} ms`;

const NAMES = ['unison', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', '4th', 'tritone', '5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th'];
/** An interval in words: `5th up`, `octave down`, `2 octaves + 5th up`, `unison` at 0. */
export function intervalName(st: number): string {
  const a = Math.abs(Math.round(st));
  if (a === 0) return 'unison';
  const octaves = Math.floor(a / 12);
  const rest = a % 12;
  const oct = octaves === 1 ? 'octave' : `${octaves} octaves`;
  return `${octaves && rest ? `${oct} + ${NAMES[rest]}` : octaves ? oct : NAMES[rest]}${st > 0 ? ' up' : ' down'}`;
}

/** What the picture reads from the values. */
export function shiftState(values: ParamValues, context: PanelContext = {}) {
  // Off as the .dsp reads it (any Pitch off 0 shifts); the numeral and the words round to a semitone.
  const pitch = clamp(num(values.pitch, 0), -24, 24);
  const st = Math.round(pitch);
  const fine = clamp(num(values.fine, 0), -50, 50);
  const spread = clamp(num(values.spread, 0), 0, 50);
  const win = clamp(num(values.window, 50), 10, 100);
  const fb = clamp(num(values.feedback, 0), 0, 90) / 100;
  const mix = clamp(num(values.mix, 50), 0, 100);
  const semis = pitch + fine / 100;
  // The copies drawn: the shifted one, then one more per pass while feedback^k is still heard (≥ 1/16), within ±24.
  let n = 1;
  for (let k = 2; k <= 3; k++) if (fb > 0 && fb ** (k - 1) >= 1 / 16 && Math.abs(semis * k) <= 24.5) n = k;
  return {
    st, fine, spread, win, fb, mix, semis, n,
    ratio: 2 ** (semis / 12),
    off: pitch === 0 && fine === 0 && spread === 0,
    dry: mix <= 0,
    moon: context.body === 'moon',
  };
}
type ShiftState = ReturnType<typeof shiftState>;

/** The state line: `Up · 5th`, `Down · octave`, `Up · cents`, `Wide`, `Off`; on a Moon at 0, `Send · Off`. */
export function stateLabelOf(s: ShiftState): string {
  if (s.dry) return 'Dry · 0 %';
  if (s.off) return s.moon ? 'Send · Off' : 'Off';
  if (s.st === 0 && s.fine === 0) return 'Wide';
  if (s.st === 0) return s.fine > 0 ? 'Up · cents' : 'Down · cents';
  return `${s.st > 0 ? 'Up · ' : 'Down · '}${intervalName(s.st).replace(/ (up|down)$/, '')}`;
}

/** A flower head at (x, y): five petals round a filled heart; `jag` tears the petals' edges. */
export function bloom(x: number, y: number, r: number, jag: number, look: Look, lit = false): SceneItem[] {
  const items: SceneItem[] = [];
  for (let i = 0; i < 5; i++) {
    const th = Math.PI / 2 + (TAU * i) / 5;
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const w = r * 0.42;
    const at = (a: number, b: number): Point => [x + ux * r * a - uy * w * b, y + uy * r * a + ux * w * b];
    const pts = jag < 0.5
      ? [at(0.15, 0), at(0.55, 1), at(1, 0), at(0.55, -1)]
      : [at(0.15, 0), at(0.5, 1), at(0.7, 0.55 * jag), at(0.85, 0.9), at(1, 0), at(0.85, -0.9), at(0.7, -0.55 * jag), at(0.5, -1)];
    items.push({ pts, close: true, curve: jag < 0.5, ...look, ...(lit ? { fill: look.ink, fillOp: 0.12 } : {}) });
  }
  items.push({ c: [x, y], r: lit ? 3.4 : 2.2, fill: look.ink, ink: 'none', fillOp: look.op });
  return items;
}

/** A bulb at (x, y), its root hairs below: more and longer as `jag` rises. */
export function bulb(x: number, y: number, r: number, jag: number, look: Look, lit = false): SceneItem[] {
  const items: SceneItem[] = [{
    pts: [[x, y + 0.9 * r], [x + 0.75 * r, y + 0.1 * r], [x + 0.5 * r, y - 0.6 * r], [x - 0.5 * r, y - 0.6 * r], [x - 0.75 * r, y + 0.1 * r]],
    close: true, curve: true, ...look, ...(lit ? { fill: look.ink, fillOp: 0.25 } : {}),
  }];
  const n = 3 + Math.round(2 * jag);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n - 0.5;
    const hx = x + u * r;
    items.push({ pts: [[hx, y - 0.6 * r], [hx + u * 0.04, y - 0.6 * r - (0.04 + 0.05 * jag)]], ...look });
  }
  return items;
}

/**
 * The left side, the Chorus's frame: the interval in semitones on the screen's numeral (a bar for
 * down, faint when off or dry), and the Dry/wet meter bottom left (its needle from dry to wet).
 */
export function frame(s: ShiftState, half: number, unit?: number): SceneItem[] {
  const text = `${s.st < 0 ? '-' : ''}${Math.abs(s.st)}`;
  return [...screenNumeral(text, half, unit, !s.off && !s.dry), ...screenMeter(half, unit, s.mix / 100)];
}

/** The Root & bloom picture at a screen half-width and clock (null at rest: a still picture). */
export function rootScene(s: ShiftState, half: number, t: number | null, unit?: number): SceneItem[] {
  const H = Math.max(0.6, half);
  // The beat the seed and the copy share (a pulse every 0.6 s) and their one slow sway.
  const beat = t === null ? 0 : Math.exp(-(t % 0.6) / 0.09);
  const sw = sway(t ?? 0, t !== null, 0.03, 0.45);
  // Window → how ragged the copy's edges are: 0 at 90 ms and up, 1 at 10 ms.
  const jag = clamp(Math.log(90 / s.win) / Math.log(9), 0, 1);
  const ink = (i: Ink): Ink => (s.off || s.dry ? 'muted' : i);
  // The figure keeps its size, centred on the box; the levels run between the rails.
  const reach = Math.min(0.62, figureBox(H, unit).right);
  const left = -reach;
  const gx = 0;
  const rx = Math.max(left, gx - 0.62);
  const off = clamp(0.3 * ((reach - left) / 1.4), 0.2, 0.3);
  const gy = 0.5;
  const hOf = (semis: number): number => {
    const v = clamp(semis, -24, 24);
    return Math.sign(v) * (v > 0 ? 0.3 : 0.26) * (Math.abs(v) / 24) ** 0.45;
  };
  const scene: SceneItem[] = [];
  for (const v of [-24, -12, 12, 24]) scene.push({ pts: [[rx, gy + hOf(v)], [reach, gy + hOf(v)]], ink: 'muted', w: 1, op: 0.35, dash: '1 3' });
  // The scale: a ruler left of the stem, a tick every 6 semitones, longer at the octaves.
  scene.push({ pts: [[rx, gy + hOf(-24)], [rx, gy + hOf(24)]], ink: 'muted', w: 1, op: 0.35 });
  for (let v = -24; v <= 24; v += 6) scene.push({ pts: [[rx, gy + hOf(v)], [rx + (v % 12 ? 0.025 : 0.05), gy + hOf(v)]], ink: 'muted', w: 1, op: 0.35 });
  // The ground: the original's pitch. The seed on it dims once the dry has left the mix.
  scene.push({ pts: [[rx, gy], [reach, gy]], ink: ink('fg'), w: 1.3, op: 0.8 });
  scene.push({
    pts: [[gx, gy], [gx + 0.055, gy + 0.045 + 0.018 * beat], [gx, gy + 0.08 + 0.03 * beat], [gx - 0.055, gy + 0.045 + 0.018 * beat]],
    close: true, curve: true, ink: ink('fg'), w: 1.3, op: s.mix >= 100 ? 0.45 : 1, fill: ink('fg'), fillOp: 0.12,
  });
  if (!s.off) {
    // Each feedback pass moves one step further: the interval, or with Spread alone its cents.
    const step = s.semis !== 0 ? s.semis : s.spread / 100;
    for (let k = 1; k <= s.n; k++) {
      const op = k === 1 ? 1 : q4(s.fb ** (k - 1) * 1.6);
      if (op <= 0) continue;
      const semis = step * k;
      const up = semis >= 0;
      // The feedback shoots stand on the ground either side, each shorter than the one before.
      const h = (up ? 1 : -1) * Math.max(0.12, Math.abs(hOf(semis)) * (k === 1 ? 1 : 0.6 ** (k - 1)));
      const look: Look = { ink: ink('accent'), op, w: 1.3 };
      const legs = k === 1 && s.spread > 0 ? [-1, 1].map((d) => d * (0.03 + (0.08 * s.spread) / 50)) : [0];
      // The head fills what the stem leaves of the plot (a bulb also keeps its hairs off the bottom); the shoots are 0.7 of it.
      const main = Math.abs(clamp(Math.abs(hOf(step)), 0.12, 1));
      const head = up ? clamp(0.4 - main, 0.09, 0.16) : clamp(Math.min(0.4 - main, (0.5 - main - 0.08 - 0.09) / 0.6), 0.06, 0.16);
      const r = head * (k === 1 ? 1 : 0.7) * (1 + 0.08 * beat);
      const lean = k === 1 ? 0 : (k % 2 ? -1 : 1) * (off + 0.8 * (s.spread > 0 ? (0.03 + (0.08 * s.spread) / 50) * 1.2 : 0)) * Math.ceil((k - 1) / 2);
      // A narrow box shows fewer shoots rather than overlapping ones.
      if (Math.abs(lean) + 0.04 > Math.min(gx - rx, reach - gx)) continue;
      for (const d of legs) {
        const tx = gx + lean + d * 1.2 + (up ? sw * Math.abs(h) * 2 : 0);
        const ty = gy + h;
        scene.push({ pts: [[gx + lean, gy + (up ? 0.08 : 0)], [gx + lean + (tx - gx - lean) * 0.4, gy + h * 0.5], [tx, ty]], curve: true, ...look });
        scene.push(...(up ? bloom(tx, ty, r, jag, look, k === 1) : bulb(tx, ty, r, jag, look, k === 1)));
      }
    }
  }
  scene.push(...frame(s, H, unit));
  return scene;
}

export function pitchShifterScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const s = shiftState(values, options.context);
  const t = options.bypassed ? null : liveClock(options);
  const detail = [
    s.off ? 'the input as it is' : `×${s.ratio.toFixed(2)}`,
    s.spread > 0 ? `spread ${spreadText(s.spread)}` : '',
    `window ${msText(s.win)}`,
    s.fb > 0 ? `feedback ${Math.round(s.fb * 100)} %` : '',
  ].filter(Boolean).join(' · ');
  return {
    label: 'Interval',
    ...(options.bypassed
      ? { state: 'bypassed', stateLabel: 'Bypassed' }
      : { state: s.off || s.dry ? 'neutral' : 'engaged', stateLabel: stateLabelOf(s) }),
    range: { min: 0, max: 1 },
    layers: [],
    scene: ({ half, unit }: ModuleScreenSceneFrame) => rootScene(s, half, t, unit),
    readouts: [
      { label: 'Pitch', value: s.off ? '0 st' : `${stText(s.st)}${s.fine ? ` ${ctText(s.fine)}` : ''}`, tone: 'accent' },
      { label: '', value: detail },
    ],
  };
}

export default pitchShifterScreen;
