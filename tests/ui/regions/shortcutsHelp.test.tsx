// @vitest-environment jsdom
/**
 * `?` lists every key, searchable, with this person's own keys; a menu row and a tooltip say the key
 * of what they do.
 */
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ current: null as null | { shortcuts?: unknown } }));
// The dialog itself is the design library's (tested there); here, what this app hands it.
vi.mock('plantasia.space-design/react', async () => {
  const { createElement } = await import('react');
  type Section = { id: string; items: Array<{ id: string; label: string; keys: string[][] }> };
  return {
    ShortcutKeys: ({ parts }: { parts: string[] }) => createElement('kbd', null, parts.join('')),
    CommandMenu: ({ open, groups }: { open: boolean; groups: Array<{ id: string; label: string; items: Array<{ id: string; label: string; keys?: string[]; onSelect: () => void }> }> }) =>
      open
        ? createElement('div', { 'data-slot': 'command' }, ...groups.map((group) => createElement('div', { key: group.id }, group.label,
          ...group.items.map((item) => createElement('button', { key: item.id, 'data-slot': 'command-item', onClick: item.onSelect }, item.label, (item.keys ?? []).join('')))))) 
        : null,
    ShortcutsDialog: ({ open, title, sections }: { open: boolean; title: string; sections: Section[] }) =>
      open
        ? createElement('div', null, title, ...sections.flatMap((section) => section.items.map((item) =>
          createElement('div', { key: item.id, 'data-slot': 'shortcuts-dialog-item' }, item.label, item.keys.map((parts) => parts.join('')).join(' ')))))
        : null,
  };
});
vi.mock('../../../src/api/settingsApi', () => ({ fetchUserSettings: vi.fn(async () => settings.current), saveUserSettings: vi.fn(async () => null) }));

const { KeyboardController } = await import('../../../src/input/KeyboardController');
const { refreshShortcutOverrides } = await import('../../../src/input/shortcutSettings');
const { bindShortcutsHelp, shortcutLabelOf } = await import('../../../src/ui/react/regions/shortcutsHelp');
const { loadShortcutCatalogue } = await import('../../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const press = (code: string, init: KeyboardEventInit = {}) => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init }));
  document.body.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
};
const rows = () => [...document.querySelectorAll('[data-slot="shortcuts-dialog-item"]')].map((row) => row.textContent);

describe('the list of keys', () => {
  afterEach(async () => {
    settings.current = null;
    await refreshShortcutOverrides();
  });

  it('opens with ? and shows the keys, the person\'s own included', async () => {
    settings.current = { shortcuts: [{ id: 'orbiters.play.panel.jamming', keys: ['KeyJ'] }] };
    await refreshShortcutOverrides({ fresh: true });
    KeyboardController.initialize({}).markFocused();
    bindShortcutsHelp();
    await act(async () => press('Slash', { shiftKey: true, key: '?' }));
    expect(rows()).toContain('JammingJ');
    expect(rows()).toContain('SensorsF');
    // The sheet merges a row's keys: the dimensions as one row.
    expect(rows()).toContain('Dimension I · II · III1 2 3');
  });

  it('names a control\'s key for its menu row and tooltip', async () => {
    expect(shortcutLabelOf('orbiters.play.performanceMode')).toBe('P');
    settings.current = { shortcuts: [{ id: 'orbiters.play.performanceMode', keys: [] }] };
    await refreshShortcutOverrides({ fresh: true });
    expect(shortcutLabelOf('orbiters.play.performanceMode')).toBeNull();
  });

  it('⌘K lists the actions with their keys and does the one picked', async () => {
    KeyboardController.initialize({}).markFocused();
    bindShortcutsHelp();
    await act(async () => press('Escape'));
    await act(async () => press('KeyK', { metaKey: true, key: 'k' }));
    const items = [...document.querySelectorAll<HTMLButtonElement>('[data-slot="command-item"]')];
    const labels = items.map((item) => item.textContent);
    expect(labels).toContain('JammingA');
    // jsdom is no Mac: the keys read as words.
    expect(labels).toContain('Recall snapshot 1Alt1');
    // A held key and the menus themselves are keys only.
    expect(labels.some((label) => label?.startsWith('Record while held'))).toBe(false);
    expect(labels.some((label) => label?.startsWith('Commands'))).toBe(false);
    expect(document.body.textContent).toContain('Panels');
  });
});
