import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/analogDrumSynth.meta.js';
import type { ParamValues } from '../../../schema';
import type { Keymap } from '../../../../notes/keyNames';
import { PADS, PAD_COUNT, kitPads, padKey, padName, padShort } from './pads';
import { ANALOG_DRUM_BODY } from './body';
import { analogDrumScreen } from './screen';

export { MODULE_MANIFEST as ANALOG_DRUM_MANIFEST } from './manifest';
export { PADS, PAD_COUNT, PAD_DEFAULTS, KIT_DEFAULTS, NAME_LENGTH, padName, padNow, padValue, padChoke, padBusy, padLanes, ampAt } from './pads';

const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`);
const SHAPES = ['Sine', 'Triangle', 'Saw', 'Square'];
/** The morph's readout: the shape it sits on, or the two it blends. */
export function shapeName(v: number): string {
  const x = Math.max(0, Math.min(100, v)) / 100 * 3;
  const i = Math.round(x);
  return Math.abs(x - i) < 0.04 ? SHAPES[i] : `${SHAPES[Math.floor(x)]}→${SHAPES[Math.ceil(x)].toLowerCase()}`;
}
const noise = (v: number) => (v <= 0 ? 'Tone' : v >= 100 ? 'Noise' : `${Math.round(v)} %`);
const mix = (v: number) => (v <= 0 ? 'Osc 1' : v >= 100 ? 'Osc 2' : `${Math.round(100 - v)}/${Math.round(v)}`);
const pan = (v: number) => (Math.round(v) === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.abs(Math.round(v))}`);
const signed = (digits: number, unit: string) => (v: number) => `${sign(v)}${Math.abs(v).toFixed(digits)} ${unit}`;

const PER_PAD: Readonly<Record<string, (v: number) => string>> = {
  shape1: shapeName, shape2: shapeName, mix, noise, pan, pitchDecay: ms, fDecay: ms, attack: ms, hold: ms, decay: ms,
};

/**
 * The kit's keys (instruments standard §4): the sixteen pads on the Drum Sequencer's GM keys, each
 * named by the author (its `nameNN`), the short name its first six characters.
 */
function keymap(values: ParamValues): Keymap {
  return {
    kind: 'kit',
    layout: 'gm-drums',
    keys: PADS.map(({ n, key }) => ({ key, name: padName(values, n), short: padShort(values, n) })),
  };
}

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const analogDrumSynthModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  kit: kitPads,
  keymap,
  kitBody: ANALOG_DRUM_BODY,
  // The kit's rings, its corners: in the drawer beside the kit's sections, and in a monitor.
  screen: analogDrumScreen,
  picture: true,
  formats: Object.freeze({
    tune: signed(1, 'st'),
    tone: signed(1, 'oct'),
    highPass: signed(1, 'oct'),
    ...Object.fromEntries(Array.from({ length: PAD_COUNT }, (_, i) => i + 1).flatMap((pad) => Object.entries(PER_PAD).map(([base, format]) => [padKey(base, pad), format]))),
  }),
});

export default analogDrumSynthModule;
