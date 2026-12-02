// @vitest-environment jsdom
/**
 * A device card's Scene preview while its Scene is off: nothing runs. Its values changing redraw
 * nothing, and turning it back on draws again.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const stage = { still: vi.fn(), forget: vi.fn() };
vi.mock('../../../src/visual/scene/previewStage', () => ({
  PREVIEW_WIDTH: 170,
  PREVIEW_HEIGHT: 110,
  acquireScenePreview: () => ({ stage, release: vi.fn() }),
}));
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({ useEngineScene: () => ({ previewVoice: () => null }) }));

const { ScenePreview } = await import('../../../src/ui/react/studio/visuals/ScenePreview');
const { default: grainDisk } = await import('../../../src/visual/modules/grainDisk/v1');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('the Scene preview of a device card', () => {
  it('draws nothing more while its Scene is off, and draws again when it comes back on', () => {
    root = createRoot(document.body.appendChild(document.createElement('div')));
    const render = (props: { off: boolean; device: Record<string, number> }) =>
      act(() => root!.render(h(ScenePreview, { definition: grainDisk, scene: { amount: 70 }, ...props })));

    render({ off: true, device: { mix: 75 } });
    // One still, so the card shows what it would be.
    expect(stage.still).toHaveBeenCalledTimes(1);
    render({ off: true, device: { mix: 40 } });
    expect(stage.still).toHaveBeenCalledTimes(1);
    render({ off: false, device: { mix: 40 } });
    expect(stage.still).toHaveBeenCalledTimes(2);
    render({ off: false, device: { mix: 20 } });
    expect(stage.still).toHaveBeenCalledTimes(3);
  });
});
