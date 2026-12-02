/**
 * @file src/world/performanceBackdrop.ts
 * @description What performance mode leaves where the planet was: black.
 *
 * The mode stops the 3D, and the scene it stops drew the sky across this whole box. With nothing
 * in its place the page shows through. Inside this app the frame underneath is black anyway and its
 * absence never shows, but in an EMBEDDING host it is the host's own background, and under a light
 * theme the orbiter's interface — drawn to sit on a dark scene — goes white-on-white. So the black
 * is a thing this paints, not a thing it leaves behind.
 *
 * Nothing is drawn on it and nothing here runs on a clock: one element goes up when the mode goes
 * on and comes down when it goes off.
 *
 * The container is LENT — a realm voice's cell, or the single orbiter's canvas frame — and is left
 * exactly as it was found, for the same reason `noRenderHost` will not touch cell DOM: the interface
 * in that box is what the mode leaves the person with, and it must survive every toggle.
 */

export interface PerformanceBackdrop {
  /** Whether the 3D is off for this voice. The mode's own seam owns this — see the scene profile. */
  setEnabled(value: boolean): void;
  dispose(): void;
}

/**
 * @param opts.container the element to cover. A realm voice's cell, or the frame the single
 *   orbiter's 3D canvas lives in. Borrowed, never modified.
 */
export function createPerformanceBackdrop(
  { container }: { container?: HTMLElement | null } = {},
): PerformanceBackdrop {
  const host =
    container && typeof container.appendChild === 'function' && typeof document !== 'undefined'
      ? container
      : null;

  let layer: HTMLDivElement | null = null;
  let disposed = false;
  /**
   * Whether WE gave the borrowed container its positioning context. The cell is lent and outlives
   * every voice in it, so an inline style left behind would change the containing block for whoever
   * mounts there next — the promise to leave it as found has to cover its style too, not just its
   * children.
   */
  let wroteContainerPosition = false;

  function mount() {
    if (layer || !host) return;
    const box = document.createElement('div');
    box.className = 'orb-performance-backdrop';
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = [
      'position:absolute',
      'inset:0',
      'z-index:1',
      'pointer-events:none',
      'background:#000',
    ].join(';');

    // The box is positioned against the container, so the container has to be a positioning
    // context. The realm's cells and the single orbiter's frame both already are; a stage that is
    // not gets told, the same way the per-tile load overlay does it.
    try {
      if (typeof window !== 'undefined' && window.getComputedStyle(host).position === 'static') {
        host.style.position = 'relative';
        wroteContainerPosition = true;
      }
    } catch {
      // A container we cannot measure is still one we can cover.
    }
    host.appendChild(box);
    layer = box;
  }

  /**
   * Takes the black down and gives the container's positioning back, if WE were the ones who wrote
   * it. Done on every toggle off and not only on dispose: the mode is toggled far more often than a
   * voice is destroyed, and in between the cell is the interface's alone again.
   */
  function unmount() {
    layer?.remove();
    layer = null;
    if (!wroteContainerPosition || !host) return;
    try {
      host.style.position = '';
    } catch {
      // A container that will not take a style back is one the voice no longer owns anyway.
    }
    wroteContainerPosition = false;
  }

  return {
    setEnabled(value) {
      if (disposed) return;
      if (value) mount();
      else unmount();
    },

    dispose() {
      disposed = true;
      unmount();
    },
  };
}
