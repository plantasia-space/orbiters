import { MODULE_MANIFEST } from './manifest';
import { monitorScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/midiMonitor.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as MIDI_MONITOR_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const midiMonitorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: monitorScreen,
  picture: true,
  // Its picture: a keyboard of up to six octaves.
  // The keys show a note until its key goes up, and the Log lists the key-ups too.
  notesReleased: true,
  // Its context carries every message at its place, and the bend and mod wheel.
  readsMessages: true,
  // It never moves a key.
  routeNote: (_values: ParamValues, _context: PanelContext, note: RoutedNote) => note,
});

export default midiMonitorModule;
