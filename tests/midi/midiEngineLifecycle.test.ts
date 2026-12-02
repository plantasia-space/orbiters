// @vitest-environment jsdom
/**
 * Opening MIDI at load, letting a removed voice go, and the slices' loads across a change of person.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  active: null as { parameterManager: object } | null,
  /** Each slice load waits for its own gate. */
  landings: [] as Array<() => void>,
}));

vi.mock('../../src/voice/VoiceRegistry', () => ({
  voiceRegistry: { getActive: () => h.active, get: () => null, all: () => [], size: 0, onActiveChange: () => () => {} },
}));
vi.mock('../../src/input/midi/midiSliceSource', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  loadMidiSlices: vi.fn(
    (keys: string[]) =>
      new Promise((resolve) => {
        h.landings.push(() => resolve(new Map(keys.map((key) => [key, { slice: {}, source: 'network', outcome: 'network' }]))));
      }),
  ),
}));

const { MidiLifecycle } = await import('../../src/input/midi/engine/lifecycle');
const { MidiSlices } = await import('../../src/input/midi/engine/slices');
const { MidiScope } = await import('../../src/input/midi/engine/scope');
const { BindingStore } = await import('../../src/input/midi/engine/store');
const { MidiTargets } = await import('../../src/input/midi/engine/targets');
const { MidiDecoder } = await import('../../src/input/midi/engine/decoder');
const { ScopedMidiMap } = await import('../../src/input/midi/ScopedMidiMap');

const ports = () => ({ ensureAccess: vi.fn(async () => ({})), getConnectedOutputs: () => [], send: () => true });
const lifecycle = () =>
  new MidiLifecycle({ ports: ports(), store: new BindingStore(), scope: new MidiScope(), decoder: new MidiDecoder(), inputsChanged: () => {} });

describe('opening MIDI at load', () => {
  const permission = (query: () => Promise<unknown>) =>
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
  afterEach(() => {
    delete (navigator as { permissions?: unknown }).permissions;
  });

  it('connects when the browser has already granted MIDI, silently', async () => {
    permission(async () => ({ state: 'granted' }));
    const life = lifecycle();
    const activate = vi.spyOn(life, 'activate');
    await life.activateIfPermitted();
    expect(activate).toHaveBeenCalledWith({ silent: true });
    expect(life.activated).toBe(true);
  });

  it('leaves it to a gesture when the browser would still have to ask, or has no midi permission', async () => {
    const life = lifecycle();
    const activate = vi.spyOn(life, 'activate');
    permission(async () => ({ state: 'prompt' }));
    await life.activateIfPermitted();
    permission(async () => {
      throw new TypeError('not a valid PermissionName');
    });
    await expect(life.activateIfPermitted()).resolves.toBeUndefined();
    expect(activate).not.toHaveBeenCalled();
  });
});

describe('a voice going away', () => {
  beforeEach(() => {
    h.active = null;
  });

  it('is let go at once, and the voice focused once the removal is over takes over', async () => {
    const life = lifecycle();
    const gone = { parameters: new Map(), subscribe: () => {}, unsubscribe: () => {} };
    const next = { parameterManager: { parameters: new Map(), subscribe: () => {}, unsubscribe: () => {} } };
    life.setParameters(gone);
    life.releaseParameters(gone);
    expect(life.parameters).toBeNull();
    h.active = next;
    await Promise.resolve();
    expect(life.parameters).toBe(next.parameterManager);
  });

  it('stays empty when the voice disposed is still the focused one, and keeps a manager it does not hold', async () => {
    const life = lifecycle();
    const gone = { parameters: new Map(), subscribe: () => {}, unsubscribe: () => {} };
    life.setParameters(gone);
    h.active = { parameterManager: gone };
    life.releaseParameters(gone);
    await Promise.resolve();
    expect(life.parameters).toBeNull();

    const held = { parameters: new Map(), subscribe: () => {}, unsubscribe: () => {} };
    life.setParameters(held);
    life.releaseParameters({});
    expect(life.parameters).toBe(held);
  });
});

describe('the slices across a change of person', () => {
  const SCOPE = 'orbiter:orb-A';
  function slices() {
    const loaded = vi.fn();
    const scope = new MidiScope();
    scope.combined = { orbiter: { orbiterId: 'orb-A' } };
    const store = new ScopedMidiMap();
    const slicesGlue = new MidiSlices({ slices: store, scope, targets: new MidiTargets(), keyOf: () => null, loaded, settled: () => {} });
    return { slicesGlue, store, loaded };
  }
  beforeEach(() => {
    h.landings.length = 0;
  });

  it('shares one request per slice, and a load abandoned does not take the next one out when it settles', async () => {
    const { slicesGlue } = slices();
    const abandoned = slicesGlue.loadOnce(SCOPE);
    expect(slicesGlue.loadOnce(SCOPE)).toBe(abandoned);
    slicesGlue.forgetInFlight();
    const theirs = slicesGlue.loadOnce(SCOPE);
    expect(theirs).not.toBe(abandoned);

    h.landings[0]();
    await abandoned;
    expect(slicesGlue.loadOnce(SCOPE)).toBe(theirs);
  });

  it('a bulk load abandoned and landing last does not hand away the one that replaced it', async () => {
    const { slicesGlue, store } = slices();
    const abandoned = slicesGlue.loadPresent(true);
    slicesGlue.forgetInFlight();
    const theirs = slicesGlue.loadPresent(true);
    void slicesGlue.loadPresent(true);
    expect(h.landings).toHaveLength(2);

    h.landings[0]();
    await abandoned;
    // Still theirs in flight: a later caller joins it rather than starting another request.
    void slicesGlue.loadPresent(true);
    expect(h.landings).toHaveLength(2);
    h.landings[1]();
    await theirs;
    expect(store.hasLoaded(SCOPE)).toBe(true);
  });
});
