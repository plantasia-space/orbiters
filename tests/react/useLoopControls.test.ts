// @vitest-environment jsdom
/**
 * useLoopControls: the orbiter loop logic (snap grid, in/out at playhead, loop-size in
 * beats, grid origin, engage) reproduced from PeaksView for the kit panel. Drives a fake
 * waveformData surface and asserts the beat math + the engine writes (setLoopSec / setGridMarkerSec).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useLoopControls } from '../../src/ui/react/regions/useLoopControls';
import {
  applyRemoteLoopSize,
  resetPanelBridge,
  setRoomPanelPublishers,
  voiceLoopSize,
} from '../../src/room/roomPanelBridge';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeData(overrides: Loose = {}) {
  const calls: Record<string, Loose[]> = { setLoopSec: [], setLoopActive: [], setGridMarkerSec: [] };
  const state: { range: Loose; active: boolean } = { range: null, active: false };
  const listeners = new Set<Loose>();
  let pos = 0;
  const data = {
    getWaveformUrl: () => null,
    getDurationSec: () => 32,
    getPositionSec: () => pos,
    seek: () => {},
    getLoopRangeSec: () => state.range,
    setLoopSec: (r: Loose) => { calls.setLoopSec.push(r); state.range = r; },
    isLoopActive: () => state.active,
    setLoopActive: (a: Loose) => { calls.setLoopActive.push(a); state.active = a; },
    hasLoopRange: () => false,
    getTrackBpm: () => 120, // beatSec = 0.5
    getGridMarkerSec: () => 0,
    // Returns whether the move was APPLIED: in a room a deck this client does not hold refuses it,
    // and the caller must then skip the persist.
    setGridMarkerSec: (s: Loose) => { calls.setGridMarkerSec.push(s); return true; },
    // The kit panel broadcasts/subscribes loop toggles through the data facade now.
    broadcastLoopToggle: (enabled: boolean) => calls.broadcastLoopToggle?.push(enabled),
    subscribeLoopToggle: (listener: Loose) => { listeners.add(listener); return () => listeners.delete(listener); },
    ...overrides,
  };
  calls.broadcastLoopToggle = [];
  return {
    data,
    calls,
    setPos: (p: Loose) => { pos = p; },
    // Drive an EXTERNAL loop change the way the transport button / a remote room apply does.
    external: (detail: Loose) => listeners.forEach((l) => l(detail)),
    setEngineLoop: (range: Loose, active: boolean) => { state.range = range; state.active = active; },
  };
}

// visibleSec 64 → visibleBeats = 64/0.5 = 128 (≥64) → snap step = 4 beats = 2s grid.
const VISIBLE = () => 64;
const last = (arr: Loose) => arr[arr.length - 1];

let controls: Loose;
let root: Loose;
function mount(data: Loose, onGridCommit?: Loose, voiceId: string | null = null) {
  function Probe() {
    controls = useLoopControls(data, { trackKey: 't', voiceId, getVisibleSec: VISIBLE, onGridCommit });
    return null;
  }
  const container = document.createElement('div');
  root = createRoot(container);
  act(() => root.render(createElement(Probe)));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetPanelBridge();
});

describe('useLoopControls', () => {
  it('selectLoopSize(4) makes a 2s loop at the snapped playhead and engages it', () => {
    const { data, calls, setPos } = makeData();
    mount(data);
    setPos(0);
    act(() => controls.selectLoopSize(4));
    expect(last(calls.setLoopSec)).toEqual({ startSec: 0, endSec: 2 }); // 4 beats × 0.5s
    expect(controls.selectedSizeBeats).toBe(4);
    expect(controls.loopActive).toBe(true);
  });

  it('loopIn + loopOut build an ordered, snapped loop', () => {
    const { data, calls, setPos } = makeData();
    mount(data);
    setPos(2.3);
    act(() => controls.loopIn()); // anchor snaps to 2
    setPos(10.1);
    act(() => controls.loopOut()); // end snaps to 10
    expect(last(calls.setLoopSec)).toEqual({ startSec: 2, endSec: 10 });
  });

  it('snap off → loop uses raw (clamped) positions', () => {
    const { data, calls, setPos } = makeData();
    mount(data);
    act(() => controls.toggleSnap()); // snap off
    setPos(2.3);
    act(() => controls.loopIn());
    setPos(10.1);
    act(() => controls.loopOut());
    expect(last(calls.setLoopSec)).toEqual({ startSec: 2.3, endSec: 10.1 });
  });

  it('no BPM → size presets are disabled (hasBpm false, no write)', () => {
    const { data, calls } = makeData({ getTrackBpm: () => null });
    mount(data);
    expect(controls.hasBpm).toBe(false);
    act(() => controls.selectLoopSize(4));
    expect(calls.setLoopSec).toHaveLength(0);
  });

  it('toggleLoop with no loop creates a full-track loop, engaged', () => {
    const { data, calls } = makeData();
    mount(data);
    act(() => controls.toggleLoop());
    expect(last(calls.setLoopSec)).toEqual({ startSec: 0, endSec: 32 });
    expect(controls.loopActive).toBe(true);
  });

  it('setGridMarker snaps the playhead, writes the grid origin, and persists via onGridCommit', () => {
    const { data, calls, setPos } = makeData();
    let committed: Loose = null;
    mount(data, (s: Loose) => { committed = s; });
    setPos(3.1); // snaps to 4 (2s grid)
    act(() => controls.setGridMarker());
    expect(last(calls.setGridMarkerSec)).toBe(4);
    expect(committed).toBe(4);
  });

  it('loopIn makes canLoopOut reactive so the Out button re-enables (regression: was a ref)', () => {
    const { data, setPos } = makeData();
    mount(data);
    expect(controls.canLoopOut).toBe(false);
    setPos(2);
    act(() => controls.loopIn());
    expect(controls.canLoopOut).toBe(true);
  });

  it('loopOut before an existing loop start does not relocate/invert it', () => {
    const { data, calls, setPos } = makeData({ getLoopRangeSec: () => ({ startSec: 10, endSec: 20 }) });
    mount(data);
    setPos(2); // before the loop start → no forward range
    act(() => controls.loopOut());
    expect(calls.setLoopSec).toHaveLength(0);
  });

  it('dragging an armed-OFF loop keeps it disengaged (does not force loop on)', () => {
    const { data, calls } = makeData({ getLoopRangeSec: () => ({ startSec: 8, endSec: 16 }), isLoopActive: () => false });
    mount(data);
    expect(controls.loopActive).toBe(false);
    act(() => controls.setLoopRange({ startSec: 9, endSec: 17 }));
    expect(last(calls.setLoopActive)).toBe(false);
    expect(controls.loopActive).toBe(false);
  });

  it('clearLoop clears the engine loop and resets state', () => {
    const { data, calls } = makeData();
    mount(data);
    act(() => controls.selectLoopSize(4));
    act(() => controls.clearLoop());
    expect(last(calls.setLoopSec)).toBeNull();
    expect(controls.loop).toBeNull();
    expect(controls.loopActive).toBe(false);
    expect(controls.selectedSizeBeats).toBeNull();
  });
});

describe('useLoopControls — the loop subdivision as shared state', () => {
  it('a size pick is shared, and a freeform edit clears the selection everywhere', () => {
    const published: Loose[] = [];
    setRoomPanelPublishers({ loopSize: (voiceId, beats) => published.push([voiceId, beats]) });
    const { data, setPos } = makeData();
    mount(data, undefined, 'voice-a');

    setPos(1);
    act(() => controls.selectLoopSize(4));
    expect(controls.selectedSizeBeats).toBe(4);
    expect(published).toEqual([['voice-a', 4]]);

    // Drawing a band by hand no longer matches any preset — every client must drop the highlight.
    act(() => controls.setLoopRange({ startSec: 3, endSec: 9 }));
    expect(controls.selectedSizeBeats).toBe(null);
    expect(published.at(-1)).toEqual(['voice-a', null]);
  });

  it('opens on the selection the room already holds (the panel outlives nothing here)', () => {
    applyRemoteLoopSize('voice-a', 8); // arrived while this panel was closed
    expect(voiceLoopSize('voice-a')).toBe(8);
    const { data } = makeData();
    mount(data, undefined, 'voice-a');
    expect(controls.selectedSizeBeats).toBe(8);
  });

  it('a remote pick drives the panel without publishing it back', () => {
    const published: Loose[] = [];
    setRoomPanelPublishers({ loopSize: (voiceId, beats) => published.push([voiceId, beats]) });
    const { data } = makeData();
    mount(data, undefined, 'voice-a');
    act(() => applyRemoteLoopSize('voice-a', 2));
    expect(controls.selectedSizeBeats).toBe(2);
    expect(published).toEqual([]); // the bridge recorded it first, so the notify dedups
  });

  it('solo (no room) shares and remembers nothing — the historical behaviour is untouched', () => {
    const { data, setPos } = makeData();
    mount(data, undefined, 'voice-a'); // no publishers installed = not in a room
    setPos(1);
    act(() => controls.selectLoopSize(4));
    expect(controls.selectedSizeBeats).toBe(4); // still selected locally
    expect(voiceLoopSize('voice-a')).toBe(null); // …but nothing was recorded to share or restore
  });

  it('a refused downbeat move is not persisted either', () => {
    const commits: Loose[] = [];
    const { data } = makeData({ setGridMarkerSec: () => false }); // a room deck this client does not hold
    mount(data, (sec: number) => commits.push(sec), 'voice-a');
    act(() => controls.setGridMarkerSec(4));
    expect(commits).toEqual([]);
    act(() => controls.setGridMarker());
    expect(commits).toEqual([]);
  });
});

describe('useLoopControls — what does and does not unselect the preset', () => {
  it('engaging or disengaging a loop KEEPS the preset — that is what diverged the room', () => {
    // The panel's own loop button fans 'waveform', which this hook ignores, so the holder kept its
    // preset. Peers got `/loop/enable`, saw it re-fanned as 'remote', and cleared — holder reading
    // "4", everyone else reading nothing, and no size publish to put it back.
    const published: Loose[] = [];
    setRoomPanelPublishers({ loopSize: (voiceId, beats) => published.push([voiceId, beats]) });
    const { data, setPos, external } = makeData();
    mount(data, undefined, 'voice-a');
    setPos(1);
    act(() => controls.selectLoopSize(4));
    expect(controls.selectedSizeBeats).toBe(4);
    published.length = 0;

    // A pure enable/disable: the RANGE is untouched, so the preset still describes the loop.
    act(() => external({ enabled: false, source: 'remote' }));
    expect(controls.selectedSizeBeats).toBe(4);
    act(() => external({ enabled: true, source: 'transport' }));
    expect(controls.selectedSizeBeats).toBe(4);
    expect(published).toEqual([]); // nothing to re-share — nothing changed
  });

  it('an external RANGE change does unselect it, on every client', () => {
    const published: Loose[] = [];
    setRoomPanelPublishers({ loopSize: (voiceId, beats) => published.push([voiceId, beats]) });
    const { data, setPos, external, setEngineLoop } = makeData();
    mount(data, undefined, 'voice-a');
    setPos(1);
    act(() => controls.selectLoopSize(4));
    published.length = 0;

    setEngineLoop({ startSec: 5, endSec: 11 }, true); // somebody drew a different band
    act(() => external({ enabled: true, source: 'remote' }));
    expect(controls.selectedSizeBeats).toBe(null);
    expect(published.at(-1)).toEqual(['voice-a', null]);
  });

  it('a track key RESOLVING from empty adopts the selection instead of wiping it', () => {
    // The panel reads the waveform url before the deck's track has landed, so `null -> url` is the
    // FIRST load, not a swap. Treating it as a swap made an open panel drop the selection the room had
    // just agreed — and publish the drop.
    applyRemoteLoopSize('voice-a', 8);
    const { data } = makeData({ getWaveformUrl: () => null });
    function Probe({ trackKey }: Loose) {
      controls = useLoopControls(data, { trackKey, voiceId: 'voice-a', getVisibleSec: VISIBLE });
      return null;
    }
    const container = document.createElement('div');
    const r = createRoot(container);
    act(() => r.render(createElement(Probe, { trackKey: null })));
    expect(controls.selectedSizeBeats).toBe(8);
    act(() => r.render(createElement(Probe, { trackKey: 'track-a.wav' })));
    expect(controls.selectedSizeBeats).toBe(8); // the track merely resolved

    // A real swap (one non-empty key replacing a different one) still drops it.
    act(() => r.render(createElement(Probe, { trackKey: 'track-b.wav' })));
    expect(controls.selectedSizeBeats).toBe(null);
  });
});
