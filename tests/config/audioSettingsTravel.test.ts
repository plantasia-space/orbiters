// @vitest-environment jsdom
/**
 * The audio settings have to follow the person, not the browser tab.
 *
 * Before this, `resolveAudioPerformancePreset` saw only the URL and this device's localStorage. The
 * website writes `?audio=` into the links IT builds, so the setting appeared to work — and silently
 * drifted the moment someone opened an orbiter by its own link, because nothing else carried it.
 *
 * The carrier is a cookie on the shared parent domain, and it has to be a cookie specifically for
 * the buffer: the browser sizes the audio buffer when the context is constructed, at import, so an
 * account fetch resolves too late to matter. These tests pin the hand-off — URL → cookie → device
 * storage → default — and pin that the buffer is resolved INDEPENDENTLY of the quality preset.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readSettingsCookie, resolveAudioPerformancePreset } from '../../src/config/audioPerformance';
import { prefsBag } from '../../src/config/deviceStorage';

function clearCookies() {
  for (const part of document.cookie.split(';')) {
    const name = part.trim().split('=')[0];
    if (name) document.cookie = `${name}=; path=/; max-age=0`;
  }
}

beforeEach(() => {
  window.localStorage.clear();
  clearCookies();
});

describe('audio quality travels', () => {
  it('takes the url first', () => {
    document.cookie = 'audioQuality=low; path=/';
    prefsBag.setItem('audioProfile', 'MID');
    const { key, source } = resolveAudioPerformancePreset('?audio=high');
    expect(key).toBe('HIGH');
    expect(source).toBe('audio');
  });

  it('falls back to the cookie — the case that used to silently drift', () => {
    document.cookie = 'audioQuality=high; path=/';
    const { key, source } = resolveAudioPerformancePreset('');
    expect(key).toBe('HIGH');
    expect(source).toBe('cookie');
  });

  it('prefers the cookie over this device, because the cookie is the person', () => {
    document.cookie = 'audioQuality=high; path=/';
    prefsBag.setItem('audioProfile', 'LOW');
    expect(resolveAudioPerformancePreset('').key).toBe('HIGH');
  });

  it('still honours a device that made its own choice', () => {
    prefsBag.setItem('audioProfile', 'LOW');
    const { key, source } = resolveAudioPerformancePreset('');
    expect(key).toBe('LOW');
    expect(source).toBe('storage');
  });

  it('defaults to MID when nobody has said anything', () => {
    const { key, source } = resolveAudioPerformancePreset('');
    expect(key).toBe('MID');
    expect(source).toBe('default');
  });
});

describe('the audio buffer is its own setting', () => {
  it('is left to the quality preset when nothing chose one', () => {
    const { preset, bufferSource } = resolveAudioPerformancePreset('?audio=high');
    expect(preset.audioContextLatencyHint).toBe('interactive');
    expect(bufferSource).toBe('preset');
  });

  it('reads auto as "nobody chose", not as a value', () => {
    document.cookie = 'audioBuffer=auto; path=/';
    const { preset, bufferSource } = resolveAudioPerformancePreset('?audio=low');
    // The LOW preset's own hint, untouched — i.e. exactly the behaviour that predates the setting.
    expect(preset.audioContextLatencyHint).toBe('playback');
    expect(bufferSource).toBe('preset');
  });

  it('takes the Web Audio names verbatim from the url', () => {
    const { preset, bufferSource } = resolveAudioPerformancePreset('?audioBuffer=playback');
    expect(preset.audioContextLatencyHint).toBe('playback');
    expect(bufferSource).toBe('url');
  });

  it('reaches a standalone orbiter through the cookie', () => {
    document.cookie = 'audioBuffer=playback; path=/';
    const { preset, bufferSource } = resolveAudioPerformancePreset('');
    expect(preset.audioContextLatencyHint).toBe('playback');
    expect(bufferSource).toBe('cookie');
  });

  it('lets the url beat the cookie', () => {
    document.cookie = 'audioBuffer=playback; path=/';
    const { preset, bufferSource } = resolveAudioPerformancePreset('?audioBuffer=interactive');
    expect(preset.audioContextLatencyHint).toBe('interactive');
    expect(bufferSource).toBe('url');
  });

  it('has no device-storage tier — the website is the only place a buffer is chosen', () => {
    // Nothing in this app ever writes this key, so honouring it would be a branch that can never be
    // taken and a documented fallback that lies about how the value is resolved.
    prefsBag.setItem('audioBuffer', 'balanced');
    const { preset, bufferSource } = resolveAudioPerformancePreset('?audio=high');
    expect(preset.audioContextLatencyHint).toBe('interactive');
    expect(bufferSource).toBe('preset');
  });

  it('accepts the low|mid|high shorthand, naming the BUFFER SIZE', () => {
    // Low is a small buffer and high is a large one, the way every audio application says it. That
    // is the opposite direction from `?audio=low|mid|high`, which names the QUALITY — the two params
    // describe different quantities, so a low quality and a low buffer are opposite requests.
    expect(resolveAudioPerformancePreset('?audioBuffer=low').preset.audioContextLatencyHint).toBe(
      'interactive'
    );
    expect(resolveAudioPerformancePreset('?audioBuffer=high').preset.audioContextLatencyHint).toBe(
      'playback'
    );
  });

  it('ignores a buffer size in samples rather than trying to honour it', () => {
    // The shape someone is most likely to send, since every other audio application asks that way.
    // The Web Audio API does not take one, so it must not silently become a value.
    const { preset, bufferSource } = resolveAudioPerformancePreset('?audio=high&audioBuffer=512');
    expect(preset.audioContextLatencyHint).toBe('interactive');
    expect(bufferSource).toBe('preset');
  });

  it('is genuinely independent of quality — good sound AND a big buffer', () => {
    // The whole point of the ticket: this combination was impossible while one implied the other.
    const { key, preset } = resolveAudioPerformancePreset('?audio=high&audioBuffer=playback');
    expect(key).toBe('HIGH');
    expect(preset.assetFormat).toBe('pcm');
    expect(preset.audioContextLatencyHint).toBe('playback');
  });
});

describe('the shared settings cookie', () => {
  // The website keeps every shared setting in ONE cookie, an encoded query string; a person who has
  // not been back since still has only the old cookie for each setting.
  const settings = (fields: string) => {
    document.cookie = `ps_settings=${encodeURIComponent(fields)}; path=/`;
  };

  it('reads its fields: quality from `a`, buffer from `b`', () => {
    settings('g=high&a=high&b=playback&p=0');
    const { key, source, preset, bufferSource } = resolveAudioPerformancePreset('');
    expect([key, source]).toEqual(['HIGH', 'cookie']);
    expect([preset.audioContextLatencyHint, bufferSource]).toEqual(['playback', 'cookie']);
  });

  it('falls back to the old cookie when the new one is absent or lacks the field', () => {
    document.cookie = 'audioQuality=low; path=/';
    document.cookie = 'audioBuffer=interactive; path=/';
    expect(readSettingsCookie({ field: 'a', legacyCookie: 'audioQuality' })).toBe('low');
    settings('g=high&p=1');
    expect(resolveAudioPerformancePreset('').key).toBe('LOW');
    expect(readSettingsCookie({ field: 'b', legacyCookie: 'audioBuffer' })).toBe('interactive');
  });

  it('lets the new cookie win over the old one', () => {
    document.cookie = 'audioQuality=low; path=/';
    document.cookie = 'audioBuffer=interactive; path=/';
    settings('a=high&b=playback');
    const { key, preset } = resolveAudioPerformancePreset('');
    expect(key).toBe('HIGH');
    expect(preset.audioContextLatencyHint).toBe('playback');
  });

  it('still lets the url beat it', () => {
    settings('a=high&b=playback');
    const { key, preset } = resolveAudioPerformancePreset('?audio=low&audioBuffer=interactive');
    expect(key).toBe('LOW');
    expect(preset.audioContextLatencyHint).toBe('interactive');
  });
});
