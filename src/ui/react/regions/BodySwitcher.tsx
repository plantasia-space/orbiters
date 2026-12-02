/**
 * @file src/ui/react/regions/BodySwitcher.tsx
 * @description The body switcher — Star, Moon and World — at the foot of the bottom-left VIEW rail,
 * under the dimensions. One control for play and the Studio: in play a pick takes the camera to that
 * body; a Studio stage (stageSlots.ts) hands in its own pick, which also picks the body it edits.
 *
 * The library's `BodySelector` (its bodies, order and glyphs), in its plain look: the rail's own
 * classes draw it exactly as the dimension buttons above it (the same cell, the same active state), so
 * the rail reads as one grid. Everything about the travel itself is the scene's: `world/cameraFocus.js`
 * holds only the choice, and `configureCameraAutomation` reads it every frame and owns the movement.
 * The Star's orbit is centred on its system's barycenter, so a binary or trinary is circled whole; a
 * world showing no star keeps the camera on the world.
 */
import { BODY_ORDER, BodySelector } from 'plantasia.space-design/react';

import { getT } from '../../../i18n/index';
import { useEngineCamera } from '../engine/EngineContext';
import { useEngineSnapshot } from '../engine/useEngineSubscription';
import type { CameraFocus } from '../engine/engineTypes';
import { useStageSlots } from './stageSlots';
import { useTriggerGroup } from '../parameters';
import { tutorialSignal } from '../../../utils/tutorialSignal';

export type BodyKey = CameraFocus;

/** A camera string, or its English default before the strings load. */
const tr = (key: string, defaultValue: string) => (getT()(`camera.${key}`, { defaultValue }) as string) || defaultValue;
/** Each body's name, the same wherever a body is named: the switcher, the Studio's Dimensions tab. */
export const BODY_LABEL: Record<BodyKey, () => string> = {
  world: () => tr('body.world', 'World'),
  moon: () => tr('body.moon', 'Moon'),
  star: () => tr('body.star', 'Star'),
};

/**
 * What each body is, in a DAW's words, for someone who knows one: its dimensions are tracks, the Moon's
 * return tracks fed by the World's sends, and the Star the main bus where both meet. The names stay ours.
 */
export const BODY_ROLE: Record<BodyKey, () => string> = {
  world: () => tr('role.world', 'tracks'),
  moon: () => tr('role.moon', 'return tracks'),
  star: () => tr('role.star', 'main bus'),
};
/** One dimension of the body, in the same words (a menu item adding or removing one). */
export const BODY_ROLE_ONE: Record<BodyKey, () => string> = {
  world: () => tr('roleOne.world', 'track'),
  moon: () => tr('roleOne.moon', 'return track'),
  star: () => tr('roleOne.star', 'main bus'),
};

/** A body's MIDI-learn id: one momentary trigger per body, as each dimension button has. */
export const bodyComponentId = (body: BodyKey) => `body-${body}`;

export function BodySwitcher() {
  const camera = useEngineCamera();
  const focus = useEngineSnapshot(camera, () => camera.getFocus());
  const studio = useStageSlots()?.bodies ?? null;

  const picked = studio ? studio.picked : focus;
  const pick = (body: BodyKey) => {
    if (studio) studio.pick(body);
    else camera.setFocus(body);
    if (body !== picked) tutorialSignal('orbiter-body-picked');
  };
  const enabled = (body: BodyKey) => (studio ? studio.enabled(body) : camera.available());
  const shown = (body: BodyKey) => studio?.shown?.(body) ?? true;
  const bodies = BODY_ORDER.filter(shown);
  // MIDI learn: a pad or key picks a body as a click does. Only the bodies drawn are targets, so one
  // shown later registers then.
  const getMidiProps = useTriggerGroup(
    bodies.map((body) => ({
      componentId: bodyComponentId(body),
      onTrigger: () => {
        if (enabled(body)) pick(body);
      },
      scope: 'GLOBAL' as const,
    })),
  );

  return (
    <BodySelector
      variant="plain"
      className="orbiters-react-ui__dimension-selector"
      buttonClassName="orbiters-react-ui__dim-btn"
      data-ui-interactive
      data-ui-react-region="body-switcher"
      data-tutorial="orbiter-bodies"
      aria-label={tr('bodies', 'Bodies')}
      bodies={bodies}
      value={picked}
      onValueChange={pick}
      isEnabled={enabled}
      labels={{ star: BODY_LABEL.star(), moon: BODY_LABEL.moon(), world: BODY_LABEL.world() }}
      // The tooltip says what it is in a DAW's words too ("Moon · return tracks").
      hint={(body) => `${BODY_LABEL[body]()} · ${BODY_ROLE[body]()}`}
      buttonProps={(body) => ({ ...getMidiProps(bodyComponentId(body)), 'data-shortcut': `orbiters.play.body.${body}` })}
    />
  );
}

export default BodySwitcher;
