// @vitest-environment jsdom
import { act, Children, cloneElement, createElement, StrictMode, type PropsWithChildren, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModuleFrame } from '../../src/embed/module/ModuleFrame';
import { EMBED_IN, EMBED_OUT } from '../../src/embed/contract';
import { openLegacyDocsMessages } from '../../src/embed/module/legacyDocsMessages';

const mocks = vi.hoisted(() => ({
  context: { currentTime: 0 },
  unlock: vi.fn(), playNative: vi.fn(), dispose: vi.fn(), stop: vi.fn(),
}));
vi.mock('../../src/audio/audioContextBoot', () => ({ getAudioContext: () => mocks.context }));
vi.mock('../../src/audio/nativeAudio', () => ({ unlockAudio: mocks.unlock }));
vi.mock('../../src/i18n/index', () => ({ getT: () => (_key: string, options: { defaultValue: string }) => options.defaultValue }));
vi.mock('../../src/modules/ModuleChain', () => ({ ModuleChain: () => null }));
vi.mock('../../src/embed/module/frameEngine', () => ({ createEmbedEngine: () => ({
  load: async () => {}, chain: () => ({ slots: [], definitions: [] }), track: () => null,
  playNative: mocks.playNative, dispose: mocks.dispose, stop: mocks.stop, sleep: mocks.stop,
}) }));
vi.mock('plantasia.space-design/react', () => ({
  Button: ({ children, onClick, disabled }: PropsWithChildren<{ onClick?: () => void; disabled?: boolean }>) => createElement('button', { onClick, disabled }, children),
  ToggleGroup: ({ children, onValueChange }: PropsWithChildren<{ onValueChange: (value: string) => void }>) => createElement('div', {}, Children.toArray(children).map((child) => {
    const element = child as ReactElement<{ value: string; onClick?: () => void }>;
    return cloneElement(element, { onClick: () => onValueChange(element.props.value) });
  })),
  ToggleGroupItem: ({ children, onClick }: PropsWithChildren<{ onClick?: () => void }>) => createElement('button', { onClick }, children),
}));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('frame lifetime', () => {
  it('does not play after a pending gesture unlock resolves following StrictMode unmount', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', undefined);
    let unlock!: () => void;
    mocks.unlock.mockImplementationOnce(() => new Promise<void>((resolve) => { unlock = resolve; }));
    const element = document.createElement('div'); document.body.append(element);
    const root = createRoot(element);
    await act(async () => root.render(createElement(StrictMode, {}, createElement(ModuleFrame, { query: '?embed=module&module=delay&dev=1', dev: true }))));
    const button = (text: string) => [...element.querySelectorAll('button')].find((candidate) => candidate.textContent === text)!;
    await act(async () => button('Hits').click());
    await act(async () => button('Play').click());
    await act(async () => root.unmount());
    await act(async () => unlock());
    expect(mocks.playNative).not.toHaveBeenCalled(); expect(mocks.dispose).toHaveBeenCalled();
    element.remove();
  });
  it('speaks the embed contract and the docs\' legacy words with the page that frames it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly report: () => void) {} observe() { this.report(); } disconnect() {} });
    const parent = { postMessage: vi.fn() };
    const originalParent = window.parent;
    Object.defineProperty(window, 'parent', { value: parent, configurable: true });
    const element = document.createElement('div'); document.body.append(element);
    const root = createRoot(element);
    try {
      await act(async () => root.render(createElement(ModuleFrame, { query: '?embed=module&module=delay' })));
      const sent = () => parent.postMessage.mock.calls.map(([message]) => message as { type: string });
      expect(sent()).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: EMBED_OUT.HEIGHT }),
        expect.objectContaining({ type: 'ps-module-embed:height' }),
        expect.objectContaining({ type: EMBED_OUT.READY, kind: 'module', playing: false }),
      ]));

      const send = (data: unknown, source: unknown) => window.dispatchEvent(new MessageEvent('message', { data, source: source as MessageEventSource }));
      send({ type: EMBED_IN.STOP }, {});
      send({ type: 'ps-module-embed:stop' }, {});
      await act(async () => {});
      expect(mocks.stop).not.toHaveBeenCalled();
      await act(async () => send({ type: EMBED_IN.STOP }, parent));
      expect(mocks.stop).toHaveBeenCalledTimes(1);
      await act(async () => send({ type: 'ps-module-embed:stop' }, parent));
      expect(mocks.stop).toHaveBeenCalledTimes(2);

      await act(async () => root.unmount());
      send({ type: EMBED_IN.STOP }, parent);
      expect(mocks.stop).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(window, 'parent', { value: originalParent, configurable: true });
      element.remove();
    }
  });
  it('sends the docs\' legacy height only when it changes', () => {
    const parent = { postMessage: vi.fn() };
    const legacy = openLegacyDocsMessages(() => {}, { parent, host: window });
    legacy.height(100.2);
    legacy.height(101);
    legacy.height(120);
    expect(parent.postMessage.mock.calls.map(([message]) => message)).toEqual([
      { type: 'ps-module-embed:height', height: 101 },
      { type: 'ps-module-embed:height', height: 120 },
    ]);
    legacy.dispose();
  });
});
