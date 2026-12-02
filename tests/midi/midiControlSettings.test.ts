// @vitest-environment jsdom
/**
 * Takeover mode and autofocus are ONE preference each, per person, on the account.
 *
 * They describe how somebody's MIDI hardware behaves, so the same controller must not act
 * differently because a different orbiter is open (which per-entity storage would cause) or
 * because they sat at another machine (which browser storage would cause). What these lock is the
 * hand-off between the two tiers: this device answers instantly, the account corrects it, and a
 * choice already made is never quietly undone by either.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { prefsBag } from '../../src/config/deviceStorage';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const fetchUserSettings = vi.fn(async (..._args: unknown[]): Promise<object | null> => null);
const saveUserSettings = vi.fn(async (..._args: unknown[]): Promise<object | null> => ({}));

vi.mock('../../src/api/settingsApi', () => ({
  fetchUserSettings: (...args: unknown[]) => fetchUserSettings(...args),
  saveUserSettings: (...args: unknown[]) => saveUserSettings(...args),
}));

const MODULE = '../../src/input/midi/midiControlSettings.ts';

/** Load the module fresh, so its module-load seed reads whatever localStorage holds right now. */
async function loadFresh() {
  vi.resetModules();
  return import(MODULE);
}

beforeEach(() => {
  window.localStorage.clear();
  fetchUserSettings.mockReset();
  fetchUserSettings.mockResolvedValue(null);
  saveUserSettings.mockReset();
  saveUserSettings.mockResolvedValue({});
});

afterEach(() => {
  window.localStorage.clear();
});

describe('what a fresh install does', () => {
  it('starts on the behaviour everybody already had', async () => {
    const m = await loadFresh();
    expect(m.getTakeoverMode()).toBe('none');
    expect(m.isAutofocusEnabled()).toBe(true);
  });
});

describe('choosing a value', () => {
  it('takes effect immediately and saves to the account, without waiting on the round trip', async () => {
    const m = await loadFresh();
    let resolveSave: Loose;
    saveUserSettings.mockImplementationOnce(() => new Promise((r) => { resolveSave = r; }));

    m.setTakeoverMode('pick-up');
    // The very next MIDI message must already obey it — the save is durability, not the switch.
    expect(m.getTakeoverMode()).toBe('pick-up');
    expect(saveUserSettings).toHaveBeenCalledWith({ usage: { midiTakeover: 'pick-up' } });
    resolveSave!({});
  });

  it('notifies subscribers so every tile’s header shows the same one preference', async () => {
    const m = await loadFresh();
    const listener = vi.fn();
    const unsubscribe = m.subscribeMidiControlSettings(listener);
    m.setAutofocusEnabled(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(m.isAutofocusEnabled()).toBe(false);
    unsubscribe();
    m.setTakeoverMode('value-scaling');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not count re-picking the current value as a choice', async () => {
    // The latch would otherwise mark the preference settled without persisting anything, blocking
    // hydration from applying what the account actually says — and the next boot would revert.
    fetchUserSettings.mockResolvedValue({ usage: { midiTakeover: 'pick-up' } });
    const m = await loadFresh();
    m.setTakeoverMode('none'); // already the value in force
    expect(saveUserSettings).not.toHaveBeenCalled();
    await m.hydrateMidiControlSettings();
    expect(m.getTakeoverMode()).toBe('pick-up');
  });

  it('refuses a mode it does not implement rather than gating MIDI on a rule nothing runs', async () => {
    const m = await loadFresh();
    m.setTakeoverMode('soft-takeover');
    expect(m.getTakeoverMode()).toBe('none');
    expect(saveUserSettings).not.toHaveBeenCalled();
  });

  it('survives a reload on this device even before the account answers', async () => {
    const first = await loadFresh();
    first.setTakeoverMode('value-scaling');
    first.setAutofocusEnabled(false);

    // A new page load: the module re-seeds from storage at import, before any request.
    const second = await loadFresh();
    expect(second.getTakeoverMode()).toBe('value-scaling');
    expect(second.isAutofocusEnabled()).toBe(false);
  });
});

describe('the account', () => {
  it('is what the person gets on a machine that has never chosen', async () => {
    fetchUserSettings.mockResolvedValue({ usage: { midiTakeover: 'pick-up', midiAutofocus: false } });
    const m = await loadFresh();
    await m.hydrateMidiControlSettings();
    expect(m.getTakeoverMode()).toBe('pick-up');
    expect(m.isAutofocusEnabled()).toBe(false);
  });

  it('cannot undo a choice the person just made', async () => {
    let resolveFetch: Loose;
    fetchUserSettings.mockImplementationOnce(() => new Promise((r) => { resolveFetch = r; }));
    const m = await loadFresh();
    const hydrating = m.hydrateMidiControlSettings();
    // They pick a mode while the settings request is still in flight.
    m.setTakeoverMode('value-scaling');
    resolveFetch!({ usage: { midiTakeover: 'none', midiAutofocus: true } });
    await hydrating;
    expect(m.getTakeoverMode()).toBe('value-scaling');
  });

  it('is asked once however many callers ask', async () => {
    const m = await loadFresh();
    await Promise.all([m.hydrateMidiControlSettings(), m.hydrateMidiControlSettings()]);
    expect(fetchUserSettings).toHaveBeenCalledTimes(1);
  });

  it('leaves this device’s values alone when the read fails or there is no account', async () => {
    const m = await loadFresh();
    m.setTakeoverMode('pick-up');
    fetchUserSettings.mockRejectedValue(new Error('offline'));
    const m2 = await loadFresh();
    await m2.hydrateMidiControlSettings();
    // Seeded from the storage the first module wrote; the failed read changed nothing.
    expect(m2.getTakeoverMode()).toBe('pick-up');
  });
});

describe('autofocus’s one-time hand-up', () => {
  it('pushes a pre-account choice UP instead of letting the default switch it back on', async () => {
    // Somebody who turned autofocus off before it was an account setting.
    prefsBag.setItem('orbiters:midi-autofocus', 'false');
    // The account says the default, because nobody has ever written to it.
    fetchUserSettings.mockResolvedValue({ usage: { midiTakeover: 'none', midiAutofocus: true } });

    const m = await loadFresh();
    await m.hydrateMidiControlSettings();

    // Their choice held...
    expect(m.isAutofocusEnabled()).toBe(false);
    // ...and it was handed up, so the next device gets it too.
    expect(saveUserSettings).toHaveBeenCalledWith({ usage: { midiAutofocus: false } });
  });

  it('happens only once — afterwards the account is simply right', async () => {
    prefsBag.setItem('orbiters:midi-autofocus', 'false');
    prefsBag.setItem('orbiters:midi-autofocus-migrated', 'true');
    fetchUserSettings.mockResolvedValue({ usage: { midiAutofocus: true } });

    const m = await loadFresh();
    await m.hydrateMidiControlSettings();

    // The migration is done, so the account's answer wins — they turned it back on elsewhere.
    expect(m.isAutofocusEnabled()).toBe(true);
    expect(saveUserSettings).not.toHaveBeenCalled();
  });

  it('does not fire for a device that never chose', async () => {
    fetchUserSettings.mockResolvedValue({ usage: { midiAutofocus: false } });
    const m = await loadFresh();
    await m.hydrateMidiControlSettings();
    expect(m.isAutofocusEnabled()).toBe(false);
    expect(saveUserSettings).not.toHaveBeenCalled();
  });

  it('is retired by an ordinary toggle, once the account has taken it', async () => {
    const m = await loadFresh();
    m.setAutofocusEnabled(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(prefsBag.getItem('orbiters:midi-autofocus-migrated')).toBe('true');
  });

  it('is NOT retired by a save that failed, so one offline boot cannot lose the choice', async () => {
    prefsBag.setItem('orbiters:midi-autofocus', 'false');
    fetchUserSettings.mockResolvedValue({ usage: { midiAutofocus: true } });
    // `saveUserSettings` answers null rather than throwing when the write does not land.
    saveUserSettings.mockResolvedValue(null);

    const first = await loadFresh();
    await first.hydrateMidiControlSettings();
    expect(first.isAutofocusEnabled()).toBe(false);
    // The migration has NOT been retired, so the next boot tries the hand-up again...
    expect(prefsBag.getItem('orbiters:midi-autofocus-migrated')).toBe(null);

    // ...instead of reading the account's ON default down over a deliberate OFF.
    saveUserSettings.mockResolvedValue({});
    const second = await loadFresh();
    await second.hydrateMidiControlSettings();
    expect(second.isAutofocusEnabled()).toBe(false);
    expect(prefsBag.getItem('orbiters:midi-autofocus-migrated')).toBe('true');
  });
});
