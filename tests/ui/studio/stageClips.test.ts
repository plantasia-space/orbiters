/**
 * A dimension's clips in the Studio: each edit is one undo step, a launch named is one, and the
 * launcher's write once it is made is none of its own (undoing the tap takes both back).
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { clipsOf, startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { madeLaunch } from '../../../src/rack/clipSet';
import { pickClip } from '../../../src/audio/notes/clipLauncher';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

const session = () =>
  createStudioSession({ initialDoc: { ...docWithBodies('Clips'), rack: withBodies(startingRack()) }, persist: vi.fn() });
const clips = (s: ReturnType<typeof session>) => clipsOf(s.getDoc().rack, 'world', 'I');
const note = (pitch: number) => ({ notes: [{ id: `n${pitch}`, pitch, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 });

describe('clips in the Studio', () => {
  it('a clip drawn into a place, a launch and its making: one step each but the making', () => {
    const s = session();
    s.setClip({ body: 'world', dimension: 'I', clip: note(60) }, 'commit');
    s.setClip({ body: 'world', dimension: 'I', clip: { ...note(62), name: 'Verse' }, place: 2 }, 'commit');
    expect(clips(s).clips.map((c) => c?.name ?? null)).toEqual([null, null, 'Verse']);
    // An edit with no name keeps the place's.
    s.setClip({ body: 'world', dimension: 'I', clip: note(64), place: 2 }, 'commit');
    expect(clips(s).clips[2]).toMatchObject({ name: 'Verse', notes: [{ pitch: 64 }] });

    const tapped = pickClip(clips(s), 2, { running: true, beats: 5, launchGridBars: 1 });
    s.setClips({ body: 'world', dimension: 'I', clips: tapped }, 'commit');
    expect(clips(s)).toMatchObject({ playing: 0, next: 2, at: 8 });
    s.setClips({ body: 'world', dimension: 'I', clips: madeLaunch(clips(s)), launch: true }, 'commit');
    expect(clips(s)).toMatchObject({ playing: 2, launched: { at: 8, start: 0 } });
    expect('next' in clips(s)).toBe(false);

    // Undoing the tap takes the making back with it.
    s.undo();
    expect(clips(s).playing).toBe(0);
    expect('next' in clips(s)).toBe(false);
    s.undo();
    expect(clips(s).clips[2]?.notes[0].pitch).toBe(62);
  });

  it('a scene launched in two lanes (one turn: previews, then the last one\'s commit) is one undo step', () => {
    const s = session();
    s.setClip({ body: 'world', dimension: 'I', clip: note(60), place: 1 }, 'commit');
    s.setClip({ body: 'world', dimension: 'II', clip: note(62), place: 1 }, 'commit');
    const at = { running: true, beats: 5, launchGridBars: 1 };
    const lane = (d: 'I' | 'II') => clipsOf(s.getDoc().rack, 'world', d);
    s.setClips({ body: 'world', dimension: 'I', clips: pickClip(lane('I'), 1, at), turn: 'grid' }, 'preview');
    s.setClips({ body: 'world', dimension: 'II', clips: pickClip(lane('II'), 1, at), turn: 'grid' }, 'commit');
    expect([lane('I').next, lane('II').next]).toEqual([1, 1]);
    s.undo();
    expect(['next' in lane('I'), 'next' in lane('II')]).toEqual([false, false]);
    expect(lane('II').clips[1]?.notes[0].pitch).toBe(62);
  });

  it('refuses a clip set over the notes a dimension holds', () => {
    const s = session();
    const big = { notes: Array.from({ length: 4000 }, (_, i) => ({ id: `n${i}`, pitch: 60, start: i / 4, length: 0.25, velocity: 100 })), loopStart: 0, loopLength: 4 };
    expect(() => s.setClips({ body: 'world', dimension: 'I', clips: { v: 1, clips: [big, big, big, big, big], playing: 0 } }, 'commit')).toThrow();
    expect(clips(s).clips).toHaveLength(1);
  });
});
