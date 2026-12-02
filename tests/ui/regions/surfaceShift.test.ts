// @vitest-environment jsdom
/**
 * Shift on a play surface: one state for every sequencer, and one button. Held while the button is
 * pressed, kept on by a short tap or by Enter / Space, and joined with the Shift key.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';

import { ShiftButton, setSurfaceShiftLatch, surfaceShift, surfaceStore } from '../../../src/ui/react/regions/surfaceShift';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  setSurfaceShiftLatch(false);
  // Any press left down goes as a window that lost the focus lets it go.
  window.dispatchEvent(new Event('blur'));
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function mount(): HTMLButtonElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(h(ShiftButton, { title: 'Shift here' })));
  return container.querySelector('button')!;
}

/** jsdom has no PointerEvent constructor everywhere: a mouse event under the pointer's name is what React hears. */
const pointer = (target: Element, type: string) => act(() => { target.dispatchEvent(new MouseEvent(type, { bubbles: true })); });
const key = (target: Element, name: string, init: KeyboardEventInit = {}) => act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })); });

describe('the surface\'s Shift button', () => {
  it('is Shift for as long as it is held, and no longer', () => {
    const button = mount();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    pointer(button, 'pointerdown');
    expect(surfaceShift()).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    now.mockReturnValue(2000);
    pointer(button, 'pointerup');
    expect(surfaceShift()).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    // A press cancelled under the finger lets go as well.
    pointer(button, 'pointerdown');
    pointer(button, 'pointercancel');
    expect(surfaceShift()).toBe(false);
  });

  it('a short tap keeps it on; another takes it off', () => {
    const button = mount();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    pointer(button, 'pointerdown');
    now.mockReturnValue(1100);
    pointer(button, 'pointerup');
    expect(surfaceShift()).toBe(true);
    pointer(button, 'pointerdown');
    pointer(button, 'pointerup');
    expect(surfaceShift()).toBe(false);
  });

  it('Enter and Space keep it on from the keyboard', () => {
    const button = mount();
    key(button, 'Enter');
    expect(surfaceShift()).toBe(true);
    key(button, ' ');
    expect(surfaceShift()).toBe(false);
  });

  it('gone from under the finger, it lets Shift go', () => {
    const button = mount();
    pointer(button, 'pointerdown');
    expect(surfaceShift()).toBe(true);
    act(() => root?.unmount());
    root = null;
    expect(surfaceShift()).toBe(false);
  });

  it('two buttons: one gone, or let go, never lets the other\'s hold go', () => {
    const first = mount();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const second = createRoot(container);
    act(() => second.render(h(ShiftButton, {})));
    const other = container.querySelector('button')!;
    pointer(first, 'pointerdown');
    pointer(other, 'pointerdown');
    pointer(other, 'pointercancel');
    expect(surfaceShift()).toBe(true);
    act(() => second.unmount());
    expect(surfaceShift()).toBe(true);
    pointer(first, 'pointercancel');
    expect(surfaceShift()).toBe(false);
  });

  it('a window that loses the focus lets a held button go', () => {
    const button = mount();
    pointer(button, 'pointerdown');
    expect(surfaceShift()).toBe(true);
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(surfaceShift()).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('wears the library\'s one look, at the height of its row', () => {
    const button = mount();
    expect(button.getAttribute('data-slot')).toBe('shift-button');
    expect(button.style.height).toBe('28px');
    expect(button.textContent).toBe('Shift');
  });
});

describe('Ctrl on the press under way', () => {
  it('a pad pressed from the keyboard is no Ctrl press, whatever the last pointer was', () => {
    act(() => { window.dispatchEvent(new MouseEvent('pointerdown', { ctrlKey: true })); });
    expect(surfaceStore()).toBe(true);
    key(document.body, 'Enter');
    expect(surfaceStore()).toBe(false);
  });
});
