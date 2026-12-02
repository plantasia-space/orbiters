/**
 * The Subtractive Synth's screen, the Sheaf: twelve lines lying across the screen, frequency from
 * 20 Hz to 20 kHz (log) left to right, tied where the cutoff is. Left of the tie the lines are bright
 * (what passes); right of it they fade over the 24 dB slope (what is taken away), faster as the
 * resonance rises. Resonance pinches the knot tighter and lights the lines at it; the tie is one
 * accent tick per line. A note swells the bundle from the middle with the amp envelope, and while it
 * sounds the lines breathe in place with the oscillator (smooth for a saw, stepped toward the pulse,
 * grain for Noise, a slow swell on the lower lines for Sub). The filter envelope and the wheel on
 * Cutoff move the tie; the LFO only lets the knot breathe.
 *
 * The controls (the manifest's `screen`): Wave and Envelope in the label row, Release and Level in the
 * readouts row, and a crosshair over the Sheaf: Cutoff across, Resonance up.
 *
 * A picture, not the DSP: the maths here draws the sound, it doesn't model it.
 */
import { type ModulePanelScreen, type ModuleScreenSceneFrame, type ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import { formatHz } from '../../../panel';
import { connectionAt } from '../../../sections';
import { adsrLevel } from '../../synthEnvelope';

const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Number(value) : fallback);
const LOG2_20 = Math.log2(20);
const LOG2_20K = Math.log2(20000);
/** A cheap, repeatable hash, 0 … 1: the noise grain on the lines. */
const grain = (seed: number) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** What the mod wheel at `wheel` (0 … 1) does through the matrix: the LFO's depth (its Amount and the wheel's cell on it), and the cutoff's octaves. */
export function wheelFactors(values: ParamValues, wheel: number) {
  return {
    lfoDepth: Math.max(0, Math.min(1, (num(values.lfoAmount, 100) + num(values.m_wheel_lfo, 0) * wheel) / 100)),
    wheelCutoff: (num(values.m_wheel_cutoff, 0) / 100) * wheel * 5,
  };
}

const LINES = 12;

export function sheafScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const context = options.context ?? {};
  // Live notes and the transport's alike: the note feed says when one sounds (`playing` is the transport's).
  const note = options.bypassed ? null : context.note ?? null;
  const t = note?.t ?? 0;
  const wheel = wheelFactors(values, context.wheel ?? 0);
  const cutoff = num(values.cutoff, 20000);
  const res = num(values.resonance, 0) / 100;
  const envAmount = num(values.envAmount, 0);
  const amp = note ? adsrLevel(num(values.attack, 5), num(values.decay, 300), num(values.sustain, 100), num(values.release, 200), t, note.off,
    [num(values.attackCurve, 0), num(values.decayCurve, 0), num(values.releaseCurve, 0)]) : 0;
  const fEnv = note ? adsrLevel(num(values.fAttack, 2), num(values.fDecay, 400), num(values.fSustain, 0), num(values.fRelease, 300), t, note.off,
    [num(values.fAttackCurve, 0), num(values.fDecayCurve, 0), num(values.fReleaseCurve, 0)]) : 0;
  // Key tracking, as the DSP: an octave per octave of the note from C3, at 100 %.
  const keyTrack = num(values.m_key_cutoff, 0) / 100;
  const tracked = note?.key !== undefined ? keyTrack * (note.key - 60) / 12 : 0;
  const now = 2 ** Math.max(LOG2_20, Math.min(LOG2_20K, Math.log2(cutoff) + envAmount * fEnv + tracked + wheel.wheelCutoff));
  // The LFO's reach on the cutoff, as a share of the 4 octaves the picture draws.
  const lfo = note ? (wheel.lfoDepth * num(values.m_lfo_cutoff, 0) / 100 * 5 / 4) * connectionAt(values, context, 'lfo', t) : 0;
  const wave = num(values.wave, 0) / 100;
  const noise = num(values.noise, 0) / 100;
  const sub = num(values.sub, 0) / 100;
  // Nothing taken away: the cutoff at the top, with nothing to move it down (an envelope, key
  // tracking below C3, the LFO).
  const open = cutoff >= 19999 && res === 0 && !envAmount && tracked >= 0 && !num(values.m_lfo_cutoff, 0);

  const scene = ({ half }: ModuleScreenSceneFrame): ModuleScreenSceneItem[] => {
    const x0 = -half + 0.08;
    const x1 = half - 0.08;
    const W = x1 - x0;
    const xOf = (hz: number) => x0 + (W * Math.log(hz / 20)) / Math.log(1000);
    const tx = xOf(now);
    const cy = 0.5;
    const step = W / 72;
    // The bundle's half height: 0.2 … 0.8 of the screen at rest, out to its edges at a note's peak.
    const hb = 0.3 + 0.18 * (note ? amp : 0);
    const waist = hb * Math.max(0.06, 0.55 - 0.45 * res - 0.12 * lfo);
    // The 24 dB slope's fade, steeper with resonance, and how wide the knot pinches.
    const fade = (W / Math.log2(1000)) * (2.4 - 1.2 * res);
    const sig = W * (0.075 + 0.065 * (1 - res));
    const lines: ModuleScreenSceneItem[] = [];
    const lit: ModuleScreenSceneItem[] = [];
    const ticks: ModuleScreenSceneItem[] = [];
    for (let i = 0; i < LINES; i += 1) {
      const u = (i / (LINES - 1)) * 2 - 1;
      const seed = i * 1.618;
      const pts: [number, number][] = [];
      for (let x = x0; x <= x1 + 1e-6; x += step) {
        const d = x - tx;
        const pinch = Math.exp(-(d * d) / (2 * sig * sig));
        const spread = hb - (hb - waist) * pinch;
        const ph = x * 10 + seed;
        const ripple = wave < 0.5 ? Math.sin(ph) : Math.sign(Math.sin(ph)) * (0.4 + 1.2 * (wave - 0.5)) + Math.sin(ph) * (1 - 2 * (wave - 0.5)) * 0.6;
        const breath = note
          ? amp * (0.03 * ripple * Math.sin(t * 5 + seed * 2)
            + noise * 0.06 * (grain(Math.round(x * 40) + i * 31 + Math.floor(t * 8)) - 0.5)
            + (u > 0 ? sub * 0.05 * Math.sin(x * 2) * Math.sin(t * 2.5) : 0))
          : 0;
        pts.push([x, cy + u * spread + breath]);
      }
      // One line end to end: bright up to the tie, then fading over the slope.
      lines.push({ pts, ink: 'fg', w: 1, fade: [tx, tx + fade, 0.8, 0.07] });
      // Resonance lights the lines at the knot.
      if (res > 0.15 && Math.abs(u) < 0.35 + 0.4 * res) {
        const knot = pts.filter(([x]) => x >= tx - sig * 0.5 - step / 2 && x <= tx + sig * 0.5 + step / 2);
        if (knot.length > 1) lit.push({ pts: knot, ink: 'accent', w: 0.8 + 0.6 * res, op: 0.3 + 0.5 * res });
      }
      const ty = cy + u * waist;
      ticks.push({ pts: [[tx - 0.022, ty], [tx + 0.022, ty]], ink: 'accent', w: 1.2 + 1.2 * res, op: cutoff >= 19999 && !envAmount && !note ? 0.35 : 1 });
    }
    return [...lines, ...lit, ...ticks];
  };

  const moving = !!note && (envAmount !== 0 || wheel.wheelCutoff > 0);
  return {
    label: 'Sheaf',
    state: open ? 'neutral' : 'engaged',
    stateLabel: open ? 'Open · nothing taken away' : 'Low-pass · 24 dB/oct',
    range: { min: 0, max: 1 },
    layers: [],
    scene,
    readouts: [
      { label: 'Cutoff', value: formatHz(cutoff), tone: 'accent' },
      moving ? { label: 'Now', value: formatHz(now) } : { label: 'Resonance', value: `${Math.round(res * 100)} %` },
    ],
  };
}
