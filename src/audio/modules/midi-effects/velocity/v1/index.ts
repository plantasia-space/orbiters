import { MODULE_MANIFEST } from './manifest';
import { velocityOut } from './curve';
import { curveScreen } from './screen';
import GENERATED from '../../../engines/faust/generated/velocity.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as VELOCITY_MANIFEST } from './manifest';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const velocityModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: curveScreen,
  formats: Object.freeze({
    random: (value: number) => (Math.round(value) ? `±${Math.round(value)}` : '0'),
  }),
  // The curve and Gate; the Random offset is the unit's own draw, so the tap after it shows it.
  routeNote: (values: ParamValues, _context: PanelContext, note: RoutedNote) => {
    // No velocity to judge (a key named on its own): it passes.
    if (note.vel === null) return note;
    const vel = velocityOut(values, note.vel);
    return vel === null ? null : { key: note.key, vel };
  },
});

export default velocityModule;
