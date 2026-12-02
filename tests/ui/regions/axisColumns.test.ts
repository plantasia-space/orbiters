// @vitest-environment jsdom
/**
 * The three axis columns are a third of the row each, whatever they hold: a long caption wraps and
 * ends in "…" (its full text in the title) instead of widening its column, and the Cosmic stack sizes
 * itself to the column's measured width. jsdom has no layout, so the rules that make the columns
 * fixed are checked as written in the stylesheet, and the measured width as the row carries it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { StageSlotsContext, type StageSlots } from '../../../src/ui/react/regions/stageSlots';
import { XYZControls } from '../../../src/ui/react/regions/XYZControls';
import { InfoPanelStoreProvider } from '../../../src/ui/react/regions/InfoPanelStoreContext';

const CSS = readFileSync(resolve(__dirname, '../../../src/ui/react/orbitersUI.css'), 'utf8');
/** The declarations of a top-level rule, by its exact selector. */
const rule = (selector: string) => {
  const at = CSS.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return CSS.slice(at, CSS.indexOf('}', at));
};

let observed: Array<() => void> = [];
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) { observed.push(cb); }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  observed = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

function mount(rowWidth: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.classList.contains('orbiters-react-ui__xyz-row') ? rowWidth : 0;
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
  const parameterManager = new ParameterManager();
  for (const axis of ['x', 'y', 'z']) {
    parameterManager.addMultidimensionalParameter(axis, WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    parameterManager.addMultidimensionalParameter(`${axis}-toggle`, WORLD, 0, 0, 1, { scope: 'DIMENSION' });
  }
  const dimensionProvider = {
    getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const context = createEngineContext({ parameterManager, dimensionProvider } as unknown as Parameters<typeof createEngineContext>[0]);
  // The Studio: every axis carries its name under the knob.
  const slots: StageSlots = { studio: true, bodies: { picked: 'world', pick: vi.fn(), enabled: () => true } };
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(h(EngineProvider, { value: context }, h(InfoPanelStoreProvider, null, h(StageSlotsContext.Provider, { value: slots }, h(XYZControls))))));
  return container;
}

describe('the axis columns', () => {
  it('are a third of the row each, never sized by what they hold', () => {
    const column = rule('.orbiters-react-ui__axis-column');
    expect(column).toMatch(/flex: 1 1 0;/);
    expect(column).toMatch(/min-width: 0;/);
  });

  it('stack the caption as two rows, the name over the value, and end a long one in "…", never wider than the column', () => {
    const caption = rule('.orbiters-react-ui__axis-caption');
    expect(caption).toMatch(/flex-direction: column;/);
    expect(caption).toMatch(/max-width: 100%;/);
    const value = rule('.orbiters-react-ui__axis-value');
    expect(value).toMatch(/text-overflow: ellipsis;/);
    expect(value).toMatch(/min-width: 0;/);
    expect(rule('.orbiters-react-ui__axis-name')).toMatch(/max-width: min\(120px, 100%\);/);
  });

  it('keep two rows while the monitor drives, so an unnamed axis sits level with named ones', () => {
    expect(rule('.orbiters-react-ui__axis-caption:has(> .orbiters-react-ui__axis-value)')).toMatch(/min-height: 2lh;/);
  });

  it('give a narrow box the phone header whatever its height: the short-box header tokens ask for a width too', () => {
    // A box both narrow and short (525 × 650) once got the short box's wider header gaps because the
    // two queries set the same tokens and only their order decided; the queries are now disjoint.
    const shortHeader = CSS.indexOf('@container (max-height: 720px) and (width > 800px) {');
    expect(shortHeader).toBeGreaterThanOrEqual(0);
    const shortBlock = CSS.slice(shortHeader, CSS.indexOf('\n}', shortHeader));
    expect(shortBlock).toMatch(/--orb-header-gap: 0.3rem;/);
    const phoneHeader = CSS.indexOf('@container (max-width: 800px) {\n  .orbiters-react-ui,');
    expect(phoneHeader).toBeGreaterThanOrEqual(0);
    const phoneBlock = CSS.slice(phoneHeader, CSS.indexOf('\n}', phoneHeader));
    for (const token of ['--orb-header-gap: clamp(', '--orb-header-section-gap: clamp(', '--orb-header-btn-size: 1.45rem;', '--orb-header-glyph: 0.88rem;']) expect(phoneBlock).toContain(token);
    // The narrow header is one even row: its sections spread edge to edge by two equal auto margins.
    expect(phoneBlock).toMatch(/\[data-slot="header-shell-grid"\] \{\s*display: flex;/);
    expect(phoneBlock).toMatch(/:is\(\[data-slot="header-shell-center"\], \[data-slot="header-shell-right"\]\) \{\s*margin-left: auto;/);
    // The plain short-box block sets no header token, and pins the knobs at the phone's size.
    const short = CSS.indexOf('@container (max-height: 720px) {');
    const shortTokens = CSS.slice(short, CSS.indexOf('\n  }', short));
    expect(shortTokens).not.toMatch(/--orb-header-/);
    expect(shortTokens).toMatch(/--orb-control-size: 4.6rem;/);
  });

  it('let the Cosmic screen drop the lib\'s 200 px minimum to fit a narrow column', () => {
    const screen = rule('.orbiters-react-ui__cosmic-stack .orbiters-react-ui__cosmic-screen');
    expect(screen).toMatch(/min-width: 0;/);
    expect(screen).toMatch(/max-width: 100%;/);
  });

  it('carry the measured column width on the row, and follow it when the row resizes', () => {
    const container = mount(272);
    const row = container.querySelector<HTMLElement>('.orbiters-react-ui__xyz-row')!;
    expect(row.style.getPropertyValue('--orb-axis-col')).toBe('90px');
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const width = this.classList.contains('orbiters-react-ui__xyz-row') ? 600 : 0;
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    act(() => observed.forEach((cb) => cb()));
    expect(row.style.getPropertyValue('--orb-axis-col')).toBe('200px');
  });

  it('keep the full caption in the title', () => {
    const container = mount(272);
    const names = [...container.querySelectorAll<HTMLElement>('.orbiters-react-ui__axis-name-text')];
    expect(names).toHaveLength(3);
    for (const name of names) expect(name.title).toBe(name.textContent);
  });
});
