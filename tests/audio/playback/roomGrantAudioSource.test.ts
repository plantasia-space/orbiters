// @vitest-environment jsdom
//
// A listener no longer receives a signed URL for a release they do not own — the
// bytes come from the gated audio route instead. Inside a room the participant is
// admitted by a GRANT, which travels in a request header, and the streaming
// player reaches audio with an <audio> element that cannot send one. So when a
// grant is in play and the release did come with a signed URL, that URL is the
// one to use: preferring the route there buys a guaranteed refusal and a
// persisted five-minute circuit-breaker entry on every room load.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The stable-route URL is only built when an API base is configured; the test
// env has none, so name one explicitly rather than asserting on null.
vi.mock('../../../src/api/httpClient', () => ({
  resolveApiBase: () => 'https://api.test.example/v1',
}));

const grant: { id: string | null } = { id: null };
vi.mock('../../../src/room/roomGrant', () => ({
  getRoomGrantId: () => grant.id,
  getRoomGrantHeaders: () => (grant.id ? { 'x-room-grant': grant.id } : {}),
}));

const { resolvePlaybackAudioSource } = await import('../../../src/audio/playback/audioAssetSource');

const listenerTrack = { trackId: 't1', version: 4, hasAudioMP3: true, hasAudioWAV: true };
const withSignedUrl = { ...listenerTrack, audioFileMP3URL: 'https://signed.example/take.mp3' };

describe('room grant and the audio source', () => {
  beforeEach(() => {
    grant.id = null;
    window.localStorage.clear();
  });

  it('outside a room, prefers the gated route', () => {
    const source = resolvePlaybackAudioSource(withSignedUrl, { assetFormatPreference: 'mp3' });
    expect(source.url).toContain('/tracks/t1/audio');
    expect(source.fallbackUrl).toBe('https://signed.example/take.mp3');
  });

  it('inside a room, takes the signed URL directly when there is one', () => {
    grant.id = 'grant-abc';
    const source = resolvePlaybackAudioSource(withSignedUrl, { assetFormatPreference: 'mp3' });
    expect(source.url).toBe('https://signed.example/take.mp3');
    expect(source.stableUrl).toBeNull();
  });

  it('inside a room with no signed URL, still uses the route rather than nothing', () => {
    grant.id = 'grant-abc';
    const source = resolvePlaybackAudioSource(listenerTrack, { assetFormatPreference: 'mp3' });
    expect(source.url).toContain('/tracks/t1/audio');
  });

  it('a listener with no fallback keeps the route even after a proxy failure', () => {
    // The breaker exists to fall BACK to a signed URL. With none, honouring it
    // would leave nothing to play at all.
    const source = resolvePlaybackAudioSource(listenerTrack, { assetFormatPreference: 'mp3' });
    window.localStorage.setItem(
      `orbiters:audio-proxy-unavailable:${source.url}`,
      JSON.stringify({ disabledAt: Date.now() }),
    );
    const after = resolvePlaybackAudioSource(listenerTrack, { assetFormatPreference: 'mp3' });
    expect(after.url).toContain('/tracks/t1/audio');
  });
});
