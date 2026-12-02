import { describe, expect, it } from 'vitest';
import {
  deriveScoreState,
  reduceScoreTransport,
  resolveScoreSections,
  scoreGrantsAt,
  type ScoreTransport,
} from '../../src/room/scoreRuntime';

describe('score runtime', () => {
  it('resolves fixed bases before weighted time', () => {
    const runtime = resolveScoreSections([
      { name: 'fixed', ms: 1000 },
      { name: 'wide', weight: 3 },
      { name: 'narrow', weight: 1 },
    ], 5000);

    expect(runtime.minimumMs).toBe(1000);
    expect(runtime.sections.map((section) => section.durationMs)).toEqual([1000, 3000, 1000]);
    expect(runtime.sections.map((section) => section.endMs)).toEqual([1000, 4000, 5000]);
  });

  it('resolves bars from the supplied nominal tempo and meter', () => {
    const runtime = resolveScoreSections([{ bars: 2 }], 20_000, { tempoBpm: 120, beatsPerBar: 3 });
    expect(runtime.sections[0].durationMs).toBe(3000);
    expect(runtime.totalMs).toBe(3000); // fixed-only scores autostop early
  });

  it('derives directly from the anchor and catches up after a long read gap', () => {
    const runtime = resolveScoreSections([{ weight: 1 }, { weight: 1 }], 10_000);
    const transport = { positionMs: 0, changedRt: 100, running: true, free: false };

    expect(deriveScoreState(runtime, transport, 1100)).toMatchObject({ sectionIndex: 0, positionMs: 1000 });
    expect(deriveScoreState(runtime, transport, 7600)).toMatchObject({ sectionIndex: 1, positionMs: 7500 });
  });

  it('folds ordered next, rewind, pause and free nudges without accumulating ticks', () => {
    const runtime = resolveScoreSections([{ weight: 1 }, { weight: 1 }], 10_000);
    let transport: Partial<ScoreTransport> = { positionMs: 0, changedRt: 0, running: true, free: false };
    transport = reduceScoreTransport(runtime, transport, 'next', 1000);
    expect(transport).toEqual({
      positionMs: 5000,
      changedRt: 1000,
      running: true,
      free: false,
      drawIndex: 0,
      freeSectionIndex: null,
    });
    transport = reduceScoreTransport(runtime, transport, 'rewind', 1500);
    expect(transport.positionMs).toBe(2500);
    transport = reduceScoreTransport(runtime, transport, 'pause', 2000);
    expect(transport).toMatchObject({ positionMs: 3000, running: false });
    transport = reduceScoreTransport(runtime, transport, 'free', 2500);
    expect(transport).toMatchObject({ positionMs: 3000, running: false, free: true });
    transport = reduceScoreTransport(runtime, transport, 'pause', 4000);
    expect(deriveScoreState(runtime, transport, 4500).positionMs).toBe(3500);
  });

  it('autostops on the last deadline and switches grants at exact boundaries', () => {
    const runtime = resolveScoreSections([
      { ms: 1000, grants: { 0: { a: {} } } },
      { ms: 1000, grants: { 1: { b: {} } } },
    ], 5000);
    const transport = { positionMs: 0, changedRt: 0, running: true, free: false };

    expect(scoreGrantsAt(runtime, transport, 999)).toEqual({ 0: { a: {} } });
    expect(scoreGrantsAt(runtime, transport, 1000)).toEqual({ 1: { b: {} } });
    expect(deriveScoreState(runtime, transport, 5000)).toMatchObject({ ended: true, running: false, positionMs: 2000 });
  });

  it('keeps free independent from pause and grants everyone', () => {
    const runtime = resolveScoreSections([{ ms: 1000, grants: { 0: { a: {} } } }], 1000);
    const all = { 0: { a: {}, b: {} }, 1: { a: {}, b: {} } };
    const transport = { positionMs: 200, changedRt: 100, running: false, free: true };
    expect(scoreGrantsAt(runtime, transport, 900, all)).toEqual(all);
  });
});

/**
 * The hand rides in the transport, which is what makes it survive a late join for nothing — and the
 * freeze is what stops the score dealing over the top of somebody's roll.
 */
describe('the hand inside the score transport', () => {
  const runtime = () => resolveScoreSections([{ ms: 1000 }, { ms: 1000 }, { ms: 1000 }], 3000);

  it('starts at the first deal, frozen to nothing', () => {
    const state = deriveScoreState(runtime(), { positionMs: 0, changedRt: 0, running: true }, 0);
    expect(state).toMatchObject({ drawIndex: 0, handSectionIndex: 0 });
  });

  it('freezes the hand at the section the free toggle happened in, while the score plays on', () => {
    const score = runtime();
    let transport: Partial<ScoreTransport> = { positionMs: 0, changedRt: 0, running: true, free: false };
    // Free is pressed in section one. The clock is deliberately NOT stopped by it.
    transport = reduceScoreTransport(score, transport, 'free', 1200);
    expect(transport).toMatchObject({ free: true, running: true, freeSectionIndex: 1 });

    // Two seconds later the score has crossed into section three. What is PLAYING moved; the hand
    // did not — a boundary must never re-deal out from under a player who has just rolled.
    const later = deriveScoreState(score, transport, 3200);
    expect(later.sectionIndex).toBe(2);
    expect(later.handSectionIndex).toBe(1);

    // Leaving free hands the deal back to the score, wherever it has reached by then.
    transport = reduceScoreTransport(score, transport, 'free', 3200);
    expect(transport.freeSectionIndex).toBe(null);
    expect(deriveScoreState(score, transport, 3200).handSectionIndex).toBe(2);
  });

  it('re-pins the frozen section when someone skips deliberately', () => {
    // The freeze answers an AUTOMATIC boundary. Next is somebody asking for another section, so the
    // hand goes with them — otherwise the transport bar highlights one section while the rail still
    // shows the previous one's hand, with no way back short of toggling free off and on.
    const score = runtime();
    let transport = reduceScoreTransport(score, { positionMs: 0, changedRt: 0, running: true }, 'free', 100);
    expect(transport.freeSectionIndex).toBe(0);

    transport = reduceScoreTransport(score, transport, 'next', 200);
    expect(transport.freeSectionIndex).toBe(1);
    expect(deriveScoreState(score, transport, 200).handSectionIndex).toBe(1);

    transport = reduceScoreTransport(score, transport, 'previous', 300);
    expect(transport.freeSectionIndex).toBe(0);

    // Outside free nothing is pinned, and a skip must not invent a pin.
    transport = reduceScoreTransport(score, transport, 'free', 400);
    expect(transport.freeSectionIndex).toBe(null);
    transport = reduceScoreTransport(score, transport, 'next', 500);
    expect(transport.freeSectionIndex).toBe(null);
  });

  it('a seek that crosses a boundary re-pins too — the relay folds it the same way', () => {
    // Sections longer than the 3s seek, so one forward crosses exactly one boundary.
    const score = resolveScoreSections([{ ms: 4000 }, { ms: 4000 }, { ms: 4000 }], 12000);
    // Free pressed near the end of section 0; a 3s forward lands inside section 1. The pin follows,
    // exactly as Next would take it — a bar highlighting one section while the rail deals another's
    // hand is the state the re-pin exists to prevent.
    let transport: Partial<ScoreTransport> = { positionMs: 3500, changedRt: 100, running: false, free: false };
    transport = reduceScoreTransport(score, transport, 'free', 100);
    expect(transport.freeSectionIndex).toBe(0);
    transport = reduceScoreTransport(score, transport, 'forward', 200);
    expect(transport.freeSectionIndex).toBe(1);
    transport = reduceScoreTransport(score, transport, 'rewind', 300);
    expect(transport.freeSectionIndex).toBe(0);
  });

  it('only the dice moves the hand while free is on, and it only ever goes up', () => {
    const score = runtime();
    let transport = reduceScoreTransport(score, { positionMs: 0, changedRt: 0, running: true }, 'free', 100);
    transport = reduceScoreTransport(score, transport, 'draw', 200);
    expect(transport).toMatchObject({ drawIndex: 1, freeSectionIndex: 0, free: true });
    transport = reduceScoreTransport(score, transport, 'draw', 300);
    expect(transport.drawIndex).toBe(2);
    // A roll moves nothing else: not the position, not running, not free.
    expect(transport).toMatchObject({ running: true, free: true, freeSectionIndex: 0 });
    // Pausing and stepping carry the rolled index along rather than resetting it.
    transport = reduceScoreTransport(score, transport, 'pause', 400);
    expect(transport.drawIndex).toBe(2);
    expect(deriveScoreState(score, transport, 400).drawIndex).toBe(2);
  });

  it('refuses a roll inside a timed section, and allows one once the score has ended', () => {
    const score = runtime();
    const playing = { positionMs: 0, changedRt: 0, running: true, free: false, drawIndex: 4 };
    // Unchanged, not thrown: the score is what deals inside a section.
    expect(reduceScoreTransport(score, playing, 'draw', 500).drawIndex).toBe(4);

    const ended = { positionMs: 3000, changedRt: 0, running: false, free: false, drawIndex: 4 };
    expect(reduceScoreTransport(score, ended, 'draw', 500).drawIndex).toBe(5);
  });

  it('reads a relay snapshot that predates the hand as the first deal, not as nonsense', () => {
    const score = runtime();
    // An older relay sends neither field; a hostile one could send anything.
    const state = deriveScoreState(score, { positionMs: 0, changedRt: 0, running: true }, 0);
    expect(state.drawIndex).toBe(0);
    const junk = deriveScoreState(
      score,
      { positionMs: 0, changedRt: 0, running: true, free: true, drawIndex: -3, freeSectionIndex: 99 },
      0,
    );
    expect(junk.drawIndex).toBe(0);
    // A frozen index past the end of the score clamps to the last section rather than dealing off it.
    expect(junk.handSectionIndex).toBe(2);
  });
});
