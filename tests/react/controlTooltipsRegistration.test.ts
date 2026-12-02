// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerControlTooltips } from '../../src/ui/react/regions/useControlTooltips';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

describe('registerControlTooltips', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('registers the controls already there, then new ones once a frame, until stopped', async () => {
    const frames: Loose[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: Loose) => frames.push(fn));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const root = document.createElement('div');
    root.innerHTML = '<button aria-label="Play">▶</button>';
    document.body.appendChild(root);

    const stop = registerControlTooltips(root);
    expect(root.querySelector('button')!.getAttribute('data-tooltip-role')).toBe('button');

    // A burst of new controls costs one scan, on the next frame.
    for (let i = 0; i < 3; i++) root.appendChild(Object.assign(document.createElement('button'), { ariaLabel: `b${i}` }));
    await Promise.resolve();
    expect(frames).toHaveLength(1);
    frames.shift()();
    expect(root.querySelectorAll('button:not([data-tooltip-role])')).toHaveLength(0);

    stop();
    root.appendChild(document.createElement('button'));
    await Promise.resolve();
    expect(frames).toHaveLength(0);
    root.remove();
  });
});
