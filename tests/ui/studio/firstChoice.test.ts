// @vitest-environment jsdom
/**
 * The empty World I's first choice (Audio or Notes) with the real dock and the real Studio session,
 * and where the audio is picked.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { ModulesDock } from '../../../src/ui/react/studio/sound/ModulesDock';
import { newOrbiterRack, rackOf, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { createStudioSession, emptyStudioDoc } from '../../../src/ui/react/studio/session/studioSession';
import { TooltipProvider } from 'plantasia.space-design/react';

// A live-linked design library brings its own copy of Radix (and of React behind it); its menus are
// plain containers here. They hold no state the dock's commits depend on.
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
    Tooltip: passthrough,
    TooltipContent: passthrough,
    TooltipProvider: passthrough,
    TooltipTrigger: passthrough,
  };
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  // The module picker's list scrolls its picked row into view; jsdom lays nothing out.
  Element.prototype.scrollIntoView ??= () => {};
});

const fakeEngine = () => ({
  setModuleChain: vi.fn(async () => true),
  setModuleParam: vi.fn(() => true),
  setModuleBypass: vi.fn(() => true),
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

async function mount() {
  const dimensionProvider = {
    getAvailableDimensions: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const context = createEngineContext({
    parameterManager: new ParameterManager(), audioEngineProvider: () => fakeEngine(), dimensionProvider: dimensionProvider as never,
  });
  const session = createStudioSession({ initialDoc: { ...emptyStudioDoc('Test'), rack: newOrbiterRack() }, persist: vi.fn() });
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(h(TooltipProvider, null, h(EngineProvider, { value: context }, h(ModulesDock, { drawerRoom: 300, session }))));
  });
  const choice = (kind: 'audio' | 'notes') => container.querySelector<HTMLButtonElement>(`.orb-studio__choice[data-kind="${kind}"]`)!;
  const asking = () => !!container.querySelector('.orb-studio__first-choice');
  // What the author put in World I (its Channel is always there).
  const worldI = () => rackOf(session.getDoc().rack as Rack, 'world', 'I').map((slot) => slot.moduleId).filter((id) => id !== 'ps.channel');
  return { session, container, choice, asking, worldI };
}

const typeOf = (id: string) => MODULE_CATALOG.get(id)!.manifest.type;

describe('an empty World I asks what the Orbiter plays', () => {
  it('Audio adds nothing: the rack opens with only the track instruments in its picker', async () => {
    const { session, container, choice, asking, worldI } = await mount();
    expect(asking()).toBe(true);
    act(() => choice('audio').click());
    expect(asking()).toBe(false);
    expect(worldI()).toEqual([]);
    expect(session.view.getSnapshot().worldKind).toBe('audio');
    const text = container.textContent ?? '';
    expect(text).toContain(typeOf('ps.trackPlayer'));
    expect(text).toContain(typeOf('ps.granular'));
    expect(text).not.toContain(typeOf('ps.subtractive'));
  });

  it('Notes adds nothing either, and offers only the notes instruments; Change asks again', async () => {
    const { session, container, choice, asking, worldI } = await mount();
    act(() => choice('notes').click());
    expect(asking()).toBe(false);
    expect(worldI()).toEqual([]);
    expect(session.view.getSnapshot().worldKind).toBe('notes');
    const text = container.textContent ?? '';
    expect(text).toContain(typeOf('ps.subtractive'));
    expect(text).not.toContain(typeOf('ps.trackPlayer'));
    expect(text).not.toContain(typeOf('ps.granular'));
    act(() => session.setWorldKind(null));
    expect(asking()).toBe(true);
  });

  it('forgets the answer once an instrument is in, and asks again when World I is emptied', async () => {
    const { session, choice, asking } = await mount();
    act(() => choice('notes').click());
    let slotId = '';
    await act(async () => { slotId = session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.subtractive' }); });
    expect(session.view.getSnapshot().worldKind).toBe(null);
    expect(asking()).toBe(false);
    await act(async () => { session.removeModule({ body: 'world', dimension: 'I', slotId }); });
    expect(asking()).toBe(true);
  });
});

describe('the module that plays the track picks its audio', () => {
  it('asks for an audio in its header until one is picked, then names it', async () => {
    const { session, container } = await mount();
    await act(async () => { session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.trackPlayer' }); });
    const asks = () => !!container.querySelector('[data-slot="module-panel-requirement"]');
    const named = () => [...container.querySelectorAll('[data-slot="module-panel-sub"]')].map((el) => el.textContent);
    await vi.waitFor(() => expect(asks()).toBe(true));
    // Its Choose audio breathes until an audio is picked.
    expect(container.querySelector('[data-asks-audio] [data-slot="module-panel-requirement-action"]')).not.toBeNull();
    await act(async () => { session.setPreviewTrack({ id: 't1', title: 'Rain on Tin', imageUrl: null }); });
    await vi.waitFor(() => expect(named()).toContain('Rain on Tin'));
    expect(asks()).toBe(false);
    expect(container.querySelector('[data-asks-audio]')).toBeNull();
  });

  it('asks nothing of a notes instrument', async () => {
    const { session, container } = await mount();
    await act(async () => { session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.subtractive' }); });
    await vi.waitFor(() => expect(container.querySelector('[data-slot="module-panel-header"]')).not.toBeNull());
    expect(container.querySelector('[data-slot="module-panel-requirement"]')).toBeNull();
  });
});

describe('what an empty World I was said to play', () => {
  it('is the session\'s: cleared by any instrument landing in World I, and by another Orbiter loading', () => {
    const session = createStudioSession({ initialDoc: { ...emptyStudioDoc('Test'), rack: newOrbiterRack() }, persist: vi.fn() });
    session.setWorldKind('audio');
    // Not from the drawer: the session clears it whoever edits the rack.
    session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.trackPlayer' });
    expect(session.view.getSnapshot().worldKind).toBe(null);
    session.undo();
    session.setWorldKind('notes');
    session.setOrbiter(null);
    expect(session.view.getSnapshot().worldKind).toBe(null);
  });
});
