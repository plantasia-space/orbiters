// @vitest-environment jsdom
/**
 * A, S, D, F open the panels from the bottom of the rail up (Jamming, Playback, Cosmic LFO,
 * Sensors), and P turns performance mode on and off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api/settingsApi', () => ({
  fetchUserSettings: vi.fn(async () => null),
  saveUserSettings: vi.fn(async () => null),
}));

import { KeyboardController } from '../../src/input/KeyboardController';
import { PANEL_IDS } from '../../src/core/PanelManager';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
import { isPerformanceModeEnabled, setPerformanceModeEnabled } from '../../src/config/performanceMode';
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const press = (code: string, key: string) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { code, key, bubbles: true }));
};

describe('A, S, D, F — the panels; P — performance mode', () => {
  const activatePanel = vi.fn();
  let kb: ReturnType<typeof KeyboardController.initialize>;

  beforeEach(() => {
    voiceRegistry.clear();
    voiceRegistry.register('A', { id: 'A', panelManager: { activatePanel, getActivePanel: () => null } });
    voiceRegistry.setActive('A');
    activatePanel.mockClear();
    kb = KeyboardController.initialize({});
    kb.markFocused();
  });
  afterEach(() => vi.restoreAllMocks());

  it('opens the panels in rail order, bottom up', () => {
    const order = [['KeyA', 'a'], ['KeyS', 's'], ['KeyD', 'd'], ['KeyF', 'f']];
    // Each key keeps its own throttle: four different keys in a row all land.
    order.forEach(([code, key]) => press(code, key));
    expect(activatePanel.mock.calls.map(([id]) => id)).toEqual([
      PANEL_IDS.JAMMING, PANEL_IDS.PLAYBACK, PANEL_IDS.COSMIC_LFO, PANEL_IDS.SENSORS,
    ]);
  });

  it('leaves a Shift chord alone (Shift+A was Rec before it moved to R)', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'A', shiftKey: true, bubbles: true }));
    expect(activatePanel).not.toHaveBeenCalled();
  });

  it('turns performance mode on and off with P', () => {
    setPerformanceModeEnabled(false);
    press('KeyP', 'p');
    expect(isPerformanceModeEnabled()).toBe(true);
    // Past the key's throttle, the next press turns it back off.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
    press('KeyP', 'p');
    expect(isPerformanceModeEnabled()).toBe(false);
  });
});
