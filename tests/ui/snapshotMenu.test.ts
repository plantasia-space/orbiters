// @vitest-environment jsdom
/**
 * The header's snapshot menu, on a real voice: a slot takes where the voice stands, and pressing
 * it puts the voice back there.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../src/ui/react/engine/EngineContext';
import { SnapshotMenu } from '../../src/ui/react/regions/SnapshotMenu';
import i18next from '../../src/i18n/index';
import en from '../../src/i18n/locales/en.json';

beforeAll(async () => {
  await i18next.init({ lng: 'en', resources: { en: { translation: en } } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Radix measures and captures the pointer; jsdom has neither.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => undefined;
});

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

let lastContext: ReturnType<typeof createEngineContext> | null = null;
const contextOf = () => lastContext!;

async function menu() {
  const parameterManager = new ParameterManager();
  parameterManager.addMultidimensionalParameter('x', ['EW::I'], 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
  const context = createEngineContext({ parameterManager, voiceId: 'menu' } as unknown as Parameters<typeof createEngineContext>[0]);
  lastContext = context;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root!.render(h(EngineProvider, { value: context }, h(SnapshotMenu))); });
  const press = async (element: Element | null | undefined) => {
    expect(element).toBeTruthy();
    await act(async () => { (element as HTMLElement).click(); });
  };
  const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const hand = (value: number) => parameterManager.setDimensionValue('x', 'EW::I', value, 'hand', 2, { updateIntent: 'commit' });
  return { parameterManager, press, button, hand };
}

describe('the snapshot menu', () => {
  it('opens onto two empty slots, adds a slot at a time up to ten (1 to 9 then 0), and the glide time', async () => {
    const { press, button } = await menu();
    await press(button('Snapshots'));
    const shown = () => [...document.querySelectorAll('button[aria-label^="Recall snapshot"]')].map((b) => b.getAttribute('aria-label'));
    expect(shown()).toEqual(['Recall snapshot 1', 'Recall snapshot 2']);
    for (const number of [1, 2]) {
      expect(button(`Recall snapshot ${number}`)?.disabled).toBe(true);
      expect(button(`Recall snapshot ${number}`)?.textContent).toContain('Empty');
      expect(button(`Store in snapshot ${number}`)).toBeTruthy();
    }
    const add = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Add slot');
    for (let i = 0; i < 8; i += 1) await press(add());
    expect(shown()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => `Recall snapshot ${n}`));
    expect(add()).toBeUndefined();
    expect(document.body.textContent).toContain('Glide');
  });

  it('always shows every slot up to the last that holds one', async () => {
    const { press, button } = await menu();
    await act(async () => { contextOf().snapshots.save(5); });
    await press(button('Snapshots: on snapshot 6'));
    expect(document.querySelectorAll('button[aria-label^="Recall snapshot"]')).toHaveLength(6);
  });

  it('saves where the voice stands into a slot, and a press on the slot puts it back', async () => {
    const { parameterManager, press, button, hand } = await menu();
    hand(120);
    await press(button('Snapshots'));
    await press(button('Store in snapshot 2'));
    const slot = () => button('Recall snapshot 2');
    expect(slot()?.disabled).toBe(false);
    expect(slot()?.textContent).toContain('Snapshot 2');
    // It holds exactly where the voice stands, so it is the current one.
    expect(slot()?.getAttribute('aria-current')).toBe('true');
    hand(-30);
    await press(slot());
    expect(parameterManager.getDimensionValue('x', 'EW::I')).toBe(120);
    expect(slot()?.getAttribute('aria-current')).toBe('true');
    expect(button('Recall snapshot 1')?.getAttribute('aria-current')).toBeNull();
  });

  it('marks a slot current only when its recall went through', async () => {
    const { parameterManager, press, button, hand } = await menu();
    hand(120);
    await press(button('Snapshots'));
    await press(button('Store in snapshot 1'));
    hand(-30);
    await press(button('Store in snapshot 2'));
    // A room holds the voice: the recall is refused whole, and slot 2 stays the current one.
    parameterManager.setWriteGate(() => false);
    await press(button('Recall snapshot 1'));
    expect(parameterManager.getDimensionValue('x', 'EW::I')).toBe(-30);
    expect(button('Recall snapshot 1')?.getAttribute('aria-current')).toBeNull();
    expect(button('Recall snapshot 2')?.getAttribute('aria-current')).toBe('true');
  });

  it('names a slot: the pencil opens a field, Enter keeps the name, Escape leaves it', async () => {
    const { press, button, hand } = await menu();
    hand(10);
    await press(button('Snapshots'));
    expect(button('Rename snapshot 2')?.disabled).toBe(true);
    await press(button('Store in snapshot 2'));
    await press(button('Rename snapshot 2'));
    const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Name of snapshot 2"]');
    expect(field()).toBeTruthy();
    const type = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(field(), value);
        field()!.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    await type('Drop');
    await act(async () => { field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(field()).toBeNull();
    expect(button('Recall snapshot 2')?.textContent).toContain('Drop');
    await press(button('Rename snapshot 2'));
    await type('Something else');
    await act(async () => { field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(field()).toBeNull();
    // Still open, still called what it was.
    expect(button('Recall snapshot 2')?.textContent).toContain('Drop');
  });

  it('shows a glide from a slot on the camera, and the slot it travels to, until it lands', async () => {
    const { press, button, hand } = await menu();
    hand(120);
    await press(button('Snapshots'));
    await press(button('Store in snapshot 1'));
    await new Promise((resolve) => setTimeout(resolve, 80));
    hand(-30);
    const { snapshots } = contextOf();
    snapshots.slots.setGlideSec(5);
    await press(button('Recall snapshot 1'));
    const camera = () => document.querySelector('[data-slot="corner-button"]');
    expect(camera()?.className).toContain('orbiters-react-ui__snapshot-gliding');
    expect(camera()?.getAttribute('aria-label')).toBe('Snapshots: gliding to 1');
    // The slot it travels to, small on the camera, over a bar that fills in the glide time.
    const indicator = () => camera()?.querySelector('.orbiters-react-ui__snapshot-indicator');
    expect(indicator()?.textContent).toBe('1');
    expect(indicator()?.querySelector<HTMLElement>('.orbiters-react-ui__snapshot-progress')?.style.animationDuration).toBe('5000ms');
    await act(async () => { snapshots.stopGlide(); });
    expect(camera()?.className).not.toContain('orbiters-react-ui__snapshot-gliding');
    // Stopped on the way: it does not stand at the slot, so no number.
    expect(indicator()).toBeNull();
    expect(camera()?.getAttribute('aria-label')).toBe('Snapshots');
  });
});
