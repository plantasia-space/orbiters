// @vitest-environment jsdom
/**
 * useParameter against the REAL ParameterManager, through the INJECTED EngineContext.
 *
 * Phase 0 (strategy §3): the hook no longer imports Main.ts or reads
 * window.MIDIControllerInstance — it reads `params`+`midi` from `EngineContext`.
 * The test therefore builds the boundary the same way the app does: a fresh
 * ParameterManager + a fake MIDI controller wrapped in `createEngineContext`, and
 * provides it via `<EngineProvider>`. This both exercises genuine PM logic and
 * proves the boundary is real + testable (the point of the refactor).
 *
 * Focus: the per-dimension write invariant + the gesture freeze the Codex review
 * flagged (commit-after-dimension-switch must land in the CAPTURED dimension), plus
 * the STABLE LOGICAL MIDI id contract (§6 — id derives from componentId, no remount
 * churn).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext, type RawMidiController } from '../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../src/ui/react/engine/EngineContext';
import { useParameter } from '../../src/ui/react/parameters/useParameter';
import { roomLeases } from '../../src/room/roomLeases';
import { roomStore } from '../../src/room/roomStore';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const DIMS = ['EW::I', 'EW::II', 'EW::III'];

let pm: Loose; // fresh ParameterManager per test
let engine: Loose; // the injected EngineContext value
let midiCalls: Loose; // captured MIDI register/unregister for the MIDI suite

let api: Loose; // latest hook return, refreshed every render
function Probe({ rootParam, midi, dimensionId }: Loose) {
  api = useParameter(rootParam, { priority: 2, midi, dimensionId });
  // Render the control's DOM root (with midiProps) so getElementById finds it.
  return createElement('div', api.midiProps ?? null);
}

let root: Loose;
function mount(rootParam: Loose, midi?: Loose, dimensionId?: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(EngineProvider, { value: engine } as never, createElement(Probe, { rootParam, midi, dimensionId })),
    ),
  );
}

afterEach(() => {
  if (root) act(() => root.unmount());
  root = undefined;
});

function freshAxis(name: string) {
  pm.addMultidimensionalParameter(name, DIMS, 0, -180, 180, {
    isBidirectional: true,
    step: 0.01,
    scope: 'DIMENSION',
  });
  pm.setActiveDimension(DIMS[0]);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  api = undefined;
  pm = new ParameterManager();
  midiCalls = { reg: [], unreg: [] };
  roomLeases.reset();
  roomStore.reset();
  engine = createEngineContext({
    parameterManager: pm,
    midiController: {
      registerMidiLearnTarget: (b) => midiCalls.reg.push(b),
      unregisterMidiLearnTarget: (id) => midiCalls.unreg.push(id),
    },
  });
});

describe('useParameter — pinned to one dimension', () => {
  it('shows and writes its own dimension, whatever the active one is', () => {
    freshAxis('x');
    pm.addMultidimensionalParameter('x', ['moon:I'], 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    pm.setDimensionValue('x', 'moon:I', 30, null, 0, { updateIntent: 'commit' });
    mount('x', undefined, 'moon:I');
    expect(api.value).toBeCloseTo(30, 5);
    // Past the instant the seed was written in (a priority-0 write holds it for that instant).
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    act(() => api.onCommit(-60));
    expect(pm.getDimensionValue('x', 'moon:I')).toBeCloseTo(-60, 5);
    expect(pm.getDimensionValue('x', 'EW::I')).toBe(0);
    // Another source moving it shows; the active dimension moving does not.
    act(() => pm.setDimensionValue('x', 'moon:I', 90, 'midi', 1));
    expect(api.value).toBeCloseTo(90, 5);
    act(() => pm.setDimensionValue('x', 'EW::I', 10, 'midi', 1));
    expect(api.value).toBeCloseTo(90, 5);
    now.mockRestore();
  });
});

describe('useParameter — intents & per-dimension writes', () => {
  it('seeds the display from the active dimension on subscribe', () => {
    freshAxis('x');
    pm.setDimensionValue('x', 'EW::I', 12, null, 0, { updateIntent: 'commit' });
    mount('x');
    expect(api.value).toBeCloseTo(12, 5);
  });

  it('writes live during a gesture and a final commit on release', () => {
    freshAxis('y');
    mount('y');
    act(() => api.onLive(30));
    expect(pm.getDimensionValue('y', 'EW::I')).toBeCloseTo(30, 5);
    act(() => api.onCommit(45));
    expect(pm.getDimensionValue('y', 'EW::I')).toBeCloseTo(45, 5);
  });

  it('commit lands in the CAPTURED dimension after a mid-gesture dimension switch (Codex footgun)', () => {
    freshAxis('z');
    mount('z');
    // gesture starts on EW::I
    act(() => api.gestureProps.onPointerDownCapture());
    act(() => api.onLive(60));
    expect(pm.getDimensionValue('z', 'EW::I')).toBeCloseTo(60, 5);
    // user switches the active dimension mid-drag
    act(() => pm.setActiveDimension('EW::II'));
    // display stays frozen on the gesture value (does NOT jump to EW::II's value)
    expect(api.value).toBeCloseTo(60, 5);
    // release commits to the captured dimension (EW::I), not the now-active EW::II
    act(() => api.onCommit(75));
    expect(pm.getDimensionValue('z', 'EW::I')).toBeCloseTo(75, 5);
    expect(pm.getDimensionValue('z', 'EW::II')).toBeCloseTo(0, 5);
    // and the display resyncs to the now-active dimension (EW::II = 0), not the
    // captured dimension's just-committed 75 (Codex blocker #1).
    expect(api.value).toBeCloseTo(0, 5);
  });

  it('freezes the display against external writes while a gesture is active', () => {
    freshAxis('fx');
    mount('fx');
    act(() => api.gestureProps.onPointerDownCapture());
    act(() => api.onLive(20));
    // external (MIDI/LFO-style) write to the active dimension during the gesture
    act(() => pm.setDimensionValue('fx', 'EW::I', -100, 'ext', 1, { updateIntent: 'commit' }));
    expect(api.value).toBeCloseTo(20, 5); // frozen, not -100
  });

  it('commit fires even when the value is unchanged (notifyIfUnchanged parity)', () => {
    freshAxis('uc');
    mount('uc');
    act(() => api.onCommit(0)); // equals the equilibrium default
    const seen: Loose[] = [];
    const logger = { onParameterChanged: (_n: Loose, _v: Loose, _d: Loose, m: Loose) => seen.push(m?.reason) };
    pm.subscribe(logger, 'uc', 50, null);
    seen.length = 0;
    act(() => api.onCommit(0)); // still unchanged
    expect(seen).toContain('unchanged-commit');
    pm.unsubscribe(logger, 'uc');
  });
});

describe('useParameter — lock mirrors the active dimension', () => {
  it('reflects a per-dimension lock only when that dimension is active', () => {
    freshAxis('lk');
    mount('lk');
    expect(api.locked).toBe(false);
    act(() => pm.lockParameterDimension('lk', 'EW::II'));
    expect(api.locked).toBe(false); // EW::I active, EW::II locked
    act(() => pm.setActiveDimension('EW::II'));
    expect(api.locked).toBe(true);
    act(() => pm.setActiveDimension('EW::I'));
    expect(api.locked).toBe(false);
  });

  it('reflects an all-parameter lock regardless of dimension', () => {
    freshAxis('la');
    mount('la');
    act(() => pm.lockParameter('la'));
    expect(api.locked).toBe(true);
    act(() => pm.unlockParameter('la'));
    expect(api.locked).toBe(false);
  });

  it('discovers a lock that existed on an inactive dimension BEFORE mount (Codex #3)', () => {
    freshAxis('pl');
    pm.lockParameterDimension('pl', 'EW::II'); // lock a non-active dimension before mounting
    mount('pl'); // active = EW::I
    expect(api.locked).toBe(false);
    act(() => pm.setActiveDimension('EW::II'));
    expect(api.locked).toBe(true); // querying PM directly surfaces the pre-existing lock
  });
});

describe('useParameter — gesture listener hygiene (Codex #2)', () => {
  it('removes every gesture listener when a gesture ends (no leak / no stale enders)', () => {
    freshAxis('gl');
    mount('gl');
    const gestureEvents = new Set(['pointerup', 'pointercancel', 'blur']);
    const added: Loose[] = [];
    const removed: Loose[] = [];
    const origAdd = window.addEventListener;
    const origRemove = window.removeEventListener;
    window.addEventListener = (type: string, fn: Loose, ...rest: Loose[]) => { if (gestureEvents.has(type)) added.push(type); return origAdd.call(window, type, fn, ...rest); };
    window.removeEventListener = (type: string, fn: Loose, ...rest: Loose[]) => { if (gestureEvents.has(type)) removed.push(type); return origRemove.call(window, type, fn, ...rest); };
    try {
      act(() => api.gestureProps.onPointerDownCapture()); // adds 3
      act(() => api.onLive(10));
      act(() => api.onCommit(10)); // finishGesture removes all 3
      expect(added.sort()).toEqual(['blur', 'pointercancel', 'pointerup']);
      expect(removed.sort()).toEqual(['blur', 'pointercancel', 'pointerup']);
    } finally {
      window.addEventListener = origAdd;
      window.removeEventListener = origRemove;
    }
  });
});

describe('useParameter — scoped MIDI registration through the injected boundary', () => {
  it('exposes no midiProps and registers nothing when midi is absent', () => {
    freshAxis('m0');
    mount('m0');
    expect(api.midiProps).toBeUndefined();
    expect(midiCalls.reg).toHaveLength(0);
  });

  it('registers a typed scoped-binding record over the mount lifecycle, keyed by a STABLE logical id', () => {
    freshAxis('mx');
    // simulate what the wrapper supplies: componentType + range, plus componentId
    mount('mx', { componentId: 'mx.knob', componentType: 'knob', min: -180, max: 180 });

    // Stable logical id (§6): derived from componentId, no remount-churning suffix.
    const id = api.midiProps.id;
    expect(id).toBe('pm-mx.knob');
    expect(api.midiProps).toEqual({ id, 'data-automatable': 'true' });

    // the scoped metadata travels as a typed record, not DOM attributes
    expect(midiCalls.reg).toHaveLength(1);
    expect(midiCalls.reg[0]).toMatchObject({
      id,
      componentId: 'mx.knob',
      componentType: 'knob',
      axis: 'mx',
      min: -180,
      max: 180,
    });
    expect(midiCalls.reg[0].element).toBe(document.getElementById(id));

    act(() => root.unmount());
    root = undefined;
    expect(midiCalls.unreg).toEqual([id]); // deterministic cleanup (the WAC path's missing piece)
  });

  it('a control gets the same id across remounts (overlays keyed by id survive remount, §6)', () => {
    freshAxis('rm');
    mount('rm', { componentId: 'rm.knob' });
    const first = api.midiProps.id;
    act(() => root.unmount());
    mount('rm', { componentId: 'rm.knob' });
    const second = api.midiProps.id;
    expect(second).toBe(first);
    expect(first).toBe('pm-rm.knob');
  });

  // In the multi-orbiter realm every tile renders the same controls (same componentId →
  // same `pm-<componentId>`); without a per-voice prefix `document.getElementById` resolves only the
  // FIRST tile and the learn overlays + target registration collide. The engine context's voiceId
  // scopes the DOM id. Single-orbiter (voiceId null, the suite default above) stays bare → byte-identical.
  it('prefixes the MIDI target id with the engine voiceId, leaving componentId (mapping key) intact', () => {
    freshAxis('vx'); // same shared ParameterManager as the suite
    const midiV2 = { reg: [] as Loose[], unreg: [] as string[] };
    const engineV2 = createEngineContext({
      parameterManager: pm,
      voiceId: 'v2',
      midiController: {
        registerMidiLearnTarget: (b) => midiV2.reg.push(b),
        unregisterMidiLearnTarget: (id) => midiV2.unreg.push(id),
      },
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const localRoot = createRoot(container);
    act(() =>
      localRoot.render(
        createElement(EngineProvider, { value: engineV2 } as never,
          createElement(Probe, { rootParam: 'vx', midi: { componentId: 'vx.knob' } })),
      ),
    );

    expect(api.midiProps.id).toBe('v2-pm-vx.knob'); // voice-scoped DOM id
    expect(midiV2.reg).toHaveLength(1);
    expect(midiV2.reg[0].id).toBe('v2-pm-vx.knob'); // registered under the scoped id
    expect(midiV2.reg[0].element).toBe(document.getElementById('v2-pm-vx.knob')); // resolves to THIS tile
    expect(midiV2.reg[0].componentId).toBe('vx.knob'); // logical key unchanged → persisted mappings carry over
    expect(midiV2.reg[0].voiceId).toBe('v2'); // binding carries its voice → inbound MIDI routes to v2's PM

    act(() => localRoot.unmount());
    expect(midiV2.unreg).toEqual(['v2-pm-vx.knob']);
  });
});

describe('useParameter — a control someone else has a hand on', () => {
  const ME = 'client-me';
  const PEER = 'client-peer';
  const VOICE = 'voice-a'; // the runtime voice this tile renders
  const WIRE = '0';        // the deck index the wire addresses name

  /** Mount the probe inside a voice, the way a collection tile does. */
  function mountInVoice(rootParam: Loose) {
    engine = createEngineContext({ parameterManager: pm, voiceId: VOICE, midiController: {} as RawMidiController });
    roomStore.setVoiceOrder([VOICE]);
    roomStore.update({ roomId: 'r1', selfClientId: ME });
    // The room client hands the seam this lookup on construction; there is no client here.
    roomLeases.bindVoiceLookup((voiceId) => roomStore.wireIdForVoice(voiceId));
    mount(rootParam);
  }

  /** Fold one relayed write, as the room client does on arrival — keyed by the DECK. */
  const fold = (clientId: Loose, intent: Loose, rt: Loose, paramName = 'hd', dimensionId = 'EW::I') =>
    act(() => { roomLeases.fold({ wireVoiceId: WIRE, paramName, dimensionId, clientId, intent, rt }); });

  it('locks while a peer holds it and unlocks on their commit', () => {
    freshAxis('hd');
    mountInVoice('hd');
    expect(api.locked).toBe(false);
    fold(PEER, 'live', 1000);
    expect(api.locked).toBe(true);
    fold(PEER, 'commit', 1100);
    expect(api.locked).toBe(false);
  });

  it('stays unlocked while WE are the one holding it', () => {
    freshAxis('hd');
    mountInVoice('hd');
    fold(ME, 'live', 1000);
    expect(api.locked).toBe(false);
  });

  it('names the peer whose hand is on it, and stops naming them when they let go', () => {
    // The lock says the control is not yours to move; the holder says whose it is. Both are needed:
    // a face with no dimming would make a taken control look live.
    freshAxis('hd');
    mountInVoice('hd');
    expect(api.holder).toBe(null);
    fold(PEER, 'live', 1000);
    expect(api.holder).toBe(PEER);
    expect(api.locked).toBe(true);
    fold(PEER, 'commit', 1100);
    expect(api.holder).toBe(null);
  });

  it('never names US, even while we hold it', () => {
    // Our own face on the knob under our own finger answers a question nobody asked.
    freshAxis('hd');
    mountInVoice('hd');
    fold(ME, 'live', 1000);
    expect(api.holder).toBe(null);
    expect(api.locked).toBe(false);
  });

  it('names nobody for a lock that has nobody behind it', () => {
    // A dimension lock and a room still catching up are just as locked as a peer's hold, and there
    // is no one to draw. A control that read a face out of `locked` would badge an empty circle.
    freshAxis('hd');
    mountInVoice('hd');
    act(() => pm.lockParameterDimension('hd', 'EW::I'));
    expect(api.locked).toBe(true);
    expect(api.holder).toBe(null);

    act(() => pm.unlockParameterDimension('hd', 'EW::I'));
    act(() => { roomLeases.reset({ warm: true }); roomLeases.noteRelayClock(1000); });
    expect(api.locked).toBe(true);
    expect(api.holder).toBe(null);
  });

  it('names the peer who took over, not the one who had it', () => {
    // A handover changes only WHO — the control was locked before and stays locked, so nothing else
    // about it moves. If the holder rode on the lock, the badge would keep the previous face.
    freshAxis('hd');
    mountInVoice('hd');
    fold(PEER, 'live', 1000);
    expect(api.holder).toBe(PEER);
    fold(PEER, 'commit', 1100);
    fold('client-third', 'live', 1150);
    expect(api.locked).toBe(true);
    expect(api.holder).toBe('client-third');
  });

  it('locks only the dimension the hand is in', () => {
    freshAxis('hd');
    mountInVoice('hd');
    fold(PEER, 'live', 1000, 'hd', 'EW::II');
    expect(api.locked).toBe(false); // EW::I is active
    act(() => pm.setActiveDimension('EW::II'));
    expect(api.locked).toBe(true);
  });

  it('unlocks when the hold runs out, with no message to announce it', () => {
    // Nothing writes this parameter again and the peer never commits — the padlock has to clear on
    // time alone. One look-again tick is what re-renders it; it decides nothing, the fold does.
    vi.useFakeTimers();
    try {
      freshAxis('hd');
      mountInVoice('hd');
      fold(PEER, 'live', 1000);
      expect(api.locked).toBe(true);
      act(() => { vi.advanceTimersByTime(599); });
      expect(api.locked).toBe(true);
      act(() => { vi.advanceTimersByTime(2); });
      expect(api.locked).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('unlocks as soon as a stamped message shows the hold ran out', () => {
    // The look-again tick is not the only way the answer changes: Loose message carries the relay's
    // clock forward, and a tick throttled by a background tab must not be what a padlock waits on.
    freshAxis('hd');
    mountInVoice('hd');
    fold(PEER, 'live', 1000);
    expect(api.locked).toBe(true);
    act(() => { roomLeases.noteRelayClock(1700); });
    expect(api.locked).toBe(false);
  });

  it('shows locked while still catching up after arriving mid-session', () => {
    // A knob that looks live and refuses every write reads as broken. If the room will not take a
    // write, the control says so — whoever the reason belongs to.
    freshAxis('hd');
    mountInVoice('hd');
    act(() => { roomLeases.reset({ warm: true }); roomLeases.noteRelayClock(1000); });
    expect(api.locked).toBe(true);
    act(() => { roomLeases.noteRelayClock(1700); });
    expect(api.locked).toBe(false);
  });

  it('ends a drag the room takes away, so the holder’s motion is seen again', () => {
    // `locked` makes the control inert but cannot call off a drag already running on window
    // listeners — and while a gesture owns the control the display is frozen against external
    // writes. The loser of a simultaneous grab would otherwise keep watching their own rejected
    // values under their finger while the holder's real ones arrived unseen.
    freshAxis('hd');
    mountInVoice('hd');
    act(() => api.gestureProps.onPointerDownCapture());
    act(() => api.onLive(30));
    expect(api.value).toBeCloseTo(30, 5);

    // A peer takes the control, and their value lands in ParameterManager as a remote write.
    act(() => { pm.setDimensionValue('hd', 'EW::I', 120, { id: 'peer' }, 0, { updateIntent: 'live' }); });
    expect(api.value).toBeCloseTo(30, 5); // still frozen — the gesture owns the display
    fold(PEER, 'live', 1000);
    expect(api.locked).toBe(true);
    expect(api.value).toBeCloseTo(120, 5); // the drag is over; what actually landed is showing
  });

  it('unlocks the moment the room ends — a solo realm is nobody else’s', () => {
    // Leaving takes the stream with it, so a hold left open has nothing that could ever expire it.
    freshAxis('hd');
    mountInVoice('hd');
    fold(PEER, 'live', 1000);
    expect(api.locked).toBe(true);
    act(() => roomLeases.reset());
    expect(api.locked).toBe(false);
  });
});

describe('a commit the write gate refuses', () => {
  it('shows the value that is really there, not the one it tried to write', () => {
    // A click on a switch opens no gesture, so nothing else would bring the display back: a refused
    // write sends no notification. In a room that is a toggle lit over a press that never happened.
    pm.addMultidimensionalParameter('x-toggle', DIMS, 0, 0, 1, { isBidirectional: true, step: 1 });
    pm.setActiveDimension(DIMS[0]);
    pm.setWriteGate(() => false);
    mount('x-toggle');

    act(() => api.onCommit(1));

    expect(pm.getDimensionValue('x-toggle', DIMS[0])).toBe(0);
    expect(api.value).toBe(0);
  });
});
