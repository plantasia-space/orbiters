// @vitest-environment jsdom
/**
 * The default keys come from the backend's shortcut catalogue (edited in the dashboard): nothing
 * answers until it is read, and a key changed there is the key once the page reads it again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const served = vi.hoisted(() => ({ body: null as unknown, ok: true, paths: [] as string[] }));
vi.mock('../../src/api/settingsApi', () => ({ fetchUserSettings: vi.fn(async () => null) }));
vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(async (path: string) => {
    served.paths.push(path);
    return { ok: served.ok, json: async () => served.body };
  }),
}));

const { KeyboardController, onShortcut } = await import('../../src/input/KeyboardController');
const { refreshShortcutOverrides, shortcutCatalogue } = await import('../../src/input/shortcutSettings');
const { SHORTCUT_CATALOGUE } = await import('../fixtures/shortcutCatalogue');

const press = (code: string) => {
  const event = new KeyboardEvent('keydown', { code, key: code.slice(-1).toLowerCase(), bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  document.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  return event.defaultPrevented;
};

const withJammingOn = (key: string, version: string) => ({
  version,
  sections: SHORTCUT_CATALOGUE.sections.map((section) => ({
    ...section,
    actions: section.actions.map((action) => (action.id === 'orbiters.play.panel.jamming' ? { ...action, defaultKeys: [key] } : action)),
  })),
});

describe('the shortcut catalogue', () => {
  const releases: Array<() => void> = [];
  afterEach(() => releases.splice(0).forEach((release) => release()));

  it('answers no key before it is read, then the served keys, then the edited ones', async () => {
    const hit = vi.fn();
    KeyboardController.initialize({}).markFocused();
    releases.push(onShortcut('orbiters.play.midiLearn', hit));
    served.body = { success: true, shortcuts: withJammingOn('KeyA', 'v1') };
    expect(press('KeyM')).toBe(false);

    await refreshShortcutOverrides();
    expect(served.paths).toContain('/system/shortcuts');
    // Kept on this device for the next start, online or not.
    expect(JSON.parse(window.localStorage.getItem('ps.shortcutCatalogue') ?? 'null')?.version).toBe('v1');
    expect(press('KeyM')).toBe(true);
    expect(hit).toHaveBeenCalledTimes(1);

    served.body = { success: true, shortcuts: { ...withJammingOn('KeyA', 'v2'), sections: withJammingOn('KeyA', 'v2').sections.map((s) => ({
      ...s, actions: s.actions.map((a) => (a.id === 'orbiters.play.midiLearn' ? { ...a, defaultKeys: ['Shift?+KeyL'] } : a)),
    })) } };
    await refreshShortcutOverrides({ fresh: true });
    expect(press('KeyM')).toBe(false);
    expect(press('KeyL')).toBe(true);
    expect(hit).toHaveBeenCalledTimes(2);
  });

  it('keeps the catalogue in force when a read fails', async () => {
    const before = shortcutCatalogue();
    served.ok = false;
    await refreshShortcutOverrides({ fresh: true });
    expect(shortcutCatalogue()).toBe(before);
    served.ok = true;
  });
});
