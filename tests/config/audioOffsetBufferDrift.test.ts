// @vitest-environment jsdom
/**
 * The manual audio offset is dialled by EAR and assumed the delay never moved. Making the
 * audio buffer a choice moves it — part of the lateness the offset cancels IS the buffer.
 *
 * The decision was to correct it silently. The offset remembers the measured device callback it was
 * set against, and is shifted by the difference when the buffer changes. Only the measurable part
 * moves; the by-ear remainder (speaker, Bluetooth, the room) is left exactly as the person set it,
 * because nothing can measure that.
 *
 * Sign convention, since it is the easy thing to get backwards: a POSITIVE offset means "this
 * device is late, fire earlier". A BIGGER buffer makes the device later, so the offset goes UP.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  getManualAudioOffsetMs,
  setManualAudioOffsetMs,
  noteAudioContextBaseLatencyMs,
  __resetAudioOffsetCacheForTests,
} from '../../src/config/audioOffset';
import { prefsBag } from '../../src/config/deviceStorage';

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
  __resetAudioOffsetCacheForTests();
});

describe('an offset dialled on one buffer, read back on another', () => {
  it('goes UP when the buffer got bigger — the device is later now', () => {
    noteAudioContextBaseLatencyMs(5.8, 'interactive'); // dialled on the smallest buffer
    setManualAudioOffsetMs(90);

    __resetAudioOffsetCacheForTests();
    noteAudioContextBaseLatencyMs(23, 'playback'); // now running on the largest
    expect(getManualAudioOffsetMs()).toBe(107); // 90 + (23 - 5.8), rounded
  });

  it('goes DOWN when the buffer got smaller', () => {
    noteAudioContextBaseLatencyMs(23, 'playback');
    setManualAudioOffsetMs(90);

    __resetAudioOffsetCacheForTests();
    noteAudioContextBaseLatencyMs(5.8, 'interactive');
    expect(getManualAudioOffsetMs()).toBe(73); // 90 - 17.2, rounded
  });

  it('leaves the number alone when the buffer has not changed', () => {
    noteAudioContextBaseLatencyMs(10, 'balanced');
    setManualAudioOffsetMs(90);

    __resetAudioOffsetCacheForTests();
    noteAudioContextBaseLatencyMs(10, 'balanced');
    expect(getManualAudioOffsetMs()).toBe(90);
  });
});

describe('a different OUTPUT DEVICE is not a buffer change', () => {
  it('leaves the number alone when only the measurement moved', () => {
    // Dialled by ear on laptop speakers, then Bluetooth headphones are plugged in: the browser
    // reports a completely different callback length though nobody touched the buffer setting. The
    // by-ear number was tuned for the OLD output path, so shifting it here would be moving a good
    // number for a reason this feature has nothing to do with.
    noteAudioContextBaseLatencyMs(5.8, 'interactive');
    setManualAudioOffsetMs(90);

    __resetAudioOffsetCacheForTests();
    noteAudioContextBaseLatencyMs(23, 'interactive');
    expect(getManualAudioOffsetMs()).toBe(90);
  });
});

describe('when the buffer is unknown, nothing is invented', () => {
  it('does not correct an offset stamped before the buffer was recorded', () => {
    // A measurement with no buffer recorded next to it cannot say WHY it differs, so it is not
    // grounds to move anything.
    prefsBag.setItem('audioOffsetMs', '90');
    prefsBag.setItem('audioOffsetBaseLatencyMs', '5.8');

    noteAudioContextBaseLatencyMs(23, 'playback');
    expect(getManualAudioOffsetMs()).toBe(90);
  });

  it('reads a blank stored offset as no offset, not as the bare correction', () => {
    prefsBag.setItem('audioOffsetMs', '');
    prefsBag.setItem('audioOffsetBaseLatencyMs', '5.8');
    prefsBag.setItem('audioOffsetLatencyHint', 'interactive');

    noteAudioContextBaseLatencyMs(23, 'playback');
    expect(getManualAudioOffsetMs()).toBe(0);
  });

  it('leaves an offset from before this existed exactly as it was', () => {
    // No stamp alongside it — the shape every already-tuned device is in on the first load after
    // this ships. Guessing a buffer for it would move a number somebody set by ear.
    prefsBag.setItem('audioOffsetMs', '90');

    noteAudioContextBaseLatencyMs(23, 'playback');
    expect(getManualAudioOffsetMs()).toBe(90);
  });

  it('does not correct when the context cannot report its latency', () => {
    noteAudioContextBaseLatencyMs(5.8, 'interactive');
    setManualAudioOffsetMs(90);

    __resetAudioOffsetCacheForTests();
    noteAudioContextBaseLatencyMs(null, null);
    expect(getManualAudioOffsetMs()).toBe(90);
  });

  it('clears a stale stamp rather than keeping it, when set with no reading', () => {
    noteAudioContextBaseLatencyMs(5.8, 'interactive');
    setManualAudioOffsetMs(90);

    // Set again on a context that reports nothing: the old stamp must not survive to be differenced
    // against a later reading, which would shift a good number by a made-up amount.
    noteAudioContextBaseLatencyMs(null, null);
    setManualAudioOffsetMs(50);
    expect(prefsBag.getItem('audioOffsetBaseLatencyMs')).toBeNull();

    __resetAudioOffsetCacheForTests();
    noteAudioContextBaseLatencyMs(23, 'playback');
    expect(getManualAudioOffsetMs()).toBe(50);
  });
});

describe('the url is an instruction for this load, not a remembered number', () => {
  it('is taken as given, uncorrected', () => {
    noteAudioContextBaseLatencyMs(5.8, 'interactive');
    setManualAudioOffsetMs(90);

    __resetAudioOffsetCacheForTests();
    window.history.replaceState({}, '', '/?audioOffset=40');
    noteAudioContextBaseLatencyMs(23, 'playback');
    expect(getManualAudioOffsetMs()).toBe(40);
  });
});
