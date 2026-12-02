// @vitest-environment jsdom
/**
 * The preferences that are per PERSON but remembered per DEVICE — performance mode, MIDI takeover,
 * MIDI autofocus — when the person changes in the middle of a page.
 *
 * Each is latched once something authoritative answers, so it is asked at most once per page. That
 * latch is dropped when somebody else arrives, and two things have to be true afterwards for the
 * arriving account to actually get its own answer: somebody has to ASK again, and the previous
 * account's answer — which may still be in flight — must not be allowed to land and re-latch. It
 * was neither, so the arriving person kept the previous person's settings for the rest of the page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fetchUserSettings = vi.fn();
const saveUserSettings = vi.fn();

vi.mock('../../src/api/settingsApi', () => ({
  fetchUserSettings: (...args: unknown[]) => fetchUserSettings(...args),
  saveUserSettings: (...args: unknown[]) => saveUserSettings(...args),
}));

let pack: typeof import('../../src/config/configurationMirror');

async function freshModules() {
  vi.resetModules();
  pack = await import('../../src/config/configurationMirror');
}

/** A settings read that has not answered yet, so an identity change can be placed mid-request. */
function deferredSettings(): (settings: unknown) => void {
  let land = undefined as ((settings: unknown) => void) | undefined;
  fetchUserSettings.mockReturnValueOnce(new Promise((resolve) => { land = resolve; }));
  return (settings) => land!(settings);
}

beforeEach(async () => {
  window.localStorage.clear();
  fetchUserSettings.mockReset().mockResolvedValue(null);
  saveUserSettings.mockReset().mockResolvedValue({});
  await freshModules();
});

afterEach(() => {
  window.localStorage.clear();
});

describe('performance mode', () => {
  it('lets the arriving account answer, even when the previous accounts read lands after it left', async () => {
    const perf = await import('../../src/config/performanceMode');
    const landAsA = deferredSettings();
    const asA = perf.hydratePerformanceModeFromUserSettings();

    // Somebody else arrives: the latch is dropped, and the page's identity moves on.
    perf.resetPerformanceModeForIdentityChange();
    pack.resetConfigurationMirror();

    // A's answer lands afterwards. Applied, it both flips the scene for B and — worse — marks the
    // preference settled by an authority, so B's own answer is refused as the weaker voice.
    landAsA({ usage: { performanceMode: true } });
    await asA;
    expect(perf.isPerformanceModeEnabled()).toBe(false);

    fetchUserSettings.mockResolvedValue({ usage: { performanceMode: true } });
    await perf.hydratePerformanceModeFromUserSettings();
    expect(perf.isPerformanceModeEnabled()).toBe(true);
  });
});

describe('the MIDI controller preferences', () => {
  it('let the arriving account answer, even when the previous accounts read lands after it left', async () => {
    const midi = await import('../../src/input/midi/midiControlSettings');
    const landAsA = deferredSettings();
    const asA = midi.hydrateMidiControlSettings();

    midi.resetMidiControlSettingsForIdentityChange();
    pack.resetConfigurationMirror();

    landAsA({ usage: { midiTakeover: 'pick-up' } });
    await asA;
    expect(midi.getTakeoverMode()).toBe('none');

    fetchUserSettings.mockResolvedValue({ usage: { midiTakeover: 'value-scaling' } });
    await midi.hydrateMidiControlSettings();
    expect(midi.getTakeoverMode()).toBe('value-scaling');
  });
});
