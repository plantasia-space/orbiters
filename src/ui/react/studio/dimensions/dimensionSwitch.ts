/**
 * @file src/ui/react/studio/dimensions/dimensionSwitch.ts
 * @description Switching a body's dimension on or off, for every place that does it (the Dimensions
 * tab's cards, the World channel's menu): the routing rules' check, the pick that follows, and the hint
 * when it can't flip now.
 */
import { getT } from '../../../../i18n/index';
import notifications from '../../../../core/AppNotifications';
import { enableProblem, enabledOf } from './routingPresets';
import { DIMENSIONS, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import type { OptionalBody } from '../../../../rack/bodies';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

/** A string of the Dimensions tab's, or its English default (filled in the same way) before the strings load. */
export const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  (getT()(`studio.dimensions.${key}`, { defaultValue, ...options }) as string) ||
  defaultValue.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''));

/** How long a switch's hint shows; the same hint pressed again meanwhile is not stacked. */
const HINT_MS = 3000;
let lastHint = { text: '', at: 0 };
const showHint = (text: string) => {
  const now = Date.now();
  if (text === lastHint.text && now - lastHint.at < HINT_MS) return;
  lastHint = { text, at: now };
  notifications.showToast(text.charAt(0).toUpperCase() + text.slice(1), 'info', HINT_MS);
};

/**
 * A dimension's switch: on, it is picked to work on; off while picked, the one before it is. One that
 * can't flip now says why, once, as a hint (the cards carry no standing notes). Every place that
 * switches a dimension (the cards, the World channel's menu) goes through here.
 */
export function switchDimension(session: Session, body: BodyKey, id: DimensionId, on: boolean) {
  const rack = session.docStore.getSnapshot().doc.rack as Rack | undefined;
  // A Moon's or a Star's I is the body's own switch: on adds it, off (its last dimension on) removes it.
  if (body !== 'world' && id === 'I') {
    const count = enabledOf(rack, body).length;
    if (on ? count === 0 : count === 1) {
      switchBody(session, body, on);
      return;
    }
  }
  const problem = enableProblem(rack, body, id, on);
  if (!problem) {
    const stage = session.view.getSnapshot().stage;
    session.setDimensionEnabled({ body, dimension: id, enabled: on });
    // The pick follows on the body being worked on only: picking moves the view to its body, and from
    // another body's rack the view stays. That body may keep an off pick: the drawer offers to enable it.
    if (stage.body !== body) return;
    const index = DIMENSIONS.indexOf(id);
    if (on) session.selectDimension(id);
    else if (DIMENSIONS.indexOf(stage.dimension[body]) >= index) session.selectDimension(DIMENSIONS[index - 1]);
    return;
  }
  const count = enabledOf(rack, body).length;
  // Named in full: "Enable Dimension II first".
  const name = (of: DimensionId) => tr('dimension', 'Dimension {{id}}', { id: of });
  const hint =
    problem === 'notNext' || problem === 'noBody' ? tr('enableFirst', 'enable {{id}} first', { id: name(DIMENSIONS[count]) })
    : problem === 'notLast' ? tr('disableFirst', 'switch off {{id}} first', { id: name(DIMENSIONS[count - 1]) })
    : problem === 'alwaysOn' ? tr('alwaysOnHint', '{{id}} is always on', { id: name(id) })
    : null;
  if (hint) showHint(hint);
}

/**
 * Add the Moon or the Star (its I is picked, to work on), or remove it with everything in it; one undo
 * step. Every place that adds or removes a body (the Dimensions tab's switch, a Channel's menu) goes
 * through here.
 */
export function switchBody(session: Session, body: OptionalBody, present: boolean) {
  const { stage, dimensionsView } = session.view.getSnapshot();
  const shown = dimensionsView === body || (dimensionsView === 'body' && stage.body === body);
  session.setBody({ body, present });
  // The Dimensions tab showing it follows: an added body becomes the picked one, a removed one shows
  // its page with the switch off (the stage goes back to the World).
  if (!shown) return;
  if (present) {
    session.selectBody(body);
    session.selectDimension('I');
    session.setDimensionsView('body');
  } else {
    session.setDimensionsView(body);
  }
}
