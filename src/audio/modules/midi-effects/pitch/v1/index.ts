import { MODULE_MANIFEST } from './manifest';
import { pitchOut } from './notes';
import { blockedNow, pitchScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/pitch.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as PITCH_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const pitchModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: pitchScreen,
  picture: true,
  // The Range light: Block just dropped a note.
  flashes: Object.freeze({ range: blockedNow }),
  routeNote: (values: ParamValues, context: PanelContext, note: RoutedNote) => {
    const o = pitchOut(values, context.tonality, note.key);
    return o.blocked ? null : { key: o.key, vel: note.vel };
  },
});

export default pitchModule;
