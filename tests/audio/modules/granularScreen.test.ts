// @vitest-environment node
// Granular's screen and panel: the whole track still, the reading point by mode, the spray × spread
// box, the grains as reported, the overlap cap in the readout, and the Player group folding.
import { describe, it, expect, vi } from 'vitest';
import { granularScreen, playedDensity, timeText, viewOf, zoomed } from '../../../src/audio/modules/instruments/granular/v1/screen';
import granularModule from '../../../src/audio/modules/instruments/granular/latest';
import { granularLocks } from '../../../src/audio/modules/instruments/granular/v1/locks';
import { modulePanelProps } from '../../../src/audio/modules/panel';
import type { TrackReading } from '../../../src/audio/modules/schema';
import type { ModuleScreenMarker } from 'plantasia.space-design/react/module-components';

const reading = (extra: Partial<TrackReading> = {}): TrackReading => ({
  durationSec: 192, playheadSec: 87.8, pointerSec: null, nowSec: 10, grains: [], ...extra,
});
const markerIds = (screen: ReturnType<typeof granularScreen>) => ((screen.markers ?? []) as readonly ModuleScreenMarker[]).map((marker) => marker.id);

describe('the granular screen', () => {
  it('dry is the plain track: the waveform, the playhead, the reading point on it, no box', () => {
    const peaks = Array.from({ length: 1000 }, (_, i) => Math.sin(i));
    const screen = granularScreen({ mix: 0 }, { track: { wave: peaks, reading: reading() } });
    expect(screen.stateLabel).toBe('Dry: the track only');
    expect(screen.state).toBe('neutral');
    // A new Granular starts mostly wet.
    expect(granularScreen({}).stateLabel).toBe('Wet 75 %');
    expect(screen.wave).toHaveLength(180);
    expect(Math.max(...screen.wave!)).toBeCloseTo(1, 2);
    expect(markerIds(screen)).toEqual(['playhead', 'pointer']);
    expect(screen.spans).toEqual([]);
    expect(screen.readouts?.[1]).toEqual({ label: 'Follow', value: '1:27.8 of 3:12.0' });
  });

  it('turned up in Follow draws the spray × spread box around the reading point and the grains', () => {
    const screen = granularScreen({ mix: 50, grainSpread: 80 }, {
      track: { wave: null, reading: reading({ pointerSec: 96, grains: [{ positionSec: 96, durationSec: 0.12, pan: 0.4, pitch: 1, reversed: false, bornSec: 9.95 }] }) },
    });
    expect(screen.stateLabel).toBe('Wet 50 %');
    expect(screen.spans).toHaveLength(1);
    expect(screen.spans![0]).toMatchObject({ y0: -0.8, y1: 0.8 });
    expect(screen.grains).toHaveLength(1);
    expect(screen.grains![0].x1).toBeGreaterThan(screen.grains![0].x0);
    expect(screen.readouts?.[1].value).toBe('1:36.0 of 3:12.0');
  });

  it('in Hold, Position is a handle on the track that writes the parameter', () => {
    const change = vi.fn();
    const screen = granularScreen({ mix: 60, grainHold: 'hold', grainPosition: 50 }, { track: { wave: null, reading: reading() }, onParamChange: change });
    expect(markerIds(screen)).toEqual(['playhead', 'position']);
    const handle = (screen.markers as readonly ModuleScreenMarker[]).find((marker) => marker.id === 'position') as { onValueChange: (v: number) => void };
    handle.onValueChange(0.25);
    expect(change).toHaveBeenCalledWith('grainPosition', 25);
    // With Seek running, the travelling reading point shows too.
    expect(markerIds(granularScreen({ mix: 60, grainHold: 'hold', grainSeek: 0.5 }, { track: { wave: null, reading: reading() } }))).toContain('pointer');
  });

  it('reads the overlap cap: 80 /s × 500 ms plays 12 /s', () => {
    expect(playedDensity({ grainDensity: 80, grainSize: 500 })).toEqual({ set: 80, played: 12, capped: true });
    const screen = granularScreen({ mix: 80, grainDensity: 80, grainSize: 500 });
    expect(screen.readouts?.[0]).toEqual({ label: 'Density', value: '12 /s of 80 /s · cap', tone: 'accent' });
  });

  it('streamed, it says it needs the full track and draws no grains', () => {
    const screen = granularScreen({ mix: 50 }, { locks: granularLocks('stream'), track: { wave: null, reading: reading() } });
    expect(screen.stateLabel).toBe('Needs the full track');
    expect(screen.state).toBe('neutral');
    expect(screen.spans).toEqual([]);
  });

  it('reads times as minutes and tenths', () => {
    expect(timeText(83.4)).toBe('1:23.4');
    expect(timeText(5)).toBe('0:05.0');
  });
});

describe('the granular screen zoomed', () => {
  it('zooms around the pointer: the place under it stays put, never closer than a second, back to all at the end', () => {
    const view = zoomed({ from: 0, span: 1 }, 1, 0.5, 192)!;
    expect(view.span).toBeCloseTo(0.8);
    expect(view.from + 0.5 * view.span).toBeCloseTo(0.5);
    expect(zoomed({ from: 0.5, span: 0.01 }, 40, 0.5, 192)!.span).toBeCloseTo(1 / 192);
    expect(zoomed(view, -5, 0.5, 192)).toBeNull();
  });

  it('keeps a still window while the reading point is in it, and follows it once it leaves', () => {
    expect(viewOf(null, 0.3)).toEqual({ from: 0, span: 1 });
    const kept = viewOf({ from: 0.2, span: 0.18 }, 0.3);
    expect(kept.from).toBeCloseTo(0.2, 2);
    const followed = viewOf({ from: 0.2, span: 0.18 }, 0.7);
    expect(followed.from + followed.span / 2).toBeCloseTo(0.7, 2);
  });

  it('in Hold, keeps the view on Position and lands a drag finely', () => {
    const change = vi.fn();
    const screen = granularScreen({ mix: 50, grainHold: 'hold', grainPosition: 50, grainSpray: 1000 }, {
      track: { wave: null, reading: reading({ pointerSec: 97.5, grains: [{ positionSec: 97.5, durationSec: 0.1, pan: 0, pitch: 1, reversed: false, bornSec: 9.99 }] }), window: { from: 0.497, span: 1 / 192 }, onWindow: vi.fn() },
      onParamChange: change,
    });
    const handle = (screen.markers as readonly ModuleScreenMarker[]).find((marker) => marker.id === 'position') as { value: number; onValueChange: (v: number) => void };
    expect(handle.value).toBeGreaterThan(0);
    handle.onValueChange(handle.value + 0.1);
    expect(change.mock.calls[0][1]).not.toBe(50);
    expect(change.mock.calls[0][1]).toBeCloseTo(50 + 0.1 * 100 / 192, 2);
  });

  it('draws the window: the reading point across it, the wave over it, the zoom in the label, the wheel back to the host', () => {
    const onWindow = vi.fn();
    const peaks = Array.from({ length: 19200 }, (_, i) => (i < 9600 ? 0.1 : 1));
    const screen = granularScreen({ mix: 50 }, {
      track: { wave: peaks, reading: reading({ playheadSec: 96, pointerSec: 96, grains: [{ positionSec: 96, durationSec: 0.1, pan: 0, pitch: 1, reversed: false, bornSec: 9.99 }] }), window: { from: 0.45, span: 0.1 }, onWindow },
    });
    expect(screen.label).toBe('Track · 10×');
    const pointer = (screen.markers as readonly ModuleScreenMarker[]).find((marker) => marker.id === 'pointer') as { value: number };
    expect(pointer.value).toBeCloseTo(0.5, 1);
    // The window straddles the track's middle: the quiet half, then the loud one.
    expect(screen.wave![10]).toBeCloseTo(0.1);
    expect(screen.wave![170]).toBeCloseTo(1);
    expect(screen.grains![0].x0).toBeCloseTo(0.5, 1);
    // At a limit the wheel is the page's.
    const whole = granularScreen({ mix: 50 }, { track: { wave: null, reading: reading(), window: null, onWindow } });
    expect(whole.onZoom!(-1, 0.5)).toBe(false);
    expect(screen.onZoom!(1, 0.5)).toBe(true);
    // Two steps before a render both count: each goes from the window stored by then.
    const update = onWindow.mock.calls[0][0] as (stored: { from: number; span: number } | null) => { from: number; span: number } | null;
    expect(update({ from: 0.45, span: 0.1 })!.span).toBeCloseTo(0.08);
    expect(update(update({ from: 0.45, span: 0.1 }))!.span).toBeCloseTo(0.064);
  });
});

describe('the granular panel', () => {
  it('leaves the screen to its host when asked', () => {
    expect(modulePanelProps(granularModule, {}, { skipScreen: true }).screen).toBeUndefined();
    expect(modulePanelProps(granularModule, {}).screen).toBeDefined();
  });

  it('folds the Player group and keeps the rest open, with the player\'s own captions', () => {
    const panel = modulePanelProps(granularModule, { stretch: 'tape' });
    expect(panel.groups.map((group) => [group.id, !!group.collapsible])).toEqual([['player', true], ['grain', false], ['position', false], ['output', false]]);
    expect(panel.groups[0].hero?.label).toBe('Speed & pitch');
    // Grain has no hero; Dry/wet is the standard one, over Level in Output.
    expect(panel.groups[1].hero).toBeUndefined();
    expect(panel.groups[1].controls.map((control) => control.id)).toEqual(['grainDensity', 'grainSize', 'grainPitch', 'grainShape', 'grainSpread']);
    expect(panel.groups[3].controls.map((control) => [control.id, control.label])).toEqual([['mix', 'Dry/wet'], ['level', 'Level']]);
  });

  it('streamed, every control locks but Level and a forward Speed, and the header offers Load full track', () => {
    const panel = modulePanelProps(granularModule, {}, { locks: granularLocks('stream') });
    const controls = panel.groups.flatMap((group) => [...(group.hero ? [group.hero] : []), ...group.controls]);
    expect(controls.filter((control) => !control.locked).map((control) => control.id)).toEqual(['speed', 'level']);
    expect(panel.requirement?.action).toBe('Load full track');
  });
});

describe("the Granular's corners on a stream", () => {
  it('keep their places as readings: only a lock that says so hides a corner', () => {
    const corners = modulePanelProps(granularModule, {}, { locks: granularLocks('stream'), onParamCommit: vi.fn() }).screen!.corners ?? {};
    expect(Object.values(corners).some((c) => c?.label === 'Streamed')).toBe(false);
  });
});
