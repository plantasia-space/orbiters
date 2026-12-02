import { MODULE_MANIFEST } from './manifest';
import GENERATED from '../../../engines/faust/generated/noteTestArp.meta.js';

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
});
export const noteTestArpModule = /*#__PURE__*/ define();

export default noteTestArpModule;
