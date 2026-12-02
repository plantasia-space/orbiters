// @vitest-environment jsdom
/**
 * The stage and the drawer share one selection: the stage's dimension buttons show the picked
 * body's dimensions that are on, pick the same dimension the drawer shows, and the World's follow
 * the engine's (keys, MIDI) both ways.
 */
import { act, createElement as h, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StageDimensions, StageSlotsContext } from '../../../src/ui/react/regions/stageSlots';
import { DimensionFocusSync, useStudioStageSlots } from '../../../src/ui/react/studio/stage/StageControls';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { DIMENSION_SELECT_EVENT } from '../../../src/input/bodySelect';
import { MAP_MODE_AT_REST, useMapDevice } from '../../../src/ui/react/studio/mappings/mapMode';
import { docWithBodies } from '../../fixtures/withBodies';

/** The engine's World dimensions: a list, the active one, and a listener per change. */
const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { active: 'EW::I' };
  const dims = {
    list: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id, label: id })),
    active: () => state.active,
    setActive: vi.fn((id: string) => {
      state.active = id;
      listeners.forEach((l) => l());
    }),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return { dims, state, modules: { setRecWriter: () => {} } };
});
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({ useEngineDims: () => engine.dims, useEngineCamera: () => ({ setFocus: () => {}, setAxes: () => {}, getFocus: () => 'world', subscribe: () => () => {} }), useEngineVoiceId: () => 'A', useEngineModules: () => engine.modules }));
vi.mock('../../../src/ui/react/parameters', () => ({ useTriggerGroup: () => () => ({}), valueTargetProps: () => ({}) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  engine.state.active = 'EW::I';
  engine.dims.setActive.mockClear();
});

function Stage({ session }: { session: ReturnType<typeof createStudioSession> }) {
  const slots = useStudioStageSlots(session);
  return h(StageSlotsContext.Provider, { value: slots }, h(DimensionFocusSync, { session }), h(StageDimensions, null, 'play UI selector'));
}

function mount() {
  const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(h(Stage, { session })));
  return session;
}

/** A body starts with dimension I only: grow its stack to three, as the author would. */
function growStack(session: ReturnType<typeof createStudioSession>, body: 'moon' | 'star') {
  act(() => {
    session.setDimensionEnabled({ body, dimension: 'II', enabled: true });
    session.setDimensionEnabled({ body, dimension: 'III', enabled: true });
  });
}

const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.orbiters-react-ui__dim-btn')];
const labels = () => buttons().map((b) => b.getAttribute('aria-label'));

describe("the stage's dimension buttons in the Studio", () => {
  it("draw the picked body's dimensions that are on, in place of the play UI's", () => {
    const session = mount();
    expect(host.textContent).not.toContain('play UI selector');
    expect(labels()).toEqual(['Dimension I']);
    act(() => session.selectBody('moon'));
    // A body starts with I only.
    expect(labels()).toEqual(['Dimension I']);
    growStack(session, 'moon');
    // I on top of the column, III under it.
    expect(labels()).toEqual(['Dimension I', 'Dimension II', 'Dimension III']);
  });

  it('show a dimension switched on or off in the drawer', () => {
    const session = mount();
    act(() => session.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true }));
    expect(labels()).toEqual(['Dimension I', 'Dimension II']);
    act(() => session.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: false }));
    expect(labels()).toEqual(['Dimension I']);
  });

  it('pick what the drawer picks, and the World pick is the one the engine plays', () => {
    const session = mount();
    act(() => session.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true }));
    act(() => session.selectDimension('II'));
    expect(buttons().find((b) => b.getAttribute('aria-pressed') === 'true')?.getAttribute('aria-label')).toBe('Dimension II');
    expect(engine.dims.setActive).toHaveBeenLastCalledWith('EW::II');

    act(() => buttons().find((b) => b.getAttribute('aria-label') === 'Dimension I')!.click());
    expect(session.view.getSnapshot().stage.dimension.world).toBe('I');
    expect(engine.state.active).toBe('EW::I');
  });

  it('take the dimension the engine is playing when the Studio opens, without switching it back', () => {
    engine.state.active = 'EW::II';
    const session = mount();
    expect(session.view.getSnapshot().stage.dimension.world).toBe('II');
    expect(engine.state.active).toBe('EW::II');
    expect(engine.dims.setActive).not.toHaveBeenCalled();
  });

  it("follow the engine when it switches the World's dimension (keys, MIDI)", () => {
    const session = mount();
    act(() => session.selectBody('moon'));
    act(() => engine.dims.setActive('EW::III'));
    const stage = session.view.getSnapshot().stage;
    expect(stage.dimension.world).toBe('III');
    expect(stage.body).toBe('world');
  });

  it("take 1, 2, 3 for the picked Moon's or Star's dimension, and leave the World's alone", () => {
    const session = mount();
    growStack(session, 'star');
    act(() => session.selectBody('star'));
    const taken: (string | null)[] = [];
    act(() => { document.dispatchEvent(new CustomEvent(DIMENSION_SELECT_EVENT, { detail: { index: 1, voiceIds: [], taken } })); });
    expect(taken).toEqual(['A']);
    expect(session.view.getSnapshot().stage).toMatchObject({ body: 'star', dimension: { star: 'II', world: 'I' } });
    expect(engine.dims.setActive).not.toHaveBeenCalled();
  });

  it('let 1, 2, 3 switch the World (and the engine) when the World is picked', () => {
    mount();
    const taken: (string | null)[] = [];
    document.dispatchEvent(new CustomEvent(DIMENSION_SELECT_EVENT, { detail: { index: 1, voiceIds: [], taken } }));
    expect(taken).toEqual([]);
  });

  it('leave a key aimed at other voices to them', () => {
    const session = mount();
    growStack(session, 'star');
    act(() => session.selectBody('star'));
    const key = (voiceIds: string[], taken: (string | null)[]) => new CustomEvent(DIMENSION_SELECT_EVENT, { detail: { index: 1, voiceIds, taken } });
    const forB: (string | null)[] = [];
    act(() => { document.dispatchEvent(key(['B'], forB)); });
    expect(forB).toEqual([]);
    expect(session.view.getSnapshot().stage.dimension.star).toBe('I');
    const forBoth: (string | null)[] = [];
    act(() => { document.dispatchEvent(key(['A', 'B'], forBoth)); });
    expect(forBoth).toEqual(['A']);
    expect(session.view.getSnapshot().stage.dimension.star).toBe('II');
  });
});

describe("the stage's axes in map mode", () => {
  /** The Mappings device, mounted as the shell does: while the drawer is open, for the picked body and dimension. */
  function Device({ session }: { session: ReturnType<typeof createStudioSession> }) {
    const stage = session.view.getSnapshot().stage;
    useMapDevice(session, stage.body, stage.dimension[stage.body], true);
    return null;
  }
  function Armed({ session }: { session: ReturnType<typeof createStudioSession> }) {
    const slots = useStudioStageSlots(session);
    const open = useSyncExternalStore(session.view.subscribe, () => session.view.getSnapshot().dockOpen);
    return h('div', null, h('i', { 'data-armed': String(slots.mapping!.armed) }), open ? h(Device, { session }) : null);
  }
  const armed = () => host.querySelector('i')!.getAttribute('data-armed');

  it('pick what a knob maps to in the Visual step as in the Instrument step, while the drawer is open', () => {
    const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(h(Armed, { session })));
    act(() => session.view.patch({ step: 'instrument', dockTab: 'modules', dockOpen: true, mapMode: { ...MAP_MODE_AT_REST, armed: true } }));
    expect(armed()).toBe('true');
    act(() => session.view.patch({ step: 'visual' }));
    expect(armed()).toBe('true');
    act(() => session.view.patch({ dockOpen: false }));
    expect(armed()).toBe('false');
  });
});
