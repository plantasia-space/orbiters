import { describe, expect, it } from 'vitest';

import { createPlayHistory, type HistoryVoice } from '../../src/ui/react/engine/playHistory';
import { withClips, type NoteClipSet } from '../../src/rack/clipSet';
import type { NoteClip } from '../../src/rack/types';

const clip = (name: string, pitch: number): NoteClip => ({ notes: [{ id: name, pitch, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4, name });

/** A voice holding only clip sets, written as the grid writes them. */
function voiceWith(sets: Record<string, NoteClipSet>): HistoryVoice {
  const modules = {
    getClips: (dimension: string) => sets[dimension],
    setClipSets: (changes: readonly { dimensionId: string; clips: readonly (NoteClip | null)[]; playing?: number | null }[]) => {
      for (const { dimensionId, clips, playing } of changes) sets[dimensionId] = withClips(sets[dimensionId], clips, playing);
      return true;
    },
  };
  return { modules, waveformData: {}, deck: {} } as unknown as HistoryVoice;
}

describe('a clip grid edit in play', () => {
  it('a clip moved from World I to World II is one undo step, and comes back playing where it was', () => {
    const bass = clip('Bass', 48);
    const sets: Record<string, NoteClipSet> = {
      'EW::I': { v: 1, clips: [bass], playing: 0 },
      'EW::II': { v: 1, clips: [], playing: null },
    };
    const voice = voiceWith(sets);
    const history = createPlayHistory(() => voice);
    const piece = { kind: 'clips' as const, dimensions: ['EW::I', 'EW::II'] };

    history.edit(piece, false, () => voice.modules.setClipSets([
      { dimensionId: 'EW::I', clips: [null] },
      { dimensionId: 'EW::II', clips: [bass] },
    ]));
    expect(sets['EW::I'].clips).toEqual([]);
    expect(sets['EW::I'].playing).toBeNull();
    expect(sets['EW::II'].clips[0]?.name).toBe('Bass');

    expect(history.undo()).toBe(true);
    expect(sets['EW::I'].clips[0]?.name).toBe('Bass');
    // The lane the move stopped plays again.
    expect(sets['EW::I'].playing).toBe(0);
    expect(sets['EW::II'].clips).toEqual([]);
    expect(history.state().canUndo).toBe(false);

    expect(history.redo()).toBe(true);
    expect(sets['EW::II'].clips[0]?.name).toBe('Bass');
  });

  it('a clip that keeps playing while it moves goes on playing after the undo', () => {
    const a = clip('A', 60);
    const b = clip('B', 62);
    const sets: Record<string, NoteClipSet> = { 'EW::I': { v: 1, clips: [a, b], playing: 1 } };
    const voice = voiceWith(sets);
    const history = createPlayHistory(() => voice);
    const piece = { kind: 'clips' as const, dimensions: ['EW::I'] };

    history.edit(piece, false, () => voice.modules.setClipSets([{ dimensionId: 'EW::I', clips: [b, a] }]));
    expect(sets['EW::I'].playing).toBe(0);
    history.undo();
    expect(sets['EW::I'].clips.map((c) => c?.name)).toEqual(['A', 'B']);
    expect(sets['EW::I'].playing).toBe(1);
  });
});

describe('an undo step of the clip grid', () => {
  it('survives a launch made since: what plays is no change to the clips', () => {
    const a = clip('A', 60);
    const b = clip('B', 62);
    const sets: Record<string, NoteClipSet> = { 'EW::I': { v: 1, clips: [a, b], playing: 0 } };
    const voice = voiceWith(sets);
    const history = createPlayHistory(() => voice);
    history.edit({ kind: 'clips', dimensions: ['EW::I'] }, false, () => voice.modules.setClipSets([{ dimensionId: 'EW::I', clips: [a, null] }]));
    sets['EW::I'] = { ...sets['EW::I'], playing: null };
    expect(history.undo()).toBe(true);
    expect(sets['EW::I'].clips.map((c) => c?.name)).toEqual(['A', 'B']);
  });
});

describe('a REC take in play', () => {
  it('ending a take that wrote two dimensions is one undo step, and one redo', () => {
    const sets: Record<string, NoteClipSet> = {
      'EW::I': { v: 1, clips: [clip('A', 60)], playing: 0 },
      'EW::II': { v: 1, clips: [clip('B', 62)], playing: 0 },
    };
    const voice = voiceWith(sets);
    const history = createPlayHistory(() => voice);
    const write = (dimensionId: string, c: NoteClip) => history.edit({ kind: 'clips', dimensions: [dimensionId] }, false, () => voice.modules.setClipSets([{ dimensionId, clips: [c] }]));
    history.group(() => {
      write('EW::I', clip('A2', 61));
      write('EW::II', clip('B2', 63));
    });
    expect(history.undo()).toBe(true);
    expect(sets['EW::I'].clips[0]?.name).toBe('A');
    expect(sets['EW::II'].clips[0]?.name).toBe('B');
    expect(history.state().canUndo).toBe(false);
    expect(history.redo()).toBe(true);
    expect([sets['EW::I'].clips[0]?.name, sets['EW::II'].clips[0]?.name]).toEqual(['A2', 'B2']);
  });
});
