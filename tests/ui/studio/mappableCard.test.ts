// @vitest-environment jsdom
/**
 * What makes a card's controls mappable, once: the claim a control is in, the tag and range a driven knob
 * shows, the badge over a knob or a switch while map mode offers it, and the right-click menu.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { claimBy, claimOf, mappedKnob, useMappableCard, type CardMapping } from '../../../src/ui/react/studio/mappings/mappableCard';
import type { AxisMappings } from '../../../src/audio/modules/axisMapping';
import type { AxisKey } from '../../../src/rack';

// The menu as plain buttons: what the card hands the library's dropdown, without its portal.
vi.mock('../../../src/ui/react/studio/mappings/AxesModule', async (importOriginal) => {
  const { createElement } = await import('react');
  type Items = { axis: string; muted: boolean; onMute(muted: boolean): void; onMove(axis: string): void; onRemove(): void };
  return {
    ...(await importOriginal<object>()),
    PointerMenu: ({ at, label, children }: { at: unknown; label?: string; children: unknown }) => (at ? createElement('div', { role: 'menu', 'aria-label': label }, children as never) : null),
    MappingMenuItems: ({ axis, muted, onMute, onMove, onRemove }: Items) => createElement('div', null,
      createElement('button', { key: 'mute', role: 'menuitem', onClick: () => onMute(!muted) }, muted ? 'Unmute' : 'Mute'),
      ...['x', 'y', 'z'].filter((a) => a !== axis).map((a) => createElement('button', { key: a, role: 'menuitem', onClick: () => onMove(a) }, `Move to ${a.toUpperCase()}`)),
      createElement('button', { key: 'remove', role: 'menuitem', onClick: onRemove }, 'Remove')),
  };
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const none: AxisMappings = { x: [], y: [], z: [] };
const at = (module: string, parameter: string) => ({ module, parameter, min: 10, equilibrium: 20, max: 30, curveLow: 'lin' as const, curveHigh: 'lin' as const });
const labels = (axis: AxisKey) => `${axis.toUpperCase()} · ${{ x: 'Cuts', y: '', z: '' }[axis]}`.replace(/ · $/, '');

describe('who holds a control', () => {
  it('is free for the picked one, theirs when they hold it, and taken by another', () => {
    const letter = (axis: AxisKey) => axis.toUpperCase();
    expect(claimOf(null, 'x', letter, labels)).toEqual({ claim: 'free', letter: 'X', label: 'X · Cuts' });
    expect(claimOf('x', 'x', letter, labels)).toEqual({ claim: 'mine', letter: 'X', label: 'X · Cuts' });
    expect(claimOf('y', 'x', letter, labels)).toEqual({ claim: 'taken', letter: 'Y', label: 'Y' });
  });
});

describe('who holds a control when either kind may', () => {
  const labelOf = { axis: (axis: AxisKey) => axis.toUpperCase(), toggle: (axis: AxisKey) => `t${axis.toUpperCase()}` };
  it('is free for the picked one, its own, or taken by the other kind', () => {
    expect(claimBy(null, { kind: 'toggle', axis: 'x' }, labelOf)).toMatchObject({ claim: 'free', letter: 'tX', cross: false });
    expect(claimBy({ kind: 'toggle', axis: 'x' }, { kind: 'toggle', axis: 'x' }, labelOf)).toMatchObject({ claim: 'mine', by: 'toggle' });
    expect(claimBy({ kind: 'toggle', axis: 'x' }, { kind: 'axis', axis: 'x' }, labelOf)).toEqual({ claim: 'taken', letter: 'tX', label: 'tX', by: 'toggle', cross: true });
    expect(claimBy({ kind: 'axis', axis: 'y' }, { kind: 'axis', axis: 'x' }, labelOf)).toMatchObject({ claim: 'taken', letter: 'Y', cross: false });
  });
});

describe('a knob an axis drives', () => {
  it('shows the axis and the range it sweeps, and nothing while no axis drives it', () => {
    const maps: AxisMappings = { ...none, y: [at('f.scene', 'amount')] };
    expect(mappedKnob(maps, 'f.scene', 'amount')).toEqual({ tag: 'Y', mappedRange: [10, 20, 30] });
    expect(mappedKnob(maps, 'f.scene', 'other')).toEqual({ mappedRange: null });
    expect(mappedKnob(maps, 'ring', 'amount')).toEqual({ mappedRange: null });
  });

  it("shows a toggle's tag and no range when a toggle sets it", () => {
    expect(mappedKnob(none, 'ring', 'tilt', 'z')).toEqual({ tag: 'tZ', mappedRange: null });
  });
});

describe('a card made mappable', () => {
  const where = { body: 'world', dimension: 'I' } as const;
  const mapping: CardMapping = { isMuted: () => false, axisLabelOf: labels, toggleOwnerOf: (_m, key) => (key === 'bypass' ? 'z' : null), toggleLabelOf: (axis) => `t${axis.toUpperCase()}` };

  function setup(options: { axis?: AxisKey | null; toggle?: AxisKey | null; maps?: AxisMappings; withSwitch?: boolean; left?: boolean }) {
    const session = {
      addAxisMapping: vi.fn(), removeAxisMapping: vi.fn(), moveAxisMapping: vi.fn(), muteAxisMapping: vi.fn(),
      addToggleMapping: vi.fn(), removeToggleMapping: vi.fn(),
    };
    let card!: ReturnType<typeof useMappableCard>;
    function Card() {
      card = useMappableCard({
        session: session as never, where, module: 'ring', maps: options.maps ?? none, mapping,
        axis: options.axis ?? null, toggle: options.toggle ?? null,
        name: 'Ring', captionOf: (key) => key.toUpperCase(),
        knobs: (key) => key !== 'color',
        ...(options.withSwitch ? { switchOf: (target: { kind: string }) => (target.kind === 'power' ? 'bypass' : null) } : {}),
        ...(options.left ? { left: () => 7 } : {}),
      });
      return h('div', null, card.controlOverlay?.({ id: 'tilt' }), card.switchOverlay?.({ kind: 'power' }), card.menu);
    }
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(h(Card)));
    return { session, host, card: () => card };
  }
  const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')];

  it('offers nothing while map mode offers nothing', () => {
    const { card, host } = setup({});
    expect([card().controlOverlay, card().switchOverlay]).toEqual([undefined, undefined]);
    expect(host.textContent).toBe('');
  });

  it('maps a free knob to the picked axis', () => {
    const { session, host } = setup({ axis: 'x' });
    act(() => buttons(host)[0].click());
    expect(session.addAxisMapping).toHaveBeenCalledWith({ ...where, axis: 'x', mapping: { module: 'ring', parameter: 'tilt' } });
  });

  it("lets go of the picked axis's knob, keeping the value where the card owns it", () => {
    const maps: AxisMappings = { ...none, x: [at('ring', 'tilt')] };
    const kept = setup({ axis: 'x', maps, left: true });
    act(() => buttons(kept.host)[0].click());
    expect(kept.session.removeAxisMapping).toHaveBeenCalledWith({ ...where, module: 'ring', parameter: 'tilt', value: 7 });
    act(() => root!.unmount());
    const plain = setup({ axis: 'x', maps });
    act(() => buttons(plain.host)[0].click());
    expect(plain.session.removeAxisMapping).toHaveBeenCalledWith({ ...where, module: 'ring', parameter: 'tilt' });
  });

  it("shows another axis's knob locked, with that axis's letter", () => {
    const { session, host } = setup({ axis: 'x', maps: { ...none, y: [at('ring', 'tilt')] } });
    expect(host.textContent).toContain('Y');
    host.querySelectorAll('button').forEach((button) => act(() => button.click()));
    expect(session.addAxisMapping).not.toHaveBeenCalled();
    expect(session.removeAxisMapping).not.toHaveBeenCalled();
  });

  it('badges the switch for the picked toggle, with the toggle that holds it', () => {
    const free = setup({ toggle: 'x', withSwitch: true });
    expect(free.host.textContent).toContain('tZ');
    // The switch is held (locked, no button); the knob is free for the toggle to set.
    expect(buttons(free.host)).toHaveLength(1);
    act(() => root!.unmount());
    const none2 = setup({ toggle: 'z', withSwitch: true });
    // The knob's badge comes first; the switch it holds is the last.
    act(() => buttons(none2.host).at(-1)!.click());
    expect(none2.session.removeToggleMapping).toHaveBeenCalledWith({ ...where, module: 'ring', parameter: 'bypass' });
  });

  it('offers a free knob to the picked toggle, to set a value', () => {
    const { session, host } = setup({ toggle: 'x' });
    act(() => buttons(host)[0].click());
    expect(session.addToggleMapping).toHaveBeenCalledWith({ ...where, axis: 'x', mapping: { module: 'ring', parameter: 'tilt' } });
    expect(session.addAxisMapping).not.toHaveBeenCalled();
  });

  it('offers a free switch to the picked axis, to flip past a point', () => {
    const noBypass: CardMapping = { ...mapping, toggleOwnerOf: () => null };
    const session = { addAxisMapping: vi.fn(), removeAxisMapping: vi.fn(), addToggleMapping: vi.fn(), removeToggleMapping: vi.fn() };
    function Card() {
      const card = useMappableCard({
        session: session as never, where, module: 'ring', maps: none, mapping: noBypass, axis: 'y', toggle: null,
        name: 'Ring', captionOf: (key) => key, knobs: () => false,
        switchOf: (target: { kind: string }) => (target.kind === 'power' ? 'bypass' : null),
      });
      return h('div', null, card.switchOverlay?.({ kind: 'power' }));
    }
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(h(Card)));
    act(() => buttons(host)[0].click());
    expect(session.addAxisMapping).toHaveBeenCalledWith({ ...where, axis: 'y', mapping: { module: 'ring', parameter: 'bypass' } });
    expect(session.addToggleMapping).not.toHaveBeenCalled();
  });

  it("shows a toggle's number locked to the picked axis, naming the toggle", () => {
    const heldTilt: CardMapping = { ...mapping, toggleOwnerOf: (_m, key) => (key === 'tilt' ? 'z' : null) };
    const session = { addAxisMapping: vi.fn(), removeAxisMapping: vi.fn(), addToggleMapping: vi.fn(), removeToggleMapping: vi.fn() };
    function Card() {
      const card = useMappableCard({
        session: session as never, where, module: 'ring', maps: none, mapping: heldTilt, axis: 'x', toggle: null,
        name: 'Ring', captionOf: (key) => key, knobs: () => true,
      });
      return h('div', null, card.controlOverlay?.({ id: 'tilt' }));
    }
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(h(Card)));
    expect(host.textContent).toContain('tZ');
    host.querySelectorAll('button').forEach((button) => act(() => button.click()));
    expect(session.addAxisMapping).not.toHaveBeenCalled();
    expect(session.removeToggleMapping).not.toHaveBeenCalled();
  });

  it('opens the menu for a driven knob only: mute, move to another axis, remove', () => {
    const maps: AxisMappings = { ...none, x: [at('ring', 'tilt')] };
    const { card, session, host } = setup({ maps });
    const event = { clientX: 4, clientY: 5, preventDefault: vi.fn() };
    act(() => card().onControlMenu({ id: 'amplitude' }, event));
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(event.preventDefault).not.toHaveBeenCalled();
    act(() => card().onControlMenu({ id: 'tilt' }, event));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(host.querySelector('[role="menu"]')!.getAttribute('aria-label')).toBe('Ring · TILT · X');
    const item = (name: string) => [...host.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === name) as HTMLElement;
    act(() => item('Move to Y').click());
    expect(session.moveAxisMapping).toHaveBeenCalledWith({ ...where, module: 'ring', parameter: 'tilt', axis: 'y' });
    act(() => item('Mute').click());
    expect(session.muteAxisMapping).toHaveBeenCalledWith({ ...where, module: 'ring', parameter: 'tilt', muted: true });
    act(() => item('Remove').click());
    expect(session.removeAxisMapping).toHaveBeenCalledWith({ ...where, module: 'ring', parameter: 'tilt' });
  });
});
