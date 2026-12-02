/**
 * @file src/ui/react/regions/CaptureSizePanel.tsx
 * @description The size panel of a free-sizing capture window (the "Custom" capture format). The
 * window is the frame that gets recorded, so its size is set HERE, two ways that stay in sync:
 * dragging the window edges updates the width × height fields live, and typing a size resizes the
 * window (shrunk to fit the screen; the fields then show the real size). Record locks the size,
 * removes this panel from the frame and starts the capture — the panel never appears in the video.
 *
 * Mounted on its own root by `captureWindow.ts` (only in a free-sizing window, loaded on demand).
 * It is the lib's `Dialog`, portalled into the app's own portal scope (like every other dialog), so it
 * has the themed modal surface (no border), but NON-modal: nothing behind it is
 * blocked, and it has no close (the window's own close cancels the capture). The stylesheets are
 * imported here, so the panel can't render before its styles: loading this module brings them first.
 */
import { StrictMode, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import 'plantasia.space-design/styles.css';
import '../orbitersUI.css';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
} from 'plantasia.space-design/react';
import { CUSTOM_CAPTURE_MAX, CUSTOM_CAPTURE_MIN } from '../../../export/captureSettings';
import { getT } from '../../../i18n/index';

type Size = { width: number; height: number };

const PORTAL_SCOPE = '.orbiters-portal-scope';
/** How long to wait for the app's portal scope before showing the panel without it. */
const PORTAL_SCOPE_WAIT_MS = 15000;

export interface CaptureSizePanelProps {
  /** The window's inner size now, clamped and even. */
  readSize: () => Size;
  /** Resize the window to this size; returns the size it really gets (fitted to the screen). */
  applySize: (width: number, height: number) => Size;
  /** Lock this size and start recording. */
  onRecord: (size: Size) => void;
  /** Where to portal: the app's portal scope. */
  container?: HTMLElement | null;
}

export function CaptureSizePanel({ readSize, applySize, onRecord, container }: CaptureSizePanelProps) {
  const t = getT();
  const [width, setWidth] = useState(() => String(readSize().width));
  const [height, setHeight] = useState(() => String(readSize().height));
  // Set by typing, cleared by commit: a window resize must not overwrite a typed size, and a commit
  // without typing (focus then blur, or Record) must keep the window as it is, not snap it back.
  const dirty = useRef(false);

  useEffect(() => {
    const onResize = () => {
      if (dirty.current) return;
      const size = readSize();
      setWidth(String(size.width));
      setHeight(String(size.height));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [readSize]);

  const commit = () => {
    const size = dirty.current ? applySize(Number(width), Number(height)) : readSize();
    dirty.current = false;
    setWidth(String(size.width));
    setHeight(String(size.height));
    return size;
  };

  const fieldProps = {
    type: 'number',
    inputMode: 'numeric' as const,
    min: CUSTOM_CAPTURE_MIN,
    max: CUSTOM_CAPTURE_MAX,
    step: 2,
    onBlur: () => { commit(); },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') commit();
    },
  };

  return (
    <Dialog open modal={false}>
      <DialogContent
        data-ui-interactive
        data-capture-size-panel
        // The menus' gray surface (popover), not the dialog default (background = black).
        className="bg-popover"
        showCloseButton={false}
        // Stays open until Record: outside clicks and Escape don't dismiss it.
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        style={{ maxWidth: 'min(360px, calc(100% - 2rem))' }}
        // The app's own portal scope: what the Sensors dialog and the menus float in, so the panel
        // wears the same theme (surface, text, font) instead of the bare page's.
        container={container ?? undefined}
      >
        <DialogHeader>
          <DialogTitle>{t('captureWindow.sizeTitle')}</DialogTitle>
          <DialogDescription>{t('captureWindow.sizeDescription')}</DialogDescription>
        </DialogHeader>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <Field label={t('capture.customWidth')} htmlFor="orbiters-capture-window-width">
            <Input id="orbiters-capture-window-width" value={width} onChange={(e) => { dirty.current = true; setWidth(e.target.value); }} {...fieldProps} />
          </Field>
          <Field label={t('capture.customHeight')} htmlFor="orbiters-capture-window-height">
            <Input id="orbiters-capture-window-height" value={height} onChange={(e) => { dirty.current = true; setHeight(e.target.value); }} {...fieldProps} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="successOutlined" style={{ width: '100%' }} onClick={() => onRecord(commit())}>
            {t('capture.recordCta')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Call `run` with the app's portal scope once the play UI has mounted it (or null after a wait). */
function whenPortalScope(run: (scope: HTMLElement | null) => void): () => void {
  const find = () => document.querySelector<HTMLElement>(PORTAL_SCOPE);
  const now = find();
  if (now) {
    run(now);
    return () => {};
  }
  const observer = new MutationObserver(() => {
    const scope = find();
    if (!scope) return;
    stop();
    run(scope);
  });
  const timer = setTimeout(() => { stop(); run(null); }, PORTAL_SCOPE_WAIT_MS);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }
  observer.observe(document.body, { childList: true, subtree: true });
  return stop;
}

/** Mount the panel on its own root, inside the app's theme scope; returns the unmount. */
export function mountCaptureSizePanel(props: CaptureSizePanelProps): () => void {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const cancelWait = whenPortalScope((container) => {
    root.render(
      <StrictMode>
        <CaptureSizePanel {...props} container={container} />
      </StrictMode>,
    );
  });
  return () => {
    cancelWait();
    root.unmount();
    el.remove();
  };
}
