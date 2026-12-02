// @vitest-environment jsdom
/**
 * The number row and the snapshot slots: Option (Alt) + a digit recalls that slot, Option + Shift +
 * a digit stores into it, 1 … 9 then 0 for the tenth. Plain 1, 2, 3 still pick a dimension, and a
 * digit with Cmd or Ctrl stays the browser's.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runPlay = vi.fn();
const runPlayAsync = vi.fn(async () => undefined);
// Bound by id, as a collection's stages are: the single-orbiter case is `playVoiceArgs`'s own test.
const playVoiceArgs = (id: string | null) => (id ? { voice: id } : {});
vi.mock('../../src/ui/react/engine/playCapabilities.ts', () => ({ runPlay, runPlayAsync, playVoiceArgs }));

const { KeyboardController } = await import('../../src/input/KeyboardController');
const { DIMENSION_SELECT_EVENT } = await import('../../src/input/bodySelect');
const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

const settle = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe('the number row and the snapshot slots', () => {
  let kb: ReturnType<typeof KeyboardController.initialize>;
  const press = (code: string, mods: Partial<KeyboardEventInit> = {}) => {
    const event = new KeyboardEvent('keydown', { code, key: code.slice(-1), cancelable: true, ...mods });
    kb.handleKeyDown(event);
    kb.handleKeyUp(new KeyboardEvent('keyup', { code }));
    return event;
  };

  beforeEach(() => {
    voiceRegistry.clear();
    voiceRegistry.register('A', { id: 'A' });
    voiceRegistry.setActive('A');
    kb = KeyboardController.initialize({});
    kb.markFocused();
    runPlay.mockClear();
    runPlayAsync.mockClear();
  });

  it('recalls a slot with Option and a digit at once when it holds one', () => {
    runPlay.mockReturnValueOnce({ ok: true });
    const event = press('Digit3', { altKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(runPlay).toHaveBeenCalledWith('snapshot.recall', expect.objectContaining({ slot: 2 }));
    expect(runPlayAsync).not.toHaveBeenCalled();
  });

  it('reads the slots first when the one asked for is empty, then tries once more', async () => {
    press('Digit3', { altKey: true });
    await settle();
    expect(runPlayAsync).toHaveBeenCalledWith('snapshot.loadSlots', expect.anything());
    expect(runPlay.mock.calls.filter(([name]) => name === 'snapshot.recall')).toHaveLength(2);
  });

  it('stores into a slot with Option, Shift and a digit; 0 is the tenth', () => {
    press('Digit0', { altKey: true, shiftKey: true });
    expect(runPlay).toHaveBeenCalledWith('snapshot.save', expect.objectContaining({ slot: 9 }));
    expect(runPlayAsync).not.toHaveBeenCalled();
  });

  it('still picks a dimension with a plain 1, 2, 3, and leaves the other plain digits alone', () => {
    const picked = vi.fn();
    document.addEventListener(DIMENSION_SELECT_EVENT, picked);
    press('Digit2');
    expect(picked).toHaveBeenCalledTimes(1);
    expect((picked.mock.calls[0][0] as CustomEvent).detail.index).toBe(1);
    expect(press('Digit7').defaultPrevented).toBe(false);
    document.removeEventListener(DIMENSION_SELECT_EVENT, picked);
    expect(runPlay).not.toHaveBeenCalled();
  });

  it('leaves a digit with Cmd or Ctrl to the browser', () => {
    expect(press('Digit1', { metaKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(press('Digit1', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(runPlay).not.toHaveBeenCalled();
  });

  it('stores once per Orbiter from a selection, the focused voice first', () => {
    const SAME = '0123456789abcdef01230aaa';
    voiceRegistry.register('B', { id: 'B', dataManager: { activeConfigRequest: { orbiterId: SAME } } });
    voiceRegistry.register('C', { id: 'C', dataManager: { activeConfigRequest: { orbiterId: '0123456789abcdef01230bbb' } } });
    (voiceRegistry.get('A') as { dataManager?: unknown }).dataManager = { activeConfigRequest: { orbiterId: SAME } };
    // Two voices on one draft keep slots of their own: both store.
    voiceRegistry.register('D', { id: 'D', dataManager: { activeConfigRequest: { orbiterId: 'draft' } } });
    voiceRegistry.register('E', { id: 'E', dataManager: { activeConfigRequest: { orbiterId: 'draft' } } });
    kb.useSnapshotSlot(4, true, ['B', 'A', 'C', 'D', 'E']);
    expect(runPlay.mock.calls.map(([, args]) => args.voice)).toEqual(['A', 'C', 'D', 'E']);
  });
});
