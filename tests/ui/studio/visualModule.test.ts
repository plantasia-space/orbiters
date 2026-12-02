// @vitest-environment jsdom
/**
 * A visual module's card in the Visual step, with the real Studio session: its power, its Input, its
 * knobs and its menu edit the dimension's visual rack, and a mapped knob opens the sound rack's menu.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { VisualModule } from '../../../src/ui/react/studio/visuals/VisualModule';

// The preview draws through the engine's stage (its own test covers it).
vi.mock('../../../src/ui/react/studio/visuals/ScenePreview', () => ({ ScenePreview: () => null }));
// The menu as plain buttons: what the card hands the library's dropdown, without its portal.
vi.mock('../../../src/ui/react/studio/mappings/AxesModule', async (importOriginal) => {
  const { createElement } = await import('react');
  type Items = { axis: string; onMove(axis: string): void; onRemove(): void };
  return {
    ...(await importOriginal<object>()),
    PointerMenu: ({ at, children }: { at: unknown; children: unknown }) => (at ? createElement('div', { role: 'menu' }, children as never) : null),
    MappingMenuItems: ({ axis, onMove, onRemove }: Items) => createElement('div', null,
      ...['x', 'y', 'z'].filter((a) => a !== axis).map((a) => createElement('button', { key: a, role: 'menuitem', onClick: () => onMove(a) }, `Move to ${a.toUpperCase()}`)),
      createElement('button', { key: 'remove', role: 'menuitem', onClick: onRemove }, 'Remove')),
  };
});
import { axisMappingsOf, visualRackOf, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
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
const at = { body: 'world', dimension: 'I' } as const;

function setup(moduleId = 'ps.loFi') {
  const session = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: moonFixtureRack() }, persist: vi.fn() });
  const slotId = session.addVisual({ ...at, moduleId }) as string;
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const slotNow = () => visualRackOf(session.getDoc().rack as Rack, at.body, at.dimension).find((s) => s.slotId === slotId);
  const render = () => {
    const rack = session.getDoc().rack as Rack;
    const visual = visualRackOf(rack, at.body, at.dimension);
    const index = visual.findIndex((s) => s.slotId === slotId);
    act(() => root!.render(index < 0 ? null : h(VisualModule, { slot: visual[index], index, count: visual.length, drawerHeight: 368, session, rack, mapping, ...at })));
  };
  render();
  const press = (selector: string) => {
    act(() => (host.querySelector(selector) as HTMLElement).click());
    render();
  };
  /** What a head menu's button shows as picked ("Input: World" → "World"). */
  const picked = (menu: string) => host.querySelector(`[data-slot="module-panel-menu"][aria-label^="${menu}: "]`)?.getAttribute('aria-label')?.slice(menu.length + 2);
  return { host, render, press, picked, session, slotId, slotNow };
}

describe("a visual module's card", () => {
  it('shows its standard head and the knobs its manifest exposes', () => {
    const { host } = setup();
    expect(host.textContent).toContain('Lo-fi');
    for (const caption of ['World', 'Playing only', 'Sensitivity', 'Amount', 'Crush', 'Blocks', 'Grey']) expect(host.textContent).toContain(caption);
    // The rest of its knobs wait in its menu.
    for (const caption of ['Clip', 'Fold']) expect(host.textContent).not.toContain(caption);
    // Its Input and its Stopped are one menu button each, not a button per option.
    expect(host.querySelector('[role="radio"]')).toBeNull();
    expect(host.querySelector('[data-slot="module-panel-menu"][aria-label="Sound input: World"]')).toBeTruthy();
    expect(host.querySelector('[data-slot="module-panel-menu"][aria-label="While stopped: Playing only"]')).toBeTruthy();
    // No line of text under them: one that changed with the choice changed the card's size.
    expect(host.textContent).toContain('Sound input');
    expect(host.textContent).not.toContain('Shows more as the');
  });

  // Opening a menu's list needs a layout the test run has none of: the list's picks are the
  // `visual.set` capability's, tested with it. Here, each button shows what the slot holds.
  it('shows the sound it reacts to, and whether it shows while stopped, each on its menu button', () => {
    const { render, picked, session, slotId } = setup();
    expect([picked('Sound input'), picked('While stopped')]).toEqual(['World', 'Playing only']);
    session.setVisual({ ...at, slotId, input: 'star', stopped: true });
    render();
    expect([picked('Sound input'), picked('While stopped')]).toEqual(['Star', 'Always']);
    session.setVisual({ ...at, slotId, input: null });
    render();
    expect(picked('Sound input')).toBe('None');
  });

  it('switches off with its power, and stays in the rack', () => {
    const { host, press, slotNow } = setup();
    press('[aria-label$=" on"]');
    expect(slotNow()).toMatchObject({ on: false });
    expect(host.textContent).toContain('Off: nothing in the scene');
  });

  it('opens the sound rack\'s menu on a mapped knob: move to another axis, remove', () => {
    const { host, render, session, slotId } = setup();
    session.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'crush' } });
    render();
    const crush = [...host.querySelectorAll('[role="slider"]')].find((el) => el.getAttribute('aria-label')?.includes('Crush')) as HTMLElement;
    expect(crush).toBeTruthy();
    act(() => { crush.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
    const item = (text: string) => [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === text) as HTMLElement | undefined;
    act(() => item('Move to Y')!.click());
    const owner = () => {
      const maps = axisMappingsOf(session.getDoc().rack as Rack, at.body, at.dimension);
      return (['x', 'y', 'z'] as const).find((axis) => maps[axis].some((m) => m.module === slotId && m.parameter === 'crush')) ?? null;
    };
    expect(owner()).toBe('y');
    render();
    act(() => { crush.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
    act(() => item('Remove')!.click());
    expect(owner()).toBeNull();
  });

  it('shows the Ring from the side, with its colour and its own knobs', () => {
    const { host, slotNow, session, slotId } = setup('ps.ring');
    for (const caption of ['Ring', 'Side view', 'Colour', 'Amount', 'Amplitude', 'Radius', 'Tilt']) expect(host.textContent).toContain(caption);
    session.setVisual({ ...at, slotId, color: '#00ff00' });
    expect(slotNow()!.params).toEqual({ color: '#00ff00' });
  });
});
