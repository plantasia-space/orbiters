/** Register app controls with the library's contextual hints, including dynamically mounted panels. */
import { useSyncExternalStore } from 'react';
import { attachControlTooltip, detachControlTooltip, refreshControlTooltip, isControlTooltipsEnabled } from '../../controlTooltips';

/** Register every not-yet-registered control button + knob under `root`. Cheap to re-run: the
 *  `:not([data-tooltip-role])` filter means only NEW controls are touched. */
function registerControls(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('button:not([data-tooltip-role]):not([data-slot="tooltip-trigger"]):not([data-hint-ignore])').forEach((el) => {
    attachControlTooltip(el, 'button');
  });
  root.querySelectorAll<HTMLElement>('[data-slot="knob"]:not([data-tooltip-role])').forEach((el) => {
    attachControlTooltip(el, 'knob');
  });
  // The lib arrow Switch + Slider are canvas controls, NOT <button> — the Cosmic LFO ×0.5/×2
  // multiplier kicks, the cosmic/sensor enable hexagons, and the premix fader. Register them as
  // `button`-role so they get a hover tooltip too (text from their aria-label).
  // Anything else that says what it does (a value box, a table cell, a padlock) gets its tooltip too.
  root
    .querySelectorAll<HTMLElement>('[data-slot="switch"]:not([data-tooltip-role]), [data-slot="slider"]:not([data-tooltip-role]), [data-hint]:not([data-tooltip-role]):not([data-hint-ignore])')
    .forEach((el) => {
      attachControlTooltip(el, 'button');
    });
}

export function registerControlTooltips(root: HTMLElement): () => void {
  registerControls(root);
  const disposeRoot = () => root.querySelectorAll<HTMLElement>('[data-tooltip-role]').forEach(detachControlTooltip);
  if (typeof MutationObserver === 'undefined') return disposeRoot;
  // Only labels and structural changes are observed; playback data-active ticks do not trigger scans.
  // Detached controls are disposed immediately, and new controls register at most once per frame.
  let frame = 0;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') refreshControlTooltip(record.target as HTMLElement);
      record.removedNodes.forEach(node => {
        if (!(node instanceof HTMLElement) || node.isConnected) return;
        detachControlTooltip(node);
        node.querySelectorAll<HTMLElement>('[data-tooltip-role]').forEach(detachControlTooltip);
      });
    }
    // A new control, or an element that only now says what it does (a hint that comes with a lock).
    const fresh = records.some(record => record.type === 'childList'
      || (record.attributeName === 'data-hint' && !(record.target as HTMLElement).hasAttribute('data-tooltip-role')));
    if (!fresh || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      registerControls(root);
    });
  });
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'data-hint', 'data-tooltip-key', 'title'] });
  return () => {
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
    disposeRoot();
  };
}

function subscribeTooltipsEnabled(onChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  window.addEventListener('orbiters:tooltips-changed', onChange);
  return () => window.removeEventListener('orbiters:tooltips-changed', onChange);
}

/** The current tooltips-enabled flag, re-rendering on the `orbiters:tooltips-changed` signal. */
export function useTooltipsEnabled(): boolean {
  return useSyncExternalStore(
    subscribeTooltipsEnabled,
    () => isControlTooltipsEnabled(),
    () => true,
  );
}
