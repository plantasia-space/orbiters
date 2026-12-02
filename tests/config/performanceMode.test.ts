// @vitest-environment jsdom
/**
 * Performance mode — the preference module.
 *
 * What has to hold: the url beats the account, the account beats this device, and an ABSENT stored
 * value is never read as "off". The last one is the difference between a background tab catching up
 * with a real change and a tab that has never stored anything silently turning the mode off.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { prefsBag } from '../../src/config/deviceStorage';

const fetchUserSettings = vi.fn();
const saveUserSettings = vi.fn();

vi.mock('../../src/api/settingsApi', () => ({
  fetchUserSettings: (...args: unknown[]) => fetchUserSettings(...args),
  saveUserSettings: (...args: unknown[]) => saveUserSettings(...args),
}));

let mod: typeof import('../../src/config/performanceMode');
beforeEach(async () => {
  vi.resetModules();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/orbiter');
  fetchUserSettings.mockReset().mockResolvedValue(null);
  saveUserSettings.mockReset().mockResolvedValue(null);
  mod = await import('../../src/config/performanceMode');
});
afterEach(() => {
  window.localStorage.clear();
});

describe('read order', () => {
  it('takes the url over anything this device remembered', () => {
    prefsBag.setItem('performanceMode', '0');
    expect(mod.initPerformanceMode(new URLSearchParams('performance=1'))).toBe(true);
    expect(mod.isPerformanceModeEnabled()).toBe(true);
    // The host's instruction also becomes this device's memory, so a reload inside the orbiter does
    // not fall back to the stale local value.
    expect(prefsBag.getItem('performanceMode')).toBe('1');
  });

  it('an explicit performance=0 turns it off even when stored on', () => {
    prefsBag.setItem('performanceMode', '1');
    expect(mod.initPerformanceMode(new URLSearchParams('performance=0'))).toBe(false);
  });

  it('falls back to localStorage when the url says nothing', () => {
    prefsBag.setItem('performanceMode', '1');
    expect(mod.initPerformanceMode(new URLSearchParams(''))).toBe(true);
  });

  it('is off when nothing says otherwise', () => {
    expect(mod.initPerformanceMode(new URLSearchParams(''))).toBe(false);
  });

  it('ignores a junk value rather than treating it as on', () => {
    expect(mod.initPerformanceMode(new URLSearchParams('performance=maybe'))).toBe(false);
  });
});

describe('account settings', () => {
  it('applies the saved preference when the url did not speak', async () => {
    mod.initPerformanceMode(new URLSearchParams(''));
    fetchUserSettings.mockResolvedValue({ usage: { performanceMode: true } });
    await mod.hydratePerformanceModeFromUserSettings();
    expect(mod.isPerformanceModeEnabled()).toBe(true);
  });

  it('does NOT override the url', async () => {
    mod.initPerformanceMode(new URLSearchParams('performance=1'));
    fetchUserSettings.mockResolvedValue({ usage: { performanceMode: false } });
    await mod.hydratePerformanceModeFromUserSettings();
    expect(mod.isPerformanceModeEnabled()).toBe(true);
    // The url already resolved it, so there is nothing to ask the backend for.
    expect(fetchUserSettings).not.toHaveBeenCalled();
  });

  it('leaves the local value alone when the account has never set it', async () => {
    prefsBag.setItem('performanceMode', '1');
    mod.initPerformanceMode(new URLSearchParams(''));
    fetchUserSettings.mockResolvedValue({ usage: {} });
    await mod.hydratePerformanceModeFromUserSettings();
    expect(mod.isPerformanceModeEnabled()).toBe(true);
  });
});

describe('toggling', () => {
  it('notifies subscribers, stores, and saves to the account', () => {
    mod.initPerformanceMode(new URLSearchParams(''));
    const seen: boolean[] = [];
    mod.subscribePerformanceMode((value) => seen.push(value));

    mod.setPerformanceModeEnabled(true);
    expect(seen).toEqual([true]);
    expect(prefsBag.getItem('performanceMode')).toBe('1');
    expect(saveUserSettings).toHaveBeenCalledWith({ usage: { performanceMode: true } });

    // Setting the same value again is not a change — subscribers must not churn.
    mod.setPerformanceModeEnabled(true);
    expect(seen).toEqual([true]);
  });

  it('stops notifying after unsubscribe', () => {
    mod.initPerformanceMode(new URLSearchParams(''));
    const seen: boolean[] = [];
    const off = mod.subscribePerformanceMode((value) => seen.push(value));
    off();
    mod.setPerformanceModeEnabled(true);
    expect(seen).toEqual([]);
  });
});

describe('a host page running the engine in-page', () => {
  it('hands its value over without storing or saving it, and it outranks this device', () => {
    prefsBag.setItem('performanceMode', '0');
    mod.applyHostPerformanceMode(true);
    expect(mod.initPerformanceMode(new URLSearchParams(''))).toBe(true);
    expect(prefsBag.getItem('performanceMode')).toBe('0');
    expect(saveUserSettings).not.toHaveBeenCalled();
    mod.applyHostPerformanceMode(false);
    expect(mod.isPerformanceModeEnabled()).toBe(false);
  });
});

describe('another tab toggled it', () => {
  it('picks up a stored change when the tab comes back to the front', () => {
    mod.initPerformanceMode(new URLSearchParams(''));
    const unbind = mod.bindPerformanceModeVisibilitySync();

    prefsBag.setItem('performanceMode', '1');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(mod.isPerformanceModeEnabled()).toBe(true);
    unbind();
  });

  it('an EMPTY store is not a change — it never turns the mode off', () => {
    mod.initPerformanceMode(new URLSearchParams('performance=1'));
    const unbind = mod.bindPerformanceModeVisibilitySync();

    prefsBag.removeItem('performanceMode');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(mod.isPerformanceModeEnabled()).toBe(true);
    unbind();
  });
});

describe('who answered', () => {
  it('lets the account overrule what this device merely remembered', () => {
    // The account follows the person across devices; storage is only what this browser saw last.
    prefsBag.setItem('performanceMode', '0');
    mod.initPerformanceMode(new URLSearchParams(''));
    fetchUserSettings.mockResolvedValue({ usage: { performanceMode: true } });

    return mod.hydratePerformanceModeFromUserSettings().then(() => {
      expect(mod.isPerformanceModeEnabled()).toBe(true);
    });
  });

  it('never lets the account undo a toggle the person just made', () => {
    mod.initPerformanceMode(new URLSearchParams(''));
    mod.setPerformanceModeEnabled(false);
    fetchUserSettings.mockResolvedValue({ usage: { performanceMode: true } });

    return mod.hydratePerformanceModeFromUserSettings().then(() => {
      expect(mod.isPerformanceModeEnabled()).toBe(false);
    });
  });

  it('never lets the account undo what the url said', () => {
    // The host already folded the account value into the url it built.
    mod.initPerformanceMode(new URLSearchParams('performance=0'));
    fetchUserSettings.mockResolvedValue({ usage: { performanceMode: true } });

    return mod.hydratePerformanceModeFromUserSettings().then(() => {
      expect(mod.isPerformanceModeEnabled()).toBe(false);
    });
  });
});

describe('the url is a boot instruction, not a standing override', () => {
  it('does not re-apply the url when a later voice boots', async () => {
    // The bug this pins: every orbiter voice builds a whole app and resolved the preference again.
    // The url never changes when someone toggles, so adding a card to a deck re-applied the url's
    // value and broadcast it to every voice already on screen — taking the 3D away from someone who
    // had deliberately turned it back on, with nothing on screen to explain why.
    const params = new URLSearchParams('performance=1');
    expect(mod.initPerformanceMode(params)).toBe(true);

    mod.setPerformanceModeEnabled(false);
    expect(mod.isPerformanceModeEnabled()).toBe(false);

    // A second voice booting with the same url.
    expect(mod.initPerformanceMode(params)).toBe(false);
    expect(mod.isPerformanceModeEnabled()).toBe(false);
  });

  it('does not notify the voices already on screen when a later voice boots', async () => {
    const params = new URLSearchParams('performance=1');
    mod.initPerformanceMode(params);
    mod.setPerformanceModeEnabled(false);

    const heard: boolean[] = [];
    const off = mod.subscribePerformanceMode((v) => heard.push(v));
    mod.initPerformanceMode(params);
    off();

    expect(heard).toEqual([]);
  });

});
