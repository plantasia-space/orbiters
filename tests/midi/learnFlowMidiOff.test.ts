import { describe, expect, it, vi } from 'vitest';

const showToast = vi.fn();
vi.mock('../../src/core/AppNotifications', () => ({ default: { showToast } }));

const { MidiLearnFlow } = await import('../../src/input/midi/engine/learnFlow');

const deps = (activated: boolean) => ({
  view: { enable: vi.fn(() => true), disable: vi.fn(() => true), startLearnForElement: vi.fn(), unhighlightWidget: vi.fn(), refreshOverlays: vi.fn() },
  menu: { open: vi.fn(), close: vi.fn() },
  activated: () => activated,
  turnOn: vi.fn(),
  bind: vi.fn(),
  clear: vi.fn(),
  isActionTarget: () => false,
  shown: vi.fn(),
});

describe('MIDI learn with MIDI off', () => {
  it('never ends at an error: the toast offers to turn MIDI on, which opens learn', () => {
    showToast.mockClear();
    const d = deps(false);
    new MidiLearnFlow(d).open();
    expect(d.view.enable).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    const [, type, , , action] = showToast.mock.calls[0];
    expect(type).not.toBe('error');
    expect(action.label).toBeTruthy();
    action.onClick();
    expect(d.turnOn).toHaveBeenCalledTimes(1);
  });

  it('opens learn at once with MIDI on', () => {
    showToast.mockClear();
    const d = deps(true);
    new MidiLearnFlow(d).open();
    expect(d.view.enable).toHaveBeenCalled();
    expect(d.turnOn).not.toHaveBeenCalled();
  });
});
