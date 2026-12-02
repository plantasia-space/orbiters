// @vitest-environment jsdom
/**
 * The Studio's keys go through the keyboard controller like every other: its undo and redo own ⌘Z
 * while it is open (held, they step again), and its Map takes Shift+M from MIDI learn while the
 * Mappings device is mounted, handing it back when it goes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toggleMidiLearnMode = vi.fn();
vi.mock('../../src/input/midi/midiLearnToggle', () => ({ toggleMidiLearnMode }));

const { KeyboardController, onShortcut, isShortcutHandled, runShortcut } = await import('../../src/input/KeyboardController');
const { ORBITERS_PLAY_ACTIONS, loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();
const { PANEL_RAIL_ORDER } = await import('../../src/core/PanelManager');

const press = (code: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { code, key: code.slice(-1).toLowerCase(), bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(event);
  return event;
};
const lift = (code: string) => document.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));

describe('Studio shortcuts', () => {
  const releases: Array<() => void> = [];
  beforeEach(() => {
    KeyboardController.initialize({}).markFocused();
    toggleMidiLearnMode.mockClear();
    window.history.replaceState(null, '', '/?mode=edit&demo=1');
  });
  afterEach(() => {
    releases.splice(0).forEach((release) => release());
    window.history.replaceState(null, '', '/');
  });

  it('gives ⌘Z and ⌘⇧Z / Ctrl+Y to the Studio, and steps again while held', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    releases.push(onShortcut('orbiters.studio.undo', undo, { repeats: true }));
    releases.push(onShortcut('orbiters.studio.redo', redo, { repeats: true }));
    expect(press('KeyZ', { metaKey: true }).defaultPrevented).toBe(true);
    press('KeyZ', { metaKey: true, repeat: true });
    expect(undo).toHaveBeenCalledTimes(2);
    press('KeyZ', { ctrlKey: true, shiftKey: true });
    press('KeyY', { ctrlKey: true });
    expect(redo).toHaveBeenCalledTimes(2);
    // Typing in a field: the field's own undo.
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', metaKey: true, bubbles: true }));
    input.remove();
    expect(undo).toHaveBeenCalledTimes(2);
  });

  it('takes Shift+M for Map while it is mounted; M stays MIDI learn; then Shift+M is MIDI learn again', () => {
    const map = vi.fn();
    const release = onShortcut('orbiters.studio.map', map);
    press('KeyM', { shiftKey: true });
    lift('KeyM');
    expect(map).toHaveBeenCalledTimes(1);
    expect(toggleMidiLearnMode).not.toHaveBeenCalled();
    // Held, a repeat reaches neither.
    press('KeyM', { shiftKey: true });
    press('KeyM', { shiftKey: true, repeat: true });
    lift('KeyM');
    expect(map).toHaveBeenCalledTimes(2);
    expect(toggleMidiLearnMode).not.toHaveBeenCalled();
    release();
    press('KeyM', { shiftKey: true });
    lift('KeyM');
    expect(toggleMidiLearnMode).toHaveBeenCalledTimes(1);
  });

  it('hands an action back to the registration before when the latest is released', () => {
    const first = vi.fn();
    const second = vi.fn();
    releases.push(onShortcut('orbiters.studio.map', first));
    const releaseSecond = onShortcut('orbiters.studio.map', second);
    press('KeyM', { shiftKey: true });
    lift('KeyM');
    releaseSecond();
    press('KeyM', { shiftKey: true });
    lift('KeyM');
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('gives every play action of the catalogue a handler', () => {
    // The UI's own: `?` and ⌘K (shortcutsHelp), the More menu's (HeaderBar), registered when it mounts.
    const byUi = new Set(['help', 'commands', 'screenCapture', 'share', 'fullscreen'].map((a) => `orbiters.play.${a}`));
    const byController = ORBITERS_PLAY_ACTIONS.filter((action) => !byUi.has(action.id));
    expect(byController.filter((action) => action.id !== 'orbiters.play.history.undo' && action.id !== 'orbiters.play.history.redo' && !isShortcutHandled(action.id))).toEqual([]);
    // Undo and redo in play are off while the Studio is open (this test runs in it).
    window.history.replaceState(null, '', '/');
    expect(isShortcutHandled('orbiters.play.history.undo')).toBe(true);
  });

  it('keeps A, S, D, F on the panels from the bottom of the rail up', () => {
    const panelKeys = ORBITERS_PLAY_ACTIONS.filter((action) => action.id.startsWith('orbiters.play.panel.')).map((action) => action.defaultKeys[0]);
    expect(panelKeys).toEqual(['KeyA', 'KeyS', 'KeyD', 'KeyF']);
    expect([...PANEL_RAIL_ORDER].reverse()).toEqual(['JAMMING_PANEL', 'PLAYBACK_PANEL', 'COSMIC_LFO_PANEL', 'SENSORS_PANEL']);
  });

  it('still answers after a field loses focus, and stops when the window does', () => {
    const undo = vi.fn();
    releases.push(onShortcut('orbiters.studio.undo', undo));
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    input.blur();
    input.remove();
    press('KeyZ', { metaKey: true });
    lift('KeyZ');
    expect(undo).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('blur'));
    press('KeyZ', { metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('takes a handler for an action the catalogue does not have, which runs from nowhere', () => {
    const nothing = vi.fn();
    releases.push(onShortcut('orbiters.studio.nothing', nothing));
    expect(runShortcut('orbiters.studio.nothing')).toBe(false);
    press('KeyN');
    expect(nothing).not.toHaveBeenCalled();
  });
});
