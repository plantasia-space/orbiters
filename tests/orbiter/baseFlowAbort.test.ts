// A voice removed while its audio engine is still starting goes no further: the engine it was
// building is disposed, and nothing lands on the registry or the page after its dispose ran.
import { describe, it, expect, vi } from 'vitest';

const engines = vi.hoisted(() => [] as Array<{ dispose: ReturnType<typeof vi.fn>; started: () => void }>);
vi.mock('../../src/audio/AudioEngineAdapter', () => ({
  AudioEngineAdapter: class {
    dispose = vi.fn();
    started!: () => void;
    initialize = () => new Promise<void>((resolve) => {
      this.started = resolve;
      engines.push(this);
    });
  },
}));
const setupInteractions = vi.hoisted(() => vi.fn(() => vi.fn()));
vi.mock('../../src/ui/Interaction', () => ({ setupInteractions }));
const initSync = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/init', () => ({ initSync }));
vi.mock('../../src/sync/externalControl', () => ({ initExternalSyncControl: vi.fn() }));
const registry = vi.hoisted(() => ({ has: vi.fn(() => true), assignAudioEngine: vi.fn(), activeId: 'v1' }));
vi.mock('../../src/voice/VoiceRegistry', () => ({ voiceRegistry: registry }));

import { createInitializeBaseFlow } from '../../src/orbiter/baseFlow/createInitializeBaseFlow';

function flow(signal: AbortSignal) {
  const setAudioEngine = vi.fn();
  const run = createInitializeBaseFlow({
    voiceId: 'v1',
    orbiterModeController: { setMode: async () => true },
    getRenderer: () => null,
    scene: null,
    dataManager: null,
    parameterManager: null,
    setLfoWorld: () => {},
    getAudioEngine: () => null,
    setAudioEngine,
    getAudioEngineDisposeBound: () => true,
    setAudioEngineDisposeBound: () => {},
    voiceSignal: signal,
    eventBus: null,
    loadProgress: { setStep: () => {}, fail: () => {} },
  });
  return { run, setAudioEngine };
}

describe('a voice removed mid-boot', () => {
  it('disposes the engine it was starting and wires nothing', async () => {
    const lifetime = new AbortController();
    const { run, setAudioEngine } = flow(lifetime.signal);
    const booting = run({ worldModeKey: 'play', trackData: null });
    await vi.waitFor(() => expect(engines).toHaveLength(1));

    lifetime.abort();
    engines[0].started();
    expect(await booting).toEqual({ worldLoaded: false, engineReady: false });
    expect(engines[0].dispose).toHaveBeenCalledTimes(1);
    expect(registry.assignAudioEngine).not.toHaveBeenCalled();
    expect(initSync).not.toHaveBeenCalled();
    expect(setupInteractions).not.toHaveBeenCalled();
    expect(setAudioEngine).not.toHaveBeenCalled();
  });

  it('lets go of its page wiring when it goes after booting', async () => {
    const lifetime = new AbortController();
    const { run } = flow(lifetime.signal);
    const booting = run({ worldModeKey: 'play', trackData: null });
    await vi.waitFor(() => expect(engines).toHaveLength(2));
    engines[1].started();
    expect(await booting).toMatchObject({ engineReady: true });

    const release = setupInteractions.mock.results[0].value;
    lifetime.abort();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
