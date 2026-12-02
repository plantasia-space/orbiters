// @vitest-environment jsdom
/**
 * What happens to usage events when the collector cannot be reached.
 *
 * A failed batch used to go straight back onto the queue and be re-sent on the next flush, forever.
 * Against a collector that is simply not there — a local dev API, an outage — that is an unbounded
 * loop: the queue only grows, every flush reproduces the same network failure, and the console fills
 * with a failure nobody can act on.
 *
 * These pin the bound. It is deliberately measured in TIME, not in attempts: a full queue flushes on
 * every new event, so counting attempts would let a two-second blip in a busy session burn the whole
 * budget. Retry across a short outage, give up on a sustained one, say so once, and start over the
 * moment a delivery lands.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const postPlatformEvents = vi.fn();
vi.mock('../../src/api/platformEventsClient', () => ({
  postPlatformEvents: (...args: unknown[]) => postPlatformEvents(...args),
  getPlatformEventsEndpoint: () => 'https://collector.example/v1/platform-events',
}));

const { OrbitersUsageEventsClient } = await import('../../src/platform-events/orbitersUsageEvents');
type UsageEvent = import('../../src/platform-events/orbitersUsageEvents').UsageEvent;

// Mirrors FLUSH_INTERVAL_MS in the module under test: one counted failure per interval.
const FLUSH_INTERVAL_MS = 15000;
const START_TIME = 1_700_000_000_000;

const unreachable = () => Promise.reject(new TypeError('Failed to fetch'));
const accepted = () => Promise.resolve({ ok: true });

let client: InstanceType<typeof OrbitersUsageEventsClient>;
let warn: ReturnType<typeof vi.spyOn>;
let now: number;

/** Queue one event without letting the client's own timers drive the flush. */
function queueOne(n: number) {
  client.queue.push({ eventKey: 'ORBITER_SESSION_STARTED', n } as unknown as UsageEvent);
}

/** Move the clock past a whole flush interval, then flush — one counted attempt. */
async function flushAfterAnInterval() {
  now += FLUSH_INTERVAL_MS;
  vi.setSystemTime(now);
  await client.flush();
}

/** Spend the whole retry budget on a sustained outage. */
async function outageUntilGiveUp() {
  for (let i = 0; i < 6; i += 1) {
    queueOne(i);
    await flushAfterAnInterval();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  now = START_TIME;
  vi.setSystemTime(now);
  postPlatformEvents.mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  client = new OrbitersUsageEventsClient();
});

afterEach(() => {
  warn.mockRestore();
  vi.useRealTimers();
});

describe('usage-event delivery when the collector is unreachable', () => {
  it('keeps a failed batch for another go while it is still under the retry bound', async () => {
    postPlatformEvents.mockImplementation(unreachable);
    queueOne(1);

    await flushAfterAnInterval();

    expect(client.queue).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('rides out a burst of flushes inside one interval — a blip must not spend the budget', async () => {
    postPlatformEvents.mockImplementation(unreachable);
    queueOne(1);

    // 30 flushes, no clock movement. This is the busy-session blip.
    for (let i = 0; i < 30; i += 1) {
      await client.flush();
    }

    expect(client.queue).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stops re-queueing once a sustained outage spends the budget', async () => {
    postPlatformEvents.mockImplementation(unreachable);
    await outageUntilGiveUp();

    expect(client.queue).toHaveLength(0);
  });

  it('reports the give-up exactly once, however long the collector stays down', async () => {
    postPlatformEvents.mockImplementation(unreachable);
    await outageUntilGiveUp();
    for (let i = 0; i < 5; i += 1) {
      queueOne(100 + i);
      await flushAfterAnInterval();
    }

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('collector.example');
  });

  it('still attempts every new batch, so a collector that comes back is picked up', async () => {
    postPlatformEvents.mockImplementation(unreachable);
    await outageUntilGiveUp();
    const attemptsWhileDown = postPlatformEvents.mock.calls.length;

    postPlatformEvents.mockImplementation(accepted);
    queueOne(99);
    await flushAfterAnInterval();

    expect(postPlatformEvents.mock.calls.length).toBe(attemptsWhileDown + 1);
    expect(client.queue).toHaveLength(0);
  });

  it('starts over after a success, so a later outage is retried and reported again', async () => {
    postPlatformEvents.mockImplementation(unreachable);
    await outageUntilGiveUp();

    postPlatformEvents.mockImplementation(accepted);
    queueOne(50);
    await flushAfterAnInterval();

    postPlatformEvents.mockImplementation(unreachable);
    queueOne(51);
    await flushAfterAnInterval();

    // The success refilled the budget: this failure is kept, not dropped.
    expect(client.queue).toHaveLength(1);

    await outageUntilGiveUp();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
