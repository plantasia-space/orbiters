// @vitest-environment jsdom
/**
 * The Mappings device: one Map in its header, and the axis or toggle it maps picked on the
 * Orbiter's own controls (the stage, here its session pick). A toggle maps the way an axis does: the
 * modules' switches take the same badge the knobs take for an axis, and one map mode holds at a time.
 */
import i18next from 'i18next';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { KeyboardController } from '../../../src/input/KeyboardController';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { ModulesDock, RackVoiceSync } from '../../../src/ui/react/studio/sound/ModulesDock';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { docWithBodies } from '../../fixtures/withBodies';
const { loadShortcutCatalogue } = await import('../../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

// A live-linked design library brings its own copy of Radix; its menus, toggle groups and tooltips
// are plain containers here.
const toggleMidiLearnMode = vi.hoisted(() => vi.fn());
vi.mock('../../../src/input/midi/midiLearnToggle', () => ({ toggleMidiLearnMode }));

vi.mock('plantasia.space-design/react', async (original) => {
  const { createElement } = await import('react');
  const passthrough = ({ children }: { children?: unknown }) => createElement('div', null, children as never);
  return {
    ...(await original<Record<string, unknown>>()),
    DropdownMenu: passthrough,
    DropdownMenuContent: passthrough,
    DropdownMenuItem: passthrough,
    DropdownMenuLabel: passthrough,
    DropdownMenuSeparator: passthrough,
    DropdownMenuSub: passthrough,
    DropdownMenuSubContent: passthrough,
    DropdownMenuSubTrigger: passthrough,
    DropdownMenuTrigger: passthrough,
    ToggleGroup: passthrough,
    ToggleGroupItem: passthrough,
    Tooltip: passthrough,
    TooltipContent: passthrough,
    TooltipTrigger: passthrough,
  };
});

beforeAll(async () => {
  // Its words are the defaults the dock writes beside each key.
  await i18next.init({ lng: 'en', resources: {} });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  // The module picker's list scrolls its picked row into view; jsdom lays nothing out.
  Element.prototype.scrollIntoView ??= () => {};
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

async function dock() {
  const engine = { setModuleChain: vi.fn(async () => true), setModuleParam: vi.fn(() => true), setModuleBypass: vi.fn(() => true) };
  const dimensionProvider = {
    getAvailableDimensions: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  // The voice's toggles, per dimension, as the edit mode registers them.
  const parameterManager = new ParameterManager();
  const dimensionIds = ['EW::I', 'EW::II', 'EW::III'];
  for (const name of ['x-toggle', 'y-toggle', 'z-toggle']) parameterManager.addMultidimensionalParameter(name, dimensionIds, 0, 0, 1, { scope: 'DIMENSION' });
  const context = createEngineContext({
    parameterManager: parameterManager as never, audioEngineProvider: () => engine, dimensionProvider: dimensionProvider as never,
  });
  const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
  session.setStep?.('instrument');
  const slotId = session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.filters' });
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(h(EngineProvider, { value: context }, h(RackVoiceSync, { session }), h(ModulesDock, { drawerRoom: 300, session })));
  });
  const click = async (element: Element | null) => {
    expect(element).not.toBeNull();
    await act(async () => (element as HTMLElement).click());
  };
  const map = () => container.querySelector('[data-slot="module-axes-map"]');
  // What the stage's knobs and toggles do in map mode: pick an axis or a toggle for the device.
  const pickOnStage = async (kind: 'axis' | 'toggle', axis: 'x' | 'y' | 'z') => {
    await act(async () => {
      const mode = session.view.getSnapshot().mapMode;
      const key = 'world.I';
      const current = mode.picks[key] ?? { kind: 'axis', axis: 'x', toggle: 'x' };
      session.view.patch({ mapMode: { ...mode, picks: { ...mode.picks, [key]: { ...current, kind, ...(kind === 'axis' ? { axis } : { toggle: axis }) } } } });
    });
  };
  const switchBadges = () => [...container.querySelectorAll('[data-slot="module-panel-switch"] [data-slot="module-control-badge"]')];
  const knobBadges = () => [...container.querySelectorAll('[data-slot="module-panel-control"] [data-slot="module-control-badge"]')];
  const toggleX = () => {
    const rack = session.docStore.getSnapshot().doc.rack as { bodies: { world: { dimensions: Array<{ id: string; toggles: Array<Record<string, { mappings: unknown[] }>> }> } } };
    return rack.bodies.world.dimensions.find((d) => d.id === 'I')!.toggles[0].x.mappings;
  };
  const flipX = async (on: boolean) => {
    await act(async () => parameterManager.setDimensionValue('x-toggle', 'EW::I', on ? 1 : 0, null, Infinity, {}));
  };
  const modeLabel = (label: string) => container.querySelector(`[data-slot="module-panel-modes"] button[aria-label^="${label}"]`)?.getAttribute('aria-label');
  return { container, session, slotId, click, map, pickOnStage, switchBadges, knobBadges, toggleX, flipX, modeLabel };
}

describe('the Mappings device, mapping toggles', () => {
  it('is named Mappings, with one Map in its header and no knobs or toggles of its own', async () => {
    const { container } = await dock();
    const panel = container.querySelector('[data-axes]')!;
    expect(panel.textContent).toContain('Mappings');
    expect(container.querySelectorAll('[data-slot="module-axes-map"]')).toHaveLength(1);
    expect(panel.querySelector('[data-slot="knob"]')).toBeNull();
    expect(panel.querySelector('[data-slot="module-axes-axis"], [data-slot="module-axes-toggle"]')).toBeNull();
    // The list names what is picked: X, until the Orbiter picks something else.
    expect(container.querySelector('[data-slot="module-axes-picked"]')?.textContent).toBe('X');
  });

  it('offers every switch of the chain while a toggle maps, and maps one by its badge', async () => {
    const { container, slotId, click, map, pickOnStage, switchBadges, knobBadges, toggleX } = await dock();
    expect(switchBadges()).toHaveLength(0);
    await pickOnStage('toggle', 'x');
    await click(map());
    // Every switch of the chain: the audio player's Stretch, Quantize, Keep formants and power, then
    // Filters' Slope, Character and power, then the Channel's Pre/Post, Solo and Mute (it has no power). A
    // toggle sets a number too, so the knobs offer themselves as well.
    expect(switchBadges().map((b) => b.getAttribute('data-state'))).toEqual(Array(10).fill('open'));
    expect(knobBadges().length).toBeGreaterThan(0);
    expect(container.querySelector('[data-slot="module-axes-switch-chip"]')).toBeNull();
    expect(container.querySelector('[data-slot="module-axes-hint"]')?.textContent).toContain('tX');

    // Filters is the last module of the chain.
    const filtersPower = () => [...container.querySelectorAll('[data-slot="module-panel-power"]')].at(-1)!.closest('[data-slot="module-panel-switch"]')!;
    await click(filtersPower().querySelector('[data-slot="module-control-badge"]'));
    expect(toggleX()).toEqual([{ module: slotId, parameter: 'bypass' }]);
    const power = filtersPower();
    expect(power.querySelector('[data-slot="module-control-badge"]')?.getAttribute('data-state')).toBe('own');
    expect(power.textContent).toContain('tX');
    // The toggle's list shows the switch as a row.
    expect(container.querySelectorAll('[data-slot="module-axes-switch"]')).toHaveLength(1);

    // Pressed again, it lets go.
    await click(power.querySelector('[data-slot="module-control-badge"]'));
    expect(toggleX()).toEqual([]);
  });

  it('flips a mapped switch inside the module, and shows it there, then gives back its panel value', async () => {
    const { container, click, map, pickOnStage, flipX, modeLabel } = await dock();
    await pickOnStage('toggle', 'x');
    await click(map());
    const character = [...container.querySelectorAll('[data-slot="module-panel-switch"]')].find((s) => s.querySelector('button[aria-label^="Character"]'));
    await click(character!.querySelector('[data-slot="module-control-badge"]'));
    await click(map());
    expect(modeLabel('Character')).toMatch(/^Character · Clean/);
    await flipX(true);
    expect(modeLabel('Character')).toMatch(/^Character · Analog/);
    await flipX(false);
    expect(modeLabel('Character')).toMatch(/^Character · Clean/);
  });

  it('holds one map mode: picking an axis or a toggle on the Orbiter offers knobs and switches to it', async () => {
    const { click, map, pickOnStage, switchBadges, knobBadges } = await dock();
    await pickOnStage('toggle', 'y');
    await click(map());
    expect(map()?.getAttribute('aria-pressed')).toBe('true');
    expect(switchBadges().length).toBeGreaterThan(0);
    // An axis flips a switch past a point, and a toggle sets a number: either kind is offered both.
    await pickOnStage('axis', 'x');
    expect(switchBadges().length).toBeGreaterThan(0);
    expect(knobBadges().length).toBeGreaterThan(0);
    await pickOnStage('toggle', 'y');
    expect(knobBadges().length).toBeGreaterThan(0);
    expect(switchBadges().length).toBeGreaterThan(0);
    // Map again: off, and nothing is offered.
    await click(map());
    expect(map()?.getAttribute('aria-pressed')).toBe('false');
    expect(switchBadges()).toHaveLength(0);
    expect(knobBadges()).toHaveLength(0);
  });

  it('arms and disarms Map with Shift+M, ahead of MIDI learn\'s M', async () => {
    const { map } = await dock();
    KeyboardController.initialize({}).markFocused();
    const shiftM = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'M', shiftKey: true, bubbles: true, cancelable: true }));
    const lift = () => document.body.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyM', key: 'M', bubbles: true }));
    await act(async () => { shiftM(); lift(); });
    expect(map()?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { shiftM(); lift(); });
    expect(map()?.getAttribute('aria-pressed')).toBe('false');
    // Neither press was MIDI learn's M.
    expect(toggleMidiLearnMode).not.toHaveBeenCalled();
  });

  it('is one mode or the other with MIDI learn: MIDI learn coming on disarms Map', async () => {
    const { click, map } = await dock();
    await click(map());
    expect(map()?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      document.body.classList.add('midi-learn-mode');
      await Promise.resolve();
    });
    expect(map()?.getAttribute('aria-pressed')).toBe('false');
    document.body.classList.remove('midi-learn-mode');
  });
});

describe('the Mappings device, either kind on either control', () => {
  // Filters is the last module with a power (the Channel after it has none).
  const filtersPower = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-slot="module-panel-power"]')].at(-1)!.closest('[data-slot="module-panel-switch"]')!;
  const filters = (container: HTMLElement) => filtersPower(container).closest('[data-chain-index]')!;

  it("flips a switch with an axis: its row has a flip point, and its panel is locked by the axis's letter", async () => {
    const { container, session, slotId, click, map, pickOnStage } = await dock();
    await pickOnStage('axis', 'x');
    await click(map());
    await click(filtersPower(container).querySelector('[data-slot="module-control-badge"]'));
    const power = filtersPower(container);
    const rack = session.docStore.getSnapshot().doc.rack as { bodies: { world: { dimensions: Array<{ id: string; axes: Record<string, { mappings: unknown[] }> }> } } };
    expect(rack.bodies.world.dimensions.find((d) => d.id === 'I')!.axes.x.mappings).toEqual([
      expect.objectContaining({ module: slotId, parameter: 'bypass', threshold: 0.5 }),
    ]);
    expect(power.querySelector('[data-slot="module-control-badge"]')?.getAttribute('data-state')).toBe('own');
    expect(power.textContent).toContain('X');
    // One row, no Scene beside it, and its editor takes the flip point (above | below) in place of a range.
    expect(container.querySelectorAll('[data-slot="module-axes-row"]')).toHaveLength(1);
    const editor = container.querySelector('[data-slot="module-axes-editor"][data-flip]');
    expect(editor?.textContent).toContain('flips at');
    expect(editor?.textContent).toContain('above');
    expect(container.querySelector('[data-slot="module-axes-editor"]:not([data-flip])')).toBeNull();
  });

  it("sets a number with a toggle: its row has an On value, and its knob is locked by the toggle's letter", async () => {
    const { container, slotId, click, map, pickOnStage, toggleX } = await dock();
    await pickOnStage('toggle', 'x');
    await click(map());
    await click(filters(container).querySelector('[data-slot="module-panel-control"] [data-slot="module-control-badge"]'));
    const mapped = toggleX() as Array<{ module: string; parameter: string; on?: number }>;
    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toEqual({ module: slotId, parameter: expect.any(String) });
    expect(container.querySelector('[data-slot="module-axes-switch"]')?.textContent).toContain('On value');
    expect(filters(container).querySelector('[data-slot="module-panel-control"] [data-slot="module-control-badge"]')?.getAttribute('data-state')).toBe('own');
    expect(filters(container).textContent).toContain('tX');
  });
});
