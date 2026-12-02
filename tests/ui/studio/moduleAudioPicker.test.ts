// @vitest-environment jsdom
/**
 * The audio picker in a track module's header: a pick sets the audio and closes the dropdown; clearing
 * keeps it open to pick again. (Opening straight into the search is the library popover's focus hook,
 * checked by hand: a live-linked library's popovers do not render here.)
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStudioSession, emptyStudioDoc } from '../../../src/ui/react/studio/session/studioSession';

// The library's popover is a plain container here, and its search a pair of buttons that pick or clear.
vi.mock('plantasia.space-design/react', async (original) => {
  const { createElement } = await import('react');
  const passthrough = ({ children }: { children?: unknown }) => createElement('div', null, children as never);
  return {
    ...(await original<Record<string, unknown>>()),
    Popover: passthrough,
    PopoverTrigger: passthrough,
    PopoverContent: passthrough,
    EntitySearchCombobox: ({ onValueChange }: { onValueChange: (value: unknown) => void }) => createElement('div', null,
      createElement('button', { 'data-pick': '', onClick: () => onValueChange({ id: 't1', title: 'Rain on Tin', imageUrl: null }) }),
      createElement('button', { 'data-clear': '', onClick: () => onValueChange(null) })),
  };
});
const { ModuleAudioPicker } = await import('../../../src/ui/react/studio/shell/PreviewMenu');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('the module audio picker', () => {
  it('closes on a pick, with the audio set; a clear leaves it open', async () => {
    const session = createStudioSession({ initialDoc: emptyStudioDoc('Test'), persist: vi.fn() });
    const onOpenChange = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(h(ModuleAudioPicker, { onPick: session.setPreviewTrack, search: async () => [], track: null, disabled: false, open: true, onOpenChange }));
    });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-clear]')!.click(); });
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-pick]')!.click(); });
    expect(session.getDoc().previewTrack?.id).toBe('t1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
