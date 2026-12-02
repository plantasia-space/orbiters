// @vitest-environment node
/** Note Echo's and Velocity's panels and screens, from their definitions alone (Bounce and the in → out plot). */
import { describe, it, expect, vi } from 'vitest';
import type { ModuleScreenMarker, ModuleScreenSceneFrame, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import noteEchoModule from '../../../../src/audio/modules/midi-effects/noteEcho/latest';
import velocityModule from '../../../../src/audio/modules/midi-effects/velocity/latest';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { laneShares } from '../../../../src/ui/react/studio/rack/rackKinds';
import { noteValueIndex } from '../../../../src/audio/notes/timing';

const FRAME: ModuleScreenSceneFrame = { half: 2.6, unit: 60 };
const ids = (props: ReturnType<typeof modulePanelProps>, group: string) => {
  const g = props.groups.find((x) => x.id === group)!;
  const modes = g.modes === undefined ? [] : Array.isArray(g.modes) ? g.modes : [g.modes];
  // The primary (the 88 px hero) is drawn first among the knobs.
  return [...modes.map((m) => m.id), ...(g.hero ? [g.hero.id] : []), ...g.controls.map((c) => c.id)];
};
const control = (props: ReturnType<typeof modulePanelProps>, id: string) => props.groups.flatMap((g) => [...(g.hero ? [g.hero] : []), ...g.controls]).find((c) => c.id === id)!;
const tapsOf = (screen: ReturnType<typeof noteEchoModule.screen>) => (typeof screen.taps === 'function' ? screen.taps(FRAME) : screen.taps ?? []) as ModuleScreenTap[];

describe('Note Echo\'s panel', () => {
  it('has Delay (Sync, Delay, Repeats), Per repeat and Input; the mutes live on the screen', () => {
    const props = modulePanelProps(noteEchoModule, {});
    expect(props.groups.map((g) => g.id)).toEqual(['delay', 'repeat', 'input']);
    expect(ids(props, 'delay')).toEqual(['sync', 'repeats', 'rate']);
    expect(ids(props, 'repeat')).toEqual(['level', 'feedback', 'pitch']);
    expect(ids(props, 'input')).toEqual(['input']);
    // In ms, the same place shows the time.
    expect(ids(modulePanelProps(noteEchoModule, { sync: 'off' }), 'delay')).toEqual(['sync', 'repeats', 'timeMs']);
    expect(props.picture).toBe(true);
  });

  it('reads its values as written: 1/8D, 0 ms at the foot, 3 ×', () => {
    const props = modulePanelProps(noteEchoModule, { repeats: 3 });
    expect(control(props, 'rate').format!(noteValueIndex('1/8D'))).toBe('1/8D');
    expect(control(props, 'repeats').format!(3)).toBe('3 ×');
    expect(control(modulePanelProps(noteEchoModule, { sync: 'off' }), 'timeMs').format!(1)).toBe('0 ms');
  });

  it('limits Repeats to the voices the head leaves, and says why', () => {
    const head = (repeats: number, polyphony: number): Parameters<typeof laneShares>[0] => [
      { slotId: 'p', moduleId: 'ps.pitch', params: {} },
      { slotId: 'e', moduleId: 'ps.noteEcho', params: { repeats } },
      { slotId: 'i', moduleId: 'ps.subtractive', params: { polyphony } },
    ];
    // Only a module whose lanes out follow a parameter has a share.
    expect(laneShares(head(1, 4))).toEqual({ e: 4 });
    expect(laneShares(head(3, 2))).toEqual({ e: 2 });
    const props = modulePanelProps(noteEchoModule, { repeats: 1 }, { laneShare: 4 });
    expect(control(props, 'repeats').limit).toEqual([1, 3]);
    expect(control(props, 'repeats').limitNote).toBe('3 × fills the instrument\'s 16 voices');
    // A mono line has room for all fifteen: no limit.
    expect(control(modulePanelProps(noteEchoModule, {}, { laneShare: 1 }), 'repeats').limit).toBeUndefined();
  });
});

describe('Bounce', () => {
  const note = { k: 60, v: 100, age: 1, t: 0.3 };

  it('waits for a note, dry only at Level 0 %, and counts the repeats that sound', () => {
    expect(noteEchoModule.screen({}).stateLabel).toBe('Level 0 % · dry only');
    expect(noteEchoModule.screen({}).state).toBe('neutral');
    const echoing = noteEchoModule.screen({ level: 80, feedback: 60, repeats: 3 }, { context: { tempo: 120, notesIn: [note] } });
    expect(echoing.state).toBe('engaged');
    expect(echoing.readouts?.map((r) => r.value)).toEqual(['1/8D · 375 ms', 'Level 80 % · Feedback 60 %']);
  });

  it('flips a repeat\'s mute with a tap on its landing, and the played note\'s with the first', () => {
    const onParamCommit = vi.fn();
    const screen = noteEchoModule.screen({ level: 80, repeats: 3, mute2: 1 }, { onParamCommit });
    const taps = tapsOf(screen);
    expect(taps.map((t) => t.label)).toEqual(['Mute the played note', 'Mute repeat 1', 'Unmute repeat 2', 'Mute repeat 3']);
    taps[2].onTap();
    taps[0].onTap();
    expect(onParamCommit.mock.calls).toEqual([['mute2', 0], ['input', 'mute']]);
    // Bypassed, it still taps, as its knobs still turn.
    expect(tapsOf(noteEchoModule.screen({ level: 80 }, { onParamCommit, bypassed: true })).length).toBeGreaterThan(0);
  });

  it('names the repeat the ball is on', () => {
    // 1/8D at 120 BPM is 0.375 s: 0.5 s in, the second arc.
    const screen = noteEchoModule.screen({ level: 80, repeats: 3 }, { context: { tempo: 120, notesIn: [{ ...note, t: 0.5 }] } });
    expect(screen.stateLabel).toBe('Repeat 2 of 3 · C3');
  });
});

describe('Velocity\'s panel and plot', () => {
  it('has Curve, In and Out; Fixed reads n/a outside Fixed mode', () => {
    const props = modulePanelProps(velocityModule, {});
    expect(props.groups.map((g) => g.id)).toEqual(['curve', 'in', 'out']);
    expect(ids(props, 'in')).toEqual(['mode', 'lowest', 'range', 'fixed']);
    expect(ids(props, 'out')).toEqual(['outHigh', 'outLow']);
    expect(control(props, 'fixed').na).toBe(true);
    expect(control(modulePanelProps(velocityModule, { mode: 'fixed' }), 'fixed').na).toBeFalsy();
  });

  it('plots the curve over the diagonal, with the window greyed and four handles', () => {
    const screen = velocityModule.screen({ lowest: 20, range: 80, random: 10 });
    expect(screen.layers?.map((l) => l.role)).toEqual(['reference', 'part', 'part', 'signal']);
    expect(screen.spans).toHaveLength(2);
    expect((screen.markers as readonly ModuleScreenMarker[] | undefined)?.map((m) => m.id)).toEqual(['lowest', 'highest', 'outLow', 'outHigh']);
    expect(screen.readouts?.map((r) => r.value)).toEqual(['In 20 … 100', 'Out 1 … 127 · ±10']);
    expect(velocityModule.screen({}).stateLabel).toBe('Neutral');
  });

  it('moves the window from its handles: Lowest keeps the top where it is', () => {
    const onParamCommit = vi.fn();
    const screen = velocityModule.screen({ lowest: 20, range: 80 }, { onParamCommit });
    const lowest = (screen.markers as readonly ModuleScreenMarker[]).find((m) => m.id === 'lowest')! as { onValueCommit?: (v: number) => void };
    lowest.onValueCommit!(40);
    expect(onParamCommit.mock.calls).toEqual([['lowest', 40], ['range', 60]]);
  });

  it('shows the last note in and out, and a note Gate drops', () => {
    const dropped = velocityModule.screen({ mode: 'gate', lowest: 40, range: 60 }, { context: { notesIn: [{ k: 60, v: 20, age: 0.2, t: 0.1 }] } });
    expect(dropped.stateLabel).toBe('Gate · dropped');
    expect(dropped.readouts?.[0].value).toBe('20 → dropped');
  });
});
