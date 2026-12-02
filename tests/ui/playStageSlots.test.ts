// @vitest-environment jsdom
/**
 * In play, picking the Moon or the Star shows that body's dimensions on the view rail and points the
 * axes at the one picked there; the World keeps the play UI's own dimensions. An Orbiter with no Moon
 * or Star dimensions on (saved before racks) keeps the World's everywhere.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PlayStageSlots } from '../../src/ui/react/regions/PlayStageSlots';
import { StageDimensions, useStageSlots } from '../../src/ui/react/regions/stageSlots';
import { DIMENSION_SELECT_EVENT } from '../../src/input/bodySelect';

const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };
  const state = { focus: 'world' as 'world' | 'moon' | 'star', bodies: { moon: ['I', 'II'], star: [] as string[] } };
  const requests = new Set<(dimensionId: string) => void>();
  return {
    state,
    notify,
    /** A pick made off the stage, as the paired phone's arrives. */
    request: (dimensionId: string) => requests.forEach((l) => l(dimensionId)),
    camera: {
      getFocus: () => state.focus,
      setFocus: (body: 'world' | 'moon' | 'star') => { state.focus = body; notify(); },
      available: () => true,
      setAxes: () => {},
      onAxesRequest: (l: (dimensionId: string) => void) => {
        requests.add(l);
        return () => requests.delete(l);
      },
      subscribe,
    },
    modules: { subscribe, bodyDimensions: () => state.bodies },
    dims: { list: () => [{ id: 'EW::I', label: 'EW::I' }], active: () => 'EW::I', setActive: () => {}, subscribe },
  };
});
vi.mock('../../src/ui/react/engine/EngineContext', () => ({
  useEngineCamera: () => engine.camera,
  useEngineModules: () => engine.modules,
  useEngineDims: () => engine.dims,
  useEngineVoiceId: () => null,
}));
vi.mock('../../src/ui/react/parameters', () => ({ useTriggerGroup: () => () => ({}), valueTargetProps: () => ({}) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  engine.state.focus = 'world';
  engine.state.bodies = { moon: ['I', 'II'], star: [] };
});

let axes: string | undefined;
function Probe() {
  const slots = useStageSlots();
  axes = slots?.axesDimension;
  return h(StageDimensions, null, 'world selector');
}

function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(h(PlayStageSlots, null, h(Probe))));
}
const labels = () => [...host.querySelectorAll('.orbiters-react-ui__dim-btn')].map((b) => b.getAttribute('aria-label'));
/** Fires 1, 2, 3 as the keyboard does; true when the World's dimension would still switch. */
const key = (index: number) => {
  const taken: (string | null)[] = [];
  document.dispatchEvent(new CustomEvent(DIMENSION_SELECT_EVENT, { detail: { index, voiceIds: [], taken } }));
  return taken.length === 0;
};

describe("play's stage", () => {
  it("picks the Moon dimension the paired phone asks for, and only one that is switched on", () => {
    mount();
    act(() => engine.camera.setFocus('moon'));
    expect(axes).toBe('moon:I');
    act(() => engine.request('moon:II'));
    expect(axes).toBe('moon:II');
    act(() => engine.request('moon:III'));
    expect(axes).toBe('moon:II');
  });

  it("shows the World's own dimensions and drives the World while the World is picked", () => {
    mount();
    expect(host.textContent).toBe('world selector');
    expect(axes).toBeUndefined();
  });

  it("keeps the World's selector mounted, hidden, while the Moon's shows (its MIDI targets stay)", () => {
    mount();
    act(() => engine.camera.setFocus('moon'));
    expect(host.textContent).toContain('world selector');
    expect(labels()).toEqual(['Dimension I', 'Dimension II']);
  });

  it('starts another Orbiter on its first dimension', () => {
    mount();
    act(() => engine.camera.setFocus('moon'));
    act(() => (host.querySelectorAll('.orbiters-react-ui__dim-btn')[1] as HTMLButtonElement).click());
    expect(axes).toBe('moon:II');
    act(() => { engine.state.bodies = { moon: ['I', 'II'], star: [] }; engine.notify(); });
    expect(axes).toBe('moon:I');
  });

  it("shows the Moon's dimensions and drives the one picked there", () => {
    mount();
    act(() => engine.camera.setFocus('moon'));
    expect(labels()).toEqual(['Dimension I', 'Dimension II']);
    expect(axes).toBe('moon:I');
    act(() => (host.querySelectorAll('.orbiters-react-ui__dim-btn')[1] as HTMLButtonElement).click());
    expect(axes).toBe('moon:II');
  });

  it("takes 1, 2, 3 for the Moon's dimension while the Moon is picked, and leaves them to the World otherwise", () => {
    mount();
    expect(key(1)).toBe(true);
    act(() => engine.camera.setFocus('moon'));
    let passed = true;
    act(() => { passed = key(1); });
    expect(passed).toBe(false);
    expect(axes).toBe('moon:II');
  });

  it('keeps the World everywhere for an Orbiter with no Moon or Star dimensions', () => {
    engine.state.bodies = { moon: [], star: [] };
    mount();
    act(() => engine.camera.setFocus('moon'));
    expect(host.textContent).toBe('world selector');
    expect(axes).toBeUndefined();
    expect(key(1)).toBe(true);
  });
});
