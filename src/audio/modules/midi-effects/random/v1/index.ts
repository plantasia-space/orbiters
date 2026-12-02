import { MODULE_MANIFEST } from './manifest';
import { dreamScreen, movedNow } from './screen';
import GENERATED from '../../../engines/faust/generated/random.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as RANDOM_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const randomModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: dreamScreen,
  picture: true,
  // Its screen compares each note in with the same note out.
  readsNotesOut: true,
  // The Draw light: the last note was moved (read from the taps).
  flashes: Object.freeze({ draw: movedNow }),
  formats: Object.freeze({ chance: (value: number) => `${Math.round(value)} %` }),
  // Chance 0 % is the identity; above it the note passes unchanged: which notes move is the unit's
  // own draw (from the beat each note started on, which only the unit sees), so the tap after it shows them.
  routeNote: (_values: ParamValues, _context: PanelContext, note: RoutedNote) => note,
});

export default randomModule;
