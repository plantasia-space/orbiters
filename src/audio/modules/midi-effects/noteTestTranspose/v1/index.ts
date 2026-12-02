import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/noteTestTranspose.meta.js';
import type { ParamValues } from '../../../../../rack/types';
import type { RoutedNote } from '../../../schema';

/**
 * The module definition (MODULE_DESIGN_STANDARD.md §9). Test only: see the manifest. Built in a pure
 * call, so a production build, which never offers it, drops it with its artifact.
 */
const define = () => Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  // Its .dsp's arithmetic: the key plus Transpose, held inside 0 … 127.
  routeNote: (values: ParamValues, _context: unknown, note: RoutedNote) =>
    ({ key: Math.min(127, Math.max(0, note.key + (Number(values.semitones) || 0))), vel: note.vel }),
});
export const noteTestTransposeModule = /*#__PURE__*/ define();

export default noteTestTransposeModule;
