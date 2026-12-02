/**
 * The 8-bit Synth's screen, the home computer: a monitor, the breadbox keyboard and a joystick, drawn
 * on the anatomy kit (figures/c64/build.ts). On the monitor's glass, two cycles of the chip's wave as
 * it leaves the instrument, drawn as an 8-bit display would, in steps (64 columns, 32 levels). The wave is the chip's own
 * maths: the combined waves as the AND of 12-bit waves, ring as the triangle flipped by the partner,
 * sync as the wave restarting at the key's cycle, noise held 16 times a cycle. Then the filter (one
 * for every note, as the chip's) and the boost bend it as they bend the sound: a low-pass rounds the
 * steps, the boost flattens and lifts the top. Under the wave, the pulse's width is an accent gate.
 * A note swells it with the amp envelope and lights it; the chip arpeggio steps its cycles. The
 * note's key lights on the keyboard, the fire button lights at each strike, and the stick leans
 * forward with the mod wheel.
 *
 * The controls (the manifest's `screen`): Width the number and Boost the meter on the left rail,
 * Cutoff and Resonance as ladders on the right.
 *
 * A picture, not the DSP: the maths here draws the sound, it doesn't model it.
 */
import { type ModulePanelScreen, type ModuleScreenSceneFrame, type ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { screenMeter, screenNumeral } from '../../../screenKit';
import { adsrLevel } from '../../synthEnvelope';
import { FILTER_MODES, WAVES } from './manifest';
import { FAINT, FIRE, FKEYS, GLASS, KEY_ROWS, OUT, OUTLINE, SPACE, STICK, UP } from './c64Figure';

const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Number(value) : fallback);
const frac = (x: number) => x - Math.floor(x);
/** A cheap, repeatable hash, 0 … 1: the noise's held values. */
const grain = (seed: number) => frac(Math.sin(seed * 127.1 + 311.7) * 43758.5453);

const COLS = 64;
const LEVELS = 32;
const CYCLES = 2;
/** Samples a column: the filter runs on these, the steps are drawn from their mean. */
const SUB = 4;

/** The wave's index and the waves it holds. */
const waveOf = (values: ParamValues) => {
  const i = Math.max(0, WAVES.findIndex((w) => w.value === String(values.wave ?? 'pulse')));
  const v = WAVES[i].value;
  return { i, value: v, name: WAVES[i].name, tri: v === 'triangle' || v.includes('Tri'), saw: v === 'saw' || v.includes('Saw'), pulse: v.startsWith('pulse'), noise: v === 'noise' };
};

/**
 * One sample of the chip's wave at phase `p` (0 … 1), −1 … 1. `q` is the partner's phase (ring).
 * The combined waves are the AND of 12-bit waves, as the chip's are approximated.
 */
export function chipWave(values: ParamValues, p: number, q: number, cycle: number): number {
  const w = waveOf(values);
  const pw = Math.max(0.01, Math.min(0.99, num(values.pulseWidth, 50) / 100));
  const ring = values.ring === 'on' && w.tri && !w.saw;
  const flip = ring && q >= 0.5 ? 1 : 0;
  if (w.noise) return grain(cycle * 16 + Math.floor(p * 16)) * 2 - 1;
  const s = Math.floor(p * 4096) & 4095;
  let tri12 = ((s ^ (s >= 2048 ? 4095 : 0)) & 2047) << 1;
  if (flip) tri12 ^= 4094;
  const mask = p >= 1 - pw ? 4095 : 0;
  const combined = [w.tri ? tri12 : 4095, w.saw ? s : 4095, w.pulse ? mask : 4095].reduce((a, b) => a & b, 4095);
  // A plain pulse is drawn from rail to rail, so a narrow one still reads (the sound's DC is blocked).
  if (w.pulse && !w.tri && !w.saw) return mask ? 1 : -1;
  return (combined / 4095) * 2 - 1;
}

/** The boost's warm curve, as the .dsp's: an asymmetric soft clip, centred, unit slope at 0. */
const softClip = (x: number) => Math.max(-1, Math.min(1, (x * (27 + x * x)) / (27 + 9 * x * x)));
const warm = (u: number) => (softClip(u + 0.25) - 0.245465) / 0.946319;

/** The drawn wave, COLS columns of −1 … 1, through the chip, the filter and the boost. */
export function waveColumns(values: ParamValues, cycles = CYCLES, keyHz = 130.8): number[] {
  const n = COLS * SUB;
  const interval = 2 ** ((num(values.interval, 12) + num(values.fine, 0) / 100) / 12);
  const sync = values.sync === 'on';
  const mode = Math.max(0, FILTER_MODES.findIndex((m) => m.value === String(values.filterMode ?? 'off')));
  const chip6581 = String(values.chip ?? '6581') === '6581';
  // The filter runs at the picture's own rate: n samples over the drawn cycles of the key.
  const fs = (keyHz * n) / cycles;
  const knob = Math.max(30, Math.min(12000, num(values.cutoff, 12000)));
  // The 6581 reads the knob's travel through a smoothstep onto 220 Hz … 12 kHz, as the .dsp does.
  const travel = Math.log(knob / 30) / Math.log(400);
  const cutoff = chip6581 ? 220 * (12000 / 220) ** (travel * travel * (3 - 2 * travel)) : knob;
  const res = num(values.resonance, 0) / 100;
  const g = Math.tan((Math.PI * Math.min(cutoff, fs * 0.45)) / fs);
  const k = 2 - (chip6581 ? 1.67 : 1.9) * res;
  const boost = num(values.boost, 0);
  const drive = 10 ** (boost / 20);
  let s1 = 0;
  let s2 = 0;
  const out: number[] = [];
  // One pre-roll pass, then the drawn one, so the filter has settled.
  for (let pass = 0; pass < 2; pass += 1) {
    for (let j = 0; j < n; j += 1) {
      const t = (j / n) * cycles;
      const master = frac(t);
      const p = sync ? frac(master * interval) : master;
      let x = chipWave(values, p, frac(t * interval), Math.floor(t));
      if (mode > 0) {
        // The 6581 clips what goes into its filter; its leak is the unclipped mix, as in the .dsp.
        const dry = x;
        if (chip6581) x = softClip(1.5 * x) / 1.5;
        const v1 = (s1 + g * (x - s2)) / (1 + g * (g + k));
        const v2 = s2 + g * v1;
        s1 = 2 * v1 - s1;
        s2 = 2 * v2 - s2;
        const lp = v2;
        const bp = k * v1;
        const hp = x - k * v1 - v2;
        x = [x, lp, bp, hp, lp + hp][mode] + (chip6581 ? 0.01 * dry : 0);
      }
      if (boost > 0) x = (1 - Math.min(1, boost)) * x + Math.min(1, boost) * warm(drive * x) / Math.sqrt(drive);
      if (pass === 1) out.push(x);
    }
  }
  const cols: number[] = [];
  for (let c = 0; c < COLS; c += 1) {
    let sum = 0;
    for (let j = 0; j < SUB; j += 1) sum += out[c * SUB + j];
    cols.push(Math.max(-1, Math.min(1, sum / SUB)));
  }
  return cols;
}

export function sidScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false } = options;
  const context = options.context ?? {};
  const note = bypassed ? null : context.note ?? null;
  const t = note?.t ?? 0;
  const w = waveOf(values);
  const mode = FILTER_MODES.find((m) => m.value === String(values.filterMode ?? 'off')) ?? FILTER_MODES[0];
  const boost = num(values.boost, 0);
  // The note's level in quarters (few distinct looks); at rest the wave stands at full.
  const amp = note
    ? Math.ceil(adsrLevel(num(values.attack, 2), num(values.decay, 300), num(values.sustain, 100), num(values.release, 200), t, note.off,
      [num(values.attackCurve, 0), num(values.decayCurve, 0), num(values.releaseCurve, 0)]) * 4) / 4
    : 1;
  // The chip arpeggio: while a note sounds, its step sets how many cycles the window holds.
  const offsets = [0, num(values.arp2, 0), num(values.arp3, 0), num(values.arp4, 0)];
  const arp = offsets.some((o) => o > 0);
  const stepNow = note && arp ? Math.floor(t * num(values.arpSpeed, 50)) % 4 : 0;
  const cycles = CYCLES * 2 ** (offsets[stepNow] / 12);
  const cols = waveColumns(values, cycles);
  const plain = w.value === 'pulse' && num(values.pulseWidth, 50) === 50 && mode.value === 'off' && boost === 0
    && values.ring !== 'on' && values.sync !== 'on' && !arp;

  const scene = ({ half, unit }: ModuleScreenSceneFrame): ModuleScreenSceneItem[] => {
    // A point on the glass: u across, v up, both 0 … 1.
    const onGlass = (u: number, v: number): [number, number] =>
      [GLASS.at[0] + GLASS.across[0] * u + GLASS.up[0] * v, GLASS.at[1] + GLASS.across[1] * u + GLASS.up[1] * v];
    const items: ModuleScreenSceneItem[] = [
      // The rails: Width the number, Boost the meter.
      ...screenNumeral(String(Math.round(num(values.pulseWidth, 50))), half, unit, !plain),
      ...screenMeter(half, unit, boost / 24, { lit: boost > 0 }),
      ...OUTLINE.map((line): ModuleScreenSceneItem => ({ pts: line, ink: 'fg', w: 1.2 })),
      ...FAINT.map((line): ModuleScreenSceneItem => ({ pts: line, ink: 'muted', w: 1, op: 0.6 })),
    ];
    // The keys: each row a dashed line, a dash a key; the space bar and the function keys.
    for (const [a, b] of KEY_ROWS) items.push({ pts: [a, b], ink: 'muted', w: 2.4, op: 0.7, dash: '3 1.5' });
    items.push({ pts: SPACE, ink: 'muted', w: 2.4, op: 0.7 });
    items.push({ pts: FKEYS, ink: 'muted', w: 2.4, op: 0.7, dash: '3 2.5' });
    // The note sounding lights its key: its pitch class along a row, its octave picks the row.
    if (note?.key !== undefined && note.off === null) {
      const [a, b] = KEY_ROWS[Math.max(0, Math.min(3, Math.floor(note.key / 12) - 3))];
      const u = ((note.key % 12) + 0.5) / 12;
      const c: [number, number] = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      items.push({ pts: [[c[0] - 0.012, c[1]], [c[0] + 0.012, c[1]]], ink: 'accent', w: 3 });
    }
    // The wave on the glass, in steps: across a column, then up or down to the next.
    const level = (v: number) => 0.5 + (Math.round(((v + 1) / 2) * (LEVELS - 1)) / (LEVELS - 1) * 2 - 1) * 0.36 * amp;
    const pts: [number, number][] = [];
    cols.forEach((v, c) => {
      const y = level(v);
      const ua = 0.05 + (0.9 * c) / COLS;
      const ub = 0.05 + (0.9 * (c + 1)) / COLS;
      pts.push(onGlass(ua, y), onGlass(ub, y));
    });
    items.push({ pts: [onGlass(0.05, 0.5), onGlass(0.95, 0.5)], ink: 'fg', w: 1, op: 0.15 });
    items.push({ pts, ink: note ? 'accent' : 'fg', w: 1.3 });
    // The pulse's width: a gate under each cycle, at the glass's foot (where the pulse is high).
    if (w.pulse) {
      const pw = Math.max(0.01, Math.min(0.99, num(values.pulseWidth, 50) / 100));
      for (let c = 0; c < cycles; c += 1) {
        const a = 0.05 + (0.9 * (c + 1 - pw)) / cycles;
        const b = Math.min(0.95, 0.05 + (0.9 * (c + 1)) / cycles);
        if (a < 0.95) items.push({ pts: [onGlass(a, 0.07), onGlass(b, 0.07)], ink: 'accent', w: 1.6 });
      }
    }
    // The joystick: the stick leans forward with the mod wheel; its fire button lights at a strike.
    const lean = (context.wheel ?? 0) * 3;
    const top: [number, number] = [STICK[0] + UP[0] * 6 + OUT[0] * lean, STICK[1] + UP[1] * 6 + OUT[1] * lean];
    items.push({ pts: [STICK, top], ink: 'fg', w: 2 });
    items.push({ c: top, r: 3, fill: 'fg', ink: 'none' });
    const struck = !!note && note.off === null && t < 0.2;
    items.push({ c: FIRE, r: 2.6, fill: struck ? 'accent' : 'muted', ink: 'none', ...(struck ? {} : { fillOp: 0.6 }) });
    return items;
  };

  const chip = String(values.chip ?? '6581');
  return {
    label: w.name,
    state: bypassed ? 'bypassed' : plain ? 'neutral' : 'engaged',
    stateLabel: mode.value === 'off' ? 'Filter off' : `${chip} · ${mode.name}`,
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    readouts: [
      { label: 'Chip', value: chip, tone: 'accent' },
      arp ? { label: 'Arp', value: offsets.join(' · ') }
        : values.sync === 'on' || values.ring === 'on'
          ? { label: values.sync === 'on' ? 'Sync' : 'Ring', value: `+${num(values.interval, 12).toFixed(2)} st` }
          : { label: 'Voices', value: String(num(values.polyphony, 3)) },
    ],
  };
}
