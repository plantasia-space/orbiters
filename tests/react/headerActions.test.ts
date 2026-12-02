// @vitest-environment jsdom
/**
 * The header's INFO / MORE actions read the engine only through the tile's EngineContext slice
 * passed in by the caller: share and telemetry take the ids from `info`, MIDI learn goes through
 * `midi.toggleLearnMode`. No global orbiter lookup.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/core/AppNotifications', () => ({ default: { showToast: vi.fn() } }));

import notifications from '../../src/core/AppNotifications';
import { handleInfoAction, handleMoreAction, shareTrack, type HeaderActionEngine } from '../../src/ui/react/regions/headerActions';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';

function makeEngine() {
  return {
    voiceId: 'v::1',
    view: { toggleFullscreen: vi.fn(), share: vi.fn(), setTooltips: vi.fn(), setPerformanceMode: vi.fn(), openCapture: vi.fn() },
    midi: { toggleLearnMode: vi.fn(async () => {}) },
    tile: { closeStage: vi.fn() },
  } satisfies HeaderActionEngine;
}

describe('headerActions — engine reads come from the EngineContext slice', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.mocked(notifications.showToast).mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('share copies the link for the track id', () => {
    shareTrack('track 1');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/\/track\/track%201$/);
  });

  it('share copies the Orbiter\'s link when it plays on its own', () => {
    shareTrack(null, 'orbiter 1');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/\/orbiter\/orbiter%201$/);
  });

  it('share with no loaded track warns instead of copying', () => {
    shareTrack(null);
    expect(writeText).not.toHaveBeenCalled();
    expect(notifications.showToast).toHaveBeenCalledWith('Unable to find a track to share.', 'warning');
  });

  it('midi toggles learn mode through the engine', () => {
    const engine = makeEngine();
    handleMoreAction('midi', engine);
    expect(engine.midi.toggleLearnMode).toHaveBeenCalledTimes(1);
  });

  it('share, fullscreen and performance mode are the engine view’s actions', () => {
    const engine = makeEngine();
    for (const value of ['share', 'fullscreen', 'performanceMode']) handleMoreAction(value, engine);
    expect(engine.view.share).toHaveBeenCalledTimes(1);
    expect(engine.view.toggleFullscreen).toHaveBeenCalledTimes(1);
    expect(engine.view.setTooltips).not.toHaveBeenCalled();
    expect(engine.view.setPerformanceMode).toHaveBeenCalledTimes(1);
  });

  it('info telemetry carries the engine’s track id, and the world id only for the world view', () => {
    const events: CustomEvent[] = [];
    const listener = (e: Event) => events.push(e as CustomEvent);
    window.addEventListener('orbiters:info-panel-viewed', listener);
    const info = { trackId: () => 't1', worldId: () => 'w1' };

    handleInfoAction('entangled-world', info);
    handleInfoAction('track', info);
    handleInfoAction('monitor', info); // no telemetry type
    window.removeEventListener('orbiters:info-panel-viewed', listener);

    expect(events.map((e) => e.detail)).toEqual([
      { infoType: 'world', trackId: 't1', worldId: 'w1' },
      { infoType: 'track', trackId: 't1', worldId: null },
    ]);
  });

  it('closeOrbiter asks this tile to clear its stage', () => {
    const engine = makeEngine();
    handleMoreAction('closeOrbiter', engine);
    expect(engine.tile.closeStage).toHaveBeenCalledTimes(1);
  });

  it('a stage is cleared only where the stage owner allows it', () => {
    const close = vi.fn();
    const closer = { canClose: (id: string) => id === 'v::1', close };
    voiceRegistry.setStageCloser(closer);
    voiceRegistry.closeStage('v::2');
    expect(close).not.toHaveBeenCalled();
    voiceRegistry.closeStage('v::1');
    expect(close).toHaveBeenCalledWith('v::1');
    voiceRegistry.clearStageCloser({ canClose: () => true, close: vi.fn() }); // not the registered one: kept
    expect(voiceRegistry.canCloseStage('v::1')).toBe(true);
    voiceRegistry.clearStageCloser(closer);
    expect(voiceRegistry.canCloseStage('v::1')).toBe(false);
  });
});
