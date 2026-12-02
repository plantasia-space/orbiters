// @vitest-environment jsdom
/**
 * The buffer size the app runs on is chosen exactly once, in the AudioContext constructor. These
 * tests pin that the hint reaches the constructor, that there is one context, and that the realised
 * callback size can be read back.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const created: Array<{ latencyHint?: string }> = [];

class FakeAudioContext {
  sampleRate = 48000;
  baseLatency = 1024 / 48000;
  currentTime = 0;
  state = 'suspended';
  constructor(options: { latencyHint?: string } = {}) {
    created.push(options);
  }
}

async function bootWith(search: string) {
  vi.resetModules();
  created.length = 0;
  window.history.replaceState({}, '', search || '/');
  window.localStorage.clear();
  return import('../../src/audio/audioContextBoot');
}

describe('audio context boot', () => {
  beforeEach(() => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes the requested hint to the constructor', async () => {
    await bootWith('/?audioBuffer=high');
    expect(created).toEqual([{ latencyHint: 'playback' }]);
  });

  it('maps each buffer alias to its Web Audio hint', async () => {
    await bootWith('/?audioBuffer=low');
    expect(created[0]).toEqual({ latencyHint: 'interactive' });

    await bootWith('/?audioBuffer=mid');
    expect(created[0]).toEqual({ latencyHint: 'balanced' });
  });

  it('ladders the buffer with the audio quality preset', async () => {
    // Low quality buys CPU headroom with a big buffer; high quality keeps the response.
    await bootWith('/?audio=low');
    expect(created[0]).toEqual({ latencyHint: 'playback' });

    await bootWith('/?audio=mid');
    expect(created[0]).toEqual({ latencyHint: 'balanced' });

    await bootWith('/?audio=high');
    expect(created[0]).toEqual({ latencyHint: 'interactive' });
  });

  it('lets the buffer flag override the preset it would otherwise inherit', async () => {
    await bootWith('/?audio=high&audioBuffer=high');
    expect(created[0]).toEqual({ latencyHint: 'playback' });
  });

  it('hands every caller the one context it built', async () => {
    const { getAudioContext } = await bootWith('/?audioBuffer=high');
    const context = getAudioContext();
    expect(context).toBeInstanceOf(FakeAudioContext);
    expect(getAudioContext()).toBe(context);
  });

  it('reports the realised callback size so the buffer can be read back without a tracing session', async () => {
    const { getInstalledAudioContextInfo } = await bootWith('/?audioBuffer=high');
    expect(getInstalledAudioContextInfo()).toMatchObject({
      latencyHint: 'playback',
      sampleRate: 48000,
      callbackFrames: 1024,
    });
  });

  it('is idempotent — a second install does not build a second context', async () => {
    const { installAudioContext } = await bootWith('/?audioBuffer=high');
    installAudioContext();
    installAudioContext();
    expect(created).toHaveLength(1);
  });

  it('falls back to the default buffer when the browser refuses the hint, and tries once', async () => {
    let calls = 0;
    class Refusing extends FakeAudioContext {
      constructor(options?: { latencyHint?: string }) {
        calls += 1;
        if (options?.latencyHint) throw new Error('NotSupportedError');
        super({});
      }
    }
    vi.stubGlobal('AudioContext', Refusing);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { getAudioContext, getInstalledAudioContextInfo } = await bootWith('/?audioBuffer=high');
    expect(getAudioContext()).toBeInstanceOf(Refusing);
    expect(getInstalledAudioContextInfo()?.latencyHint).toBe('default');
    getAudioContext();
    expect(calls).toBe(2);
    warn.mockRestore();
  });

  it('builds nothing where the browser has no AudioContext', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const { getAudioContext } = await bootWith('/');
    expect(getAudioContext()).toBeNull();
  });
});
