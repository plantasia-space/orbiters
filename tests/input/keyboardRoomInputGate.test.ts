// @vitest-environment jsdom
/**
 * A shortcut may only drive a deck this player holds.
 *
 * The pointer never needed saying: a deck you do not hold wears a full-cell cover, so the mouse
 * cannot reach it. The keyboard has no cell to cover — it listens on the document and aims at
 * whatever is focused — so every shortcut walked straight past the room's gates. The audible half
 * was caught downstream (the engine and the parameter manager refuse the write), which is why this
 * read as "the key does nothing but the interface moves anyway": panels switched, the camera
 * crossed to the moon, the play button lit, and none of it was true of the deck.
 *
 * The transport cases below are the ones with a visible half. The rest are equally load-bearing:
 * which panel a deck shows and where its camera points are BOTH mirrored to the whole room, so a
 * non-holder changing their own copy is not a private view — it is this client disagreeing with
 * everyone else about a deck until the next remote change snaps it back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';
import { KeyboardController } from '../../src/input/KeyboardController';
import { roomStore } from '../../src/room/roomStore';
import { PANEL_IDS } from '../../src/core/PanelManager';
import { getCameraFocus, setCameraFocus } from '../../src/world/cameraFocus';
const { loadShortcutCatalogue } = await import('../fixtures/shortcutCatalogue');
loadShortcutCatalogue();

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeVoice(id: string) {
  return {
    id,
    transportControl: { getState: () => 'stopped', toggle: vi.fn(), stop: vi.fn() },
    panelManager: { activatePanel: vi.fn(), getActivePanel: () => null },
    worldMode: {
      getAvailableDimensions: () => [{ id: 'D1' }, { id: 'D2' }, { id: 'D3' }],
      setActiveDimension: vi.fn(() => true),
    },
  };
}

/** Seat this client in a room where `holds` names the decks it was granted (of `all`, in order). */
function joinRoom(all: Loose, holds: Loose) {
  roomStore.setVoiceOrder(all);
  roomStore.update({
    roomId: 'r1',
    phase: 'playing',
    selfClientId: 'me',
    grants: Object.fromEntries(
      all.map((voiceId: string, index: number) => [String(index), holds.includes(voiceId) ? { me: {} } : { them: {} }]),
    ),
  });
}

describe('keyboard shortcuts are gated by the room grant, not only by the pointer cover', () => {
  let kb: Loose;
  let voice: Loose;

  beforeEach(() => {
    voiceRegistry.clear();
    roomStore.reset();
    voice = makeVoice('A');
    voiceRegistry.register('A', voice);
    voiceRegistry.setActive('A');
    kb = KeyboardController.initialize({});
  });

  afterEach(() => {
    roomStore.reset();
    voiceRegistry.clear();
  });

  describe('a deck this client does NOT hold', () => {
    beforeEach(() => joinRoom(['A'], []));

    it('refuses Space — the transport is never touched', () => {
      kb.togglePlayback();
      expect(voice.transportControl.toggle).not.toHaveBeenCalled();
      expect(voice.transportControl.stop).not.toHaveBeenCalled();
    });

    it('refuses Shift+Space', async () => {
      const engine = { play: vi.fn(), pause: vi.fn(), seekToMilliseconds: vi.fn() };
      voiceRegistry.register('A', { ...voice, audioEngine: engine });
      await kb.playFromBeginning();
      expect(engine.play).not.toHaveBeenCalled();
      expect(engine.seekToMilliseconds).not.toHaveBeenCalled();
    });

    it('refuses the panel keys — the panel is room-mirrored, so a local switch is a disagreement', () => {
      kb.activatePanel(PANEL_IDS.PLAYBACK);
      expect(voice.panelManager.activatePanel).not.toHaveBeenCalled();
    });

    it('refuses the dimension keys', () => {
      kb.setActiveDimensionByIndex(1);
      expect(voice.worldMode.setActiveDimension).not.toHaveBeenCalled();
    });

    it('refuses Q, W and E — where a deck\'s camera points is mirrored too', () => {
      const before = getCameraFocus('A');
      kb.selectBody('moon');
      expect(getCameraFocus('A')).toBe(before);
    });

    it('never falls back to the cached single-orbiter dependencies', () => {
      const panelManager = { activatePanel: vi.fn(), getActivePanel: () => null };
      const orbiter = { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
      kb.updateDependencies({ panelManager, orbiter });
      voiceRegistry.clear(); // nothing focused: outside a room this is the legacy fallback's cue
      kb.activatePanel(PANEL_IDS.PLAYBACK);
      kb.togglePlayback();
      expect(panelManager.activatePanel).not.toHaveBeenCalled();
      expect(orbiter.play).not.toHaveBeenCalled();
    });
  });

  /**
   * Registration is two-phase, and some voices register with no manager at all. A single held deck
   * whose own manager has not landed yet must do NOTHING — falling through to the cached dep would
   * drive whichever tile booted last, which is not the deck the room was asked about.
   */
  describe('a held deck whose own manager has not registered yet', () => {
    beforeEach(() => {
      voiceRegistry.clear();
      voiceRegistry.register('A', { id: 'A' }); // no panelManager, no worldMode, no transport
      voiceRegistry.setActive('A');
      joinRoom(['A'], ['A']);
    });

    it('does not drive the cached panel manager instead', () => {
      const panelManager = { activatePanel: vi.fn(), getActivePanel: () => null };
      kb.updateDependencies({ panelManager });
      kb.activatePanel(PANEL_IDS.PLAYBACK);
      expect(panelManager.activatePanel).not.toHaveBeenCalled();
    });

    it('does not drive the cached mode controller instead', () => {
      const worldModeController = {
        getAvailableDimensions: () => [{ id: 'D1' }, { id: 'D2' }],
        setActiveDimension: vi.fn(() => true),
      };
      kb.updateDependencies({ worldModeController });
      kb.setActiveDimensionByIndex(1);
      expect(worldModeController.setActiveDimension).not.toHaveBeenCalled();
    });

    it('does not drive the cached orbiter instead', () => {
      const orbiter = { play: vi.fn(), pause: vi.fn(), stop: vi.fn(), isPlaying: () => false };
      kb.updateDependencies({ orbiter });
      kb.togglePlayback();
      expect(orbiter.play).not.toHaveBeenCalled();
      expect(orbiter.pause).not.toHaveBeenCalled();
      expect(orbiter.stop).not.toHaveBeenCalled();
    });

    it('still uses them outside a room, where they are all the legacy boot has', () => {
      roomStore.reset();
      const panelManager = { activatePanel: vi.fn(), getActivePanel: () => null };
      kb.updateDependencies({ panelManager });
      kb.activatePanel(PANEL_IDS.PLAYBACK);
      expect(panelManager.activatePanel).toHaveBeenCalledWith(PANEL_IDS.PLAYBACK);
    });
  });

  describe('a deck this client holds', () => {
    beforeEach(() => joinRoom(['A'], ['A']));

    it('allows Space', () => {
      kb.togglePlayback();
      expect(voice.transportControl.toggle).toHaveBeenCalledTimes(1);
    });

    it('allows the panel keys', () => {
      kb.activatePanel(PANEL_IDS.PLAYBACK);
      expect(voice.panelManager.activatePanel).toHaveBeenCalledWith(PANEL_IDS.PLAYBACK);
    });

    it('allows the dimension keys', () => {
      kb.setActiveDimensionByIndex(2);
      expect(voice.worldMode.setActiveDimension).toHaveBeenCalledTimes(1);
    });
  });

  it('gangs across a selection but drops the decks this client does not hold', () => {
    const b = makeVoice('B');
    voiceRegistry.register('B', b);
    voiceRegistry.setActive('A');
    voiceRegistry.addToSelection('B'); // shift-select: the shortcut now gangs across both
    expect(voiceRegistry.getFocusTargets()).toEqual(['A', 'B']);
    joinRoom(['A', 'B'], ['B']);

    kb.activatePanel(PANEL_IDS.PLAYBACK);
    expect(voice.panelManager.activatePanel).not.toHaveBeenCalled();
    expect(b.panelManager.activatePanel).toHaveBeenCalledWith(PANEL_IDS.PLAYBACK);
  });

  it('leaves the solo path alone — no room, no gate', () => {
    kb.togglePlayback();
    kb.activatePanel(PANEL_IDS.PLAYBACK);
    expect(voice.transportControl.toggle).toHaveBeenCalledTimes(1);
    expect(voice.panelManager.activatePanel).toHaveBeenCalledWith(PANEL_IDS.PLAYBACK);
  });

  it('swallows a refused key rather than handing it back to the browser', () => {
    joinRoom(['A'], []);
    const event = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
    kb.isFocused = true;
    document.dispatchEvent(event);
    // Space must not reach the browser and scroll the studio out from under a spectator.
    expect(event.defaultPrevented).toBe(true);
    expect(voice.transportControl.toggle).not.toHaveBeenCalled();
  });

  it('leaves learn mode alone — the MIDI port in front of you is not the room\'s business', () => {
    joinRoom(['A'], []);
    const event = new KeyboardEvent('keydown', { code: 'KeyM', bubbles: true, cancelable: true });
    kb.isFocused = true;
    const spy = vi.spyOn(kb, 'toggleMidiLearnMode').mockImplementation(() => {});
    document.dispatchEvent(event);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('cameraFocus stays a per-voice choice', () => {
  afterEach(() => roomStore.reset());

  it('a held deck still crosses to the moon', () => {
    voiceRegistry.clear();
    const voice = makeVoice('A');
    voiceRegistry.register('A', voice);
    voiceRegistry.setActive('A');
    setCameraFocus('A', 'world');
    roomStore.reset();
    roomStore.setVoiceOrder(['A']);
    roomStore.update({ roomId: 'r1', phase: 'playing', selfClientId: 'me', grants: { 0: { me: {} } } });
    const kb = KeyboardController.initialize({});
    kb.selectBody('moon');
    expect(getCameraFocus('A')).toBe('moon');
    voiceRegistry.clear();
  });
});
