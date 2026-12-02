import { describe, expect, it } from 'vitest';
import { clipHitsBetween, clipLane, clipMoment, clockInMode, drumHitsBefore, drumHitsBetween, fewLanes, formatClock, onSteps, parseClock, stepsHitBeats, toggleClockLane, type ClockLanes } from '../../../src/audio/notes/clock';
import { stepEvent } from '../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import { noteValueIndex } from '../../../src/audio/notes/timing';
import { patternKey } from '../../../src/rack/stepPatterns';
import { ClipPlayer, type ClipProgram } from '../../../src/audio/modules/engines/faust/clipPlayer';
import { ClockPlayer, LATENT_CLOCK_SLOT, loopOnset, type ClockSetup, type ClockWrite } from '../../../src/audio/modules/engines/faust/clockPlayer';
import { beatsAt, loopWrapFrames, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { DrumPlayer } from '../../../src/audio/modules/engines/faust/drumPlayer';
import { DEFAULT_PATTERN, drumParams, drumProgram } from '../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import type { DrumHit, DrumPattern, ParamValues } from '../../../src/rack/types';

const SR = 48000;
const BLOCK = 128;
/** 120 BPM: a sixteenth is 6 000 frames. */
const STEP = 6000;
const KICK = 0;
const HAT = 4;

const transport = (positionBeats: number, atFrame: number, extra: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats, beatsPerSec: 2, loop: null, atFrame, tempoBpm: 120, bar: { n: 4, d: 1 }, ...extra,
});

const setup = (voices: number[], pattern: DrumPattern = DEFAULT_PATTERN, values: ParamValues = {}, anchors: Array<[number, number]> = [[0, 0]]): ClockSetup => ({
  lead: { kind: 'drums', drums: { pattern, values, seed: 4242, slot: 77, dimension: 'III', bypass: false } }, lanes: voices, fallbackBeats: 0.25, windowBeats: 0, anchors,
});

/** The clock's writes from `from` to `to` (frames), block by block. */
/** The clock's writes for frames [from, to), its priming write (clocked, no hit yet) left out unless asked. */
function run(clock: ClockPlayer, from: number, to: number, primes = false): ClockWrite[] {
  const writes: ClockWrite[] = [];
  for (let f = from; f < to; f += BLOCK) writes.push(...clock.block(f, BLOCK, SR));
  return primes ? writes : writes.filter((w) => !w.prime);
}

/** A clock on `voices`, the transport running from beat `at`, from frame 0. */
function clockAt(voices: number[], positionBeats = 0, pattern?: DrumPattern, values?: ParamValues, anchors?: Array<[number, number]>): ClockPlayer {
  const clock = new ClockPlayer();
  clock.receiveTransport(transport(positionBeats, 0));
  clock.receive({ type: 'ps-clock', slot: 0, clock: setup(voices, pattern, values, anchors) }, 0);
  return clock;
}

describe('the clock value', () => {
  it('reads and writes `<dimension>:<voices>`, 1-based, and `notes`', () => {
    expect(parseClock('III:1,5')).toEqual({ dimension: 'III', lanes: [0, 4], mode: 'step' });
    expect(parseClock('moon:II:notes')).toEqual({ dimension: 'moon:II', lanes: 'notes', mode: 'step' });
    expect(parseClock('')).toBeNull();
    expect(parseClock('III:')).toBeNull();
    expect(formatClock({ dimension: 'III', lanes: [0, 4] })).toBe('III:1,5');
  });

  it('Play on hits rides along as `/gate`, through a lane tap and back', () => {
    expect(parseClock('III:1,5/gate')).toEqual({ dimension: 'III', lanes: [0, 4], mode: 'gate' });
    expect(parseClock('II:notes/gate')).toEqual({ dimension: 'II', lanes: 'notes', mode: 'gate' });
    expect(clockInMode('III:1,5', 'gate')).toBe('III:1,5/gate');
    expect(clockInMode('III:1,5/gate', 'step')).toBe('III:1,5');
    expect(toggleClockLane('III:1/gate', 'III', 4)).toBe('III:1,5/gate');
    expect(toggleClockLane('III:1/gate', 'III', 0)).toBe('');
  });

  it('a tap adds a lane, another takes it away, the last one off goes back to the note value', () => {
    expect(toggleClockLane('', 'III', 0)).toBe('III:1');
    expect(toggleClockLane('III:1', 'III', 4)).toBe('III:1,5');
    expect(toggleClockLane('III:1,5', 'III', 0)).toBe('III:5');
    expect(toggleClockLane('III:5', 'III', 4)).toBe('');
    // Another dimension's lane starts afresh.
    expect(toggleClockLane('III:1,5', 'II', 2)).toBe('II:3');
  });
});

describe('the clock on the audio thread', () => {
  it('on the Kick: a hit on every beat, counted from beat 0, a span of a beat, the hit\'s tick', () => {
    const writes = run(clockAt([KICK]), 0, 8 * 4 * STEP - STEP / 2);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(writes.map((w) => w.frame)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((n) => n * 4 * STEP));
    expect(writes.every((w) => w.span === 1)).toBe(true);
    expect(writes.map((w) => w.tick)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((n) => n * 24));
    // The hit number rises on every hit: the step strikes.
    expect(new Set(writes.map((w) => w.hit)).size).toBe(8);
  });

  it('on Kick + Open hat: walks faster where the hats are, each span to the next hit', () => {
    const writes = run(clockAt([KICK, HAT]), 0, 16 * STEP);
    expect(writes.map((w) => Math.round(w.frame / STEP))).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(writes.every((w) => w.span === 0.5)).toBe(true);
  });

  it('a seek and a late joiner land on the step a continuous run plays there', () => {
    const continuous = run(clockAt([KICK, HAT]), 0, 3 * 16 * STEP).filter((w) => w.frame >= 2 * 16 * STEP);
    // Joined at bar 3, the main thread's count there (8 hits a bar) handed over.
    const joined = run(clockAt([KICK, HAT], 8, undefined, undefined, [[0, 0], [8, 16]]), 0, 16 * STEP);
    expect(joined.map((w) => w.count)).toEqual(continuous.map((w) => w.count));
    // A seek: a new epoch, back to bar 2; the count from there is the main thread's again.
    const clock = clockAt([KICK, HAT], 0, undefined, undefined, [[0, 0], [4, 8]]);
    run(clock, 0, 24 * STEP);
    clock.receiveTransport(transport(4, 24 * STEP, { epoch: 2 }));
    expect(run(clock, 24 * STEP, 30 * STEP - STEP / 2).map((w) => w.count)).toEqual([8, 9, 10]);
  });

  it('counts what the drums really play: a hit Chance drops is no step, and the count from beat 0 agrees', () => {
    const hits: DrumHit[] = [0, 2, 4, 6, 8, 10, 12, 14].map((step) => [KICK, step, 100, 50, 1, 0]);
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits }] };
    const writes = run(clockAt([KICK], 0, pattern), 0, 8 * 16 * STEP);
    // About half the hits play: the follower walks only on those.
    expect(writes.length).toBeGreaterThan(20);
    expect(writes.length).toBeLessThan(44);
    const params = drumParams({});
    const source = { program: drumProgram(pattern, params.pads), params, context: { seed: 4242, slot: 77 }, voices: new Set([KICK]) };
    // Hit n is step n, and n is the count of hits before it from beat 0, whoever counts.
    for (const w of writes) expect(w.count).toBe(drumHitsBefore(source, w.frame / STEP));
  });

  it('voices striking together are one hit, and the count from beat 0 agrees, a mute included', () => {
    const SNARE = 1;
    // Kick on every beat, Snare on 2 and 4: they strike together twice a bar.
    const writes = run(clockAt([KICK, SNARE]), 0, 2 * 16 * STEP);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const counted = (values: ParamValues) => {
      const params = drumParams(values);
      return { program: drumProgram(DEFAULT_PATTERN, params.pads), params, context: { seed: 4242, slot: 77 }, voices: new Set([KICK, SNARE]) };
    };
    for (const w of writes) expect(w.count).toBe(drumHitsBefore(counted({}), w.frame / STEP));
    // The Kick muted: the Snare alone, counted the same way by both threads.
    const muted = { mute01: 'on' };
    const alone = run(clockAt([KICK, SNARE], 0, undefined, muted), 0, 2 * 16 * STEP);
    expect(alone.map((w) => w.frame / STEP)).toEqual([4, 12, 20, 28]);
    for (const w of alone) expect(w.count).toBe(drumHitsBefore(counted(muted), w.frame / STEP));
  });

  it('a seek far from any count waits for the main thread instead of scanning, then counts on', () => {
    const clock = new ClockPlayer();
    clock.receiveTransport(transport(0, 0));
    clock.receive({ type: 'ps-clock', slot: 0, clock: { ...setup([KICK]), anchorsEpoch: 1 } }, 0);
    run(clock, 0, 8 * STEP);
    // A jump to bar 101: the counts it holds were made for the epoch before.
    clock.receiveTransport(transport(400, 8 * STEP, { epoch: 2 }));
    expect(run(clock, 8 * STEP, 16 * STEP)).toEqual([]);
    // The new counts arrive (400 hits before beat 400): the kicks on beats 402 and 403 count on from them.
    clock.receive({ type: 'ps-clock', slot: 0, anchors: [[400, 400]], anchorsEpoch: 2 }, 16 * STEP);
    expect(run(clock, 16 * STEP, 24 * STEP).map((w) => w.count)).toEqual([402, 403]);
  });

  it('inside a loop it folds back with the beat: the count since beat 0 at the folded place', () => {
    const clock = new ClockPlayer();
    clock.receiveTransport(transport(0, 0, { loop: { start: 0, end: 4 } }));
    clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK]) }, 0);
    const writes = run(clock, 0, 3 * 16 * STEP);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
    // The span reaches through the wrap: from the last beat to the loop's start is a beat.
    expect(writes.every((w) => w.span === 1)).toBe(true);
  });

  it('a one-beat loop and a half-beat loop count their hit on every pass', () => {
    for (const end of [1, 0.5]) {
      const clock = new ClockPlayer();
      clock.receiveTransport(transport(0, 0, { loop: { start: 0, end } }));
      clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK]) }, 0);
      expect(run(clock, 0, 16 * STEP)).toHaveLength(4 / end);
    }
  });

  it('a loop counts every pass while the transport sends fresh messages (same epoch, the position folded)', () => {
    const clock = new ClockPlayer();
    clock.receiveTransport(transport(0, 0, { loop: { start: 0, end: 4 } }));
    clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK], { v: 1, beats: [{ bars: 1, hits: [[KICK, 0, 100, 100, 1, 0]] }] }) }, 0);
    const writes: ClockWrite[] = [];
    // A fresh message every two beats, as the feed posts them, its position folded into the loop.
    for (let beat = 0; beat < 16; beat += 2) {
      if (beat) clock.receiveTransport(transport(beat % 4, beat * 4 * STEP, { loop: { start: 0, end: 4 } }));
      writes.push(...run(clock, beat * 4 * STEP, (beat + 2) * 4 * STEP));
    }
    expect(writes.map((w) => w.frame / (16 * STEP))).toEqual([0, 1, 2, 3]);
  });

  it('a one-bar loop with one hit counts it on every pass', () => {
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits: [[KICK, 0, 100, 100, 1, 0]] }] };
    const clock = new ClockPlayer();
    clock.receiveTransport(transport(0, 0, { loop: { start: 0, end: 4 } }));
    clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK], pattern) }, 0);
    expect(run(clock, 0, 4 * 16 * STEP).map((w) => w.frame / (16 * STEP))).toEqual([0, 1, 2, 3]);
  });

  it('counts add up across any beat, with notes Human pulls early or late: a step is counted at its place on the grid', () => {
    const SNARE = 1;
    // On step 4, the Snare 30 % early and the Kick 10 % late; on step 9, the Snare 40 % late alone.
    const hits: DrumHit[] = [[KICK, 0, 100, 100, 1, 0], [SNARE, 4, 100, 100, 1, -30], [KICK, 4, 100, 100, 1, 10], [SNARE, 9, 100, 100, 1, 40]];
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits }] };
    const params = drumParams({});
    const source = { program: drumProgram(pattern, params.pads), params, context: { seed: 4242, slot: 77 }, voices: new Set([KICK, SNARE]) };
    for (let a = 0; a <= 16; a += 0.1) expect(drumHitsBefore(source, a) + drumHitsBetween(source, a, 32)).toBe(drumHitsBefore(source, 32));
    // Live, each step strikes once, at its first note, numbered as the count from beat 0 says for its step.
    const writes = run(clockAt([KICK, SNARE], 0, pattern), 0, 32 * STEP);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3, 4, 5]);
    for (const w of writes) expect(w.count).toBe(drumHitsBefore(source, Math.round(w.frame / STEP)));
  });

  it("a first step whose earliest note is pulled before beat 0 (never played) still counts as hit 0", () => {
    const SNARE = 1;
    const hits: DrumHit[] = [[SNARE, 0, 100, 100, 1, -30], [KICK, 0, 100, 100, 1, 0], [KICK, 4, 100, 100, 1, 0]];
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits }] };
    expect(run(clockAt([KICK, SNARE], 0, pattern), 0, 8 * STEP).map((w) => w.count)).toEqual([0, 1]);
  });

  it("in a transport loop, a first step whose voice Human pulls before the wrap is one hit with the rest of the step after it", () => {
    const SNARE = 1;
    const hits: DrumHit[] = [[SNARE, 0, 100, 100, 1, -30], [KICK, 0, 100, 100, 1, 0], [KICK, 8, 100, 100, 1, 0]];
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits }] };
    const clock = new ClockPlayer();
    clock.receiveTransport(transport(0, 0, { loop: { start: 0, end: 4 } }));
    clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK, SNARE], pattern) }, 0);
    const writes = run(clock, 0, 12 * 16 * STEP / 4 - STEP);
    // Each pass: step 8 (beat 2), then step 0's Snare at 3.925 (the next pass's first step; its Kick after the wrap joins it).
    const atBeat = writes.map((w) => Math.round((w.frame / (4 * STEP)) * 1000) / 1000);
    expect(atBeat.filter((b) => b % 4 === 0).filter((b) => b > 0)).toEqual([]);
    expect(writes.filter((w) => Math.abs((w.frame / (4 * STEP)) % 4 - 3.925) < 0.01).map((w) => w.count)).toEqual([0, 0]);
  });

  it("a step's late strike crossed by the next step's early one: each counts as the main thread counts its step", () => {
    const hits: DrumHit[] = [[KICK, 0, 100, 100, 1, 0], [KICK, 4, 100, 100, 1, 80], [KICK, 5, 100, 100, 1, -30], [KICK, 8, 100, 100, 1, 0], [KICK, 12, 100, 100, 1, 0]];
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits }] };
    expect(run(clockAt([KICK], 0, pattern), 0, 14 * STEP).map((w) => w.count)).toEqual([0, 2, 1, 3, 4]);
  });

  describe('drums under a transport loop', () => {
    const looping = (pattern: DrumPattern, loop: { start: number; end: number }, voices = [KICK]) => {
      const clock = new ClockPlayer();
      clock.receiveTransport(transport(loop.start, 0, { loop }));
      clock.receive({ type: 'ps-clock', slot: 0, clock: setup(voices, pattern, {}, [[loop.start, 0]]) }, 0);
      return clock;
    };
    const bar = (hits: DrumHit[]): DrumPattern => ({ v: 1, beats: [{ bars: 1, hits }] });

    it('a loop ending off the step grid: a step inside it is never folded', () => {
      const writes = run(looping(bar([[KICK, 0, 100, 100, 1, 0], [KICK, 8, 100, 100, 1, 0], [KICK, 14, 100, 100, 1, 0]]), { start: 0, end: 3.6 }), 0, 3 * 3.6 * 4 * STEP - STEP / 4);
      expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2]);
    });

    it("a loop whose start step plays other voices than its end step: an early strike at the end counts where it plays", () => {
      const writes = run(looping(bar([[KICK, 5, 100, 100, 1, 0], [KICK, 6, 100, 100, 1, 0], [KICK, 8, 100, 100, 1, -30]]), { start: 1, end: 2 }), 0, 3 * 4 * STEP - STEP / 8);
      expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2]);
    });

    it('a two-bar beat in a one-bar loop: a strike pulled before the wrap and the loop start\'s own strike after it are two hits', () => {
      const pattern: DrumPattern = { v: 1, beats: [{ bars: 2, hits: [[KICK, 0, 100, 100, 1, 0], [KICK, 8, 100, 100, 1, 0], [KICK, 16, 100, 100, 1, -30], [KICK, 24, 100, 100, 1, 0]] }] };
      const writes = run(looping(pattern, { start: 0, end: 4 }), 0, 2 * 16 * STEP - STEP / 2);
      const at = writes.map((w) => Math.round((w.frame / STEP) * 100) / 100);
      // Each pass plays bar 1 and bar 2's first Kick pulled before the wrap; after it, bar 1's own first Kick.
      expect(at).toEqual([0, 8, 15.7, 16, 24]);
    });

    it('the follower strikes on every strike the drums play in a loop, Human at full, whatever the seed and the tempo', () => {
      const pattern = bar([0, 4, 8, 12].map((step): DrumHit => [KICK, step, 100, 100, 1, 0]));
      for (const bpm of [120, 110]) {
        const beatsPerSec = bpm / 60;
        const frames = 3 * 4 * (SR / beatsPerSec);
        for (let seed = 1; seed <= 40; seed += 1) {
          const lead = new DrumPlayer();
          const drums = { pattern, values: { human: 100 }, seed, slot: 77, dimension: 'III', bypass: false };
          lead.receive(transport(0, 0, { loop: { start: 0, end: 4 }, beatsPerSec, tempoBpm: bpm }));
          lead.setDrums(drums, 0);
          const played: number[] = [];
          for (let f = 0; f < frames; f += BLOCK) played.push(...lead.block(f, BLOCK, SR).strikes.filter((st) => st.voice === KICK).map((st) => st.frame));
          const clock = new ClockPlayer();
          clock.receiveTransport(transport(0, 0, { loop: { start: 0, end: 4 }, beatsPerSec, tempoBpm: bpm }));
          clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'drums', drums }, lanes: [KICK], fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0]] } }, 0);
          const struck = run(clock, 0, frames).map((w) => w.frame);
          expect(struck, `${bpm} bpm, seed ${seed}`).toEqual(played);
        }
      }
    });

    it('a folded first step spans to the next step, past its own strikes after the wrap', () => {
      const SNARE = 1;
      const clock = looping(bar([[SNARE, 0, 100, 100, 1, -30], [KICK, 0, 100, 100, 1, 0], [KICK, 8, 100, 100, 1, 0]]), { start: 0, end: 4 }, [KICK, SNARE]);
      const folded = run(clock, 0, 16 * STEP).find((w) => Math.abs(w.frame / (4 * STEP) - 3.925) < 0.01)!;
      expect(folded.span).toBeCloseTo(2.075, 3);
    });
  });

  it('no hit within two bars: the span is the follower\'s note value', () => {
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 4, hits: [[KICK, 0, 100, 100, 1, 0]] }] };
    const writes = run(clockAt([KICK], 0, pattern), 0, 4 * STEP);
    expect(writes).toHaveLength(1);
    expect(writes[0].span).toBe(0.25);
  });

  it('the source powered off: the span reads 0 once (the note value), and its hits clock again when it is back', () => {
    const clock = clockAt([KICK]);
    run(clock, 0, 4 * STEP);
    clock.receive({ type: 'ps-clock', slot: 0, bypass: true }, 4 * STEP);
    const off = run(clock, 4 * STEP, 12 * STEP);
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ frame: 4 * STEP, slot: 0, span: 0 });
    clock.receive({ type: 'ps-clock', slot: 0, bypass: false }, 12 * STEP);
    expect(run(clock, 12 * STEP, 20 * STEP - STEP / 2).map((w) => w.count)).toEqual([3, 4]);
  });

  it('no clock any more: the span reads 0 on the next block', () => {
    const clock = clockAt([KICK]);
    run(clock, 0, STEP);
    clock.receive({ type: 'ps-clock', slot: 0, clock: null }, STEP);
    // The hit number stays where it was: only a new one strikes a step.
    expect(run(clock, STEP, 2 * STEP)).toEqual([{ frame: STEP, slot: 0, hit: 1, count: 0, span: 0, tick: 0, origin: 0, gated: 0 }]);
  });

  it('a clock set again counts its hit numbers on, so its first hit still strikes', () => {
    const clock = clockAt([KICK]);
    const before = run(clock, 0, STEP).filter((write) => write.span > 0);
    expect(before.map((write) => write.hit)).toEqual([1]);
    clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK]) }, STEP);
    const after = run(clock, STEP, 8 * 4 * STEP).filter((write) => write.span > 0);
    expect(after[0]?.hit).toBe(2);
  });
});

describe('the clock words', () => {
  it('names at most so many lanes, then how many more', () => {
    expect(fewLanes('Kick', 2)).toBe('Kick');
    expect(fewLanes('Kick+Closed', 2)).toBe('Kick+Closed');
    expect(fewLanes('Kick+Closed+Open+Snare', 2)).toBe('Kick+Closed +2');
    expect(fewLanes('Kick+Closed+Open', 1)).toBe('Kick +2');
  });
});

describe('the clock on other sources', () => {
  /** A clock on any lead, the transport running from beat 0. */
  const clockOn = (lead: ClockSetup['lead'], lanes: ClockLanes, anchors: Array<[number, number]> = [[0, 0]], positionBeats = 0) => {
    const clock = new ClockPlayer();
    clock.receiveTransport(transport(positionBeats, 0));
    clock.receive({ type: 'ps-clock', slot: 0, clock: { lead, lanes, fallbackBeats: 0.25, windowBeats: 0, anchors } }, 0);
    return clock;
  };
  const steps = (values: ParamValues) => ({ kind: 'steps' as const, steps: { values, seed: 4242, slot: 0, bypass: false } });
  const clip = (notes: Array<[id: string, start: number]>, loopLength = 4): ClipProgram => ({
    notes: notes.map(([id, start]) => ({ id, pitch: 60, start, length: 0.25, velocity: 1, chance: 1 })),
    loopStart: 0, loopLength, looping: true, seed: 0, dimension: 'II',
  });
  const hits = (writes: ClockWrite[]) => writes.filter((w) => w.span > 0);

  it('a Step Sequencer leads with every step it plays, on its own Rate', () => {
    const allOn = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [patternKey('on', i), 1]));
    const writes = hits(run(clockOn(steps({ ...allOn, rate: noteValueIndex('1/8') }), 'notes'), 0, 8 * STEP));
    expect(writes.map((w) => Math.round(w.frame / STEP))).toEqual([0, 2, 4, 6]);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3]);
    expect(writes.every((w) => Math.abs(w.span - 0.5) < 1e-9)).toBe(true);
  });

  it('a step that rests is no hit: the span reaches the next one that plays', () => {
    const values = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [patternKey('on', i), i % 4 === 0 ? 1 : 0]));
    const writes = hits(run(clockOn(steps(values), 'notes'), 0, 8 * STEP));
    expect(writes.map((w) => Math.round(w.frame / STEP))).toEqual([0, 4]);
    expect(writes[0].span).toBeCloseTo(1, 9);
    // Main and audio thread count the same.
    expect(stepsHitBeats({ values, seed: 4242, slot: 0, bypass: false }, { n: 4, d: 1 }, 0, 4)).toEqual([0, 1, 2, 3]);
  });

  it('a clip leads with every note it starts, its loop repeating', () => {
    const writes = hits(run(clockOn({ kind: 'clip', clip: clip([['a', 0], ['b', 1.5], ['c', 3]]) }, 'notes'), 0, 24 * STEP));
    expect(writes.map((w) => w.frame / STEP)).toEqual([0, 6, 12, 16, 22]);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3, 4]);
    // From the last note of the loop to the first of the next pass: a beat.
    expect(writes[2].span).toBeCloseTo(1, 9);
  });

  it('a Step Sequencer looped by the transport: its loop start step counts at the start, every pass, whole-frame wraps or not', () => {
    const values: ParamValues = { rate: noteValueIndex('1/4'), ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => [patternKey('on', i), 1])) };
    for (const bpm of [120, 110, 93]) {
      const beatsPerSec = bpm / 60;
      const beat = SR / beatsPerSec;
      for (const loop of [{ start: 1, end: 2 }, { start: 0, end: 4 }]) {
        const clock = new ClockPlayer();
        clock.receiveTransport(transport(loop.start, 0, { loop, beatsPerSec, tempoBpm: bpm }));
        clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: steps(values), lanes: 'notes', fallbackBeats: 0.25, windowBeats: 0, anchors: [[loop.start, loop.start]] } }, 0);
        const length = loop.end - loop.start;
        const counts = hits(run(clock, 0, 6 * length * beat - beat / 2)).map((w) => w.count);
        const pass = Array.from({ length }, (_, i) => loop.start + i);
        expect(counts, `${bpm} bpm, loop ${loop.start}–${loop.end}`).toEqual(Array.from({ length: 6 }, () => pass).flat());
      }
    }
  });

  describe('loop wraps on the frames around them', () => {
    const FOUR_ON_FLOOR: DrumPattern = { v: 1, beats: [{ bars: 1, hits: [0, 4, 8, 12].map((step): DrumHit => [KICK, step, 100, 100, 1, 0]) }] };
    const bps = 110 / 60;
    const beat = SR / bps;
    /** Play 1024 frames before the loop's end at 110 bpm: the wrap lands on frame 1024, a block's first. */
    const onBlock = () => transport(4 - 1024 / beat, 0, { loop: { start: 0, end: 4 }, beatsPerSec: bps, tempoBpm: 110 });

    it("a wrap on a block's first frame: the drums strike the loop's first step there, once", () => {
      const player = new DrumPlayer();
      player.receive(onBlock());
      player.setDrums({ pattern: FOUR_ON_FLOOR, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false }, 0);
      const frames: number[] = [];
      for (let f = 0; f < 1024 + 2 * beat; f += BLOCK) frames.push(...player.block(f, BLOCK, SR).strikes.map((st) => st.frame));
      expect(frames.slice(0, 2)).toEqual([1024, 1024 + Math.round(beat)]);
    });

    it("a wrap on a block's first frame: a Step Sequencer lead writes the loop's first step there", () => {
      const values: ParamValues = { rate: noteValueIndex('1/4'), ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => [patternKey('on', i), 1])) };
      const clock = new ClockPlayer();
      clock.receiveTransport(onBlock());
      clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'steps', steps: { values, seed: 4242, slot: 0, bypass: false } }, lanes: 'notes', fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0], [4 - 1024 / beat, 4]] } }, 0);
      const writes = run(clock, 0, 1024 + beat / 2).filter((w) => w.span > 0);
      expect(writes.map((w) => [w.frame, w.count])).toEqual([[1024, 0]]);
    });

    /** The drums' strikes (step positions) over `frames`, with `message` delivered just before frame `at`. */
    const drumsWith = (first: TransportMessage, frames: number, at: number, message: (frame: number) => TransportMessage) => {
      const player = new DrumPlayer();
      player.receive(first);
      player.setDrums({ pattern: FOUR_ON_FLOOR, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false }, 0);
      const steps: number[] = [];
      for (let f = 0; f < frames; f += BLOCK) {
        if (f === at) player.receive(message(f));
        steps.push(...player.block(f, BLOCK, SR).strikes.map((st) => st.at));
      }
      return steps;
    };

    it("a late steer for the same loop picked up on the wrap's block, its own wrap a frame on: no pass plays twice", () => {
      for (const bpm of [120, 100]) {
        const perSec = bpm / 60;
        const first = transport(0, 0, { loop: { start: 0, end: 4 }, beatsPerSec: perSec, tempoBpm: bpm });
        // The block that starts on the first wrap.
        const wrap = loopWrapFrames(first, 0, 10 * SR, SR)[0];
        const at = Math.floor(wrap / BLOCK) * BLOCK;
        const steps = drumsWith(first, 3 * 4 * (SR / perSec), at, (f) => ({ ...first, positionBeats: beatsAt(first, f - 128, SR) - 1e-9, atFrame: f - 128 }));
        expect(steps, `${bpm} bpm`).toEqual([0, 4, 8, 12, 0, 4, 8, 12, 0, 4, 8, 12]);
      }
    });

    it("a loop extended or moved, picked up on the wrap's block: the new loop plays on from where it stands", () => {
      for (const [next, after] of [[{ start: 0, end: 8 }, [16, 20, 24, 28]], [{ start: 2, end: 6 }, [16, 20, 8, 12]]] as const) {
        const first = transport(0, 0, { loop: { start: 0, end: 4 } });
        const wrap = loopWrapFrames(first, 0, 10 * SR, SR)[0];
        const at = Math.floor(wrap / BLOCK) * BLOCK;
        const steps = drumsWith(first, wrap + 4 * 4 * STEP - STEP, at, (f) => ({ ...first, positionBeats: beatsAt(first, f - 256, SR), atFrame: f - 256, loop: next }));
        // After the first pass, beats 4 and 5 (steps 16, 20), then on in the new loop (0–8: 6, 7; 2–6: back to 2,
        // 3), never the old loop's 0 … 3 again from its start.
        expect(steps.slice(4), `loop ${next.start}–${next.end}`).toEqual([...after]);
      }
    });

    it('a one-note clip looped over a transport loop as long: one note-on a pass, at 110 and 93 bpm', () => {
      for (const bpm of [110, 93]) {
        const player = new ClipPlayer();
        const perSec = bpm / 60;
        player.receive(transport(0, 0, { loop: { start: 0, end: 4 }, beatsPerSec: perSec, tempoBpm: bpm }));
        player.setClip({ notes: [{ id: 'n', pitch: 60, start: 0, length: 0.25, velocity: 1, chance: 1 }], loopStart: 0, loopLength: 4, looping: true } as ClipProgram, 0);
        let ons = 0;
        for (let f = 0; f < 50 * 4 * (SR / perSec) - SR / perSec; f += BLOCK) ons += player.block(f, BLOCK, SR).filter((op) => op.op === 'on').length;
        expect(ons, `${bpm} bpm`).toBe(50);
      }
    });

    it('a note just after the loop start, off the grid, plays on every pass', () => {
      const player = new ClipPlayer();
      player.receive(transport(0, 0, { loop: { start: 0, end: 4 }, beatsPerSec: bps, tempoBpm: 110 }));
      player.setClip({ notes: [{ id: 'n', pitch: 60, start: 0.00398, length: 0.25, velocity: 1, chance: 1 }], loopStart: 0, loopLength: 4, looping: true } as ClipProgram, 0);
      let ons = 0;
      for (let f = 0; f < 20 * 4 * beat - beat; f += BLOCK) ons += player.block(f, BLOCK, SR).filter((op) => op.op === 'on').length;
      expect(ons).toBe(20);
    });
  });

  it("the drums play their loop's first step on every pass, whole-frame wraps or not", () => {
    const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits: [0, 4, 8, 12].map((step): DrumHit => [KICK, step, 100, 100, 1, 0]) }] };
    for (const bpm of [120, 110, 93]) {
      const beatsPerSec = bpm / 60;
      const player = new DrumPlayer();
      player.receive(transport(0, 0, { loop: { start: 0, end: 4 }, beatsPerSec, tempoBpm: bpm }));
      player.setDrums({ pattern, values: {}, seed: 4242, slot: 77, dimension: 'III', bypass: false }, 0);
      let kicks = 0;
      for (let f = 0; f < 6 * 4 * (SR / beatsPerSec) - SR / beatsPerSec / 2; f += BLOCK) kicks += player.block(f, BLOCK, SR).strikes.length;
      expect(kicks, `${bpm} bpm`).toBe(24);
    }
  });

  it('a Latent drum loop leads by lane: its note ids name them', () => {
    expect(clipLane('12.3')).toBe(3);
    expect(clipLane('note-7')).toBe(-1);
    const loop = clip([['0.0', 0], ['2.1', 0.5], ['4.0', 1], ['6.1', 1.5]], 2);
    const writes = hits(run(clockOn({ kind: 'clip', clip: loop }, [1]), 0, 8 * STEP));
    expect(writes.map((w) => w.frame / STEP)).toEqual([2, 6]);
    expect(clipHitsBetween(loop, [0], 0, 4)).toBe(4);
  });

  it("a Latent first step's note the loop wrapped to its end belongs to the next pass's first step", () => {
    // Step 0's Hat pulled before the loop's start: the loop plays it at its end (1.95 of 2 beats).
    const loop = clip([['0.0', 0], ['4.0', 1], ['0.1', 1.95]], 2);
    // Two passes are four hits; the wrapped note at 3.95 is the third pass's first step, placed where it starts (4).
    expect(clipHitsBetween(loop, [0, 1], 0, 4)).toBe(4);
    expect(clipHitsBetween(loop, [0, 1], 0, 4.01)).toBe(5);
    expect(clipMoment('0.1', 0, 1.95, loop)).toBe(clipMoment('0.0', 1, 0, loop));
  });

  it("a Latent step's other lanes are no next hit: the span reaches the next step", () => {
    const loop = clip([['0.0', 0], ['0.1', 0.05], ['4.0', 1]], 2);
    const writes = hits(run(clockOn({ kind: 'clip', clip: loop }, [0, 1]), 0, 8 * STEP));
    expect(writes[0].span).toBeCloseTo(1, 6);
  });

  describe('under a running transport loop, across its real wraps', () => {
    const BEAT = 4 * STEP;
    /** A clock on a clip, the transport looping [0, end) from beat 0. */
    const looped = (loop: ClipProgram, lanes: ClockLanes, end: number) => {
      const clock = new ClockPlayer();
      clock.receiveTransport(transport(0, 0, { loop: { start: 0, end } }));
      clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'clip', clip: loop }, lanes, fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0]] } }, 0);
      return clock;
    };

    it('a clip hit on every beat of a four-beat loop: each span is a beat, the last one through the wrap, every pass', () => {
      const writes = hits(run(looped(clip([['a', 0], ['b', 1], ['c', 2], ['d', 3]]), 'notes', 4), 0, 12 * BEAT - BEAT / 2));
      expect(writes.map((w) => w.frame / BEAT)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      writes.forEach((w) => expect(w.span).toBeCloseTo(1, 6));
    });

    it("a Latent loop with only its first step, looped as long as the transport's: one hit a pass, its span the whole loop", () => {
      const writes = hits(run(looped(clip([['0.0', 0]], 2), [0], 2), 0, 8 * BEAT));
      expect(writes.map((w) => w.frame / BEAT)).toEqual([0, 2, 4, 6]);
      writes.forEach((w) => expect(w.span).toBeCloseTo(2, 6));
    });

    /** Each hit's place (beats, 2 decimals), span and count. */
    const read = (writes: ClockWrite[]) => writes.map((w) => [Math.round((w.frame / BEAT) * 100) / 100, Math.round(w.span * 100) / 100, w.count]);
    const free = (loop: ClipProgram, lanes: ClockLanes) => clockOn({ kind: 'clip', clip: loop }, lanes);
    const WRAPPED = () => clip([['0.0', 0], ['4.0', 1], ['0.1', 1.95]], 2);

    it('a self-looping clip, no transport loop: one first step a pass, its span the loop, counted on', () => {
      expect(read(hits(run(free(clip([['0.0', 0]], 2), [0]), 0, 6 * BEAT - BEAT / 2)))).toEqual([[0, 2, 0], [2, 2, 1], [4, 2, 2]]);
    });

    it('a self-looping clip with a first-step note it wraps to its end, no transport loop: one hit a step, spans to the next step, counts as the main thread counts', () => {
      const loop = WRAPPED();
      const writes = hits(run(free(loop, [0, 1]), 0, 6 * BEAT - BEAT / 2));
      expect(read(writes)).toEqual([[0, 1, 0], [1, 0.95, 1], [1.95, 1.05, 2], [3, 0.95, 3], [3.95, 1.05, 4], [5, 0.95, 5]]);
      // Each count is the hits before the step's place, as the main thread counts them (the wrapped note's
      // place: the next pass's start, its beat rounded up).
      for (const w of writes) expect(w.count).toBe(clipHitsBetween(loop, [0, 1], 0, Math.round(w.frame / BEAT)));
    });

    it('a transport loop longer than the clip: every step a beat on, counts folded back with the transport', () => {
      expect(read(hits(run(looped(clip([['0.0', 0], ['4.0', 1]], 2), [0], 4), 0, 8 * BEAT - BEAT / 2)))).toEqual(
        [[0, 1, 0], [1, 1, 1], [2, 1, 2], [3, 1, 3], [4, 1, 0], [5, 1, 1], [6, 1, 2], [7, 1, 3]]);
    });

    it("a transport loop as long as the clip, a first-step note wrapped to its end: one hit a step, no flam, spans to the next step, counts 0 1 each pass", () => {
      expect(read(hits(run(looped(WRAPPED(), [0, 1], 2), 0, 6 * BEAT - BEAT / 2)))).toEqual(
        [[0, 1, 0], [1, 0.95, 1], [1.95, 1.05, 0], [3, 0.95, 1], [3.95, 1.05, 0], [5, 0.95, 1]]);
    });

    it("a transport loop starting mid-clip: a wrapped first-step note counts where it plays, never doubling the step after the wrap", () => {
      const clock = new ClockPlayer();
      clock.receiveTransport(transport(1, 0, { loop: { start: 1, end: 4 } }));
      clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'clip', clip: WRAPPED() }, lanes: [0, 1], fallbackBeats: 0.25, windowBeats: 0, anchors: [[1, 1]] } }, 0);
      const writes = hits(run(clock, 0, 9 * BEAT - BEAT / 2));
      // From beat 1: step 4 (1), the first pass's wrapped step 0 (1.95, its real one at 2 the same hit), step 4
      // (3), the wrapped step 0 (3.95); then the loop wraps to 1, step 4 again, 0.05 later: another step.
      const counts = writes.map((w) => w.count);
      for (let i = 1; i < counts.length; i += 1) expect(counts[i]).not.toBe(counts[i - 1]);
      expect(read(writes).slice(0, 4).map(([, span]) => span)).toEqual([0.95, 1.05, 0.95, 0.05]);
    });

    it("a clip looping every half beat on its own: a hit every pass, counted as the main thread counts", () => {
      const loop = clip([['0.0', 0]], 0.5);
      const writes = hits(run(free(loop, [0]), 0, 2 * BEAT - BEAT / 4));
      expect(writes.map((w) => w.frame / BEAT)).toEqual([0, 0.5, 1, 1.5]);
      for (const w of writes) expect(w.count).toBe(clipHitsBetween(loop, [0], 0, w.frame / BEAT));
    });

    it("a step's lanes far apart in one pass are one hit at its place, on both threads alike", () => {
      const loop = clip([['0.0', 0], ['0.1', 0.8], ['4.0', 1.5]], 2);
      const writes = hits(run(free(loop, [0, 1]), 0, 4 * BEAT - BEAT / 4));
      expect({ live: read(writes), main: writes.map((w) => clipHitsBetween(loop, [0, 1], 0, w.frame / BEAT)) }).toEqual({ live: [[0, 1.5, 0], [1.5, 0.5, 1], [2, 1.5, 2], [3.5, 0.5, 3]], main: [0, 1, 2, 3] });
      // Split anywhere, the counts add up.
      for (let a = 0; a <= 4; a += 0.1) expect(clipHitsBetween(loop, [0, 1], 0, a) + clipHitsBetween(loop, [0, 1], a, 4)).toBe(clipHitsBetween(loop, [0, 1], 0, 4));
    });

    it("a first-step lane heard after its hit's place (its wrapped lane never played: a start mid-way) counts as the main thread does", () => {
      const loop = clip([['0.0', 0.04], ['4.0', 1], ['0.1', 1.95]], 2);
      const clock = new ClockPlayer();
      clock.receiveTransport(transport(2, 0));
      clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'clip', clip: loop }, lanes: [0, 1], fallbackBeats: 0.25, windowBeats: 0, anchors: [[2, clipHitsBetween(loop, [0, 1], 0, 2)]] } }, 0);
      // From beat 2: step 0's Kick at 2.04 (its wrapped Hat at 1.95 never played), step 4 at 3, the next wrapped step 0 at 3.95.
      const writes = hits(run(clock, 0, 2 * BEAT));
      expect({ live: writes.map((w) => w.count), main: [2, 3, 4].map((b) => clipHitsBetween(loop, [0, 1], 0, b)) }).toEqual({ live: [2, 3, 4], main: [2, 3, 4] });
    });

    it("a transport loop of whole clip passes, the first step only a wrapped lane: the first pass has no first step, every pass counts alike", () => {
      const writes = hits(run(looped(clip([['4.0', 1], ['0.0', 1.95]], 2), [0], 4), 0, 12 * BEAT - BEAT / 40));
      const passes = [0, 1, 2].map((p) => writes.filter((w) => w.frame / BEAT >= p * 4 && w.frame / BEAT < (p + 1) * 4).map((w) => w.count));
      expect(passes[1]).toEqual(passes[2]);
      expect(passes[0]).toEqual(passes[1]);
    });

    it("a transport loop ending off the clip's pass boundary leaves a wrapped lane where it plays", () => {
      const writes = hits(run(looped(WRAPPED(), [0, 1], 5.98), 0, 12 * BEAT - BEAT / 4));
      const counts = writes.map((w) => w.count);
      expect(counts[0]).toBe(0);
      for (let i = 1; i < counts.length; i += 1) expect(counts[i]).not.toBe(counts[i - 1]);
    });

    it('a wrapped first step counted before a late last step that plays after it: each hit counts as the main thread counts its place', () => {
      // 16 steps of an eighth of a beat: step 0 (a lane wrapped to 1.95), step 1, step 15 swung late to 1.96.
      const loop = clip([['0.0', 0], ['1.0', 0.125], ['0.1', 1.95], ['15.0', 1.96]], 2);
      const writes = hits(run(free(loop, [0, 1]), 0, 2.2 * BEAT));
      // By time: step 0, step 1, the wrapped step 0 (its place 2), step 15 (1.96), step 1 of the next pass.
      const places = [0, 0.125, 2, 1.96, 2.125];
      expect({ live: writes.map((w) => w.count), main: places.map((p) => clipHitsBetween(loop, [0, 1], 0, p)) }).toEqual({ live: [0, 1, 3, 2, 4], main: [0, 1, 3, 2, 4] });
    });

    it('two wrapped lanes of a first step past the transport loop end, not folded: still one hit', () => {
      const writes = hits(run(looped(clip([['4.0', 1], ['0.0', 1.95], ['0.1', 1.97]], 2), [0, 1], 4), 0, 12 * BEAT - BEAT / 40));
      const passes = [0, 1, 2].map((p) => writes.filter((w) => w.frame / BEAT >= p * 4 && w.frame / BEAT < (p + 1) * 4).map((w) => w.count));
      expect(passes.map((p) => p.length)).toEqual([4, 4, 4]);
      expect(passes[1]).toEqual(passes[2]);
    });

    it("a one-beat transport loop over a two-beat clip, a step's lanes 0.6 apart: one hit each pass, every pass alike", () => {
      const writes = hits(run(looped(clip([['0.0', 0], ['4.0', 0.3], ['0.1', 0.6]], 2), [0, 1], 1), 0, 3 * BEAT - BEAT / 40));
      const passes = [0, 1, 2].map((p) => writes.filter((w) => w.frame / BEAT >= p && w.frame / BEAT < p + 1).map((w) => w.count));
      expect(passes).toEqual([[0, 1], [0, 1], [0, 1]]);
    });

    it('a late tempo drop or steer message in the middle of a hit never makes it strike twice', () => {
      // Step 0's lanes 0.3 of a beat apart; a slower message, made for a frame 1024 before it arrives, lands between them.
      for (const bps of [2 * (100 / 120), 2 * 0.98]) {
        const loop = clip([['0.0', 0.2], ['0.1', 0.5], ['4.0', 1]], 2);
        const clock = new ClockPlayer();
        clock.receiveTransport(transport(0, 0));
        clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'clip', clip: loop }, lanes: [0, 1], fallbackBeats: 0.25, windowBeats: 0, anchors: [[0, 0]] } }, 0);
        const writes = hits(run(clock, 0, 1.4 * BEAT));
        const at = 1.4 * BEAT - 1024;
        clock.receiveTransport(transport(at / BEAT, at, { beatsPerSec: bps }));
        writes.push(...hits(run(clock, 1.4 * BEAT, 6 * BEAT)));
        const counts = writes.map((w) => w.count);
        expect(new Set(counts).size).toBe(counts.length);
      }
    });

    it('a transport loop off the clip passes with a late last step after a wrapped first step: every pass counts alike, no count twice', () => {
      const loop = clip([['0.0', 0], ['1.0', 0.125], ['8.0', 1], ['0.1', 1.95], ['15.0', 1.96]], 2);
      for (const start of [1, 0.125]) {
        const clock = new ClockPlayer();
        clock.receiveTransport(transport(start, 0, { loop: { start, end: 2 } }));
        clock.receive({ type: 'ps-clock', slot: 0, clock: { lead: { kind: 'clip', clip: loop }, lanes: [0, 1], fallbackBeats: 0.25, windowBeats: 0, anchors: [[start, clipHitsBetween(loop, [0, 1], 0, start)]] } }, 0);
        const length = 2 - start;
        const writes = hits(run(clock, 0, 3 * length * BEAT - BEAT / 40));
        const passes = [0, 1, 2].map((p) => writes.filter((w) => w.frame / BEAT >= p * length && w.frame / BEAT < (p + 1) * length).map((w) => w.count));
        expect(passes[1]).toEqual(passes[2]);
        for (const pass of passes) expect(new Set(pass).size).toBe(pass.length);
      }
    });

    it('one-hit loops: the span is the loop, the count folds with the transport and runs on without one', () => {
      expect(read(hits(run(looped(clip([['0.0', 0]], 2), [0], 2), 0, 6 * BEAT - BEAT / 2)))).toEqual([[0, 2, 0], [2, 2, 0], [4, 2, 0]]);
      expect(read(hits(run(looped(clip([['0.0', 0]], 2), [0], 4), 0, 8 * BEAT - BEAT / 2)))).toEqual([[0, 2, 0], [2, 2, 1], [4, 2, 0], [6, 2, 1]]);
    });

    it('a drum loop of one bar with a Kick on its first beat only: its span reaches the next pass', () => {
      const pattern: DrumPattern = { v: 1, beats: [{ bars: 1, hits: [[KICK, 0, 100, 100, 1, 0]] }] };
      const clock = new ClockPlayer();
      clock.receiveTransport(transport(0, 0, { loop: { start: 0, end: 4 } }));
      clock.receive({ type: 'ps-clock', slot: 0, clock: setup([KICK], pattern) }, 0);
      const writes = run(clock, 0, 12 * BEAT);
      expect(writes.map((w) => w.frame / BEAT)).toEqual([0, 4, 8]);
      writes.forEach((w) => expect(w.span).toBe(4));
    });
  });

  it("a Latent step's lanes are one hit, whatever each lane's small offset", () => {
    // Kick and Hat on step 4, the hat a little early; Kick alone on step 6.
    const loop = clip([['0.0', 0], ['4.1', 0.98], ['4.0', 1], ['6.0', 1.5]], 2);
    expect(clipHitsBetween(loop, [0, 1], 0, 2)).toBe(3);
    const writes = hits(run(clockOn({ kind: 'clip', clip: loop }, [0, 1]), 0, 8 * STEP));
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2]);
  });

  it('a late joiner on a clip lands on the count a continuous run reaches', () => {
    const loop = clip([['a', 0], ['b', 1.5], ['c', 3]]);
    const continuous = hits(run(clockOn({ kind: 'clip', clip: loop }, 'notes'), 0, 48 * STEP)).filter((w) => w.frame >= 32 * STEP);
    const joined = hits(run(clockOn({ kind: 'clip', clip: loop }, 'notes', [[0, 0], [8, clipHitsBetween(loop, 'notes', 0, 8)]], 8), 0, 16 * STEP));
    expect(joined.map((w) => w.count)).toEqual(continuous.map((w) => w.count));
  });

  it('a clip gone: back on the note value at once', () => {
    const clock = clockOn({ kind: 'clip', clip: clip([['a', 0], ['b', 1]]) }, 'notes');
    run(clock, 0, 4 * STEP);
    clock.receive({ type: 'ps-clock', slot: 0, clip: null }, 4 * STEP);
    const after = run(clock, 4 * STEP, 8 * STEP);
    expect(after).toHaveLength(1);
    expect(after[0].span).toBe(0);
  });
});

describe('a clocked Latent Generator', () => {
  const loop: ClipProgram = {
    notes: [
      { id: '0', pitch: 60, start: 0, length: 0.25, velocity: 0.8, chance: 1 },
      { id: '4.0', pitch: 36, start: 1, length: 0.25, velocity: 1, chance: 1 },
      { id: '4.2', pitch: 42, start: 1, length: 0.25, velocity: 0.5, chance: 1 },
      { id: '8', pitch: 64, start: 2, length: 0.5, velocity: 0.6, chance: 1 },
    ],
    loopStart: 0, loopLength: 4, looping: true, seed: 0, dimension: 'I',
  };
  const write = (count: number, span: number): ClockWrite => ({ frame: 1000, slot: LATENT_CLOCK_SLOT, hit: count + 1, count, span, tick: 0, origin: 0, gated: 0 });

  it('hit n plays the loop\'s onset n mod N, every note on it, with the loop\'s velocity', () => {
    const on = (count: number) => loopOnset(loop, write(count, 1), 24000, 'x').filter((op) => op.op === 'on').map((op) => op.op === 'on' && [op.pitch, op.velocity]);
    expect(on(0)).toEqual([[60, 0.8]]);
    expect(on(1)).toEqual([[36, 1], [42, 0.5]]);
    expect(on(2)).toEqual([[64, 0.6]]);
    expect(on(3)).toEqual([[60, 0.8]]);
  });

  it('a note sounds for the span to the next hit, at most two beats', () => {
    const off = (span: number) => loopOnset(loop, write(0, span), 24000, 'x').find((op) => op.op === 'off')!.frame - 1000;
    expect(off(0.5)).toBe(12000);
    expect(off(8)).toBe(48000);
  });

  it('no clock, nothing: a span of 0 strikes no note', () => {
    expect(loopOnset(loop, write(0, 0), 24000, 'x')).toEqual([]);
    expect(loopOnset(null, write(0, 1), 24000, 'x')).toEqual([]);
  });
});

describe('a following Step Sequencer walks its steps that are on', () => {
  /** 16 steps, on at 1, 5, 9 and 13 (the default pattern). */
  const walk = (values: ParamValues = {}) => onSteps({ values, seed: 4242, slot: 3 });

  it('forward: hit n plays its n-th step that is on, rests skipped, the loop over', () => {
    const at = walk();
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual([0, 4, 8, 12, 16, 20]);
  });

  it('ping-pong: the steps that are on as the direction walks them', () => {
    const at = walk({ direction: 'pingpong', length: 4, [patternKey('on', 1)]: 1 });
    // Positions 0 1 2 3 2 1, period 6: on at positions 0 and 1 → s 0, 1, 5, then 6, 7, 11.
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual([0, 1, 5, 6, 7, 11]);
  });

  it('Euclid stands in for the On row', () => {
    const at = walk({ euclid: 'on', euclidHits: 3, length: 8 });
    const on = Array.from({ length: 8 }, (_, s) => s).filter((s) => stepEvent({ euclid: 'on', euclidHits: 3, length: 8 }, s).on);
    expect([0, 1, 2, 3].map(at)).toEqual([...on, on[0] + 8]);
  });

  it('random: every step it lands on is on', () => {
    const values = { direction: 'random' };
    const at = walk(values);
    for (let n = 0; n < 40; n += 1) expect(stepEvent(values, at(n)!, { room: 4242, slot: 3 }).on).toBe(true);
    expect(at(39)! > at(0)!).toBe(true);
  });

  it('no step on: no hit plays', () => {
    const off = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [patternKey('on', i), 0]));
    expect(walk(off)(5)).toBeNull();
    expect(walk({ ...off, direction: 'random' })(5)).toBeNull();
  });

  it('the clock writes the walked step as the count, every hit', () => {
    const player = new ClockPlayer();
    player.receiveTransport(transport(0, 0));
    player.receive({ type: 'ps-clock', slot: 0, clock: { ...setup([KICK, HAT]), walk: { values: {}, seed: 4242, slot: 0 } } }, 0);
    const writes = run(player, 0, 8 * STEP);
    // Kick + Open hat: a hit every second sixteenth; each plays the next step that is on.
    expect(writes.map((w) => w.count)).toEqual([0, 4, 8, 12]);
  });
});

describe('Play on hits: the follower keeps its own note value, gated by the hits', () => {
  const gated = (voices: number[], stepBeats: number) => {
    const player = new ClockPlayer();
    player.receiveTransport(transport(0, 0));
    player.receive({ type: 'ps-clock', slot: 0, clock: { ...setup(voices), fallbackBeats: stepBeats, gate: true } }, 0);
    return player;
  };

  it('an eighth-note follower on the Kick: only its own steps a kick lands in strike, numbered as its own', () => {
    const writes = run(gated([KICK], 0.5), 0, 16 * STEP);
    expect(writes.map((w) => w.count)).toEqual([0, 2, 4, 6]);
    expect(writes.map((w) => w.frame)).toEqual([0, 4 * STEP, 8 * STEP, 12 * STEP]);
    expect(writes.every((w) => w.span === 0.5)).toBe(true);
  });

  it('a hit anywhere inside the step opens it: a quarter-note follower on the off-beat hats strikes every beat', () => {
    const writes = run(gated([HAT], 1), 0, 16 * STEP);
    expect(writes.map((w) => w.count)).toEqual([0, 1, 2, 3]);
    expect(writes.map((w) => w.frame)).toEqual([0, 4 * STEP, 8 * STEP, 12 * STEP]);
  });

  it('is clocked from the start, before any hit: a priming write marks it where it stands, once', () => {
    const player = gated([1], 0.25);
    expect(run(player, 0, BLOCK, true)).toEqual([{ frame: 0, slot: 0, hit: 0, count: 0, span: 0.25, tick: 0, origin: 0, prime: true, gated: 1 }]);
    expect(run(player, BLOCK, 2 * BLOCK, true)).toEqual([]);
  });

  it('stepping on hits, nothing primes: the first hit switches it, so a sounding note keeps its own step', () => {
    expect(run(clockAt([KICK]), 0, BLOCK, true)).toEqual([{ frame: 0, slot: 0, hit: 1, count: 0, span: 1, tick: 0, origin: 0, gated: 0 }]);
    expect(run(clockAt([KICK], 0.5), 0, BLOCK, true)).toEqual([]);
  });

  it('a step on a block edge strikes once', () => {
    const writes = run(gated([KICK], 0.25), 0, 16 * STEP);
    expect(new Set(writes.map((w) => w.count)).size).toBe(writes.length);
  });

  it("the Latent Generator's own notes pass only where a hit lands inside their step", () => {
    const player = new ClockPlayer();
    player.receiveTransport(transport(0, 0));
    player.receive({ type: 'ps-clock', slot: LATENT_CLOCK_SLOT, clock: { ...setup([KICK]), fallbackBeats: 0.25, gate: true } }, 0);
    run(player, 0, BLOCK);
    expect(player.gated(LATENT_CLOCK_SLOT)).toBe(true);
    expect(player.isOn(LATENT_CLOCK_SLOT)).toBe(false);
    expect([0, 0.25, 0.5, 1, 1.75].map((beat) => player.meets(LATENT_CLOCK_SLOT, beat))).toEqual([true, false, false, true, false]);
    // No writes: its loop plays its own notes.
    expect(run(player, BLOCK, 16 * STEP)).toEqual([]);
  });
});
