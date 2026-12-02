// @vitest-environment jsdom
// A page loaded before any click: the voice's stretch sink boots on the plain buffer sink (the
// context is held suspended) and Granular's grains lock. Once the context runs, the adapter rebuilds
// the sink through its one backend swap, while the voice is silent: the track it already decoded goes
// to the new sink (no download, no second decode), the position and direction carry over. A voice
// sounding is never swapped; it moves after its Stop.
import { describe, it, expect, vi, afterEach } from 'vitest';

import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import { StretchPlayerPlayback } from '../../src/audio/playback/stretchPlayer';
import { PlayerPlayback } from '../../src/audio/playback/player';

// The adapter's own fields this reaches into (it is plain JS).
type Adapter = InstanceType<typeof AudioEngineAdapter> & {
  playback: { getBackend(): string; getDecodeStrategy(): string } | unknown;
  seekToMilliseconds: ReturnType<typeof vi.fn>;
  _engineRebuildWanted: boolean;
  _trackLoading: number;
  _rebuildDeferredEngine(): Promise<void>;
  _loadPlayback(options?: { thenMove?: boolean }): Promise<void>;
};
type EngineSink = { node: unknown };
const backendOf = (adapter: Adapter) => (adapter.playback as { getBackend(): string }).getBackend();

function decoded() {
  const channels = [new Float32Array([1, 2, 3, 4]), new Float32Array([1, 2, 3, 4])];
  return { numberOfChannels: 2, length: 4, duration: 4, getChannelData: (i: number) => channels[i] };
}

/** The buffer sink a stretch voice booted on before any gesture. */
function deferredSink({ playing = false, reverse = false, positionMs = 1500 } = {}) {
  const buffer = decoded();
  // A reversed buffer sink holds its buffer flipped in place.
  if (reverse) [0, 1].forEach((channel) => buffer.getChannelData(channel).reverse());
  const player = {
    buffer,
    _reverse: reverse,
    get reverse() { return this._reverse; },
    set reverse(next: boolean) {
      if (next === this._reverse) return;
      this._reverse = next;
      buffer.getChannelData(0).reverse();
      buffer.getChannelData(1).reverse();
    },
  };
  return {
    engineDeferred: true,
    isLoaded: true,
    durationMs: 4000,
    player,
    _currentAssetUrl: 'https://cdn.example/track.mp3',
    _currentAssetSourceKey: 'track:1',
    getDecodeStrategy: () => 'stretch',
    isPlaying: () => playing,
    isPlaybackReverse: () => reverse,
    getCurrentPositionMs: () => positionMs,
    triggerStop: vi.fn(async () => {}),
    dispose: vi.fn(),
    getLoopRange: () => null,
    isLooping: () => false,
    setSpeedControlLocked: vi.fn(),
    setPerformanceProfile: vi.fn(),
  };
}

function voice(sink: ReturnType<typeof deferredSink>) {
  const adapter = new AudioEngineAdapter({ trackData: { track: { durationMs: 4000 } } }) as unknown as Adapter;
  Object.assign(adapter, {
    playback: sink,
    _initialized: true,
    seekToMilliseconds: vi.fn(async () => {}),
    _rewireGlobalChain: vi.fn(),
  });
  return adapter;
}

/** The new sink's boot, with the context running: it gets its engine. */
function engineBoots() {
  vi.spyOn(StretchPlayerPlayback.prototype, 'init').mockImplementation(async function (this: EngineSink) {
    this.node = { stop() {}, disconnect() {}, dropBuffers() {}, setUpdateInterval() {}, dispose() {} };
  });
  return vi.spyOn(StretchPlayerPlayback.prototype, 'loadBuffer').mockResolvedValue(undefined);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a stretch sink booted before any gesture', () => {
  it('is rebuilt on its engine with the track it held, where it was', async () => {
    const sink = deferredSink();
    const adapter = voice(sink);
    const loadBuffer = engineBoots();
    await adapter._rebuildDeferredEngine();

    expect(adapter.playback).toBeInstanceOf(StretchPlayerPlayback);
    expect(backendOf(adapter)).toBe('stretch');
    expect(sink.dispose).toHaveBeenCalled();
    expect(loadBuffer).toHaveBeenCalledWith(sink.player.buffer, { url: 'https://cdn.example/track.mp3', identityKey: 'track:1' });
    expect(adapter.seekToMilliseconds).toHaveBeenCalledWith(1500, { system: true });
  });

  it('hands a reversed voice\'s buffer over forward, and its position with it', async () => {
    const sink = deferredSink({ reverse: true, positionMs: 1000 });
    const adapter = voice(sink);
    engineBoots();
    const reverse = vi.spyOn(StretchPlayerPlayback.prototype, 'setPlaybackReverse').mockResolvedValue(undefined);
    await adapter._rebuildDeferredEngine();

    expect([...sink.player.buffer.getChannelData(0)]).toEqual([1, 2, 3, 4]);
    expect(reverse).toHaveBeenCalledWith(true);
    // 1 s into the flipped buffer is 3 s into the track.
    expect(adapter.seekToMilliseconds).toHaveBeenCalledWith(3000, { system: true });
  });

  it('never swaps a voice that sounds: it waits for its Stop', async () => {
    const sink = deferredSink({ playing: true });
    const adapter = voice(sink);
    const loadBuffer = engineBoots();
    await adapter._rebuildDeferredEngine();

    expect(adapter.playback).toBe(sink);
    expect(adapter._engineRebuildWanted).toBe(true);
    expect(loadBuffer).not.toHaveBeenCalled();
  });

  it('tries once: an engine that cannot start puts the voice back on a buffer sink with its track', async () => {
    const sink = deferredSink();
    const adapter = voice(sink);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(StretchPlayerPlayback.prototype, 'init').mockRejectedValue(new Error('no worklet'));
    vi.spyOn(PlayerPlayback.prototype, 'init').mockResolvedValue(undefined);
    const loadBuffer = vi.spyOn(PlayerPlayback.prototype, 'loadBuffer').mockResolvedValue(undefined);
    await adapter._rebuildDeferredEngine();

    expect(adapter._engineRebuildWanted).toBe(false);
    expect((adapter.playback as { getDecodeStrategy(): string }).getDecodeStrategy()).toBe('prebuffer');
    expect(loadBuffer).toHaveBeenCalledWith(sink.player.buffer, expect.anything());
    expect(adapter.seekToMilliseconds).toHaveBeenCalledWith(1500, { system: true });
  });

  it('waits for a track still loading, then moves', async () => {
    const sink = deferredSink();
    const adapter = voice(sink);
    engineBoots();
    adapter._trackLoading = 1;
    await adapter._rebuildDeferredEngine();
    expect(adapter.playback).toBe(sink);
    expect(adapter._engineRebuildWanted).toBe(true);

    adapter._trackLoading = 0;
    Object.assign(sink, { load: vi.fn(async () => {}) });
    await adapter._loadPlayback({ thenMove: true });
    await vi.waitFor(() => expect(adapter.playback).toBeInstanceOf(StretchPlayerPlayback));
  });

  it('rebuilds one voice at a time on the page', async () => {
    const first = voice(deferredSink());
    const second = voice(deferredSink());
    let building = 0;
    let most = 0;
    vi.spyOn(StretchPlayerPlayback.prototype, 'init').mockImplementation(async function (this: EngineSink) {
      building += 1;
      most = Math.max(most, building);
      await new Promise((resolve) => setTimeout(resolve, 5));
      building -= 1;
      this.node = { stop() {}, disconnect() {}, dropBuffers() {}, setUpdateInterval() {}, dispose() {} };
    });
    vi.spyOn(StretchPlayerPlayback.prototype, 'loadBuffer').mockResolvedValue(undefined);
    await Promise.all([first._rebuildDeferredEngine(), second._rebuildDeferredEngine()]);

    expect(most).toBe(1);
    expect(backendOf(first)).toBe('stretch');
    expect(backendOf(second)).toBe('stretch');
  });
});
