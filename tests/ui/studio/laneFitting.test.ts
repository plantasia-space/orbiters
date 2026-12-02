/**
 * Lane fitting (MIDI standard §2, Chord SPEC §3.2): a Studio edit that takes a head past the lane
 * budget lowers the instrument's Voices in the same edit, one undo step; an over-budget rack that
 * arrives whole is still refused.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { dimensionOf } from '../../../src/ui/react/studio/rack/stageRack';
import { addProblemAt, fitVoices, fittedLaneShares, laneContexts, noteChainProblem } from '../../../src/ui/react/studio/rack/rackKinds';
import { loadedRack } from '../../../src/ui/react/studio/rack/presetTargets';
import { createModulePreset } from '../../../src/presets';
import { rackReleaseIssues } from '../../../src/ui/react/studio/stage/stageCapabilities';
import { moonFixtureRack } from '../../fixtures/moonFixtureRack';
import { docWithBodies } from '../../fixtures/withBodies';

const at = { body: 'world', dimension: 'I' } as const;

/** World I playing notes: its audio player replaced by the Subtractive Synth at `voices`. */
function notesSession(voices = 8) {
  const s = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: moonFixtureRack() }, persist: vi.fn() });
  const head = dimensionOf(s.getDoc().rack, 'world', 'I')!.sound.rack[0].slotId;
  s.replaceModule({ ...at, slotId: head, moduleId: 'ps.subtractive', dropNotes: true });
  s.setModuleParam({ ...at, slotId: head, key: 'polyphony', value: voices }, 'commit');
  return { s, head };
}
const slots = (s: ReturnType<typeof notesSession>['s']) => dimensionOf(s.getDoc().rack, 'world', 'I')!.sound.rack;
const voicesOf = (s: ReturnType<typeof notesSession>['s'], head: string) => slots(s).find((slot) => slot.slotId === head)!.params.polyphony ?? 6;

describe('lane fitting', () => {
  it('works out the most voices that fit, and nothing when the head already fits', () => {
    const synth = { slotId: 'i', moduleId: 'ps.subtractive', params: { polyphony: 8 } };
    const echo = (repeats: number) => ({ slotId: 'e', moduleId: 'ps.noteEcho', params: { repeats } });
    expect(fitVoices([echo(1), synth])).toBeNull();
    expect(fitVoices([echo(2), synth])).toMatchObject({ instrument: 'i', from: 8, to: 5 });
    expect(fitVoices([echo(3), synth])).toMatchObject({ from: 8, to: 4 });
    expect(fitVoices([echo(15), synth])).toMatchObject({ to: 1 });
    // The knob's limit is what one voice leaves: all fifteen repeats.
    expect(fittedLaneShares([echo(1), synth])).toEqual({ e: 1 });
    expect(laneContexts([echo(2), synth])).toEqual({ e: { voices: 8, upstream: 1 } });
  });

  it('counts an instrument\'s unison copies: the voices it fits to, with their copies, stay in the budget', () => {
    const wavetable = (unison: number) => ({ slotId: 'i', moduleId: 'ps.wavetable', params: { polyphony: 6, unison } });
    const echo = { slotId: 'e', moduleId: 'ps.noteEcho', params: { repeats: 2 } };
    // 6 voices × 2 copies = 12 fits on its own; behind ×3 notes it is 36, and 2 voices (2 × 3 × 2 = 12) is the most that fits.
    expect(fitVoices([wavetable(2)])).toBeNull();
    expect(fitVoices([echo, wavetable(2)])).toMatchObject({ from: 6, to: 2 });
    // Four copies behind ×3 notes: one voice is already 12, still in.
    expect(fitVoices([echo, wavetable(4)])).toMatchObject({ to: 1 });
    // The Studio's own check counts the copies as the validator does: Unison 4 behind ×3 notes at 5 voices is past it.
    expect(noteChainProblem([echo, { ...wavetable(4), params: { polyphony: 5, unison: 4 } }])).toBe('laneBudget');
    expect(noteChainProblem([echo, { ...wavetable(1), params: { polyphony: 5, unison: 1 } }])).toBeNull();
    // From is the Voices as set (8), not what unison already caps it to in play (4).
    expect(fitVoices([echo, { ...wavetable(4), params: { polyphony: 8, unison: 4 } }])).toMatchObject({ from: 8, to: 1 });
    // And the Repeats knob leaves room for the copies: one voice of four copies costs 4 per lane the echo puts out.
    expect(fittedLaneShares([{ ...echo, params: { repeats: 1 } }, wavetable(4)])).toEqual({ e: 4 });
  });

  it('raising Repeats past the budget lowers Voices in the same step, and one undo restores both', () => {
    const { s, head } = notesSession();
    const echo = s.addModule({ ...at, moduleId: 'ps.noteEcho', index: 0 }) as string;
    expect(voicesOf(s, head)).toBe(8);
    s.setModuleParam({ ...at, slotId: echo, key: 'repeats', value: 2 }, 'commit');
    expect(voicesOf(s, head)).toBe(5);
    expect(rackReleaseIssues(s.getDoc().rack).filter((issue) => issue.code === 'LANE_BUDGET')).toEqual([]);
    s.undo();
    expect(voicesOf(s, head)).toBe(8);
    expect(slots(s).find((slot) => slot.slotId === echo)!.params.repeats ?? 1).toBe(1);
  });

  it('a module preset that brings back the default Voices behind an echo fits them, as an edit does', () => {
    const { s, head } = notesSession(5);
    const echo = s.addModule({ ...at, moduleId: 'ps.noteEcho', index: 0 }) as string;
    s.setModuleParam({ ...at, slotId: echo, key: 'repeats', value: 2 }, 'commit');
    expect(voicesOf(s, head)).toBe(5);
    // A preset saved without Voices: loading it puts the synth back at its default, past the budget.
    const synth = slots(s).find((slot) => slot.slotId === head)!;
    const { polyphony: _voices, ...rest } = synth.params;
    const preset = createModulePreset('No voices', { ...synth, params: rest });
    const { rack, voices } = loadedRack(s.getDoc().rack, { kind: 'module', ...at, slotId: head }, preset);
    // What the dock and the assistant are told: the synth's Voices, from the default the preset brought to what fits.
    expect(voices).toEqual({ slotId: head, from: 6, to: 5 });
    expect(dimensionOf(rack, 'world', 'I')!.sound.rack.find((slot) => slot.slotId === head)!.params.polyphony).toBe(5);
    expect(rackReleaseIssues(rack).filter((issue) => issue.code === 'LANE_BUDGET')).toEqual([]);
  });

  it('lowering Repeats leaves Voices where they are', () => {
    const { s, head } = notesSession();
    const echo = s.addModule({ ...at, moduleId: 'ps.noteEcho', index: 0 }) as string;
    s.setModuleParam({ ...at, slotId: echo, key: 'repeats', value: 3 }, 'commit');
    expect(voicesOf(s, head)).toBe(4);
    s.setModuleParam({ ...at, slotId: echo, key: 'repeats', value: 1 }, 'commit');
    expect(voicesOf(s, head)).toBe(4);
  });

  it('adding a module past the budget lowers Voices in the same step', () => {
    const { s, head } = notesSession(16);
    // 16 voices, an echo doubles them: the picker offers it, and the add fits Voices to 8.
    expect(addProblemAt(s.getDoc().rack, 'world', 'I', 'ps.noteEcho')).toBeNull();
    s.addModule({ ...at, moduleId: 'ps.noteEcho', index: 0 });
    expect(voicesOf(s, head)).toBe(8);
    s.undo();
    expect(voicesOf(s, head)).toBe(16);
    expect(slots(s).some((slot) => slot.moduleId === 'ps.noteEcho')).toBe(false);
  });

  it('never raises a polyphony past the budget for it', () => {
    const { s, head } = notesSession();
    const echo = s.addModule({ ...at, moduleId: 'ps.noteEcho', index: 0 }) as string;
    s.setModuleParam({ ...at, slotId: echo, key: 'repeats', value: 3 }, 'commit');
    expect(() => s.setModuleParam({ ...at, slotId: head, key: 'polyphony', value: 8 }, 'commit')).toThrow();
    expect(voicesOf(s, head)).toBe(4);
  });

  it('refuses an over-budget rack that arrives whole, never repairs it', () => {
    const { s, head } = notesSession();
    const rack = structuredClone(s.getDoc().rack);
    const world = rack.bodies.world.dimensions.find((d: { id: string }) => d.id === 'I')!;
    world.sound.rack.unshift({ slotId: 'echo', moduleId: 'ps.noteEcho', moduleVersion: '1.0.0', params: { repeats: 3 } });
    expect(rackReleaseIssues(rack).map((issue) => issue.code)).toContain('LANE_BUDGET');
    expect(world.sound.rack.find((slot: { slotId: string }) => slot.slotId === head)!.params.polyphony ?? 6).toBe(8);
  });

  it('adding Chord to an 8-voice synth lowers Voices to 5 in one step; Notes 4 takes 4; one undo each', () => {
    const { s, head } = notesSession();
    const chord = s.addModule({ ...at, moduleId: 'ps.chord', index: 0 }) as string;
    expect(voicesOf(s, head)).toBe(5);
    s.setModuleParam({ ...at, slotId: chord, key: 'notes', value: 4 }, 'commit');
    expect(voicesOf(s, head)).toBe(4);
    s.undo();
    expect(voicesOf(s, head)).toBe(5);
    s.undo();
    expect(voicesOf(s, head)).toBe(8);
    expect(slots(s).some((slot) => slot.moduleId === 'ps.chord')).toBe(false);
  });

  it('compounds Chord with Note Echo after it: Voices × Notes × (Repeats + 1)', () => {
    const { s, head } = notesSession();
    s.addModule({ ...at, moduleId: 'ps.chord', index: 0 });
    const echo = s.addModule({ ...at, moduleId: 'ps.noteEcho', index: 1 }) as string;
    // 5 × 3 × 2 = 30: Voices drop to 2.
    expect(voicesOf(s, head)).toBe(2);
    s.setModuleParam({ ...at, slotId: echo, key: 'repeats', value: 3 }, 'commit');
    // 3 × 4 = 12 per voice: one voice.
    expect(voicesOf(s, head)).toBe(1);
    expect(laneContexts(slots(s))[echo]).toEqual({ voices: 1, upstream: 3 });
  });

  it("a chord edit, a capture and a set pick are one undo step each, as a screen's batch", () => {
    const { s } = notesSession();
    const chord = s.addModule({ ...at, moduleId: 'ps.chord', index: 0 }) as string;
    const cells = (j: number) => [0, 1, 2, 3, 4, 5].map((c) => slots(s).find((slot) => slot.slotId === chord)!.params[`set${j}n${c}`]);
    s.setModuleParams({ ...at, slotId: chord, values: { set0n0: 0, set0n1: 3, set0n2: 7, set0n3: 10, set0n4: -25, set0n5: -25, chordSet: 8 } }, 'commit');
    expect(cells(0)).toEqual([0, 3, 7, 10, -25, -25]);
    s.undo();
    expect(cells(0)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  it('a Notes drag past the budget and back leaves Voices where they were', () => {
    const { s, head } = notesSession(5);
    const chord = s.addModule({ ...at, moduleId: 'ps.chord', index: 0 }) as string;
    s.setModuleParam({ ...at, slotId: chord, key: 'notes', value: 6 }, 'preview');
    expect(voicesOf(s, head)).toBe(2);
    s.setModuleParam({ ...at, slotId: chord, key: 'notes', value: 3 }, 'commit');
    expect(voicesOf(s, head)).toBe(5);
  });

  it('says what it fitted, for the screen: Voices before and after', () => {
    const { s } = notesSession();
    const chord = s.addModule({ ...at, moduleId: 'ps.chord', index: 0 }) as string;
    expect(s.setModuleParam({ ...at, slotId: chord, key: 'notes', value: 4 }, 'commit')).toEqual({ voices: { from: 5, to: 4 } });
    expect(s.setModuleParam({ ...at, slotId: chord, key: 'level', value: 50 }, 'commit')).toBeUndefined();
  });

  it("refuses an instrument whose own voices don't fit, rather than lowering them", () => {
    const { s, head } = notesSession();
    s.addModule({ ...at, moduleId: 'ps.chord', index: 0 });
    // A Subtractive at its default 6 voices in place of the fitted one: past the budget, refused.
    expect(() => s.replaceModule({ ...at, slotId: head, moduleId: 'ps.subtractive' })).toThrow(/laneBudget/);
    expect(voicesOf(s, head)).toBe(5);
  });
});
