// @vitest-environment jsdom
/**
 * The drawer's Dimensions tab: it draws the picked body's wiring from the rack, offers only the
 * shapes the body may take, switches dimensions on and off, and picking a ring or a body in any
 * view picks it on the stage.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DimensionsDock, DimensionsViewSwitch } from '../../../src/ui/react/studio/dimensions/DimensionsDock';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import notifications from '../../../src/core/AppNotifications';
import { docWithBodies } from '../../fixtures/withBodies';

// II and III take notes instruments (only I plays the track): the catalog's test synth, behind its
// development flag, set before the catalog loads.
vi.hoisted(() => window.history.replaceState(null, '', '/?noteModules=1'));
const SYNTH = 'test.notes.instrument';

// A live-linked design library brings its own copy of React; its stateful parts are plain stand-ins
// here. A part's card is its label and a switch button.
vi.mock('plantasia.space-design/react', async (original) => {
  const { Children, cloneElement, createElement } = await import('react');
  type Item = { props: { value: string } };
  return {
    ...(await original<Record<string, unknown>>()),
    useIsMobileNav: () => false,
    // The view switch: a row of buttons, each handing its value to the group.
    ToggleGroup: ({ children, onValueChange, value }: { children?: unknown; onValueChange: (v: string) => void; value: string }) =>
      createElement('div', { 'data-slot': 'view-switch', 'data-value': value }, Children.map(children as never, (item: Item) => cloneElement(item as never, { onClick: () => onValueChange(item.props.value) } as never))),
    ToggleGroupItem: ({ children, onClick, disabled, value }: { children?: unknown; onClick?: () => void; disabled?: boolean; value: string }) =>
      createElement('button', { type: 'button', onClick, disabled, 'data-value': value }, children as never),
    // A World card's S: a button that flips.
    Toggle: ({ children, pressed, onPressedChange }: { children?: unknown; pressed?: boolean; onPressedChange?: (on: boolean) => void }) =>
      createElement('button', { type: 'button', 'data-slot': 'strip-solo', 'aria-pressed': !!pressed, onClick: () => onPressedChange?.(!pressed) }, children as never),
  };
});
// Picking a body moves the camera, as the stage's switcher does.
const camera = vi.hoisted(() => ({ setFocus: vi.fn(), setAxes: vi.fn() }));
// The All view reads the LFO bank for its latency line: a bank that never changes.
const lfo = { subscribe: () => () => {}, definition: () => ({}), rateHz: () => 1, rateIns: () => [], bodyRates: () => ({}), dimensions: () => 3 };
// The voice's track plays through the time stretch.
const modules = { instrumentContext: () => ({ trackLatencyMs: 60 }), subscribeInstruments: () => () => {} };
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({ useEngineCamera: () => camera, useEngineLfo: () => lfo, useEngineModules: () => modules }));
vi.mock('plantasia.space-design/react/module-components', async (original) => {
  const { createElement } = await import('react');
  type Card = { label: string; on: boolean; onToggle?: (on: boolean) => void; onSelect?: () => void; summary?: string; note?: string };
  return {
    ...(await original<Record<string, unknown>>()),
    // A World card's knob: what it shows, and a turn to −6.
    ModuleKnob: ({ control }: { control: { id: string; value: number; onValueCommit?: (v: number) => void } }) =>
      createElement('button', { type: 'button', 'data-slot': 'strip-knob', 'data-id': control.id, 'data-value': control.value, onClick: () => control.onValueCommit?.(-6) }),
    RoutingPartCard: ({ label, on, onToggle, onSelect, summary, note }: Card) =>
      createElement('div', { 'data-slot': 'routing-part-card', 'data-on': on || undefined },
        createElement('button', { type: 'button', onClick: onSelect }, label),
        createElement('button', { type: 'button', role: 'switch', 'aria-checked': on, disabled: !onToggle, onClick: () => onToggle?.(!on) }),
        note, summary),
  };
});

// jsdom lays nothing out: the tab reads a drawer at Full.
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1400 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 384 });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
});

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

/** A body starts with dimension I only: grow its stack to three, as the author would. */
function growStack(session: ReturnType<typeof createStudioSession>, body: 'moon' | 'star') {
  act(() => {
    session.setDimensionEnabled({ body, dimension: 'II', enabled: true });
    session.setDimensionEnabled({ body, dimension: 'III', enabled: true });
  });
}

function mount() {
  const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(h('div', null, h(DimensionsViewSwitch, { session }), h(DimensionsDock, { session }))));
  return session;
}

const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const rings = () => all('[data-slot="routing-diagram-node"]');
const shapes = () => all('[data-slot="routing-preset"]').map((b) => b.textContent);
const switches = () => all('[role="switch"]') as HTMLButtonElement[];
const press = (el: Element) => act(() => (el as HTMLElement).click());

describe('the Dimensions tab', () => {
  it("draws the picked body's enabled dimensions, from MIDI in, and the World's switches", () => {
    mount();
    expect(rings()).toHaveLength(1);
    expect(host.textContent).toContain('MIDI in');
    // Every switch can be pressed; the cards carry no standing notes.
    expect(switches().map((s) => s.disabled)).toEqual([false, false, false]);
    expect(host.textContent).not.toContain('always on');
    expect(host.textContent).not.toContain('first');
    expect(shapes()).toEqual(['I']);
  });

  it('says why a switch that cannot flip stays put, only when it is pressed', () => {
    const hint = vi.spyOn(notifications, 'showToast').mockImplementation(() => undefined);
    try {
      mount();
      // III waits for II (pressed twice: one hint); I is always on.
      press(switches()[2]);
      press(switches()[2]);
      press(switches()[0]);
      expect(rings()).toHaveLength(1);
      expect(hint.mock.calls.map(([message]) => message)).toEqual(['Enable Dimension II first', 'Dimension I is always on']);
    } finally {
      hint.mockRestore();
    }
  });

  it('switches a dimension on, wires it where it may go, and picks it', () => {
    const session = mount();
    press(switches()[1]);
    expect(rings()).toHaveLength(2);
    // II has no instrument: it can only follow I.
    expect(shapes()).toEqual(['I → II']);
    expect(session.view.getSnapshot().stage.dimension.world).toBe('II');
  });

  it('seats a second World instrument in the first stage, and one undo brings back the wiring', () => {
    const session = mount();
    // A Notes Orbiter: World I plays the synth (an Audio Orbiter's II and III hold effects).
    const first = session.docStore.getSnapshot().doc.rack.bodies.world.dimensions[0].sound.rack.find((slot: { moduleId: string }) => slot.moduleId === 'ps.trackPlayer');
    act(() => void (first
      ? session.replaceModule({ body: 'world', dimension: 'I', slotId: first.slotId, moduleId: SYNTH })
      : session.addModule({ body: 'world', dimension: 'I', moduleId: SYNTH })));
    press(switches()[1]);
    act(() => void session.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH }));
    expect(shapes()).toEqual(['I + II']);
    expect(all('[data-slot="routing-preset"][aria-pressed="true"]').map((b) => b.textContent)).toEqual(['I + II']);
    act(() => session.undo());
    expect(shapes()).toEqual(['I → II']);

    // An instrument in III and none in II: III joins I, and II follows them.
    press(switches()[2]);
    act(() => void session.addModule({ body: 'world', dimension: 'III', moduleId: SYNTH }));
    expect(shapes()).toEqual(['I + III → II']);
    expect(rings()).toHaveLength(3);
  });

  it("opens a dimension's rack on a double press", () => {
    const session = mount();
    growStack(session, 'moon');
    act(() => session.selectBody('moon'));
    // Two presses of the same ring, close together (a mouse, a tap or the keyboard).
    press(rings()[2]);
    press(rings()[2]);
    expect(session.view.getSnapshot().stage.dimension.moon).toBe('III');
    expect(session.view.getSnapshot().dockTab).toBe('modules');
  });

  it("offers every common shape in the Moon, and applies one", () => {
    const session = mount();
    growStack(session, 'moon');
    act(() => session.selectBody('moon'));
    expect(shapes()).toEqual(['I → II → III', 'I → II + III', 'I + II → III', 'I + II + III']);
    press(all('[data-slot="routing-preset"]')[1]);
    expect(session.docStore.getSnapshot().doc.rack.bodies.moon!.routing.stages).toEqual([['I'], ['II', 'III']]);
    // No −6 dB on the Moon's branches: each hears its own send whole, its Channel sets its level.
    expect(all('[data-slot="routing-diagram-hint"]')).toEqual([]);
    expect(all('[data-slot="routing-preset"][aria-pressed="true"]').map((b) => b.textContent)).toEqual(['I → II + III']);
  });

  it('opens a body from All bodies, and every body shows in the Overview', () => {
    const session = mount();
    act(() => session.setDimensionsView('all'));
    // The new Orbiter's Audio player: its time stretch makes the World late.
    expect(host.textContent).toContain('World +60 ms');
    press(all('[data-slot="routing-system-block"]').find((b) => b.textContent?.startsWith('Star'))!);
    expect(session.view.getSnapshot().stage.body).toBe('star');
    expect(session.view.getSnapshot().dimensionsView).toBe('body');
    expect(host.textContent).toContain('World + Moon return');

    act(() => session.setDimensionsView('overview'));
    expect(all('[data-slot="orbit-overview-node"]').map((n) => n.querySelector('.font-bold')?.textContent)).toEqual(['World', 'Moon', 'Star']);
  });

  it("puts each World dimension's Channel on its card: Level, S, a send per Moon dimension that is on", () => {
    const session = mount();
    const knobs = () => all('[data-slot="strip-knob"]').map((k) => k.dataset.id);
    // World I is on, so is the Moon's I.
    expect(knobs()).toEqual(['level', 'sendI']);
    expect(host.textContent).toContain('Moon I');
    const utility = () => (session.getDoc().rack as { bodies: { world: { dimensions: { sound: { rack: { params: Record<string, unknown> }[] } }[] } } })
      .bodies.world.dimensions[0].sound.rack.at(-1)!.params;
    press(all('[data-slot="strip-solo"]')[0]);
    press(all('[data-slot="strip-knob"]')[1]);
    expect(utility()).toEqual({ sendI: -6, solo: 'on' });
    // Two Moon dimensions side by side: two sends.
    act(() => {
      session.setDimensionEnabled({ body: 'moon', dimension: 'II', enabled: true });
      session.setRouting({ body: 'moon', stages: [['I', 'II']] });
    });
    expect(knobs()).toEqual(['level', 'sendI', 'sendII']);
    // Three in a row: three sends, whatever the wiring.
    act(() => {
      session.setDimensionEnabled({ body: 'moon', dimension: 'III', enabled: true });
      session.setRouting({ body: 'moon', stages: [['I'], ['II'], ['III']] });
    });
    expect(knobs()).toEqual(['level', 'sendI', 'sendII', 'sendIII']);
  });

  it('switches between each body, all of them and the overview in the bar', () => {
    const session = mount();
    const option = (value: string) => host.querySelector<HTMLButtonElement>(`[data-slot="view-switch"] [data-value="${value}"]`)!;
    expect([...host.querySelectorAll('[data-slot="view-switch"] button')].map((b) => b.textContent)).toEqual(['World', 'Moon', 'Star', 'All', 'Overview']);
    press(option('moon'));
    expect(session.view.getSnapshot().stage.body).toBe('moon');
    expect(camera.setFocus).toHaveBeenLastCalledWith('moon');
    // The Moon has no shared start: it names only where it returns to.
    expect(host.textContent).toContain('return to the Star');
    expect(host.textContent).not.toContain('sends from the World');
    press(option('all'));
    expect(session.view.getSnapshot().dimensionsView).toBe('all');
    press(option('star'));
    expect(session.view.getSnapshot()).toMatchObject({ dimensionsView: 'body', stage: { body: 'star' } });
  });
});
