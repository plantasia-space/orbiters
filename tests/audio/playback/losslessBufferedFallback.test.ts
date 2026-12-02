// @vitest-environment jsdom
//
// The buffered player's WAV fallback: a WAV that fails to download or to decode plays as the MP3,
// and a later profile change that still prefers the WAV does not restart the track to fetch it.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/api/httpClient', () => ({
  resolveApiBase: () => 'https://api.test.example/v1',
}));

const decodeAudio = vi.fn();
vi.mock('entangled-worlds-orbiters-shared/audio', () => ({ decodeAudio: (...args: unknown[]) => decodeAudio(...args) }));

const fetchPrebufferAudioSource = vi.fn();
vi.mock('../../../src/audio/playback/audioAssetSource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/audio/playback/audioAssetSource')>();
  return { ...actual, fetchPrebufferAudioSource: (...args: unknown[]) => fetchPrebufferAudioSource(...args) };
});

const { PlayerPlayback } = await import('../../../src/audio/playback/player');

const track = { trackId: 't1', version: 2, hasAudioMP3: true, hasAudioWAV: true };
const pcmProfile = { key: 'HIGH', assetFormat: 'pcm' };

function makePlayer() {
  const playback = new PlayerPlayback({ trackData: track, performanceProfile: pcmProfile });
  playback.audioPort = { context: {} };
  playback.player = { buffer: null, duration: 10 };
  return playback;
}

const download = (url: string) => ({ arrayBuffer: new ArrayBuffer(8), resolvedUrl: url, loadedBytes: 8, elapsedSeconds: 1 });

beforeEach(() => {
  decodeAudio.mockReset();
  fetchPrebufferAudioSource.mockReset();
  fetchPrebufferAudioSource.mockImplementation(async (source: { url: string }) => download(source.url));
});

describe('buffered WAV fallback', () => {
  it('a WAV that does not decode plays as the MP3', async () => {
    decodeAudio.mockRejectedValueOnce(new Error('bad wav')).mockResolvedValueOnce({ duration: 10 });
    const playback = makePlayer();
    await playback.load();
    expect(playback.isLoaded).toBe(true);
    expect(fetchPrebufferAudioSource.mock.calls[0][0].variant).toBe('lossless');
    expect(fetchPrebufferAudioSource.mock.calls[1][0].variant).toBe('compressed');
  });

  it('after the fallback, the same profile again keeps the MP3 loaded', async () => {
    fetchPrebufferAudioSource
      .mockRejectedValueOnce(Object.assign(new Error('Failed to fetch audio: 502'), { status: 502 }))
      .mockImplementation(async (source: { url: string }) => download(source.url));
    decodeAudio.mockResolvedValue({ duration: 10 });
    const playback = makePlayer();
    await playback.load();
    playback.currentOffsetMs = 4000;
    playback.setPerformanceProfile(pcmProfile);
    expect(playback.isLoaded).toBe(true);
    expect(playback.currentOffsetMs).toBe(4000);
  });
});
