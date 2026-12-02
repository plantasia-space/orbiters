import { MODULE_MANIFEST } from './manifest';
import { saturatorScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/saturator.meta.js';

export { MODULE_MANIFEST as SATURATOR_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const saturatorModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  // Its picture: the Bend.
  picture: true,
  screen: saturatorScreen,
  // Two groups come to about 290 px: the room left goes to the screen.
  width: 340,
});

export default saturatorModule;
