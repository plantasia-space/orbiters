/**
 * @file src/ui/react/studio/shell/mountEditForbidden.tsx
 * @description Mounts `EditForbidden` on its own, for the boot that refuses edit mode before any app
 * exists. Returns the boot's app shape so Main can start and dispose it like any other.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'plantasia.space-design/styles.css';
import '../../orbitersUI.css';

import { hideLoadingScreen } from '../../../../boot/loadingScreen';
import { EditForbidden } from './EditForbidden';

export function mountEditForbidden(refusal: 'signin' | 'forbidden'): { start: () => void; dispose: () => void } {
  hideLoadingScreen();
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  root.render(
    <StrictMode>
      <EditForbidden signIn={refusal === 'signin'} />
    </StrictMode>,
  );
  return {
    start: () => {},
    dispose: () => {
      root.unmount();
      el.remove();
    },
  };
}
