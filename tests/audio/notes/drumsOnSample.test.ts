// @vitest-environment node
/**
 * A Drum Sequencer, rendered: the committed worklet runtime with a notes instrument (the test synth),
 * its drum player fed the way a notes unit feeds it (the transport, then the setup). Each hit sounds
 * on its sample, power off is silence, and two peers (one joining late) strike the same hits.
 */
import { describe, it, expect } from 'vitest';

import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { PS_TIME_MESSAGE_TYPE, barLength, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { DRUMS_MESSAGE_TYPE, DRUMS_READING_TYPE, type DrumsReading, type DrumsSetup } from '../../../src/audio/modules/engines/faust/drumPlayer';
import type { DrumHit } from '../../../src/rack/types';
import { CLIP_NOTES_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/clipPlayer';
import { BLOCK, createOfflineWorklet, firstSound } from './offlineWorklet';

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4), launchGridBars: 1, ...patch,
});

const setup = (hits: DrumHit[], patch: Partial<DrumsSetup> = {}): DrumsSetup => ({
  pattern: { v: 1, beats: [{ bars: 1, hits }] }, values: {}, seed: 7, slot: 3, dimension: 'II', bypass: false, ...patch,
});

function play(hits: DrumHit[], frames: number, patch: Partial<DrumsSetup> = {}) {
  const worklet = createOfflineWorklet(noteTest);
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport() });
  worklet.post({ type: DRUMS_MESSAGE_TYPE, drums: setup(hits, patch) });
  return { worklet, left: worklet.render(frames)[0] };
}

const hit = (voice: number, step: number, chance = 100): DrumHit => [voice, step, 100, chance, 1, 0];

describe('a drum beat, rendered', () => {
  it('strikes each hit on its sample: steps 6 000 frames apart at 120 BPM', () => {
    const one = play([hit(0, 0)], 64 * BLOCK).left;
    expect(firstSound(one)).toBe(0);
    const both = play([hit(0, 0), hit(1, 1)], 64 * BLOCK).left;
    expect(firstSound(both.map((sample, i) => sample - one[i]))).toBe(6000);
  });

  it('tells the main thread what it strikes, as the clip does: each hit\'s on and its off, for the screens', () => {
    const { worklet } = play([hit(0, 0), hit(1, 1)], 64 * BLOCK);
    const messages = (worklet.processor.port as unknown as { sent: Array<{ type: string; source?: string; notes: Array<{ op: string; time: number; id: string }> }> }).sent
      .filter((m) => m.type === CLIP_NOTES_MESSAGE_TYPE);
    // Tagged with the drums' source, so the main thread never takes them for the clip's.
    expect(messages.length).toBeGreaterThan(0);
    messages.forEach((m) => expect(m.source).toBe('drums'));
    const told = messages.flatMap((m) => m.notes);
    const ons = told.filter((n) => n.op === 'on');
    expect(ons.map((n) => n.time)).toEqual([0, 6000 / 48000]);
    // Every strike reports its off.
    ons.forEach((on) => expect(told.some((n) => n.op === 'off' && n.id === on.id && n.time > on.time)).toBe(true));
  });

  it('is silent while powered off', () => {
    const { left } = play([hit(0, 0), hit(1, 1)], 64 * BLOCK, { bypass: true });
    expect(firstSound(left)).toBe(-1);
  });

  it('plays the same on two peers with the same seed, chance included', () => {
    const hits = Array.from({ length: 16 }, (_, i) => hit(i % 4, i, 50));
    const a = play(hits, 200 * BLOCK).left;
    const b = play(hits, 200 * BLOCK).left;
    expect(b).toEqual(a);
    const other = play(hits, 200 * BLOCK, { seed: 8 }).left;
    expect(other).not.toEqual(a);
  });

  it('strikes the same hits on a peer that joins late, from its first block', () => {
    const hits = Array.from({ length: 16 }, (_, i) => hit(i % 3, i, 70));
    const struck = (worklet: ReturnType<typeof createOfflineWorklet>) => worklet.processor.port.sent
      .filter((m): m is DrumsReading => (m as { type?: string }).type === DRUMS_READING_TYPE)
      .flatMap((m) => m.hits);
    const early = play(hits, 400 * BLOCK).worklet;
    const late = createOfflineWorklet(noteTest);
    late.post({ type: PS_TIME_MESSAGE_TYPE, message: transport() });
    late.render(150 * BLOCK);
    const join = late.currentFrame;
    late.post({ type: DRUMS_MESSAGE_TYPE, drums: setup(hits) });
    late.render(250 * BLOCK);
    const after = (list: Array<[number, number]>) => list.filter(([, frame]) => frame >= join);
    expect(after(struck(late))).toEqual(after(struck(early)));
    expect(after(struck(late)).length).toBeGreaterThan(3);
  });
});
