// @vitest-environment jsdom
/**
 * Light out is mounted only in the desktop app, for somebody who switched it on and may use it.
 * Anywhere else nothing is asked and nothing is loaded.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fetchUserSettings = vi.fn<() => Promise<object | null>>();
const isFeatureReleased = vi.fn<(key: string) => boolean>();
const stop = vi.fn();
const startLightOut = vi.fn(async (_bridge: unknown, _stored?: unknown) => stop);
let identityChanged: () => void = () => {};

vi.mock('../../src/api/settingsApi', () => ({ fetchUserSettings: () => fetchUserSettings() }));
vi.mock('../../src/api/clientConfig', () => ({ isFeatureReleased: (key: string) => isFeatureReleased(key) }));
vi.mock('../../src/light/lightOut', () => ({ startLightOut: (bridge: unknown, stored?: unknown) => startLightOut(bridge, stored) }));
vi.mock('../../src/config/configurationMirror', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/config/configurationMirror')>()),
  onConfigurationIdentityChange: (listener: () => void) => {
    identityChanged = listener;
    return () => {};
  },
}));

import { __resetLightOutGateForTests, mayUseLightOut, mountLightOut } from '../../src/light/lightOutGate';

const ON = { features: { lightOut: true }, account: { betaProgram: true } };
const bridge = { setState: vi.fn(async () => 'ready'), status: vi.fn(async () => 'idle'), release: vi.fn(async () => {}) };
const host = window as unknown as { electron?: unknown };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  __resetLightOutGateForTests();
  vi.clearAllMocks();
  fetchUserSettings.mockResolvedValue(ON);
  isFeatureReleased.mockReturnValue(false);
  host.electron = { light: bridge };
});

afterEach(() => {
  delete host.electron;
});

describe('who may use light out', () => {
  it('needs the switch on, and the Beta program while the feature is in beta', () => {
    expect(mayUseLightOut(ON, false)).toBe(true);
    expect(mayUseLightOut({ features: { lightOut: true }, account: { betaProgram: false } }, false)).toBe(false);
    expect(mayUseLightOut({ features: { lightOut: false }, account: { betaProgram: true } }, false)).toBe(false);
    expect(mayUseLightOut({ account: { betaProgram: true } }, true)).toBe(false);
    expect(mayUseLightOut(null, true)).toBe(false);
  });

  it('needs only the switch once the feature is released', () => {
    expect(mayUseLightOut({ features: { lightOut: true } }, true)).toBe(true);
  });
});

describe('mounting', () => {
  it('asks nothing and loads nothing outside the desktop app', async () => {
    delete host.electron;
    await mountLightOut();
    expect(fetchUserSettings).not.toHaveBeenCalled();
    expect(startLightOut).not.toHaveBeenCalled();
  });

  it('is not mounted with the switch off', async () => {
    fetchUserSettings.mockResolvedValue({ features: { lightOut: false }, account: { betaProgram: true } });
    await mountLightOut();
    await settle();
    expect(startLightOut).not.toHaveBeenCalled();
    expect(bridge.setState).not.toHaveBeenCalled();
  });

  it('is not mounted for somebody outside the Beta program while in beta', async () => {
    fetchUserSettings.mockResolvedValue({ features: { lightOut: true }, account: { betaProgram: false } });
    await mountLightOut();
    await settle();
    expect(startLightOut).not.toHaveBeenCalled();
  });

  it('is not mounted for a guest', async () => {
    fetchUserSettings.mockResolvedValue(null);
    await mountLightOut();
    await settle();
    expect(startLightOut).not.toHaveBeenCalled();
  });

  it('mounts once, however many voices boot', async () => {
    await Promise.all([mountLightOut(), mountLightOut()]);
    await mountLightOut();
    await settle();
    expect(startLightOut).toHaveBeenCalledTimes(1);
    expect(startLightOut).toHaveBeenCalledWith(bridge, undefined);
  });

  it('lets go of the light when the switch goes off', async () => {
    await mountLightOut();
    await settle();
    fetchUserSettings.mockResolvedValue({ features: { lightOut: false }, account: { betaProgram: true } });
    await mountLightOut();
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('starts over for somebody else, with their settings, saving nothing of the person who left', async () => {
    fetchUserSettings.mockResolvedValue({ ...ON, light: { mix: 0.1 } });
    await mountLightOut();
    await settle();
    expect(startLightOut).toHaveBeenLastCalledWith(bridge, { mix: 0.1 });

    fetchUserSettings.mockResolvedValue({ ...ON, light: { mix: 0.9 } });
    identityChanged();
    await settle();
    await settle();
    expect(stop).toHaveBeenCalledWith({ save: false });
    expect(startLightOut).toHaveBeenCalledTimes(2);
    expect(startLightOut).toHaveBeenLastCalledWith(bridge, { mix: 0.9 });
  });
});
