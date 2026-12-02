// @vitest-environment jsdom
/**
 * The `deck` EngineContext surface: this voice's player settings (launch grid, warp, speed lock,
 * tempo) read, followed and written through the context, never straight off the deck.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

async function setup() {
  const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
  const { createEngineContext } = await import('../../src/ui/react/engine/createEngineContext');
  const { Deck } = await import('../../src/voice/Deck');
  const pm = { getDimensionValue: vi.fn(), getParameter: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() };
  for (const id of ['A', 'B', 'C']) {
    voiceRegistry.register(id, { id, deck: new Deck({ voiceId: id, collection: true }) });
  }
  const context = (voiceId: string, audioEngine: unknown = null) =>
    createEngineContext({ parameterManager: pm as never, voiceId, audioEngineProvider: () => audioEngine as never });
  return { voiceRegistry, context };
}

describe('deck surface', () => {
  beforeEach(() => {
    vi.resetModules();
    window.history.replaceState({}, '', '/');
  });

  it('reads this voice\'s deck', async () => {
    const { voiceRegistry, context } = await setup();
    voiceRegistry.get('B')!.deck.setLaunchGridBars(4);
    expect(context('A').deck.read().launchGridBars).toBe(1);
    expect(context('B').deck.read()).toMatchObject({ launchGridBars: 4, speedLocked: false });
  });

  it('follows only its own deck', async () => {
    const { voiceRegistry, context } = await setup();
    const heard: (string | null)[] = [];
    const off = context('A').deck.subscribe((reason) => heard.push(reason));
    voiceRegistry.get('B')!.deck.setLaunchGridBars(4);
    voiceRegistry.get('A')!.deck.setLaunchGridBars(2);
    off();
    voiceRegistry.get('A')!.deck.setLaunchGridBars(8);
    expect(heard).toEqual(['launch-grid']);
  });

  it('hears a speed-lock change', async () => {
    const { context } = await setup();
    const listener = vi.fn();
    const off = context('A').deck.subscribe(listener);
    document.dispatchEvent(new CustomEvent('orbiters:speed-control-lock'));
    off();
    expect(listener).toHaveBeenCalledWith(null);
  });

  it('gangs a launch grid to the selected voices only', async () => {
    const { voiceRegistry, context } = await setup();
    voiceRegistry.toggleSelection('A');
    voiceRegistry.toggleSelection('B');
    const a = context('A');
    context('B');
    context('C');
    a.deck.setLaunchGridBars(4);
    expect(voiceRegistry.get('B')!.deck.launchGridBars).toBe(4);
    expect(voiceRegistry.get('C')!.deck.launchGridBars).toBe(1);
  });

  it('unlocks speed only when the engine can reload, and reports a failed reload', async () => {
    const { context } = await setup();
    expect(context('A').deck.canUnlockSpeed()).toBe(false);
    await expect(context('A').deck.unlockSpeed()).resolves.toBe(false);

    const engine = { requestBufferedReload: vi.fn(async () => true), isBufferedReloadPending: () => false };
    const deck = context('A', engine).deck;
    expect(deck.canUnlockSpeed()).toBe(true);
    await expect(deck.unlockSpeed()).resolves.toBe(true);

    const pending = { requestBufferedReload: vi.fn(async () => true), isBufferedReloadPending: () => true };
    expect(context('A', pending).deck.canUnlockSpeed()).toBe(false);
  });
});
