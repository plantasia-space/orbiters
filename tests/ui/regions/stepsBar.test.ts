// @vitest-environment jsdom
// The step sequencer's bar under its lanes: every control writes the slot's value it shows, and the
// direction glyphs mark the one playing.
import { act, createContext, createElement as h, useContext, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StepsBar } from '../../../src/ui/react/regions/StepsBar';
import { noteValueIndex } from '../../../src/audio/notes/timing';

// The library's Popover in place: its Radix copy would bring a second React through the local link.
vi.mock('plantasia.space-design/react', async (original) => {
  const actual = await original<Record<string, unknown>>();
  const Open = createContext<{ open: boolean; set: (o: boolean) => void }>({ open: false, set: () => {} });
  return {
    ...actual,
    Popover: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (o: boolean) => void; children: ReactNode }) => h(Open.Provider, { value: { open, set: onOpenChange } }, children),
    PopoverTrigger: ({ children }: { children: ReactNode }) => {
      const ctx = useContext(Open);
      return h('span', { 'data-trigger': '', onClick: () => ctx.set(!ctx.open) }, children);
    },
    PopoverContent: ({ children }: { children: ReactNode }) => (useContext(Open).open ? h('div', { 'data-pop': '' }, children) : null),
  };
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has none; the knobs and numbers watch their size.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function mount(values: Record<string, number | string>, phone = false) {
  const write = vi.fn();
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(h(StepsBar, { values, write, keyIn: () => undefined, phone })));
  return { el, write };
}

const VALUES = { rate: noteValueIndex('1/16'), direction: 'pingpong', gate: 100, swing: 0, octaveShift: 0, keyTranspose: 'on' };

describe('StepsBar', () => {
  it('shows the rate and the direction playing, and a glyph picks a direction', () => {
    const { el, write } = mount(VALUES);
    expect(el.textContent).toContain('1/16');
    expect(el.textContent).toContain('Ping-pong');
    const pressed = el.querySelectorAll('.orbiters-react-ui__steps-dir[aria-pressed="true"]');
    expect([...pressed].map((b) => b.getAttribute('aria-label'))).toEqual(['Ping-pong']);
    act(() => (el.querySelector('[aria-label="Random"]') as HTMLButtonElement).click());
    expect(write).toHaveBeenCalledWith({ direction: 'random' }, true);
  });

  it('opens the rate grid and picks a rate', () => {
    const { el, write } = mount(VALUES);
    act(() => (el.querySelector('[data-trigger]') as HTMLElement).click());
    const cell = [...el.querySelectorAll('.orbiters-react-ui__steps-rate')].find((b) => b.textContent === '1/8T') as HTMLButtonElement;
    act(() => cell.click());
    expect(write).toHaveBeenCalledWith({ rate: noteValueIndex('1/8T'), clock: '' }, true);
    expect(el.querySelector('[data-pop]')).toBeNull();
  });

  it('flips Keys transpose', () => {
    const { el, write } = mount(VALUES);
    const keys = el.querySelector('.orbiters-react-ui__steps-keys') as HTMLButtonElement;
    expect(keys.textContent).toBe('On');
    act(() => keys.click());
    expect(write).toHaveBeenCalledWith({ keyTranspose: 'off' }, true);
  });

  it('draws Gate, Swing and Octave as knobs, and a phone gets the direction drop-up', () => {
    const { el } = mount(VALUES, true);
    expect(el.querySelectorAll('.orbiters-react-ui__steps-control')).toHaveLength(3);
    expect(el.querySelector('.orbiters-react-ui__steps-dirs')).toBeNull();
    expect(el.querySelectorAll('.orbiters-react-ui__steps-drop')).toHaveLength(2);
  });
});
