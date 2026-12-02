// @vitest-environment jsdom
/**
 * What performance mode leaves where the planet was: black, and nothing else.
 *
 * The things worth pinning are the two promises the module makes — the black is up for as long as
 * the mode is on, and the lent container is handed back exactly as it was found.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createPerformanceBackdrop } from '../../src/world/performanceBackdrop';

function makeContainer() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

const layerIn = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.orb-performance-backdrop');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the performance-mode backdrop', () => {
  it('puts nothing up until the mode is on', () => {
    const container = makeContainer();
    createPerformanceBackdrop({ container });

    expect(container.children).toHaveLength(0);
  });

  it('covers the container in black while the mode is on', () => {
    const container = makeContainer();
    const backdrop = createPerformanceBackdrop({ container });

    backdrop.setEnabled(true);

    const layer = layerIn(container)!;
    expect(layer.style.background).toBe('rgb(0, 0, 0)');
    expect(layer.style.inset).toBe('0px');
    // The interface is layered over this box and has to stay reachable through it.
    expect(layer.style.pointerEvents).toBe('none');
  });

  it('draws nothing on the black — no canvas, no figure', () => {
    const container = makeContainer();
    const backdrop = createPerformanceBackdrop({ container });

    backdrop.setEnabled(true);

    expect(container.querySelector('canvas')).toBeNull();
    expect(layerIn(container)!.children).toHaveLength(0);
  });

  it('mounts one layer however many times it is told the mode is on', () => {
    const container = makeContainer();
    const backdrop = createPerformanceBackdrop({ container });

    backdrop.setEnabled(true);
    backdrop.setEnabled(true);

    expect(container.querySelectorAll('.orb-performance-backdrop')).toHaveLength(1);
  });

  it('takes the black down when the mode goes off', () => {
    const container = makeContainer();
    const backdrop = createPerformanceBackdrop({ container });

    backdrop.setEnabled(true);
    backdrop.setEnabled(false);

    expect(layerIn(container)).toBeNull();
  });

  it('leaves the lent container as found across every toggle', () => {
    const container = makeContainer();
    const kept = document.createElement('span');
    container.appendChild(kept);
    const backdrop = createPerformanceBackdrop({ container });

    for (let i = 0; i < 3; i += 1) {
      backdrop.setEnabled(true);
      // jsdom computes `static` for an unstyled div, so the module had to make it a positioning
      // context for its own layer.
      expect(container.style.position).toBe('relative');
      backdrop.setEnabled(false);
      expect(container.style.position).toBe('');
    }

    expect(Array.from(container.children)).toEqual([kept]);
  });

  it('does not touch positioning the container already had', () => {
    const container = makeContainer();
    container.style.position = 'absolute';
    const backdrop = createPerformanceBackdrop({ container });

    backdrop.setEnabled(true);
    backdrop.setEnabled(false);

    expect(container.style.position).toBe('absolute');
  });

  it('comes down on dispose and stays down', () => {
    const container = makeContainer();
    const backdrop = createPerformanceBackdrop({ container });
    backdrop.setEnabled(true);

    backdrop.dispose();
    backdrop.setEnabled(true);

    expect(layerIn(container)).toBeNull();
    expect(container.style.position).toBe('');
  });

  it('is a no-op without a container', () => {
    const backdrop = createPerformanceBackdrop({ container: null });

    expect(() => {
      backdrop.setEnabled(true);
      backdrop.setEnabled(false);
      backdrop.dispose();
    }).not.toThrow();
  });
});
