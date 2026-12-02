import { MODULE_MANIFEST, USER_SCALE } from './manifest';
import { scaleInUse, scaleOut } from './notes';
import { scaleScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/scale.meta.js';
import { isScaleId, scaleMask } from '../../../../../sync/tonality';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as SCALE_MANIFEST } from './manifest';

/** Keys shows the scale in use, and the notes leaving Scale; it edits only User. */
const keys = (values: ParamValues, context: PanelContext) => {
  const u = scaleInUse(values, context.tonality);
  const held = (context.notesIn ?? []).filter((note) => note.age < 0.9)
    .map((note) => scaleOut(values, context.tonality, note.k)).filter((o) => !o.blocked).map((o) => ((o.key % 12) + 12) % 12);
  return { root: u.root, mask: u.mask, editable: u.user, held };
};

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const scaleModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: scaleScreen,
  picture: true,
  // Its own Root beside Keys needs the room (following, the controls need about 300).
  width: 380,
  keys: Object.freeze({ userScale: keys }),
  captions: Object.freeze({
    userScale: (values: ParamValues, context: PanelContext) => {
      const u = scaleInUse(values, context.tonality);
      return u.follow ? `Following: ${u.name}` : u.name;
    },
  }),
  // Choosing User starts from the scale shown.
  alsoSets: Object.freeze({
    scale: (value: string, values: ParamValues): ParamValues =>
      (value === USER_SCALE && values.scale !== USER_SCALE ? { userScale: scaleMask(isScaleId(values.scale) ? values.scale : 'major') } : {}),
  }),
  routeNote: (values: ParamValues, context: PanelContext, note: RoutedNote) => {
    const o = scaleOut(values, context.tonality, note.key);
    return o.blocked ? null : { key: o.key, vel: note.vel };
  },
});

export default scaleModule;
