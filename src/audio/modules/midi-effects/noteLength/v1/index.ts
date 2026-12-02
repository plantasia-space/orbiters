import { MODULE_MANIFEST } from './manifest';
import { lengthsScreen } from './screen';
import { noteValueAt } from '../../../../notes/timing';
import { decayText, msText } from './lengths';
import GENERATED from '../../../engines/faust/generated/noteLength.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as NOTE_LENGTH_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const noteLengthModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: lengthsScreen,
  picture: true,
  // The screen draws each note past its key-up.
  notesReleased: true,
  formats: Object.freeze({
    rate: (value: number) => noteValueAt(value).id,
    timeMs: (value: number) => msText(value),
    decay: (value: number) => decayText(value),
  }),
  // It never moves a key: its lengths and Key up velocities exist only in time, and the tap after it
  // shows them.
  routeNote: (_values: ParamValues, _context: PanelContext, note: RoutedNote) => note,
});

export default noteLengthModule;
