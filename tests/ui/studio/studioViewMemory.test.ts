import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DOCK_MAX_SIZE, DOCK_MIN_SIZE, DOCK_STOPS } from 'plantasia.space-design/react/module-components';
import { createLoadedOrbiter } from '../../../src/ui/react/studio/session/loadedOrbiter';
import { startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { recalledDockSize, recalledView } from '../../../src/ui/react/studio/session/studioViewMemory';
import { prefsBag } from '../../../src/config/deviceStorage';

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  };
}

/** A browser window with just the storage and events the Studio touches (this file runs in node). */
const fakeWindow = (localStorage: unknown) => ({ localStorage, dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} });

/** A Studio on a fake API whose reads answer at once with a saved Orbiter. */
function studio() {
  const api = {
    fetchOrbiter: vi.fn(async (id: string) => ({ orbiterId: id, entitiesPreview: { trackId: 't1' }, orbiterSession: startingRack() })),
    patchOrbiter: vi.fn().mockResolvedValue({}),
    checkOrbiterName: vi.fn().mockResolvedValue({ available: true, reason: null }),
    finalizeOrbiter: vi.fn().mockResolvedValue({}),
  };
  const loaded = createLoadedOrbiter({ api, name: 'Moss' });
  const open = async (id: string) => {
    loaded.load(id);
    await vi.runAllTimersAsync();
  };
  return { session: loaded.session, open, view: () => loaded.session.view.getSnapshot() };
}

describe('the Studio view remembered in this browser', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', fakeWindow(memoryStorage()));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens the dock at Compact until the person sizes it, then at their size', async () => {
    const first = studio();
    expect(first.view().dockSize).toBe(DOCK_MIN_SIZE);
    first.session.setDockSize(DOCK_STOPS[1]);
    first.session.setDockSize(DOCK_STOPS[2]);
    await vi.runAllTimersAsync();
    expect(recalledDockSize()).toBe(DOCK_STOPS[2]);
    expect(studio().view().dockSize).toBe(DOCK_STOPS[2]);
  });

  it('keeps the step and the hidden dock per Orbiter', async () => {
    const first = studio();
    await first.open('o1');
    first.session.setStep('visual');
    first.session.setDockOpen(false);
    await first.open('o2');
    first.session.setStep('release');
    first.session.setDockOpen(true);

    const again = studio();
    await again.open('o1');
    expect([again.view().step, again.view().dockOpen]).toEqual(['visual', false]);
    await again.open('o2');
    expect([again.view().step, again.view().dockOpen]).toEqual(['release', true]);
  });

  it('opens as the first time when what is stored is not a view', () => {
    prefsBag.setItem('orbiters.studio.dockSize', String(DOCK_MAX_SIZE + 1));
    prefsBag.setItem('orbiters.studio.views', '{"o1":{"step":"nowhere","dockOpen":"no"}}');
    expect(recalledDockSize()).toBeNull();
    expect(recalledView('o1')).toEqual({});
    prefsBag.setItem('orbiters.studio.views', 'not json');
    expect(recalledView('o1')).toEqual({});
  });

  it('still works when storage is blocked, remembering for this page only', async () => {
    vi.stubGlobal('window', fakeWindow({
      length: 0,
      key: () => null,
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    }));
    const blocked = studio();
    await blocked.open('o1');
    blocked.session.setStep('visual');
    blocked.session.setDockSize(DOCK_MAX_SIZE);
    await vi.runAllTimersAsync();
    expect(blocked.view().step).toBe('visual');
    expect(recalledDockSize()).toBe(DOCK_MAX_SIZE);
  });
});
