// @vitest-environment jsdom
/**
 * A sound module's card in the Visual step, with the real Studio session: its Panel's switch and
 * Screen / Mapping tiles set the device's Panel in the rack, which is what play reads.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { VisualDevice } from '../../../src/ui/react/studio/visuals/VisualDevice';

// The 3D still is the page's one preview stage (WebGL): not this test's.
vi.mock('../../../src/ui/react/studio/visuals/ScenePreview', () => ({ ScenePreview: () => null }));

import { devicePanelOf, embeddedVisualOf, panelsOf, rackOf, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { kindOf } from '../../../src/ui/react/studio/rack/rackKinds';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { moonFixtureRack } from '../../fixtures/moonFixtureRack';
import { docWithBodies } from '../../fixtures/withBodies';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const mapping = { isMuted: () => false, axisLabelOf: (axis: string) => axis.toUpperCase(), toggleOwnerOf: () => null, toggleLabelOf: (axis: string) => `t${axis.toUpperCase()}` };

function setup(moduleId = 'ps.bitcrusher', full = false) {
  const session = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: moonFixtureRack() }, persist: vi.fn() });
  const at = { body: 'world', dimension: 'I' } as const;
  // One instrument per dimension: an instrument takes the place of the one the rack starts with.
  if (kindOf(moduleId) === 'instrument') {
    for (const slot of rackOf(session.getDoc().rack as Rack, at.body, at.dimension)) {
      if (kindOf(slot.moduleId) === 'instrument') session.removeModule({ ...at, slotId: slot.slotId });
    }
  }
  const slotId = session.addModule({ ...at, moduleId });
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const render = () => {
    const rack = session.getDoc().rack as Rack;
    const slot = rackOf(rack, at.body, at.dimension).find((s) => s.slotId === slotId)!;
    const panels = panelsOf(rack, at.body, at.dimension);
    const index = panels.findIndex((p) => p.slotId === slotId);
    const place = panels[index].on ? panels.slice(0, index + 1).filter((p) => p.on).length : null;
    const move = (_from: number, to: number, id: string) => session.moveDevicePanel({ ...at, slotId: id, index: to });
    act(() => root!.render(h(VisualDevice, { slot, panel: panels[index], place, index, count: panels.length, move, drag: () => {}, full, drawerHeight: 368, session, rack, mapping, ...at })));
  };
  render();
  const panel = () => devicePanelOf(session.getDoc().rack as Rack, at.body, at.dimension, slotId);
  return { host, render, panel, session, slotId, at };
}

describe('the device card', () => {
  it('starts on a fresh Panel: on, its screen, naming its place in play', () => {
    const { host, panel, slotId } = setup();
    expect(panel()).toEqual({ slotId, on: true, show: 'screen' });
    expect(host.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label')).toBe('Screen');
    expect(host.textContent).toContain('Shows in play');
    // Uninitialised i18n here leaves the numbers as written; the app fills them.
    expect(host.textContent).toContain('Place ');
  });

  it('locks an off Panel while six are on, and says why', () => {
    const { host, render, panel, session, slotId, at } = setup('ps.bitcrusher', true);
    session.setDevicePanel({ ...at, slotId, on: false });
    render();
    expect((host.querySelector('[aria-label="Panel 2D on"]') as HTMLButtonElement).disabled).toBe(true);
    expect(host.textContent).toContain('on: turn one off to show it');
    expect(panel()?.on).toBe(false);
  });

  it('sets the Panel from its tiles and the card\'s own power, and keeps the choice while off', () => {
    const { host, render, panel } = setup();
    act(() => (host.querySelector('[role="radio"][aria-label="Mapping"]') as HTMLElement).click());
    expect(panel()).toMatchObject({ on: true, show: 'mapping' });
    render();
    // The Panel is all the card holds: its on/off is the card's power, not a switch inside it.
    expect(host.querySelector('[role="switch"]')).toBeNull();
    act(() => (host.querySelector('[aria-label="Panel 2D on"]') as HTMLElement).click());
    expect(panel()).toMatchObject({ on: false, show: 'mapping' });
    render();
    expect(host.textContent).toContain('Off: never shows in play');
  });

  it("holds the Granular's Grain disk as its Scene 3D half: one card, a switch for each half", () => {
    const { host, render, panel, session, slotId, at } = setup('ps.granular');
    const disk = () => embeddedVisualOf(session.getDoc().rack as Rack, at.body, at.dimension, slotId);
    // The Grain disk came with the Granular, and is drawn on its card.
    expect(disk()).toMatchObject({ moduleId: 'ps.grainDisk', on: true, link: slotId });
    for (const caption of ['Granular', 'Panel 2D', 'Scene 3D', 'Amount']) expect(host.textContent).toContain(caption);
    // Two halves, a switch each, under the card's own power like any module's.
    expect(host.querySelector('[aria-label="Panel 2D on"]')).toBeTruthy();
    const cardPower = () => host.querySelector('[aria-label="Granular visuals on"]') as HTMLElement;
    expect(cardPower()).toBeTruthy();
    act(() => (host.querySelector('[aria-label="Scene 3D on"]') as HTMLElement).click());
    expect(disk()).toMatchObject({ on: false });
    expect(panel()?.on).toBe(true);
    render();
    expect(host.textContent).toContain('Off: nothing in the scene');
    // The card's power switches both halves together: off while either is on, then both back on.
    act(() => cardPower().click());
    expect([panel()?.on, disk()?.on]).toEqual([false, false]);
    render();
    act(() => cardPower().click());
    expect([panel()?.on, disk()?.on]).toEqual([true, true]);
  });
});
