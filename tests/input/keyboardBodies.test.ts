// @vitest-environment jsdom
/**
 * Q, W, E pick the World, the Moon, the Star, and send the camera there — the same choice the
 * corner button makes — and each key tells the Studio which body it picked. A key SETS a body,
 * so a shift-selection always lands on the same one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyboardController } from '../../src/input/KeyboardController';
import { BODY_SELECT_EVENT, DIMENSION_SELECT_EVENT } from '../../src/input/bodySelect';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
import { getCameraFocus, setCameraFocus } from '../../src/world/cameraFocus';

describe('Q, W, E — the bodies', () => {
  let kb: ReturnType<typeof KeyboardController.initialize>;
  const picked = vi.fn();
  const listen = (event: Event) => picked((event as CustomEvent).detail);

  beforeEach(() => {
    voiceRegistry.clear();
    voiceRegistry.register('A', { id: 'A' });
    voiceRegistry.register('B', { id: 'B' });
    setCameraFocus('A', 'world');
    setCameraFocus('B', 'world');
    kb = KeyboardController.initialize({});
    picked.mockClear();
    document.addEventListener(BODY_SELECT_EVENT, listen);
  });
  afterEach(() => document.removeEventListener(BODY_SELECT_EVENT, listen));

  it('sends the focused voice to the moon with W and home with Q, and says so', () => {
    voiceRegistry.setActive('A');
    kb.selectBody('moon');
    expect(getCameraFocus('A')).toBe('moon');
    expect(getCameraFocus('B')).toBe('world'); // B was never asked
    kb.selectBody('world');
    expect(getCameraFocus('A')).toBe('world');
    expect(picked.mock.calls.map(([d]) => d)).toEqual([
      { body: 'moon', voiceIds: ['A'] },
      { body: 'world', voiceIds: ['A'] },
    ]);
  });

  it('sends the camera to the Star with E, in play as in the Studio', () => {
    voiceRegistry.setActive('A');
    setCameraFocus('A', 'moon');
    kb.selectBody('star');
    expect(getCameraFocus('A')).toBe('star');
    expect(picked).toHaveBeenLastCalledWith({ body: 'star', voiceIds: ['A'] });
  });

  it('lands a whole shift-selection on the same body, however it started', () => {
    setCameraFocus('A', 'moon');
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B');
    kb.selectBody('world');
    expect([getCameraFocus('A'), getCameraFocus('B')]).toEqual(['world', 'world']);
  });

  it('does nothing when there is no voice to aim at, or no such body', () => {
    voiceRegistry.clear();
    expect(() => kb.selectBody('moon')).not.toThrow();
    voiceRegistry.register('A', { id: 'A' });
    voiceRegistry.setActive('A');
    kb.selectBody('sun');
    expect(picked).not.toHaveBeenCalled();
  });
});

describe('1, 2, 3 — a Studio editing the Moon or the Star takes them', () => {
  const setActiveDimension = vi.fn(() => true);
  const worldMode = { getAvailableDimensions: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id })), setActiveDimension };
  let kb: ReturnType<typeof KeyboardController.initialize>;

  beforeEach(() => {
    voiceRegistry.clear();
    voiceRegistry.register('A', { id: 'A', worldMode });
    voiceRegistry.setActive('A');
    kb = KeyboardController.initialize({});
    setActiveDimension.mockClear();
  });

  it("switches the World's dimension when nobody takes the key", () => {
    kb.setActiveDimensionByIndex(1);
    expect(setActiveDimension).toHaveBeenCalledWith('EW::II', expect.anything());
  });

  it("leaves the World's dimension alone when the Studio takes the key", () => {
    const take = (event: Event) => (event as CustomEvent<{ taken: (string | null)[] }>).detail.taken.push(null);
    document.addEventListener(DIMENSION_SELECT_EVENT, take);
    kb.setActiveDimensionByIndex(1);
    document.removeEventListener(DIMENSION_SELECT_EVENT, take);
    expect(setActiveDimension).not.toHaveBeenCalled();
  });

  it("switches the other voices' World when one voice's stage takes the key for its own", () => {
    const worldB = vi.fn(() => true);
    voiceRegistry.register('B', { id: 'B', worldMode: { ...worldMode, setActiveDimension: worldB } });
    const take = (event: Event) => (event as CustomEvent<{ taken: string[] }>).detail.taken.push('A');
    document.addEventListener(DIMENSION_SELECT_EVENT, take);
    kb.setActiveDimensionByIndex(1, ['A', 'B']);
    document.removeEventListener(DIMENSION_SELECT_EVENT, take);
    expect(setActiveDimension).not.toHaveBeenCalled();
    expect(worldB).toHaveBeenCalledWith('EW::II', expect.anything());
  });
});
