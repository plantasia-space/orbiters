// @vitest-environment node
/**
 * A voices model on the Latent Generator: lines that see the previous note are drawn step by step and
 * fed back, chords become a held pad in C3 … B3, each voice goes where its route says (the first one
 * here by default, Off kept as Off), each dimension gets its voices as one clip, swing moves the lines'
 * off-beat 16ths only, and the 4-bar window plays whole.
 */
import { describe, it, expect } from 'vitest';
import {
  chordKeys, chordLoop, drawStep, drawTokens, mergeRepeats, stepLines, voiceSeed,
} from '../../../../src/audio/modules/midi-effects/latentGenerator/v1/voices';
import { HOLD, REST, random } from '../../../../src/audio/modules/midi-effects/latentGenerator/v1/decode';
import { clipLane } from '../../../../src/audio/notes/clock';
import { loopOnset } from '../../../../src/audio/modules/engines/faust/clockPlayer';
import { latentOf, routesValue, siblingDimension, stepsOf, voiceRoutes } from '../../../../src/audio/modules/midi-effects/latentGenerator/v1/loop';
import { clipOf, voiceClips } from '../../../../src/audio/models/latentPlayer';
import type { LatentVoiceReading } from '../../../../src/audio/modules/schema';

const VOCAB = 86;
/** Probabilities with all the weight on one token. */
const onehot = (token: number, n = VOCAB) => Float32Array.from({ length: n }, (_, i) => (i === token ? 1 : 0));
const VOICES = [{ id: 'drums', kind: 'drums' as const }, { id: 'chords', kind: 'chords' as const }, { id: 'bass', kind: 'line' as const }, { id: 'melody', kind: 'line' as const }];

describe('voices model decoding', () => {
  it('never holds after a rest (or at the start), and at 0 % takes the most likely', () => {
    const p = Float32Array.from({ length: VOCAB }, (_, i) => (i === HOLD ? 0.9 : i === 30 ? 0.1 : 0));
    expect(drawStep(p, 0, VOCAB, REST, 0, null, random(1))).toBe(30);
    expect(drawStep(p, 0, VOCAB, 30, 0, null, random(1))).toBe(HOLD);
  });

  it('draws rest / hold / note first, then which note (the split draw), seeded', () => {
    const p = Float32Array.from({ length: VOCAB }, (_, i) => (i === REST ? 0.5 : i >= 2 ? 0.5 / (VOCAB - 2) : 0));
    const a = Array.from({ length: 64 }, (_, s) => drawStep(p, 0, VOCAB, s ? 2 : REST, 0.8, 0.5, random(7 + s)));
    const b = Array.from({ length: 64 }, (_, s) => drawStep(p, 0, VOCAB, s ? 2 : REST, 0.8, 0.5, random(7 + s)));
    expect(a).toEqual(b);
    expect(a.some((t) => t === REST)).toBe(true);
    expect(a.some((t) => t >= 2)).toBe(true);
  });

  it('feeds each line its own drawn token back, the start token first', async () => {
    const seen: number[][] = [];
    // The model says: the next note is one up from the previous one (a start: note 10).
    const tokens = await stepLines(async (_step, prev) => {
      seen.push([...prev]);
      return prev.map((t) => onehot(t >= 86 ? 10 : t + 1));
    }, [{ id: 'bass', vocab: VOCAB, start: 86, decoding: {}, seed: 1 }, { id: 'melody', vocab: VOCAB, start: 86, decoding: {}, seed: 2 }], 4, 0);
    expect(seen[0]).toEqual([86, 86]);
    expect(tokens).toEqual([[10, 11, 12, 13], [10, 11, 12, 13]]);
    expect(seen[3]).toEqual([12, 12]);
  });

  it('holds a chord drawn again on the next beat, and spreads beats over the 16ths', () => {
    expect(mergeRepeats([12, 12, REST, 12, 20, 20])).toEqual([12, HOLD, REST, 12, 20, HOLD]);
    const probs = new Float32Array([...onehot(12, 212), ...onehot(12, 212), ...onehot(40, 212), ...onehot(HOLD, 212)]);
    const tokens = drawTokens(probs, 4, 212, {}, 0, 3);
    const chords = chordLoop(tokens, 4, {}, 0, 3);
    expect(chords.map(([s, len, token]) => [s, len, token])).toEqual([[0, 8, 12], [8, 8, 40]]);
  });

  it('voices a chord as a held pad around middle C: root position, the root in C3 … B3', () => {
    // token − 2 = (degree · 3 + alteration + 1) · 10 + quality: I maj, ii min7, ♭VII 7.
    const I = 2 + (0 * 3 + 1) * 10 + 0;
    const ii7 = 2 + (1 * 3 + 1) * 10 + 7;
    const bVII7 = 2 + (6 * 3 + 0) * 10 + 5;
    expect(chordKeys(I, 0, false, 0)).toEqual([48, 52, 55]);
    expect(chordKeys(ii7, 0, false, 0)).toEqual([50, 53, 57, 60]);
    // In A (root 9): ♭VII is G, kept in C3 … B3.
    expect(chordKeys(bVII7, 9, false, 0)).toEqual([55, 59, 62, 65]);
    expect(chordKeys(I, 0, false, -1)).toEqual([36, 40, 43]);
  });

  it('gives each voice its own seed', () => {
    expect(voiceSeed(5, 'bass')).not.toBe(voiceSeed(5, 'melody'));
    expect(voiceSeed(5, 'bass')).toBe(voiceSeed(5, 'bass'));
  });
});

describe('where each voice plays', () => {
  it('plays the first voice where the generator sits until routes are set', () => {
    expect(voiceRoutes(VOICES, '', 'I')).toEqual([
      { id: 'drums', to: 'I' }, { id: 'chords', to: null }, { id: 'bass', to: null }, { id: 'melody', to: null },
    ]);
  });

  it('reads routes as written, a voice not named or "-" Off, and keeps all Off as Off', () => {
    expect(voiceRoutes(VOICES, 'drums=I;bass=III;chords=-', 'I').map((r) => r.to)).toEqual(['I', null, 'III', null]);
    const off = routesValue(VOICES.map((v) => ({ id: v.id, to: null })));
    expect(off).toBe('drums=-;chords=-;bass=-;melody=-');
    expect(voiceRoutes(VOICES, off, 'I').every((r) => r.to === null)).toBe(true);
  });

  it('finds a dimension of the same body by its numeral', () => {
    expect(siblingDimension('EW::I', 'III')).toBe('EW::III');
    expect(siblingDimension('II', 'I')).toBe('I');
  });

  it('gives each dimension its voices as one clip, lines swung, drums alone marked as drums', () => {
    const voices: LatentVoiceReading[] = [
      { id: 'drums', name: 'Drums', kind: 'drums', to: 'II', loop: { kind: 'drums', hits: [[0, 0, 100]] } },
      { id: 'chords', name: 'Chords', kind: 'chords', to: 'III', loop: { kind: 'melody', notes: [[0, 16, 60, 90], [0, 16, 64, 90]] } },
      { id: 'bass', name: 'Bass', kind: 'line', to: 'III', loop: { kind: 'melody', notes: [[3, 1, 40, 100]] } },
      { id: 'melody', name: 'Melody', kind: 'line', to: null, loop: { kind: 'melody', notes: [[0, 1, 72, 100]] } },
    ];
    const clips = voiceClips(voices, { length: 4 }, null, 'EW::I', 64, -1 / 3);
    expect([...clips.keys()].sort()).toEqual(['II', 'III']);
    expect(clips.get('II')!.drums).toBe(true);
    expect(clips.get('II')!.clip.dimension).toBe('EW::II');
    const iii = clips.get('III')!;
    expect(iii.drums).toBe(false);
    expect(iii.clip.notes.map((n) => n.pitch).sort()).toEqual([40, 60, 64]);
    // One grid for every dimension: each step a playing voice starts on (the melody is Off).
    expect(iii.clip.grid).toEqual([0, 3])
    expect(clips.get('II')!.clip.grid).toEqual([0, 3])
    // The clock reads a note's step, and a drum's lane, from its id: drums keep theirs as made.
    expect(clips.get('II')!.clip.notes.map((n) => clipLane(n.id))).toEqual([0])
    expect(iii.clip.notes.every((n) => n.id.split('.')[0] === String(n.pitch === 40 ? 3 : 0))).toBe(true)
    // The bass on the 16th before a beat is swung; the chords stay straight.
    expect(iii.clip.notes.find((n) => n.pitch === 40)!.start).toBeCloseTo((3 - 1 / 3) / 4);
    expect(iii.clip.notes.find((n) => n.pitch === 60)!.start).toBe(0);
  });
});

describe('the 4-bar window and swing', () => {
  it('plays all 64 steps of a voices model, 32 of a one-voice model', () => {
    expect(stepsOf({ length: 4 }, 64)).toBe(64);
    expect(stepsOf({ length: 4 })).toBe(32);
    const loop = { kind: 'melody' as const, notes: [[0, 4, 60, 100], [48, 4, 62, 100]] as const };
    expect(latentOf({ length: 4 }, { state: 'ready', loop, steps: 64 }).loop).toEqual(loop);
    expect(clipOf(loop, { length: 4 }, null, '', 64)?.loopLength).toBe(16);
  });

  it('moves a line\'s note starting or ending on the 16th before a beat by the model\'s swing', () => {
    const loop = { kind: 'melody' as const, notes: [[2, 1, 60, 100], [3, 1, 62, 100], [4, 2, 64, 100]] as const };
    const swung = clipOf(loop, { length: 4 }, null, '', 64, -1 / 3)!.notes;
    // A 16th is a quarter beat: step 3 starts at (3 − ⅓) / 4; the note before it ends there.
    expect(swung[0].length).toBeCloseTo((3 - 1 / 3 - 2) / 4);
    expect(swung[1].start).toBeCloseTo((3 - 1 / 3) / 4);
    expect(swung[2].start).toBeCloseTo(1);
    const straight = clipOf(loop, { length: 4 }, null, '', 64)!.notes;
    expect(straight[1].start).toBeCloseTo(0.75);
  });
});

describe('a voices model under a clock', () => {
  it('counts hits on its shared grid: a step where this dimension rests strikes nothing', () => {
    const clip = { notes: [{ id: '0.40.bass', pitch: 40, start: 0, length: 0.25, velocity: 1, chance: 1 }], loopStart: 0, loopLength: 4, looping: true, seed: 0, dimension: 'II', grid: [0, 3] };
    const hit = (count: number) => loopOnset(clip, { frame: 0, slot: -1, hit: count, count, span: 0.5, tick: 0, origin: 0, gated: 0 }, 1000, `h${count}`);
    expect(hit(0).filter((op) => op.op === 'on').map((op) => (op as { pitch: number }).pitch)).toEqual([40]);
    expect(hit(1)).toEqual([]);
    expect(hit(2).filter((op) => op.op === 'on')).toHaveLength(1);
  });
});
