// @vitest-environment jsdom
//
// The capture RECORD button must open the capture window on the CORRECT app URL.
// Two contexts, one helper (`openCaptureWindow`):
//   - Standalone orbiter app (single-orbiter OR the collection studio): reuse the current page URL, so
//     the trackId / collection + graphics/audio/source params are preserved and the capture window is
//     the same orbiter.
//   - Embedded in a host page (the feed's shared realm): the current page is the host site, so reusing
//     it would reopen the whole feed. Instead build the standalone single-orbiter URL for the recording
//     voice's track, off `(window as Loose).ORBITER_APP_URL`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openCaptureWindow, isRenderHeldForCapture } from '../../src/export/captureWindow';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

describe('openCaptureWindow — capture launch URLs', () => {
  let opened: Loose;
  let captureWindow: Loose;

  beforeEach(() => {
    // Fake timers so the render hold every successful open acquires can be released in afterEach —
    // it is module-level state, and a hold left standing would leak into the next test.
    vi.useFakeTimers();
    voiceRegistry.clear();
    delete (window as Loose).ORBITER_APP_URL;
    window.history.replaceState({}, '', '/');
    opened = [];
    captureWindow = { closed: false };
    vi.spyOn(window, 'open').mockImplementation((url) => {
      opened.push(url);
      return captureWindow;
    });
  });

  afterEach(() => {
    captureWindow.closed = true;
    vi.advanceTimersByTime(2000);
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as Loose).ORBITER_APP_URL;
    voiceRegistry.clear();
  });

  it('standalone app: reuses the current page URL and appends the capture aspect', () => {
    openCaptureWindow('9:16');
    expect(opened).toHaveLength(1);
    const url = new URL(opened[0]);
    expect(url.origin).toBe(window.location.origin);
    expect(url.searchParams.get('capture')).toBe('9:16');
  });

  it('standalone collection: preserves ?collection + graphics/audio/source and adds capture', () => {
    window.history.replaceState({}, '', '/?graphics=low&collection=abc123&lang=en&audio=low&source=host');
    openCaptureWindow('4:5');
    const url = new URL(opened[0]);
    expect(url.searchParams.get('collection')).toBe('abc123');
    expect(url.searchParams.get('graphics')).toBe('low');
    expect(url.searchParams.get('audio')).toBe('low');
    expect(url.searchParams.get('source')).toBe('host');
    expect(url.searchParams.get('lang')).toBe('en');
    expect(url.searchParams.get('capture')).toBe('4:5');
  });

  it('embedded host (feed realm): targets the standalone orbiter app for the voice track, not the host page', () => {
    (window as Loose).ORBITER_APP_URL = 'https://local.plantasia.space:5173/?lang=en';
    voiceRegistry.register('feed::0', <Loose>{ id: 'feed::0', getTrackId: () => 'track-xyz' });
    voiceRegistry.setActive('feed::0');

    openCaptureWindow('9:16', { voiceId: 'feed::0' });

    const url = new URL(opened[0]);
    // The orbiter app origin, NOT the host page (which is jsdom's localhost origin here).
    expect(url.origin).toBe('https://local.plantasia.space:5173');
    expect(url.origin).not.toBe(window.location.origin);
    expect(url.searchParams.get('trackId')).toBe('track-xyz');
    expect(url.searchParams.get('lang')).toBe('en');
    expect(url.searchParams.get('capture')).toBe('9:16');
  });

  it('embedded host: prefers the voice that opened the dialog over the focused voice', () => {
    (window as Loose).ORBITER_APP_URL = 'https://local.plantasia.space:5173/';
    voiceRegistry.register('feed::0', <Loose>{ id: 'feed::0', getTrackId: () => 'focused-track' });
    voiceRegistry.register('feed::1', <Loose>{ id: 'feed::1', getTrackId: () => 'recording-track' });
    voiceRegistry.setActive('feed::0'); // focus is voice 0…

    openCaptureWindow('1:1', { voiceId: 'feed::1' }); // …but voice 1 pressed RECORD

    const url = new URL(opened[0]);
    expect(url.searchParams.get('trackId')).toBe('recording-track');
  });

  it('embedded host with no resolvable track: refuses rather than opening the host page', () => {
    (window as Loose).ORBITER_APP_URL = 'https://local.plantasia.space:5173/';
    const result = openCaptureWindow('1:1', { voiceId: 'missing' });
    expect(result).toBeNull();
    expect(opened).toHaveLength(0);
  });
});

// Recording is the most expensive thing the app does, and it used to run with the source realm
// still drawing behind the capture window. The source hands its rendering over for the duration —
// EVERY voice, so a collection or feed realm parks all its stages, not just the one that pressed
// RECORD — and takes it back when the capture window closes.
describe('openCaptureWindow — the source realm hands its rendering over', () => {
  let captureWindow: Loose;

  function makeVoice(id: string) {
    return {
      id,
      suspendVisuals: vi.fn(),
      resumeVisuals: vi.fn(),
      getTrackId: () => `track-${id}`,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    voiceRegistry.clear();
    delete (window as Loose).ORBITER_APP_URL;
    window.history.replaceState({}, '', '/');
    captureWindow = { closed: false };
    vi.spyOn(window, 'open').mockImplementation(() => captureWindow);
  });

  afterEach(() => {
    // Release the module-level hold so it can't leak into the next test.
    captureWindow.closed = true;
    vi.advanceTimersByTime(2000);
    vi.useRealTimers();
    vi.restoreAllMocks();
    voiceRegistry.clear();
  });

  it('parks every voice once the capture window is up, and holds', () => {
    const a = makeVoice('a');
    const b = makeVoice('b');
    voiceRegistry.register(<Loose>'a', a);
    voiceRegistry.register(<Loose>'b', b);

    openCaptureWindow('9:16');

    expect(a.suspendVisuals).toHaveBeenCalledTimes(1);
    expect(b.suspendVisuals).toHaveBeenCalledTimes(1);
    expect(isRenderHeldForCapture()).toBe(true);
  });

  // The hold is what keeps the tab-visibility path from quietly restarting the render loop
  // mid-recording (re-showing the source tab fires `resume`, which reads this flag and stands down).
  it('resumes every voice when the capture window closes, and drops the hold', () => {
    const a = makeVoice('a');
    voiceRegistry.register(<Loose>'a', a);

    openCaptureWindow('9:16');
    vi.advanceTimersByTime(3000);
    // Still open — nothing comes back yet.
    expect(a.resumeVisuals).not.toHaveBeenCalled();
    expect(isRenderHeldForCapture()).toBe(true);

    captureWindow.closed = true;
    vi.advanceTimersByTime(1000);

    expect(a.resumeVisuals).toHaveBeenCalledTimes(1);
    expect(isRenderHeldForCapture()).toBe(false);
  });

  it('leaves the realm rendering when the capture window is blocked', () => {
    const a = makeVoice('a');
    voiceRegistry.register(<Loose>'a', a);
    (window.open as Loose).mockImplementation(() => null);

    expect(openCaptureWindow('9:16')).toBeNull();
    expect(a.suspendVisuals).not.toHaveBeenCalled();
    expect(isRenderHeldForCapture()).toBe(false);
  });

  // A stage filled mid-recording (a collection drag, a feed card scrolling in) would otherwise
  // register a voice that never saw the hold and start rendering behind the capture window.
  it('parks a voice that joins the realm while the hold is on', () => {
    voiceRegistry.register(<Loose>'a', makeVoice('a'));
    openCaptureWindow('9:16');

    const late = makeVoice('late');
    voiceRegistry.register(<Loose>'late', late);

    expect(late.suspendVisuals).toHaveBeenCalledTimes(1);
  });

  it('stops watching the roster once the hold is released', () => {
    voiceRegistry.register(<Loose>'a', makeVoice('a'));
    openCaptureWindow('9:16');
    captureWindow.closed = true;
    vi.advanceTimersByTime(1000);

    const later = makeVoice('later');
    voiceRegistry.register(<Loose>'later', later);

    expect(later.suspendVisuals).not.toHaveBeenCalled();
  });

  it('audio-only voices (no visuals of their own) are simply skipped', () => {
    voiceRegistry.register('audio-only', <Loose>{ id: 'audio-only' });
    expect(() => openCaptureWindow('1:1')).not.toThrow();
    expect(isRenderHeldForCapture()).toBe(true);
  });
});
