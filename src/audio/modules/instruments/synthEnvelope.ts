// The bends every envelope has (MODULE_DESIGN_STANDARD.md §3, instruments STANDARD §3.2): attack, decay
// and release, each −100 … 100 %, 0 straight, + fast at the start, − slow. The panel draws them as
// hollow handles on the envelope's segments (the design library's ModuleEnvelope `curves`); the
// engine plays the same quadratic (ps_synth.lib `adsr`, the lib's `curveShape`).

import { curveShape } from 'plantasia.space-design/react/module-components';

/** One segment's bend: a live % parameter the envelope draws, never a knob. */
export const envelopeCurve = (key: string, caption: string, description: string) => ({
  key, caption, unit: '%', type: 'float', min: -100, max: 100, default: 0, step: 1, precision: 0,
  curve: 'lin', display: 'signed', reactivity: 'live',
  mapping: { min: -60, equilibrium: 0, max: 60 }, description,
}) as const;

/** An envelope time as its readout shows it: ms, then seconds from one second on. */
export const timeText = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

/**
 * An envelope's three curve parameters, keys `<prefix>attackCurve` … (`fAttackCurve` for a prefix
 * of 'f'), and the keys for the group's `envelope.curves`.
 */
export function envelopeCurves(prefix = '', whose = 'The envelope\'s') {
  const key = (stage: string) => (prefix ? `${prefix}${stage[0].toUpperCase()}${stage.slice(1)}Curve` : `${stage}Curve`);
  const keys = [key('attack'), key('decay'), key('release')] as const;
  return {
    keys,
    params: [
      envelopeCurve(keys[0], 'Attack curve', `${whose} rise: + fast at the start, − slow. 0 is straight.`),
      envelopeCurve(keys[1], 'Decay curve', `${whose} fall to the sustain: + fast at the start, − slow. 0 is straight.`),
      envelopeCurve(keys[2], 'Release curve', `${whose} fall after the note ends: + fast at the start, − slow. 0 is straight.`),
    ] as const,
  };
}

/**
 * An ADSR's level at `t` seconds of a note let go at `off` (null while held); times in ms, sustain
 * 0 … 100, the attack, decay and release curves −100 … 100 (ps_synth.lib `adsr`, the lib's
 * `curveShape`).
 */
export function adsrLevel(
  attack: number, decay: number, sustain: number, release: number, t: number, off: number | null,
  curves: readonly [number, number, number] = [0, 0, 0],
): number {
  const A = Math.max(1, attack) / 1000;
  const D = Math.max(1, decay) / 1000;
  const R = Math.max(1, release) / 1000;
  const S = sustain / 100;
  const [ca, cd, cr] = curves.map((c) => c / 100);
  const held = (u: number) => (u < A ? curveShape(ca, u / A) : u < A + D ? 1 - (1 - S) * curveShape(cd, (u - A) / D) : S);
  if (off === null || t < off) return held(Math.max(0, t));
  return held(off) * (1 - curveShape(cr, (t - off) / R));
}
