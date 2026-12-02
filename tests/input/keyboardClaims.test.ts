// @vitest-environment jsdom
/**
 * While the on-screen keyboard is up it plays its letters, so the shortcuts that share them (S, J,
 * P, C switch panels; W, E pick a body; T shows tooltips) step aside. Modified keys are never taken.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { claimKeys, isKeyClaimed } from 'entangled-worlds-orbiters-shared/shortcuts';
import { KeyboardController } from '../../src/input/KeyboardController';
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const press = (key: string, mods: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, ...mods });

describe('keyboard claims', () => {
  let release: (() => void) | null = null;
  afterEach(() => {
    release?.();
    release = null;
  });

  it('holds a key only while claimed, any case', () => {
    expect(isKeyClaimed(press('s'))).toBe(false);
    release = claimKeys(['s', 'w']);
    expect(isKeyClaimed(press('s'))).toBe(true);
    expect(isKeyClaimed(press('W'))).toBe(true);
    expect(isKeyClaimed(press('q'))).toBe(false);
    release();
    release = null;
    expect(isKeyClaimed(press('s'))).toBe(false);
  });

  it('never takes a key with a modifier', () => {
    release = claimKeys(['z']);
    expect(isKeyClaimed(press('z', { metaKey: true }))).toBe(false);
    expect(isKeyClaimed(press('z', { ctrlKey: true }))).toBe(false);
  });

  it('keeps one claim when another is released', () => {
    const first = claimKeys(['a']);
    release = claimKeys(['a']);
    first();
    expect(isKeyClaimed(press('a'))).toBe(true);
  });

  it('makes the shortcut layer skip a claimed key and keep the rest', () => {
    const kb = KeyboardController.initialize({});
    kb.isFocused = true;
    // A key the controller takes is prevented; one it leaves alone is not.
    const handled = (key: string) => {
      const event = press(key, { cancelable: true });
      Object.defineProperty(event, 'target', { value: document.body });
      kb.handleKeyDown(event);
      kb.handleKeyUp(new KeyboardEvent('keyup', { code: event.code }));
      return event.defaultPrevented;
    };
    expect(handled('s')).toBe(true);
    release = claimKeys(['s']);
    expect(handled('s')).toBe(false);
    expect(handled('q')).toBe(true);
  });
});
