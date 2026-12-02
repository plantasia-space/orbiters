// @vitest-environment jsdom
/**
 * A person's own keys: the account's overrides when signed in, this browser's for a guest, read
 * again when the page comes back to the front — and the keyboard controller follows them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ current: null as null | { shortcuts?: unknown } }));
vi.mock('../../src/api/settingsApi', () => ({ fetchUserSettings: vi.fn(async () => settings.current) }));

const { KeyboardController, onShortcut } = await import('../../src/input/KeyboardController');
const { refreshShortcutOverrides, getShortcutOverrides } = await import('../../src/input/shortcutSettings');
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const press = (code: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { code, key: code.slice(-1).toLowerCase(), bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(event);
  document.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  return event.defaultPrevented;
};

describe('shortcut overrides', () => {
  const releases: Array<() => void> = [];
  const hit = vi.fn();
  beforeEach(() => {
    KeyboardController.initialize({}).markFocused();
    releases.push(onShortcut('orbiters.play.performanceMode', hit));
    hit.mockClear();
  });
  afterEach(async () => {
    releases.splice(0).forEach((release) => release());
    settings.current = null;
    window.localStorage.clear();
    await refreshShortcutOverrides();
  });

  it('follows the account: a new key works, the old one is free, an unbound action has none', async () => {
    settings.current = { shortcuts: [{ id: 'orbiters.play.performanceMode', keys: ['KeyO'] }, { id: 'orbiters.play.body.world', keys: [] }] };
    await refreshShortcutOverrides({ fresh: true });
    expect(press('KeyP')).toBe(false);
    expect(press('KeyO')).toBe(true);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(press('KeyQ')).toBe(false);
  });

  it('back to the defaults when the override is gone', async () => {
    settings.current = { shortcuts: [{ id: 'orbiters.play.performanceMode', keys: ['KeyO'] }] };
    await refreshShortcutOverrides();
    settings.current = { shortcuts: [] };
    await refreshShortcutOverrides({ fresh: true });
    expect(press('KeyP')).toBe(true);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('someone signed out has the default keys, whatever this browser kept', async () => {
    window.localStorage.setItem('shortcuts', JSON.stringify([{ id: 'orbiters.play.performanceMode', keys: ['KeyI'] }]));
    await refreshShortcutOverrides();
    expect(getShortcutOverrides()).toEqual([]);
    expect(press('KeyI')).toBe(false);
    expect(hit).not.toHaveBeenCalled();
  });
});
