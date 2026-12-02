/**
 * `lib/ps_scales.lib`, the scales a note module can name, written from `SCALES` (src/sync/tonality.ts)
 * so the list has one source. The library is committed; `tests/audio/notes/scalesLib.test.ts` fails
 * when it and `SCALES` disagree, and rewrites it with `UPDATE_SCALES_LIB=1`.
 */
import { SCALE_IDS, scaleMask } from '../../../../sync/tonality';

export function scalesLibSource(): string {
  const masks = SCALE_IDS.map((id) => `${scaleMask(id)}`);
  const names = SCALE_IDS.map((id, i) => `//   ${String(i).padStart(2)} ${id}`).join('\n');
  return `//################################## ps_scales.lib ########################################
// GENERATED from SCALES in src/sync/tonality.ts by src/audio/modules/engines/faust/scalesLib.ts.
// Do not edit: change SCALES, then run UPDATE_SCALES_LIB=1 npx vitest run tests/audio/notes/scalesLib.test.ts
//
// The ${SCALE_IDS.length} scales, in SCALES order, as 12-bit masks of semitones above the root (bit i =
// interval i). \`mask(i)\` for the scale at index i; an index past the list is 0.
//
${names}
//##########################################################################################

declare name "ps_scales";
declare version "1.0.0";
declare author "Plantasia Space";

ba = library("basics.lib");

COUNT = ${SCALE_IDS.length};
mask(i) = (${masks.join(', ')}) : ba.selectn(COUNT, i);
`;
}
