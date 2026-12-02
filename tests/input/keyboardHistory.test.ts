// @vitest-environment jsdom
/**
 * ⌘/Ctrl+Z takes back the active voice's last play edit and ⌘/Ctrl+Shift+Z makes it again, through
 * the play actions; Z alone is not undo, and in the Studio its own shortcut is the one that runs.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeyboardController } from '../../src/input/KeyboardController';
import { bindPlayVoice, runPlay, type PlayVoice } from '../../src/ui/react/engine/playCapabilities';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const LANE = { keyframes: [{ t: 0, value: 0.5 }], shape: 'line' as const, linked: true };
const press = (init: KeyboardEventInit) =>
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: init.shiftKey ? 'Z' : 'z', bubbles: true, ...init }));

describe('⌘Z — undo in play', () => {
  let lanes: Record<string, unknown>;
  let unbind: () => void;

  beforeEach(() => {
    voiceRegistry.clear();
    voiceRegistry.register('A', { id: 'A' });
    lanes = {};
    unbind = bindPlayVoice('A', {
      dims: { active: () => 'EW::I' },
      modules: {
        getAutomation: () => ({ ...lanes }),
        setAutomationLane: (_d: string, address: string, lane: unknown) => {
          if (lane) lanes[address] = lane;
          else delete lanes[address];
          return true;
        },
        subscribeTakes: () => () => {},
      },
    } as unknown as PlayVoice);
    voiceRegistry.setActive('A');
    const kb = KeyboardController.initialize({});
    kb.markFocused();
  });
  afterEach(() => {
    unbind();
    window.history.replaceState(null, '', '/');
  });

  // The UI's edit, through the play action.
  const draw = () => runPlay('automation.setLane', { voice: 'A', control: 'axis:x', lane: LANE });

  it('undoes with ⌘Z and redoes with ⌘⇧Z; Z alone does nothing', () => {
    draw();
    expect(Object.keys(lanes)).toEqual(['axis:x']);
    press({});
    expect(Object.keys(lanes)).toEqual(['axis:x']);
    press({ metaKey: true });
    expect(lanes).toEqual({});
    press({ metaKey: true, shiftKey: true });
    expect(Object.keys(lanes)).toEqual(['axis:x']);
    press({ ctrlKey: true });
    expect(lanes).toEqual({});
  });

  it('leaves ⌘Z to the Studio while it is open', () => {
    draw();
    window.history.replaceState(null, '', '/?mode=edit&demo=1');
    press({ metaKey: true });
    expect(Object.keys(lanes)).toEqual(['axis:x']);
  });
});
