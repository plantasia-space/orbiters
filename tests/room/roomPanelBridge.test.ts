/**
 * The per-deck panel bridge: local changes publish (when a room set publishers), remote changes
 * apply to the registered voice UI, and an apply's synchronous echo is guarded so a mirror never
 * bounces back onto the wire.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  registerVoicePanelSurface,
  unregisterVoicePanelSurface,
  notifyLocalPanel,
  notifyLocalInfo,
  applyRemotePanel,
  applyRemoteInfo,
  setRoomPanelPublishers,
  resetPanelBridge,
  voicePanelSnapshot,
  isApplyingRemotePanelMirror,
  forgetVoiceViewState,
  registerVoiceLoopSizeSurface,
  applyRemoteLoopSize,
  voiceLoopSize,
  notifyLocalGainChannel,
  applyRemoteGainChannel,
  voiceGainChannel,
  registerViewMirror,
  notifyLocalView,
  applyRemoteView,
  confirmLocalView,
  voiceViewSnapshot,
} from '../../src/room/roomPanelBridge';

beforeEach(() => resetPanelBridge());

describe('roomPanelBridge', () => {
  it('publishes a local panel change only when a room set the publishers', () => {
    const panel = vi.fn();
    registerVoicePanelSurface('v0', { activate: vi.fn(), panelId: 'jamming' });
    // No publishers yet (outside a room) → nothing published.
    notifyLocalPanel('v0', 'playback');
    // Now a room arms the publishers.
    setRoomPanelPublishers({ panel });
    notifyLocalPanel('v0', 'sensors');
    expect(panel).toHaveBeenCalledExactlyOnceWith('v0', 'sensors');
  });

  it('dedups an unchanged local panel (no repeat publish)', () => {
    const panel = vi.fn();
    setRoomPanelPublishers({ panel });
    registerVoicePanelSurface('v0', { activate: vi.fn(), panelId: 'jamming' });
    notifyLocalPanel('v0', 'playback');
    notifyLocalPanel('v0', 'playback'); // same → skipped
    expect(panel).toHaveBeenCalledTimes(1);
  });

  it('applies a remote panel to the registered voice UI', () => {
    const activate = vi.fn();
    registerVoicePanelSurface('v0', { activate, panelId: 'jamming' });
    applyRemotePanel('v0', 'playback');
    expect(activate).toHaveBeenCalledWith('playback');
  });

  it('does not echo a remote apply back onto the wire (echo-guarded)', () => {
    const panel = vi.fn();
    setRoomPanelPublishers({ panel });
    // The UI's activate re-fires the local notify synchronously — the guard must swallow it.
    const activate = vi.fn(() => notifyLocalPanel('v0', 'playback'));
    registerVoicePanelSurface('v0', { activate, panelId: 'jamming' });
    applyRemotePanel('v0', 'playback');
    expect(activate).toHaveBeenCalledOnce();
    expect(panel).not.toHaveBeenCalled(); // the mirror did not bounce back out
  });

  it('mirrors the info panel open/close (null = closed)', () => {
    const info = vi.fn();
    const setInfoMode = vi.fn();
    setRoomPanelPublishers({ info });
    registerVoicePanelSurface('v0', { setInfoMode, infoMode: 'monitor' });
    notifyLocalInfo('v0', null); // closed locally
    expect(info).toHaveBeenCalledWith('v0', null);
    applyRemoteInfo('v0', 'track'); // opened remotely
    expect(setInfoMode).toHaveBeenCalledWith('track');
  });

  it('stops after unregister', () => {
    const activate = vi.fn();
    registerVoicePanelSurface('v0', { activate, panelId: 'jamming' });
    unregisterVoicePanelSurface('v0');
    applyRemotePanel('v0', 'playback');
    expect(activate).not.toHaveBeenCalled();
  });
});

describe('roomPanelBridge — pending mirrors + the remote-apply latch', () => {
  it('holds a remote mirror for a surface that has not mounted yet and applies it on register', () => {
    applyRemotePanel('v9', 'SENSORS_PANEL');
    applyRemoteInfo('v9', 'about');
    const activate = vi.fn();
    const setInfoMode = vi.fn();
    registerVoicePanelSurface('v9', { activate, setInfoMode, panelId: 'jamming', infoMode: null });
    expect(activate).toHaveBeenCalledExactlyOnceWith('SENSORS_PANEL');
    expect(setInfoMode).toHaveBeenCalledExactlyOnceWith('about');
  });

  it('voicePanelSnapshot reads the mirrored truth (registered AND still-pending voices)', () => {
    registerVoicePanelSurface('v1', { activate: vi.fn(), panelId: 'waveform', infoMode: 'about' });
    expect(voicePanelSnapshot('v1')).toEqual({ panelId: 'waveform', infoMode: 'about', loopSize: null, gainChannel: null });
    applyRemotePanel('v2', 'playback'); // no surface yet — held
    expect(voicePanelSnapshot('v2')).toEqual({ panelId: 'playback', infoMode: null, loopSize: null, gainChannel: null });
  });

  it('raises the mirror latch ONLY while a remote apply drives the UI (never for a local gesture)', () => {
    const seen: unknown[] = [];
    registerVoicePanelSurface('v3', {
      activate: () => seen.push(isApplyingRemotePanelMirror()),
      panelId: 'jamming',
    });
    // A remote mirror: panels that start a device acquisition (sensor permission, pairing
    // dialog, MIDI access) read the latch and show themselves WITHOUT prompting.
    applyRemotePanel('v3', 'SENSORS_PANEL');
    expect(seen).toEqual([true]);
    expect(isApplyingRemotePanelMirror()).toBe(false); // dropped as soon as the apply returns
    // A held mirror applied at register time is a remote apply too.
    applyRemotePanel('v4', 'SENSORS_PANEL');
    const seenLate: unknown[] = [];
    registerVoicePanelSurface('v4', { activate: () => seenLate.push(isApplyingRemotePanelMirror()) });
    expect(seenLate).toEqual([true]);
  });

  it('keeps the latch down when the surface throws (never leaks a permanent "remote" state)', () => {
    registerVoicePanelSurface('v5', {
      activate: () => { throw new Error('surface exploded'); },
      panelId: 'jamming',
    });
    expect(() => applyRemotePanel('v5', 'playback')).toThrow('surface exploded');
    expect(isApplyingRemotePanelMirror()).toBe(false);
  });
});

describe('roomPanelBridge — a room teardown drops VALUES, never the UI registration', () => {
  it('a still-mounted panel keeps receiving mirrors after the room forgets the voice', () => {
    // The room client calls this as it detaches every voice on dispose() — a normal room leave, a
    // failed handshake, a dropped connection. The tiles stay MOUNTED through all of those, and a
    // surface is registered by an effect keyed on the voice id, so tearing the registration down here
    // would never be undone: join a second room in the same page session and the panel would be
    // silently deaf to every remote mirror.
    const seen: unknown[] = [];
    registerVoiceLoopSizeSurface('v9', (beats) => seen.push(beats));
    applyRemoteLoopSize('v9', 4);
    expect(seen).toEqual([4]);

    forgetVoiceViewState('v9');
    expect(voiceLoopSize('v9')).toBe(null); // the remembered value is gone…

    applyRemoteLoopSize('v9', 2); // …but the panel is still listening
    expect(seen).toEqual([4, 2]);
  });
});

describe('roomPanelBridge — the gain-rail IN/OUT switch is one shared view', () => {
  beforeEach(() => resetPanelBridge());

  it('outside a room the rail owns its own switch (flip allowed, nothing remembered)', () => {
    expect(notifyLocalGainChannel('v0', 'input')).toBe(true);
    expect(voiceGainChannel('v0')).toBe(null); // no peer to converge with → no memory to leak
  });

  it('a publisher refusal refuses the press and leaves the shared view unpoisoned', () => {
    const gainChannel = vi.fn(() => false); // the room says: not this client's deck
    setRoomPanelPublishers({ gainChannel });
    expect(notifyLocalGainChannel('v0', 'input')).toBe(false);
    expect(voiceGainChannel('v0')).toBe(null);
    // The holder's real mirror of that same stage still lands — nothing deduped it away.
    applyRemoteGainChannel('v0', 'input');
    expect(voiceGainChannel('v0')).toBe('input');
  });

  it('a taken flip records and dedups like every other mirror', () => {
    const gainChannel = vi.fn(() => true);
    setRoomPanelPublishers({ gainChannel });
    expect(notifyLocalGainChannel('v0', 'input')).toBe(true);
    expect(notifyLocalGainChannel('v0', 'input')).toBe(true); // same stage → no repeat publish
    expect(gainChannel).toHaveBeenCalledExactlyOnceWith('v0', 'input');
    expect(voiceGainChannel('v0')).toBe('input');
  });
});

describe('roomPanelBridge — the keyed view mirror', () => {
  const room = (answer: 'sent' | 'later' | 'refused' = 'sent') => {
    const view = vi.fn<(voiceId: string, key: string, value: string) => typeof answer>(() => answer);
    setRoomPanelPublishers({ view });
    return view;
  };
  const store = (kind: string, accept: (value: string) => boolean = () => true) => {
    const apply = vi.fn((voiceId: string, key: string, value: string) => {
      if (!accept(value)) return false;
      notifyLocalView(voiceId, key, value); // what a real store's own notification does
      return true;
    });
    const off = registerViewMirror(kind, apply);
    return { apply, off };
  };

  it('publishes a local change once, and lets the store show it outside a room', () => {
    expect(notifyLocalView('v1', 'playback-tab', 'steps:s1')).toBe(true);
    const view = room();
    notifyLocalView('v1', 'playback-tab', 'steps:s1');
    notifyLocalView('v1', 'playback-tab', 'steps:s1');
    expect(view).toHaveBeenCalledTimes(1);
    expect(view).toHaveBeenCalledWith('v1', 'playback-tab', 'steps:s1');
  });

  it('refuses a switch on a deck the room will not let this client switch', () => {
    room('refused');
    expect(notifyLocalView('v1', 'playback-tab', 'steps:s1')).toBe(false);
    expect(voiceViewSnapshot('v1')).toBeNull();
  });

  it('applies a peer\'s value to the store that owns the kind, without echoing it back', () => {
    const view = room();
    const { apply, off } = store('steps-view');
    applyRemoteView('v1', 'steps-view:main:s1', 'patterns');
    expect(apply).toHaveBeenCalledWith('v1', 'steps-view:main:s1', 'patterns');
    expect(view).not.toHaveBeenCalled();
    off();
  });

  it('hands a store the values the room sent before it registered, and drops what it refuses', () => {
    room();
    applyRemoteView('v1', 'playback-tab', 'drums:s2');
    applyRemoteView('v1', 'steps-view:main:s1', 'grid');
    const tabs = store('playback-tab');
    const steps = store('steps-view', (value) => value === 'notes' || value === 'patterns');
    expect(tabs.apply).toHaveBeenCalledWith('v1', 'playback-tab', 'drums:s2');
    expect(voiceViewSnapshot('v1')).toEqual({ 'playback-tab': 'drums:s2' });
    tabs.off();
    steps.off();
  });

  it('two hands at once settle on the value the relay took last, on both clients', () => {
    // A peer's Notes was relayed BEFORE our Patterns: held while ours is out, dropped by our echo.
    room();
    const { apply, off } = store('steps-view');
    notifyLocalView('v1', 'steps-view:main:s1', 'patterns');
    applyRemoteView('v1', 'steps-view:main:s1', 'notes');
    expect(apply).not.toHaveBeenCalled();
    confirmLocalView('v1', 'steps-view:main:s1', 'patterns');
    expect(apply).not.toHaveBeenCalled();
    // Relayed AFTER ours: the later value wins here too.
    applyRemoteView('v1', 'steps-view:main:s1', 'notes');
    expect(apply).toHaveBeenCalledWith('v1', 'steps-view:main:s1', 'notes');
    off();
  });

  it('counts every send: an early echo does not open the key while a later send is out', () => {
    room();
    const { apply, off } = store('steps-view');
    notifyLocalView('v1', 'steps-view:main:s1', 'patterns');
    notifyLocalView('v1', 'steps-view:main:s1', 'notes');
    notifyLocalView('v1', 'steps-view:main:s1', 'patterns');
    confirmLocalView('v1', 'steps-view:main:s1', 'patterns');
    applyRemoteView('v1', 'steps-view:main:s1', 'notes');
    expect(apply).not.toHaveBeenCalled();
    off();
  });

  it('a held peer value lands when our echo never comes', () => {
    vi.useFakeTimers();
    try {
      room();
      const { apply, off } = store('steps-view');
      notifyLocalView('v1', 'steps-view:main:s1', 'patterns');
      applyRemoteView('v1', 'steps-view:main:s1', 'notes');
      vi.advanceTimersByTime(5000);
      expect(apply).toHaveBeenCalledWith('v1', 'steps-view:main:s1', 'notes');
      off();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an echo that comes after the wait ran out still wins: the relay put it last', () => {
    vi.useFakeTimers();
    try {
      room();
      const { apply, off } = store('steps-view');
      notifyLocalView('v1', 'steps-view:main:s1', 'patterns');
      applyRemoteView('v1', 'steps-view:main:s1', 'notes');
      vi.advanceTimersByTime(5000);
      expect(apply).toHaveBeenLastCalledWith('v1', 'steps-view:main:s1', 'notes');
      confirmLocalView('v1', 'steps-view:main:s1', 'patterns');
      expect(apply).toHaveBeenLastCalledWith('v1', 'steps-view:main:s1', 'patterns');
      off();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a value that rides the next snapshot waits for no echo', () => {
    room('later');
    const { apply, off } = store('steps-view');
    notifyLocalView('v1', 'steps-view:main:s1', 'patterns');
    applyRemoteView('v1', 'steps-view:main:s1', 'notes');
    expect(apply).toHaveBeenCalledTimes(1);
    off();
  });

  it('snapshots what the deck shows, and forgets it with the voice', () => {
    room();
    notifyLocalView('v1', 'playback-tab', 'steps:s1');
    applyRemoteView('v1', 'steps-view:main:s1', 'patterns');
    expect(voiceViewSnapshot('v1')).toEqual({ 'playback-tab': 'steps:s1', 'steps-view:main:s1': 'patterns' });
    forgetVoiceViewState('v1');
    expect(voiceViewSnapshot('v1')).toBeNull();
  });

  it('ignores junk off the wire', () => {
    const { apply, off } = store('playback-tab');
    applyRemoteView('v1', 'playback-tab', 3 as unknown as string);
    applyRemoteView('v1', null as unknown as string, 'x');
    expect(apply).not.toHaveBeenCalled();
    off();
  });
});
