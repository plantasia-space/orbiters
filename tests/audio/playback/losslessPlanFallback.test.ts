// @vitest-environment jsdom
//
// Lossless (WAV) playback is a plan feature. A WAV the API refuses must play as the MP3; only the
// plan's own refusal (403 `planLosslessRequired`) sends every later track on the page to the MP3.
// The module keeps that switch for the page, so the page-wide case runs last.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/api/httpClient', () => ({
  resolveApiBase: () => 'https://api.test.example/v1',
}));

const { resolvePlaybackAudioSource, losslessFallbackSource, fetchPrebufferAudioSource } = await import('../../../src/audio/playback/audioAssetSource');

const track = { trackId: 't1', version: 2, hasAudioMP3: true, hasAudioWAV: true };
const refused = Object.assign(new Error('Failed to fetch audio: 403'), { status: 403, code: 'planLosslessRequired' });

describe('lossless refused by plan', () => {
  it('an MP3 source never retries', () => {
    const mp3 = resolvePlaybackAudioSource(track, { assetFormatPreference: 'mp3' });
    expect(losslessFallbackSource(track, mp3, refused)).toBeNull();
  });

  it('a failed WAV without a status retries as the MP3 but keeps asking for the WAV next time', () => {
    const wav = resolvePlaybackAudioSource(track, { assetFormatPreference: 'pcm' });
    expect(wav.variant).toBe('lossless');
    const retry = losslessFallbackSource(track, wav, new Error('network'));
    expect(retry?.variant).toBe('compressed');
    expect(retry?.url).toContain('variant=compressed');
    expect(resolvePlaybackAudioSource(track, { assetFormatPreference: 'pcm' }).variant).toBe('lossless');
  });

  it('a refused download carries the reason from the response body', async () => {
    const body = JSON.stringify({ code: 'planLosslessRequired' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 403 })));
    try {
      const wav = resolvePlaybackAudioSource(track, { assetFormatPreference: 'pcm' });
      await expect(fetchPrebufferAudioSource({ ...wav, logicalCacheRequestUrl: null }))
        .rejects.toMatchObject({ status: 403, code: 'planLosslessRequired' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['a 401 (the login did not reach the server)', { status: 401, code: 'planLosslessRequired' }],
    ['a private-media 403', { status: 403 }],
  ])('%s retries this track as the MP3 and keeps the WAV for the next one', (_label, fields) => {
    const wav = resolvePlaybackAudioSource(track, { assetFormatPreference: 'pcm' });
    const retry = losslessFallbackSource(track, wav, Object.assign(new Error('refused'), fields));
    expect(retry?.variant).toBe('compressed');
    const next = resolvePlaybackAudioSource({ ...track, trackId: 't2' }, { assetFormatPreference: 'pcm' });
    expect(next.variant).toBe('lossless');
  });

  it('a refused WAV retries as the MP3, and later tracks skip the WAV', () => {
    const wav = resolvePlaybackAudioSource(track, { assetFormatPreference: 'pcm' });
    const retry = losslessFallbackSource(track, wav, refused);
    expect(retry?.variant).toBe('compressed');
    const next = resolvePlaybackAudioSource({ ...track, trackId: 't2' }, { assetFormatPreference: 'pcm' });
    expect(next.variant).toBe('compressed');
  });
});
