import { afterEach, describe, expect, it, vi } from 'vitest';

import { bindRealmLoad, playRegistry } from '../../../src/ui/react/engine/playCapabilities';
import { watchRealmVisuals } from '../../../src/multi/realmVisualLoad';

const sound = { total: 40, step: 'medium' as const, stages: [{ letter: 'A', title: 'Track', load: { total: 40, step: 'medium' as const } }], unmeasured: 0 };

describe('load.read', () => {
  let unbind: (() => void) | null = null;
  afterEach(() => {
    unbind?.();
    unbind = null;
  });

  it('is a query the assistant can call, unavailable until a realm binds its readings', async () => {
    const info = playRegistry().list().find((entry) => entry.name === 'load.read');
    expect(info?.kind).toBe('query');
    await expect(playRegistry().invoke('load.read', {}, { source: 'orchidea' })).rejects.toThrow();
  });

  it("answers with the realm's sound and visuals", async () => {
    unbind = bindRealmLoad({ sound: () => sound, visuals: () => null });
    await expect(playRegistry().invoke('load.read', {}, { source: 'orchidea' })).resolves.toEqual({ summary: { total: 40, step: 'medium' }, sound, visuals: null, drops: null });
  });

  it('stops answering once the realm unbinds', async () => {
    bindRealmLoad({ sound: () => sound, visuals: () => null })();
    await expect(playRegistry().invoke('load.read', {}, { source: 'orchidea' })).rejects.toThrow();
  });
});

describe('watchRealmVisuals', () => {
  it("reads the realm's frames through the compositor's probe, and lets go of it", () => {
    let probe: { onFrame(nowMs: number): void } | null = null;
    const host = { setFrameProbe: vi.fn((next) => { probe = next; }) };
    const now = vi.spyOn(performance, 'now');
    const watch = watchRealmVisuals(host, () => ({ modules: ['stars'], on: 1 }));
    // Two seconds of 60 frames a second.
    for (let i = 0; i <= 120; i += 1) probe!.onFrame(i * (1000 / 60));
    now.mockReturnValue(2000);
    const reading = watch.read();
    expect(reading?.fps).toBe(60);
    expect(reading?.modules).toEqual(['stars']);
    watch.dispose();
    expect(host.setFrameProbe).toHaveBeenLastCalledWith(null);
    now.mockRestore();
  });
});
