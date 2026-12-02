// @vitest-environment node
// The audio player's panel and its screen's words, from its definition and what its unit reports.
import { describe, it, expect, vi } from 'vitest';

import type { ModulePanelControl, ModulePanelGroup, ModulePanelModes } from 'plantasia.space-design/react/module-components';

import { modulePanelProps } from '../../../src/audio/modules/panel';
import audioPlayerModule from '../../../src/audio/modules/instruments/audioPlayer/v1';
import { sinkLocks } from '../../../src/audio/modules/instruments/audioPlayer/v1/locks';
import { MODULE_MANIFEST } from '../../../src/audio/modules/instruments/audioPlayer/v1/manifest';
import { validateManifest, MODULE_ERRORS } from '../../../src/audio/modules/schema';
import { speedPitchText, audioPlayerScreen } from '../../../src/audio/modules/instruments/audioPlayer/v1/screen';

const speedGroup = (groups: ModulePanelGroup[]) => groups.find((g) => g.id === 'speedPitch')!;
const hero = (groups: ModulePanelGroup[]) => speedGroup(groups).hero!;
const controlOf = (groups: ModulePanelGroup[], id: string): ModulePanelControl =>
  groups.flatMap((g) => [...(g.hero ? [g.hero] : []), ...g.controls]).find((c) => c.id === id)!;
const setsOf = (group: ModulePanelGroup): readonly ModulePanelModes[] => (Array.isArray(group.modes) ? group.modes : [group.modes as ModulePanelModes]);

describe('the audio player panel', () => {
  it('names Speed after the switch, and reads both units in Tape', () => {
    const stretch = modulePanelProps(audioPlayerModule, { speed: 150 });
    expect(hero(stretch.groups).label).toBe('Speed');
    expect(hero(stretch.groups).format?.(150)).toBe('150 %');
    const tape = modulePanelProps(audioPlayerModule, { speed: 150, stretch: 'tape' });
    expect(hero(tape.groups).label).toBe('Speed & pitch');
    expect(hero(tape.groups).format?.(150)).toBe('150 % · +7.02 st');
    expect(speedPitchText(0)).toBe('0 % · stop');
  });

  it('ticks and snaps Speed at a stop and at 100 %', () => {
    expect(hero(modulePanelProps(audioPlayerModule, {}).groups).marks).toEqual([0, 100]);
  });

  it('snaps Speed to semitone ratios in Tape with Quantize, and leaves it alone otherwise', () => {
    const tape = hero(modulePanelProps(audioPlayerModule, { stretch: 'tape', quantize: 'on' }).groups);
    expect(tape.snap?.(107)).toBe(105.95);
    expect(tape.snap?.(2)).toBe(0);
    const stretch = hero(modulePanelProps(audioPlayerModule, { quantize: 'on' }).groups);
    expect(stretch.snap?.(107)).toBe(107);
  });

  it('shows the tempo Speed sets while following the transport', () => {
    const following = modulePanelProps(audioPlayerModule, { speed: 125 }, { context: { following: true, tempo: 150 } });
    expect(hero(following.groups).side).toBe('150.0 BPM');
    expect(hero(modulePanelProps(audioPlayerModule, { speed: -50 }).groups).side).toBe('Reverse');
    expect(hero(modulePanelProps(audioPlayerModule, { speed: 0 }).groups).side).toBe('Stop');
  });

  it('steps Pitch in whole semitones under Quantize', () => {
    const pitch = controlOf(modulePanelProps(audioPlayerModule, { quantize: 'on', pitch: 3.4 }).groups, 'pitch');
    expect(pitch.kind).toBe('stepped');
    expect(pitch.step).toBe(1);
    expect(pitch.stepsMax).toBe(64);
    expect(pitch.format?.(3.4)).toBe('+3.00 st');
  });

  it('locks what a stream can\'t play, keeps Speed forward, and offers the full track', () => {
    const onUnlock = vi.fn();
    const props = modulePanelProps(audioPlayerModule, { pitch: 5 }, { locks: sinkLocks('stream'), onUnlock });
    const pitch = controlOf(props.groups, 'pitch');
    expect(pitch.locked).toBe(true);
    expect(pitch.value).toBe(5);
    expect(pitch.lockNote).toMatch(/Streamed/);
    expect(hero(props.groups).locked).toBeFalsy();
    expect(hero(props.groups).limit).toEqual([0, 400]);
    const stretch = setsOf(speedGroup(props.groups)).find((set) => set.id === 'stretch')!;
    expect(stretch.locked).toBe(true);
    expect(props.requirement).toMatchObject({ reason: 'Streamed', action: 'Load full track' });
    props.onRequirement?.();
    expect(onUnlock).toHaveBeenCalledWith('load-full-track');
    const loading = modulePanelProps(audioPlayerModule, {}, { locks: sinkLocks('stream'), onUnlock, unlocking: true });
    expect(loading.requirement).toMatchObject({ action: 'Loading…', busy: true });
  });

  it('locks Speed on a phone\'s stream', () => {
    const props = modulePanelProps(audioPlayerModule, {}, { locks: sinkLocks('stream', { speedPinned: true }) });
    expect(hero(props.groups).locked).toBe(true);
  });

  it('shows no notice on a backend that plays everything', () => {
    expect(modulePanelProps(audioPlayerModule, {}, { locks: sinkLocks('stretch') }).requirement).toBeUndefined();
  });
});

describe('the audio player screen\'s words', () => {
  it('reads the pitch tape plays at the speed', () => {
    const tape = audioPlayerScreen({ speed: 200, stretch: 'tape' });
    expect(tape.readouts?.[1]).toEqual({ label: 'Pitch', value: '+12.00 st' });
    expect(tape.stateLabel).toMatch(/Tape/);
  });

  it('reads the speed as it plays in Tape with Quantize', () => {
    const screen = audioPlayerScreen({ speed: 107, stretch: 'tape', quantize: 'on' });
    expect(screen.readouts?.[0]).toEqual({ label: 'Speed', value: '106 %', tone: 'accent' });
    expect(screen.readouts?.[1]).toEqual({ label: 'Pitch', value: '+1.00 st' });
  });

  it('snaps only when Tape is chosen, not when a stream plays tape by itself', () => {
    const screen = audioPlayerScreen({ speed: 107, stretch: 'stretch', quantize: 'on' }, { locks: sinkLocks('stream') });
    expect(screen.readouts?.[0]).toEqual({ label: 'Speed', value: '107 %', tone: 'accent' });
    expect(screen.stateLabel).toBe('Streamed · tape only');
  });

  it('reads a stream below 0 % as the stop it plays', () => {
    const screen = audioPlayerScreen({ speed: -40 }, { locks: sinkLocks('stream') });
    expect(screen.readouts).toEqual([{ label: 'Speed', value: '0 %', tone: 'accent' }, { label: 'Pitch', value: 'stopped' }]);
  });

  it('reads the tempo while following', () => {
    const screen = audioPlayerScreen({ speed: 125 }, { context: { following: true, tempo: 150 } });
    expect(screen.readouts?.[1]).toEqual({ label: 'Tempo', value: '150.0 BPM' });
  });
});

describe("the audio player screen's controls", () => {
  const write = { onParamChange: vi.fn(), onParamCommit: vi.fn(), onParamsCommit: vi.fn() };
  const screenOf = (values: Record<string, unknown>, locks = {}) => modulePanelProps(audioPlayerModule, values as never, { ...write, locks }).screen!;

  it('drags the plant for Speed and Pitch in Stretch', () => {
    const [cross, ...more] = screenOf({}).crosshairs!;
    expect(more).toEqual([]);
    expect([cross.x.label, cross.y.label]).toEqual(['Speed', 'Pitch']);
    expect(cross.onCommit).toBeTypeOf('function');
  });

  it('drags Speed & pitch as one in Tape, with Level up and down', () => {
    const [cross, ...more] = screenOf({ stretch: 'tape' }).crosshairs!;
    expect(more).toEqual([]);
    expect([cross.x.label, cross.y.label]).toEqual(['Speed & pitch', 'Level']);
  });

  it('switches Tape and Stretch from its corner', () => {
    expect(screenOf({}).corners?.bottomRight?.control).toHaveProperty('onPick');
  });

  it('plays a stream as Tape, whatever Stretch says, its right rail hidden and saying "Streamed"', () => {
    const screen = screenOf({ stretch: 'stretch' }, sinkLocks('stream'));
    expect(screen.crosshairs!.map((c) => [c.x.label, c.y.label])).toEqual([['Speed & pitch', 'Level']]);
    expect(screen.crosshairs![0].onCommit).toBeTypeOf('function');
    expect(screen.corners?.topRight).toMatchObject({ label: 'Streamed' });
    expect(screen.corners?.topRight?.control).toBeUndefined();
    expect(screen.corners?.bottomRight).toBeUndefined();
    // Speed (held forward) and Level stay.
    expect(screen.corners?.topLeft?.control).toHaveProperty('onCommit');
    expect(screen.corners?.bottomLeft?.control).toHaveProperty('onCommit');
  });

  it("keeps a phone stream's pinned Speed on the screen, as a reading", () => {
    const screen = screenOf({}, sinkLocks('stream', { speedPinned: true }));
    expect(screen.corners?.topLeft?.label).not.toBe('Streamed');
    expect(screen.corners?.topLeft?.control).not.toHaveProperty('onCommit');
    expect(screen.corners?.topRight).toMatchObject({ label: 'Streamed' });
  });

  it("keeps a stream's Speed forward when the plant is dragged, as its knob does", () => {
    const onParamsCommit = vi.fn();
    const screen = modulePanelProps(audioPlayerModule, { stretch: 'tape' }, { ...write, onParamsCommit, locks: sinkLocks('stream') }).screen!;
    screen.crosshairs![0].onCommit!(0, 0.5);
    expect(onParamsCommit.mock.calls[0][0].speed).toBe(0);
  });
});

describe("a crosshair's when", () => {
  const withWhen = (when: unknown) => ({ ...MODULE_MANIFEST, screen: { ...MODULE_MANIFEST.screen, crosshairs: [{ x: 'speed', y: 'pitch', when }] } });
  const shapeIssue = (when: unknown) => validateManifest(withWhen(when) as never).errors.some((issue) => issue.code === MODULE_ERRORS.SHAPE && issue.path === 'screen');

  it("holds the manifest's own", () => expect(validateManifest(MODULE_MANIFEST as never).ok).toBe(true));
  it('names options its enum has', () => expect(shapeIssue({ stretch: ['tpe'] })).toBe(true));
  it('lists at least one condition', () => expect(shapeIssue([])).toBe(true));
});
