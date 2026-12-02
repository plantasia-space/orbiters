// @vitest-environment jsdom
/**
 * What this tab reports about a room session.
 *
 * These tests are about what the client is allowed to CLAIM, not about what any
 * of it is worth — the weighing happens in mycelium, and deliberately so. The
 * properties that matter here are that we never invent evidence we do not have,
 * never file the same session twice, and never let a room that broke read as a
 * room full of people who abandoned each other.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { sendSessionReport } from '../../src/api/sessionReportApi';
import type { RoomPeer } from '../../src/room/roomStore';

type SessionReport = Parameters<typeof sendSessionReport>[1];

const sent: Array<{ grantId: string; report: SessionReport; authToken: string | null }> = [];
vi.mock('../../src/api/sessionReportApi', () => ({
  sendSessionReport: vi.fn(async (grantId: string, report: SessionReport, authToken: string | null) => {
    sent.push({ grantId, report, authToken });
    return true;
  }),
}));
vi.mock('../../src/room/roomGrant', () => ({
  getRoomGrantId: vi.fn(() => 'grant-1'),
}));
vi.mock('../../src/auth/viewerAuth', () => ({
  resolveViewerAuth: vi.fn(async () => ({ authToken: 'tok' })),
}));

const { SessionOutcome, MIN_REPORTABLE_SESSION_MS } = await import('../../src/room/sessionOutcome');

const peer = (userId: string): RoomPeer => ({ clientId: `c-${userId}`, userId, displayName: userId });

/** Play for `ms` without a real wait: the fold reads the clock, so move the clock. */
const playFor = (outcome: InstanceType<typeof SessionOutcome>, ms: number, peers: RoomPeer[] = []) => {
  const t0 = Date.now();
  vi.setSystemTime(t0);
  outcome.observe({ phase: 'playing', peers });
  vi.setSystemTime(t0 + ms);
};

describe('session outcome', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-26T12:00:00Z'));
  });

  it('files nothing for a session too short to be one', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, MIN_REPORTABLE_SESSION_MS - 1, [peer('u2')]);
    outcome.report();

    // Otherwise every page that took a moment to settle files an early exit
    // against its occupant.
    expect(sent).toHaveLength(0);
  });

  it('reports leaving early when the score never reached its end', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.report();

    expect(sent).toHaveLength(1);
    expect(sent[0].report.outcome).toBe('leftEarly');
    expect(sent[0].report.activeMs).toBe(5 * 60 * 1000);
  });

  it('files the moment the score ends, without waiting for the tab to close', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 7 * 60 * 1000, [peer('u2')]);
    outcome.noteReachedEnd();

    // The end of the score IS the end of the session. Waiting for teardown meant
    // the most ordinary way to finish — play it through, then sit there or wander
    // off inside the app — was the one way that reported nothing at all.
    expect(sent).toHaveLength(1);
    expect(sent[0].report.outcome).toBe('completed');
  });

  it('reports completing when the score reached its end with us still here', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 7 * 60 * 1000, [peer('u2')]);
    outcome.noteReachedEnd();
    outcome.report();

    expect(sent[0].report.outcome).toBe('completed');
    // Everyone still present at the end stayed to the end — recorded AT the end,
    // because the peer list empties as tabs close afterwards.
    expect(sent[0].report.peers).toEqual([{ userId: 'u2', outcome: 'completed' }]);
  });

  it('says "unknown" about a peer still present when we ourselves left', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.report();

    // We walked out first. We have no idea what they did next, and saying so is
    // the whole point — a guess here would be evidence we invented.
    expect(sent[0].report.peers).toEqual([{ userId: 'u2', outcome: 'unknown' }]);
  });

  it('says a peer left early when they disappeared before the end', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.observe({ phase: 'playing', peers: [] });
    outcome.report();

    expect(sent[0].report.peers).toEqual([{ userId: 'u2', outcome: 'leftEarly' }]);
  });

  it('does not count a reconnect as a departure', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.observe({ phase: 'playing', peers: [] });
    // Same account, new socket — the grace window let them back into their seat.
    outcome.observe({ phase: 'playing', peers: [{ clientId: 'c-new', userId: 'u2' }] });
    outcome.noteReachedEnd();
    outcome.report();

    expect(sent[0].report.peers).toEqual([{ userId: 'u2', outcome: 'completed' }]);
  });

  it('ignores guests, who have no account to carry a signal', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [{ clientId: 'c-guest', userId: null }]);
    outcome.report();

    expect(sent[0].report.peers).toEqual([]);
  });

  it('does not treat an ordinary relay refusal as platform trouble', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer("u2")]);
    // The relay refusing things is the relay working. One rate-limited chat
    // message must not void a whole room's reliability evidence — which is what
    // `sawPlatformIssue` does, on every side.
    for (const code of ["CHAT_RATE_LIMITED", "NOT_SEATED", "NOT_CREATOR", "READY_GATE", "ALREADY_STARTED"]) {
      outcome.noteRelayError(code);
    }
    outcome.report();

    expect(sent[0].report.sawPlatformIssue).toBe(false);
  });

  it('does treat the room going out from under us as platform trouble', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer("u2")]);
    outcome.noteRelayError("ROOM_NOT_FOUND");
    outcome.report();

    expect(sent[0].report.sawPlatformIssue).toBe(true);
  });

  it('marks a session the relay broke, so nobody is blamed for it', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.notePlatformIssue();
    outcome.observe({ phase: 'playing', peers: [] });
    outcome.report();

    expect(sent[0].report.sawPlatformIssue).toBe(true);
    // The departure is still reported honestly — the backend is what discards it.
    // The client's job is to say what it saw, including that the room misbehaved.
    expect(sent[0].report.peers).toEqual([{ userId: 'u2', outcome: 'leftEarly' }]);
  });

  it('files one report per session however many times it is asked', () => {
    const outcome = new SessionOutcome();
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.report();
    outcome.report();
    outcome.report();

    expect(sent).toHaveLength(1);
  });

  it('counts only time the room was actually playing', () => {
    const outcome = new SessionOutcome();
    const t0 = Date.now();
    outcome.observe({ phase: 'gathering', peers: [peer('u2')] });
    vi.setSystemTime(t0 + 10 * 60 * 1000);
    outcome.observe({ phase: 'playing', peers: [peer('u2')] });
    vi.setSystemTime(t0 + 12 * 60 * 1000);
    outcome.noteReachedEnd();
    outcome.report();

    // Ten minutes waiting in the lobby is not momentum.
    expect(sent[0].report.activeMs).toBe(2 * 60 * 1000);
  });
});

describe('waiting room', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-26T12:00:00Z'));
  });

  it('does not report a departure from a room that never started', () => {
    const outcome = new SessionOutcome();
    // Someone looks in on the gathering room, sees what is queued, and leaves.
    outcome.observe({ phase: 'gathering', peers: [peer('u2')] });
    outcome.observe({ phase: 'gathering', peers: [] });
    // The room then plays on for long enough to be a witnessed session.
    playFor(outcome, 5 * 60 * 1000, []);
    outcome.report();

    // Deciding not to start is not abandoning anyone.
    expect(sent[0].report.peers).toEqual([]);
  });

  it('still tracks peers normally once the room has played', () => {
    const outcome = new SessionOutcome();
    outcome.observe({ phase: 'gathering', peers: [peer('u2')] });
    playFor(outcome, 5 * 60 * 1000, [peer('u2')]);
    outcome.observe({ phase: 'playing', peers: [] });
    outcome.report();

    expect(sent[0].report.peers).toEqual([{ userId: 'u2', outcome: 'leftEarly' }]);
  });
});
