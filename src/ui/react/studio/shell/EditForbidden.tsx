/**
 * @file src/ui/react/studio/shell/EditForbidden.tsx
 * @description What opens instead of the editor for an Orbiter this viewer may not edit: the design
 * library's `StatePage` in the platform's own neutral "not found" wording (as the main site shows
 * for any entity), with the way back to play mode and to creating an Orbiter of their own. Shown by
 * the boot when the API refuses the edit up front, and by the Studio when its own read is refused.
 * The class `dark` is only the default until the user's own mode is known.
 */
import { ArrowLeft } from 'lucide-react';
import { Button, StatePage } from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';

import { getT } from '../../../../i18n/index';
import { playModeHref } from '../../../../boot/editAccess';
import { studioChromeRef } from '../../../studioChromeTheme';
import { getLoginHref, getRootHref } from '../../../loginPrompt';

const tr = (key: string, defaultValue: string) => getT()(`editForbidden.${key}`, { defaultValue }) as string;

function goToPlayMode() {
  window.location.assign(playModeHref(window.location.href));
}

function signIn() {
  window.location.assign(getLoginHref(null, { returnTo: window.location.href }));
}

function createOrbiter() {
  window.location.assign(getRootHref('/release/orbiter/new'));
}

/** @param signIn the viewer is signed out, and may be the owner: offer sign-in, back to this page. */
export function EditForbidden({ signIn: offerSignIn = false }: { signIn?: boolean }) {
  // Studio chrome: it wears the user's preset and mode, as the editor it stands in for does.
  return (
    <div ref={studioChromeRef} className="orb-edit-forbidden dark">
      <StatePage
        icon={<Icon name="orbiter" aria-hidden />}
        title={tr('title', 'Orbiter Not Found')}
        description={tr('description', "The orbiter you're looking for doesn't exist or you don't have permission to edit it.")}
        actions={
          <>
            <Button variant="outline" onClick={goToPlayMode}>
              <ArrowLeft aria-hidden />
              {tr('back', 'Go Back')}
            </Button>
            <Button variant={offerSignIn ? 'outline' : 'default'} onClick={createOrbiter}>
              {tr('createNew', 'Create New Orbiter')}
            </Button>
            {offerSignIn && (
              <Button onClick={signIn}>{getT()('login.cta', { defaultValue: 'Login' }) as string}</Button>
            )}
          </>
        }
      />
    </div>
  );
}
