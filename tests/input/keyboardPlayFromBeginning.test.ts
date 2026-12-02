// @vitest-environment jsdom
/**
 * Shift+Space restarts the WHOLE selection from zero, together.
 *
 * The shortcut predates multi-focus: it read the cached `this.orbiter` dep (last-writer-wins across
 * tiles) and the ACTIVE voice's engine, so a shift-selection restarted one orbiter and left the
 * rest where they were. These tests pin both halves of the fix — that every selected voice is
 * targeted, and that they are started on ONE instant rather than one-after-another.
 *
 * The seeds are deliberately adversarial: the cached dep is a THIRD engine belonging to no
 * registered voice (a regression to the old read would drive it), and voice A's rewind resolves
 * LATER than B's (a per-voice "seek then play" loop would start B before A had even rewound).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
import { roomStore } from '../../src/room/roomStore';
import { KeyboardController } from '../../src/input/KeyboardController';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/**
 * A voice's engine + transport, recording the ORDER every call landed in on a shared log — the
 * only way to assert "all rewinds finished before any start" rather than merely "both were called".
 */
function makeVoice(id: string, log: Loose, { playing = false, seekTicks = 0 }: { playing?: boolean; seekTicks?: number } = {}) {
  const engine = {
    isPlaying: () => playing,
    pause: vi.fn(async () => {
      playing = false;
      log.push(`${id}:pause`);
    }),
    stop: vi.fn(async () => {
      playing = false;
      log.push(`${id}:stop`);
    }),
    // Resolves after `seekTicks` microtask turns, so different voices can land out of step.
    seekToMilliseconds: vi.fn(async (ms) => {
      for (let i = 0; i < seekTicks; i += 1) await Promise.resolve();
      log.push(`${id}:seek:${ms}`);
    }),
    play: vi.fn(async () => {
      playing = true;
      log.push(`${id}:play`);
    }),
  };
  const transport = {
    getState: () => (playing ? 'playing' : 'stopped'),
    stop: vi.fn(async () => {
      playing = false;
      log.push(`${id}:stop`);
    }),
    play: vi.fn(async () => {
      playing = true;
      log.push(`${id}:play`);
    }),
  };
  return { engine, transport };
}

describe('Shift+Space restarts every selected voice from zero, in sync', () => {
  let kb: Loose;
  let log: Loose;
  let a: Loose;
  let b: Loose;
  let cachedEngine: Loose;

  beforeEach(() => {
    voiceRegistry.clear();
    log = [];
    // A rewinds slower than B. A loop that seeks-then-plays per voice would interleave.
    a = makeVoice('A', log, { seekTicks: 3 });
    b = makeVoice('B', log, { seekTicks: 0 });
    cachedEngine = makeVoice('CACHED', log).engine;
    voiceRegistry.register('A', { id: 'A', audioEngine: a.engine, transportControl: a.transport });
    voiceRegistry.register('B', { id: 'B', audioEngine: b.engine, transportControl: b.transport });
    kb = KeyboardController.initialize({ orbiter: cachedEngine });
    // `initialize` is a singleton getter — an instance from an earlier test file keeps its old dep.
    kb.updateDependencies({ orbiter: cachedEngine });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    roomStore.reset(); // the room-mode case seats this client in one; the rest run solo
  });

  it('rewinds and starts EVERY selected voice, never the cached single-orbiter dep', async () => {
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');
    expect(voiceRegistry.getFocusTargets()).toHaveLength(2);

    await kb.playFromBeginning();

    expect(a.engine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(b.engine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(b.engine.play).toHaveBeenCalledTimes(1);
    expect(cachedEngine.play).not.toHaveBeenCalled();
    expect(cachedEngine.seekToMilliseconds).not.toHaveBeenCalled();
  });

  it('starts through the ENGINE, never the transport, so an in-flight action cannot swallow it', async () => {
    // `TransportControl.play` opens with `if (this._actionInFlight) return this._actionInFlight`. A
    // restart landing while that tile's own Play is still awaiting its unlock/load would be handed
    // the older promise and start nothing — one voice left paused at zero while its siblings run,
    // and silently, because the promise it hands back resolves perfectly well.
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');

    await kb.playFromBeginning();

    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(b.engine.play).toHaveBeenCalledTimes(1);
    expect(a.transport.play).not.toHaveBeenCalled();
    expect(b.transport.play).not.toHaveBeenCalled();
  });

  it('starts nothing until every voice has rewound — the starts land together', async () => {
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');

    await kb.playFromBeginning();

    const lastRewind = Math.max(log.indexOf('A:seek:0'), log.indexOf('B:seek:0'));
    const firstStart = Math.min(log.indexOf('A:play'), log.indexOf('B:play'));
    expect(lastRewind).toBeGreaterThanOrEqual(0);
    expect(firstStart).toBeGreaterThan(lastRewind);
  });

  it('pauses a voice that is already playing first, so its rewind is not deferred to its own bar', async () => {
    // The mixed case: one deck running, one idle. A rewind asked of a PLAYING deck is quantized onto
    // that deck's bar grid, which would land the two a bar apart.
    a = makeVoice('A', log, { playing: true });
    voiceRegistry.register('A', { id: 'A', audioEngine: a.engine, transportControl: a.transport });
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');

    await kb.playFromBeginning();

    expect(a.engine.pause).toHaveBeenCalledTimes(1);
    expect(log.indexOf('A:pause')).toBeLessThan(log.indexOf('A:seek:0'));
    // Never `stop`: TransportControl.stop() also ends the realm-wide screen capture.
    expect(a.transport.stop).not.toHaveBeenCalled();
    expect(a.engine.stop).not.toHaveBeenCalled();
    // B was idle — nothing to quiet.
    expect(b.engine.pause).not.toHaveBeenCalled();
    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(b.engine.play).toHaveBeenCalledTimes(1);
  });

  it('in a room, never pauses or stops — the published rewind is what synchronizes the peers', async () => {
    // A pause is unrouted and a stop publishes to every peer while only ARMING its own, which leaves
    // the peers stopped and this client playing. In a room the anchored, published seek is the
    // restart, so this phase must not run at all.
    a = makeVoice('A', log, { playing: true });
    voiceRegistry.register('A', { id: 'A', audioEngine: a.engine, transportControl: a.transport });
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');
    // A real seating, holding both decks: the shortcut is refused outright on a deck this client
    // does not hold, so a room stubbed only as "active" would prove nothing about the phases here.
    roomStore.setVoiceOrder(['A', 'B']);
    roomStore.update({
      roomId: 'r1',
      phase: 'playing',
      selfClientId: 'me',
      grants: { 0: { me: {} }, 1: { me: {} } },
    });

    await kb.playFromBeginning();

    expect(a.engine.pause).not.toHaveBeenCalled();
    expect(a.engine.stop).not.toHaveBeenCalled();
    expect(a.transport.stop).not.toHaveBeenCalled();
    // The rewind and the start still go out — the room anchors them to a shared beat.
    expect(a.engine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(b.engine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(b.engine.play).toHaveBeenCalledTimes(1);
  });

  it('drops a second press landing mid-restart instead of rewinding a deck it thinks is running', async () => {
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');

    const first = kb.playFromBeginning();
    const second = kb.playFromBeginning(); // lands while the first is still awaiting its rewinds
    await Promise.all([first, second]);

    expect(a.engine.seekToMilliseconds).toHaveBeenCalledTimes(1);
    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(b.engine.play).toHaveBeenCalledTimes(1);

    // …and the guard releases, so the NEXT press is honoured.
    await kb.playFromBeginning();
    expect(a.engine.play).toHaveBeenCalledTimes(2);
  });

  it('skips a selected voice whose engine has not booted rather than starting it off-position', async () => {
    // Two-phase registration: identity first, the engine once its async init lands. Without an
    // engine there is nothing to rewind, so starting it would resume from wherever it was left.
    voiceRegistry.register('C', { id: 'C', transportControl: makeVoice('C', log).transport });
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('C');

    await kb.playFromBeginning();

    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(voiceRegistry.get('C')!.transportControl.play).not.toHaveBeenCalled();
  });

  it('restarts the remaining voices when one fails to rewind', async () => {
    a.engine.seekToMilliseconds.mockRejectedValue(new Error('nope'));
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');

    await expect(kb.playFromBeginning()).resolves.toBeUndefined();

    expect(b.engine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(a.engine.play).toHaveBeenCalledTimes(1);
    expect(b.engine.play).toHaveBeenCalledTimes(1);
  });

  it('acts on the single focused voice when nothing is shift-selected', async () => {
    voiceRegistry.setActive('B');
    expect(voiceRegistry.getFocusTargets()).toEqual(['B']);

    await kb.playFromBeginning();

    expect(b.engine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(b.engine.play).toHaveBeenCalledTimes(1);
    expect(a.engine.play).not.toHaveBeenCalled();
  });

  it('falls back to the cached orbiter only when nothing is focused', async () => {
    voiceRegistry.clear();

    await kb.playFromBeginning();

    expect(cachedEngine.seekToMilliseconds).toHaveBeenCalledWith(0);
    expect(cachedEngine.play).toHaveBeenCalledTimes(1);
  });

  it('does NOT fall back to the cached orbiter when the focused voices have no engine yet', async () => {
    // A selection that turned up no engines is a selection still booting — it must not hand the key
    // to the cached dep, which points at whichever tile booted last and is not one of these two.
    voiceRegistry.clear();
    voiceRegistry.register('A', { id: 'A' });
    voiceRegistry.register('B', { id: 'B' });
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');

    await kb.playFromBeginning();

    expect(cachedEngine.play).not.toHaveBeenCalled();
    expect(cachedEngine.seekToMilliseconds).not.toHaveBeenCalled();
  });
});
