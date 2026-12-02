// @vitest-environment jsdom
/**
 * @file tests/react/panelLayers.test.ts
 * A running layer stays reachable after you leave the panel that started it.
 *
 * Leaving a panel does not turn anything off — the Cosmic LFO panel has no exit handler, and the
 * Sensors one only tears down when no axis is active. So an enabled LFO kept running while its
 * control was gone from the screen, and the only way to switch it off was to navigate back. These
 * pin the rule that replaced that: own panel → full, still enabled → the enable hexagon alone,
 * neither → nothing. One rule for every layer and every panel (Playback and the Cosmic LFO panel
 * included): what is on stays on screen. The jam panel's own toggles are the third layer.
 */
import React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createRoot } from 'react-dom/client';
import { EngineProvider } from '../../src/ui/react/engine/EngineContext';
import { usePanelLayers } from '../../src/ui/react/regions/usePanelLayers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => () => {};

/** A `sensors` surface whose axes are on exactly where `enabledAxes` says. */
function surface(enabledAxes: Loose) {
  return {
    isEnabled: (axis: Loose) => enabledAxes.includes(axis),
    subscribe: noop,
  };
}

/** An `lfo` surface whose axes' outputs are on exactly where `onAxes` says. */
function lfoSurface(onAxes: Loose) {
  return {
    isOn: (axis: Loose) => onAxes.includes(axis),
    subscribe: noop,
  };
}

/** Mount the hook against one panel + enabled-state combination and read what it decides. */
function layersFor({ action, cosmicOn = [], sensorsOn = [], togglesOn = false }: Loose) {
  const engine = {
    panels: {
      subscribe: noop,
      active: () => action ?? null,
      list: () => (action ? [{ id: action, action, label: action }] : []),
    },
    lfo: lfoSurface(cosmicOn),
    sensors: surface(sensorsOn),
    // No dimension focused: the panels offered are the ones listed above, no chain surfaces.
    dims: { active: () => null, subscribe: noop },
    modules: { getChains: () => ({}), subscribe: noop },
  };
  let captured: Loose;
  function Probe() {
    captured = usePanelLayers(togglesOn);
    return null;
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(React.createElement(EngineProvider, { value: engine } as never, React.createElement(Probe)));
  });
  act(() => root.unmount());
  return captured;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('per-axis panel layers', () => {
  it('shows a layer in full inside its own panel', () => {
    expect(layersFor({ action: 'cosmic-lfo' })!.cosmic).toBe('full');
    expect(layersFor({ action: 'sensors' })!.sensors).toBe('full');
  });

  it('shows a layer in full in its own panel even with nothing enabled yet', () => {
    // Entering the panel is how the first axis gets turned on, so the rule must not require one.
    expect(layersFor({ action: 'cosmic-lfo', cosmicOn: [] })!.cosmic).toBe('full');
  });

  it('hides a layer that is off, outside its panel', () => {
    const layers = layersFor({ action: undefined });
    expect(layers!.cosmic).toBe('hidden');
    expect(layers!.sensors).toBe('hidden');
  });

  it('keeps an ENABLED layer reachable after leaving its panel', () => {
    // The jam base adds nothing of its own, but the LFO is still running.
    expect(layersFor({ action: undefined, cosmicOn: ['x'] })!.cosmic).toBe('enable-only');
    expect(layersFor({ action: undefined, sensorsOn: ['y'] })!.sensors).toBe('enable-only');
  });

  it('follows you into another panel, not only back to jamming', () => {
    const layers = layersFor({ action: 'sensors', cosmicOn: ['z'] });
    expect(layers!.cosmic).toBe('enable-only');
    expect(layers!.sensors).toBe('full');
  });

  it('follows you into the Cosmic LFO panel too: a sensor that is on stays', () => {
    const layers = layersFor({ action: 'cosmic-lfo', sensorsOn: ['x'] });
    expect(layers!.cosmic).toBe('full');
    expect(layers!.sensors).toBe('enable-only');
  });

  it('never crowds a panel against its OWN layer', () => {
    // Entering a panel must always show what it owns, however crowded it is.
    expect(layersFor({ action: 'cosmic-lfo', cosmicOn: ['x'] })!.cosmic).toBe('full');
    expect(layersFor({ action: 'sensors', sensorsOn: ['x'] })!.sensors).toBe('full');
  });

  it('lights the whole three-axis layer from any ONE enabled axis', () => {
    // The other two hexagons come with it, so the rest of the layer can be switched on in place.
    expect(layersFor({ action: undefined, cosmicOn: ['z'] })!.cosmic).toBe('enable-only');
  });

  it('follows you into Playback: what is on stays on screen', () => {
    const layers = layersFor({ action: 'playback', cosmicOn: ['x'], sensorsOn: ['x'], togglesOn: true });
    expect(layers!.cosmic).toBe('enable-only');
    expect(layers!.sensors).toBe('enable-only');
    expect(layers!.toggles).toBe('enable-only');
  });

  it('shows the jam toggles in full in the jam panel, and keeps them while any is on', () => {
    expect(layersFor({ action: 'jamming' })!.toggles).toBe('full');
    expect(layersFor({ action: 'sensors', togglesOn: true })!.toggles).toBe('enable-only');
    expect(layersFor({ action: 'cosmic-lfo', togglesOn: true })!.toggles).toBe('enable-only');
    expect(layersFor({ action: 'sensors', togglesOn: false })!.toggles).toBe('hidden');
  });

  it('never asks the column to mount two cosmic enables at once', () => {
    // Both forms carry the same MIDI id, and a duplicate would shadow the learn overlay's lookup.
    ['cosmic-lfo', 'sensors', 'playback', undefined].forEach((action) => {
      const { cosmic } = layersFor({ action, cosmicOn: ['x'] });
      expect(['full', 'enable-only', 'hidden']).toContain(cosmic);
    });
  });
});
