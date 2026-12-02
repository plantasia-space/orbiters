import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/hybridDrumSynth.meta.js';
import type { ParamValues } from '../../../schema';
import type { Keymap } from '../../../../notes/keyNames';
import { PAD_COUNT, PADS, kitPads, padKey, padType } from './voice';
import { hybridDrumScreen, padShort } from './screen';

export { MODULE_MANIFEST as HYBRID_DRUM_MANIFEST } from './manifest';
export { swapPads } from './voice';

const PADS_1_16 = Array.from({ length: PAD_COUNT }, (_, i) => i + 1);
const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
/** −60 dB reads "off" on a layer's level. */
const dbOff = (v: number) => (v <= -60 ? 'off' : `${sign(v)}${Math.abs(v).toFixed(1)} dB`);
/** Equal-power pan: L 30 · C · R 30. */
const pan = (v: number) => (Math.round(v) === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.abs(Math.round(v))}`);
const times = (v: number) => `${v.toFixed(v < 1 ? 3 : 2)} ×`;

/**
 * The kit's keys (instruments standard §4): the Drum Sequencer's sixteen GM keys in pad order. A pad
 * keeping its default type reads GM's name (the layout fills it); another type reads the type's. An
 * Empty pad is left out: its key reads as a note name, silent.
 */
function keymap(values: ParamValues): Keymap {
  return {
    kind: 'kit',
    layout: 'gm-drums',
    keys: PADS_1_16.filter((pad) => padType(values, pad).id !== 'empty').map((pad) => {
      const t = padType(values, pad);
      const own = t.id === PADS[pad - 1].type;
      return { key: PADS[pad - 1].key, ...(own ? {} : { name: t.name }), short: padShort(values, pad) };
    }),
  };
}

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const hybridDrumSynthModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  kit: kitPads,
  keymap,
  screen: hybridDrumScreen,
  picture: true,
  formats: Object.freeze(Object.fromEntries(PADS_1_16.flatMap((pad) => [
    [padKey('body', pad), dbOff],
    [padKey('noise', pad), dbOff],
    [padKey('pan', pad), pan],
    [padKey('decay', pad), times],
  ]))),
});

export default hybridDrumSynthModule;
