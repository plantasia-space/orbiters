// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ fetch: vi.fn(), save: vi.fn(), epoch: 0 }));
vi.mock('../../src/api/settingsApi', () => ({ fetchUserSettings: settings.fetch, saveUserSettings: settings.save }));
vi.mock('../../src/config/configurationMirror', () => ({ configurationEpoch: () => settings.epoch, isConfigurationEpochCurrent: (epoch: number) => epoch === settings.epoch }));
vi.mock('../../src/i18n/index', () => ({ getT: () => (key: string) => key }));
import { attachControlTooltip, detachControlTooltip, hydrateControlTooltips, isControlTooltipsEnabled, resetControlTooltipsForIdentityChange, setControlTooltipsEnabled } from '../../src/ui/controlTooltips';
import { registerControlTooltips } from '../../src/ui/react/regions/useControlTooltips';
import { prefsBag } from '../../src/config/deviceStorage';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  settings.epoch = 0;
  settings.fetch.mockReset();
  settings.save.mockReset();
  resetControlTooltipsForIdentityChange();
});
afterEach(() => {
  document.querySelectorAll<HTMLElement>('[data-tooltip-role]').forEach(detachControlTooltip);
  document.body.innerHTML = '';
  vi.useRealTimers();
});
function button() {
  const element = document.createElement('button');
  element.setAttribute('aria-label', 'Play');
  document.body.appendChild(element);
  attachControlTooltip(element);
  return element;
}
function enter(element: HTMLElement) {
  const event = new MouseEvent('pointerenter');
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  element.dispatchEvent(event);
}
const hint = () => document.querySelector('[role="tooltip"]');

describe('control hints preference and lifecycle', () => {
  it('defaults to enabled, persists explicit opt-outs, and cancels pending hints', () => {
    expect(isControlTooltipsEnabled()).toBe(true);
    const element = button();
    enter(element);
    setControlTooltipsEnabled(false);
    vi.advanceTimersByTime(1000);
    expect(hint()).toBeNull();
    expect(prefsBag.getItem('contextualHints')).toBe('false');
    expect(settings.save).toHaveBeenCalledWith({ general: { tooltipsEnabled: false } });
    resetControlTooltipsForIdentityChange();
    expect(isControlTooltipsEnabled()).toBe(false);
  });

  it('follows another tab through the preferences bag, and only when this preference changed', async () => {
    settings.fetch.mockResolvedValueOnce({ general: { tooltipsEnabled: false } });
    await hydrateControlTooltips(); // the account says off; this device stored nothing
    const otherTab = (write: () => void) => {
      write();
      window.dispatchEvent(new StorageEvent('storage', { key: 'orbiters.prefs' }));
    };
    otherTab(() => prefsBag.setItem('performanceMode', '1'));
    expect(isControlTooltipsEnabled()).toBe(false); // another preference: nothing to follow
    otherTab(() => prefsBag.setItem('contextualHints', 'true'));
    expect(isControlTooltipsEnabled()).toBe(true);
    otherTab(() => prefsBag.setItem('contextualHints', 'false'));
    expect(isControlTooltipsEnabled()).toBe(false);
  });

  it('hydrates explicit account preferences and uses enabled when the field is absent', async () => {
    settings.fetch.mockResolvedValueOnce({ general: { tooltipsEnabled: false } });
    await hydrateControlTooltips();
    expect(isControlTooltipsEnabled()).toBe(false);
    settings.fetch.mockResolvedValueOnce({ general: {} });
    await hydrateControlTooltips();
    expect(isControlTooltipsEnabled()).toBe(true);
  });

  it('does not let an old account read overwrite a new choice or identity', async () => {
    let resolve!: (value: object) => void;
    settings.fetch.mockImplementation(() => new Promise(done => { resolve = done; }));
    const pending = hydrateControlTooltips();
    setControlTooltipsEnabled(false);
    resolve({ general: { tooltipsEnabled: true } });
    await pending;
    expect(isControlTooltipsEnabled()).toBe(false);
    const stale = hydrateControlTooltips();
    settings.epoch++;
    resolve({ general: { tooltipsEnabled: true } });
    await stale;
    expect(isControlTooltipsEnabled()).toBe(false);
  });

  it('reads the control’s current label on each hover and retires detached controls immediately', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const element = document.createElement('button');
    element.setAttribute('aria-label', 'Play');
    root.appendChild(element);
    const stop = registerControlTooltips(root);
    enter(element); vi.advanceTimersByTime(1000);
    expect(hint()?.textContent).toBe('Play');
    element.setAttribute('aria-label', 'Pause');
    await Promise.resolve();
    expect(hint()?.textContent).toBe('Pause');
    element.remove();
    await Promise.resolve();
    expect(hint()).toBeNull();
    expect(element.hasAttribute('data-tooltip-role')).toBe(false);
    stop();
  });

  it('ignores the retired T hint-mode shortcut', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
    expect(isControlTooltipsEnabled()).toBe(true);
    expect(settings.save).not.toHaveBeenCalled();
  });
});
