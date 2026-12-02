// @vitest-environment jsdom
/**
 * R is the transport's REC from the keyboard: held, a take lasts while it is held; Shift+R turns REC
 * on and off, through the play action every caller uses. A selection records together, and a key let
 * go as the window loses focus still ends the take.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { KeyboardController } from '../../src/input/KeyboardController';
import { bindPlayVoice, type PlayVoice } from '../../src/ui/react/engine/playCapabilities';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const armed: Record<string, boolean> = {};
const press = (type: 'keydown' | 'keyup', shiftKey = false) =>
  document.dispatchEvent(new KeyboardEvent(type, { code: 'KeyR', key: shiftKey ? 'R' : 'r', shiftKey, bubbles: true }));

describe('R — the transport REC', () => {
  let kb: ReturnType<typeof KeyboardController.initialize>;

  beforeEach(() => {
    voiceRegistry.clear();
    for (const id of ['A', 'B']) {
      voiceRegistry.register(id, { id });
      armed[id] = false;
      bindPlayVoice(id, {
        dims: { active: () => 'EW::I' },
        modules: {
          rec: () => ({ on: armed[id], arms: [{ kind: 'envelopes', dimensionId: 'EW::I' }], focus: null }),
          armRec: () => true,
          setRec: (on: boolean) => { armed[id] = on; return true; },
        },
      } as unknown as PlayVoice);
    }
    voiceRegistry.setActive('A');
    kb = KeyboardController.initialize({});
    kb.markFocused();
  });

  it('records while R is held, and stops when it is let go', () => {
    press('keydown');
    expect(armed).toEqual({ A: true, B: false });
    press('keyup');
    expect(armed.A).toBe(false);
  });

  it('turns Rec on and off with Shift+R, and the key-up leaves it as it is', () => {
    press('keydown', true);
    press('keyup', true);
    expect(armed.A).toBe(true);
    press('keydown', true);
    press('keyup', true);
    expect(armed.A).toBe(false);
  });

  it('leaves Rec on when R is tapped after Shift+R turned it on', () => {
    press('keydown', true);
    press('keyup', true);
    press('keydown');
    press('keyup');
    expect(armed.A).toBe(true);
  });

  it('arms a whole selection together', () => {
    voiceRegistry.addToSelection('B');
    press('keydown', true);
    expect(armed).toEqual({ A: true, B: true });
  });

  it('ends a held take when the window loses focus', () => {
    press('keydown');
    window.dispatchEvent(new Event('blur'));
    expect(armed.A).toBe(false);
  });
});
