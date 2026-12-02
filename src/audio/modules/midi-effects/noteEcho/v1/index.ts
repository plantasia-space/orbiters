import { MODULE_MANIFEST } from './manifest';
import { bounceScreen } from './screen';
import { noteValueAt } from '../../../../notes/timing';
import { msText } from './echo';
import GENERATED from '../../../engines/faust/generated/noteEcho.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as NOTE_ECHO_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const noteEchoModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: bounceScreen,
  picture: true,
  formats: Object.freeze({
    rate: (value: number) => noteValueAt(value).id,
    timeMs: (value: number) => msText(value),
    repeats: (value: number) => `${Math.round(value)} ×`,
  }),
  // The dry note: the repeats exist in time, and the tap after the module shows them. With Input
  // Mute the key still sounds, as its repeats, while Level lets them out.
  routeNote: (values: ParamValues, _context: PanelContext, note: RoutedNote) =>
    (values.input === 'mute' && !(Number(values.level) > 0) ? null : note),
});

export default noteEchoModule;
