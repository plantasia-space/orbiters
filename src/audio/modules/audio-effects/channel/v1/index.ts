import { MODULE_MANIFEST, SEND_DIMENSIONS, sendKey } from './manifest';
import { dbTxt, panTxt, channelScreen } from './screen';
import type { PanelContext } from '../../../schema';

export { MODULE_MANIFEST as CHANNEL_MANIFEST, OFF_DB, SEND_DIMENSIONS, sendKey } from './manifest';
export { dbTxt, panTxt } from './screen';

/** The Moon channel: the Channel on a Moon dimension (Level, Pan, Solo, Mute); anywhere else, the World's. */
const inMoon = (context: PanelContext) => context.body === 'moon';
/** The Moon's dimensions a World channel sends to: those that are on; a host that doesn't say shows them all. */
const dimensionsOf = (context: PanelContext): readonly string[] => (inMoon(context) ? [] : context.moonDimensions ?? SEND_DIMENSIONS);
const hasMoon = (context: PanelContext) => dimensionsOf(context).length > 0;

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const channelModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  screen: channelScreen,
  // Its picture: The signal flow.
  picture: true,
  formats: Object.freeze({
    level: dbTxt,
    pan: panTxt,
    ...Object.fromEntries(SEND_DIMENSIONS.map((dimension) => [sendKey(dimension), dbTxt])),
  }),
  named: (context: PanelContext) => (inMoon(context) ? 'Moon channel' : 'World channel'),
  // A send shows only for a Moon dimension that is on; Pre/Post only with a Moon; Pan only in the Moon.
  placed: Object.freeze({
    pan: inMoon,
    tap: hasMoon,
    ...Object.fromEntries(SEND_DIMENSIONS.map((dimension) => [sendKey(dimension), (context: PanelContext) => dimensionsOf(context).includes(dimension)])),
  }),
  titles: Object.freeze({ level: (context: PanelContext) => (inMoon(context) ? 'Level and pan' : hasMoon(context) ? 'Level and sends' : 'Level') }),
});

export default channelModule;
