// @vitest-environment jsdom
/**
 * An arrangement save states what CHANGED, and says which write it is.
 *
 * Two properties, and they are one property: a save that named the whole arrangement re-sent an
 * entire card rail to say one divider moved, AND could be overtaken by an older save still in
 * flight, because nothing in an unconditional replace says which of two writes came first.
 *
 * What is pinned here is the ORDER the two halves are allowed to arrive in. A delta may only ever
 * be measured against a base the server itself confirmed — never the last thing sent, never the
 * boot read, and never at all until the server has proved it understands one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

/** What the fakes recorded, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded calls, read loosely
type Recorded = Record<string, any>;

const calls: Recorded[] = [];

/**
 * A stand-in for mycelium, applying the SAME rules the real handlers do — because what is under test
 * is an agreement between the two sides, and canned answers would only re-state this side's beliefs.
 *
 *   - PUT replaces; PATCH merges the named fields. PATCH exists only when `supportsPatch`.
 *   - a write applies only when its revision is strictly HIGHER than the stored one.
 *   - every answer carries the arrangement AS STORED.
 */
function makeServer({ supportsPatch = true, stored = null }: { supportsPatch?: boolean; stored?: Recorded | null } = {}) {
  const server: Recorded = {
    stored,
    supportsPatch,
    /** Force the next request to fail, once — a 500, a dropped connection, an offline write. */
    failNext: null,
    /** Hold the next response open, so a write can be left in flight. */
    hold: null,
  };

  server.handle = async (method: string, layout: Recorded) => {
    if (server.failNext) {
      const status = server.failNext;
      server.failNext = null;
      return { ok: false, status, json: async () => ({}) };
    }
    if (method === 'PATCH' && !server.supportsPatch) {
      // A deployment that predates deltas has no route for this verb.
      return { ok: false, status: 404, json: async () => ({}) };
    }

    const { rev, ...fields } = layout;
    const storedRev = server.stored?.rev;
    const ordered = !Number.isInteger(rev) || !Number.isInteger(storedRev) || storedRev < rev;
    if (!ordered) {
      return { ok: true, status: 200, json: async () => ({ success: true, applied: false, rev: storedRev ?? null }) };
    }

    server.stored = method === 'PATCH' ? { ...server.stored, ...fields, rev } : { ...fields, rev };
    const snapshot = { ...server.stored };
    return {
      ok: true,
      status: 200,
      json: async () => {
        if (server.hold) await server.hold;
        return { success: true, applied: true, rev: snapshot.rev, layout: snapshot };
      },
    };
  };

  return server;
}

let server: Recorded;

vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(async (path, options) => {
    calls.push({ path, options });
    return server.handle(options.method, options.body?.layout ?? {});
  }),
  resolveApiBase: vi.fn(() => 'https://api.test/v1'),
}));

vi.mock('../../src/auth/viewerAuth', () => ({
  resolveViewerAuth: vi.fn(async () => ({ authToken: 'session-token' })),
}));

import { saveCollectionLayout } from '../../src/api/collectionDataService';

const bodies = () => calls.map((call) => call.options.body);
/** A delta is a PATCH to the same path; a whole arrangement is a PUT. The verb IS the shape. */
const isDelta = (call: Recorded) => call.options.method === 'PATCH';

/**
 * A fresh collection id per test. The write bookkeeping is module state keyed by collection, which
 * is exactly what it must be — a session's revisions have to survive across saves — so tests are
 * kept apart by naming different records rather than by resetting it.
 */
let nextId = 0;
const freshId = () => `col-${++nextId}`;

const arrangement = (overrides = {}) => ({
  subtype: 2,
  splitY: 0.5,
  order: ['item-a', null],
  entryOrder: ['item-a', 'item-b', 'item-c'],
  ...overrides,
});

beforeEach(() => {
  calls.length = 0;
  server = makeServer();
});

describe('the shape of a save', () => {
  it('states the whole arrangement first, then only what moved', async () => {
    const id = freshId();
    const layout = arrangement();

    await saveCollectionLayout(id, layout);
    await saveCollectionLayout(id, { ...layout, splitY: 0.42 });

    expect(isDelta(calls[0])).toBe(false);
    expect(bodies()[0].layout).toMatchObject({ order: ['item-a', null], entryOrder: ['item-a', 'item-b', 'item-c'] });

    // The whole point: a nudged divider does not carry the rail.
    expect(isDelta(calls[1])).toBe(true);
    expect(bodies()[1].layout).toEqual({ splitY: 0.42, rev: expect.any(Number) });

    // ...and the server still holds the whole arrangement, because a delta only says what changed.
    expect(server.stored).toMatchObject({ splitY: 0.42, order: ['item-a', null], entryOrder: ['item-a', 'item-b', 'item-c'] });
  });

  it('gives each write a higher revision than the last, so their order is not the order they land in', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());
    await saveCollectionLayout(id, arrangement({ splitY: 0.3 }));
    await saveCollectionLayout(id, arrangement({ splitY: 0.7 }));

    const revs = bodies().map((body) => body.layout.rev);
    expect(revs).toEqual([...revs].sort((a, b) => a - b));
    expect(new Set(revs).size).toBe(revs.length);
  });

  it('sends nothing at all when the arrangement is what the server already confirmed', async () => {
    const id = freshId();
    const layout = arrangement();
    await saveCollectionLayout(id, layout);

    // A divider that settled back where it started, or a geometry callback with nothing new in it.
    await expect(saveCollectionLayout(id, { ...layout })).resolves.toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('re-states a whole array when it changes, never half of one', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());
    await saveCollectionLayout(id, arrangement({ order: ['item-a', 'item-b'] }));

    // Positions are re-stated whole. A delta that named one stage would be the merge the record's
    // shape forbids: it would put a card back on a stage its owner had moved it off.
    expect(bodies()[1].layout.order).toEqual(['item-a', 'item-b']);
    expect(server.stored.order).toEqual(['item-a', 'item-b']);
  });

  it('states the stage COUNT whenever it states a focus, so the server never has to look one up', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement({ subtype: 4 }));
    await saveCollectionLayout(id, arrangement({ subtype: 4, focusedIndex: 3 }));

    // A focus means nothing without the count it is bounded by, and a server that had to READ the
    // stored count could have it changed underneath by another write before this one applied.
    expect(bodies()[1].layout).toMatchObject({ focusedIndex: 3, subtype: 4 });
  });
});

describe('what a delta is measured against', () => {
  it('never sends one to a server that has no route for it, and loses nothing finding out', async () => {
    const id = freshId();
    server = makeServer({ supportsPatch: false });

    await saveCollectionLayout(id, arrangement());
    await saveCollectionLayout(id, arrangement({ splitY: 0.42 }));

    // The delta is refused rather than misread as a whole arrangement — the reason it is a separate
    // VERB — and the write is immediately re-stated whole, so nothing is lost either way.
    expect(calls.map((call) => call.options.method)).toEqual(['PUT', 'PATCH', 'PUT']);
    expect(server.stored).toMatchObject({ splitY: 0.42, order: ['item-a', null], entryOrder: ['item-a', 'item-b', 'item-c'] });
  });

  it('takes the arrangement the server ECHOED as its base, not the one it believed it sent', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());

    // Another device moved the record between our writes, at a revision our next write is still
    // above — so the server applies our delta on top of ITS order and answers with the mixture.
    server.stored = { ...server.stored, order: ['item-b', 'item-a'] };
    await saveCollectionLayout(id, arrangement({ splitY: 0.42 }));
    expect(bodies()[1].layout.order).toBeUndefined();
    expect(server.stored.order).toEqual(['item-b', 'item-a']);

    // The echo is what the base becomes, so the divergence is VISIBLE to the next write, and it
    // re-states the order rather than leaving the record holding a layout nobody arranged. Measured
    // against what this side believed it had sent, it would have said nothing and left it there.
    await saveCollectionLayout(id, arrangement({ splitY: 0.42, drawerOpen: false }));
    expect(bodies().at(-1).layout.order).toEqual(['item-a', null]);
    expect(server.stored.order).toEqual(['item-a', null]);
  });

  it('states the whole arrangement again after a write that did not get through', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());

    server.failNext = 503;
    await expect(saveCollectionLayout(id, arrangement({ splitY: 0.42 }))).rejects.toThrow();

    await saveCollectionLayout(id, arrangement({ splitY: 0.44, drawerOpen: false }));

    // The failed write never reached the server, so a delta on top of it would describe fields the
    // record never got — and nothing retries, so they would be gone for good.
    expect(isDelta(calls.at(-1)!)).toBe(false);
    expect(server.stored).toMatchObject({ splitY: 0.44, drawerOpen: false, order: ['item-a', null] });
  });

  it('corrects itself ONCE when the server says something newer is stored', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());

    // Another device wrote, far ahead of anything this session has issued.
    server.stored = { ...server.stored, rev: 50 };
    await expect(saveCollectionLayout(id, arrangement({ splitY: 0.42 }))).resolves.toBe(true);

    // The refused write, then one correction above the revision the server named, stating the whole
    // arrangement because the base it had been measured against is now known to be wrong.
    expect(calls).toHaveLength(3);
    expect(isDelta(calls[2])).toBe(false);
    expect(bodies()[2].layout.rev).toBeGreaterThan(50);
    expect(server.stored).toMatchObject({ splitY: 0.42, order: ['item-a', null] });
  });

  it('does not correct a second time — a correction is one answer, not a queue', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());

    // The record races ahead again while the correction is on its way, so the correction is refused
    // too. Chaining further would let one hung request stall every save behind it.
    const handle = server.handle;
    let seen = 0;
    server.handle = async (method: string, layout: Recorded) => {
      seen += 1;
      if (seen <= 2) server.stored = { ...server.stored, rev: (server.stored?.rev ?? 0) + 100 };
      return handle(method, layout);
    };

    await expect(saveCollectionLayout(id, arrangement({ splitY: 0.42 }))).resolves.toBe(false);
    expect(calls).toHaveLength(3);
  });
});

describe('two writes in flight', () => {
  it('lets the NEWER one win, whichever lands first', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());

    // The first save's answer is held open, so the second is issued while it is still in flight.
    let release;
    server.hold = new Promise((resolve) => { release = resolve; });
    const inFlight = saveCollectionLayout(id, arrangement({ splitY: 0.3 }));
    server.hold = null;
    await saveCollectionLayout(id, arrangement({ splitY: 0.7 }));
    release!();
    await inFlight;

    // Arrival order was first-then-second; what is stored is the arrangement made LAST.
    expect(server.stored.splitY).toBe(0.7);
  });

  it('re-states a value that moved and moved BACK, so the older write cannot restore it', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement({ splitY: 0.5 }));

    // Dragged away; this write is issued and its answer has not come back.
    let release;
    server.hold = new Promise((resolve) => { release = resolve; });
    const inFlight = saveCollectionLayout(id, arrangement({ splitY: 0.3 }));
    server.hold = null;

    // ...and dragged back to exactly where the server last confirmed it. Measured against the
    // confirmed base alone this differs by NOTHING, and sending nothing would leave the write above
    // to land unopposed and store the value the person moved off.
    await saveCollectionLayout(id, arrangement({ splitY: 0.5 }));
    release!();
    await inFlight;

    expect(server.stored.splitY).toBe(0.5);
  });
});

describe('the leaving write', () => {
  it('goes out with keepalive, no bearer, and states the whole arrangement', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());
    await saveCollectionLayout(id, arrangement({ splitY: 0.42 }), { immediate: true });

    const last = calls.at(-1)!.options;
    expect(last.keepalive).toBe(true);
    expect(last.authToken).toBeNull();
    // Never a delta: a delta's verb can be refused, and the caller recovers by re-stating — but the
    // exit write has no second chance, because the document is already going.
    expect(last.method).toBe('PUT');
    expect(last.body.layout).toMatchObject({ splitY: 0.42, order: ['item-a', null] });
  });

  it('carries the higher revision, so the save it overtakes cannot land on top of it', async () => {
    const id = freshId();
    await saveCollectionLayout(id, arrangement());

    let release;
    server.hold = new Promise((resolve) => { release = resolve; });
    const inFlight = saveCollectionLayout(id, arrangement({ splitY: 0.42 }));
    server.hold = null;
    await saveCollectionLayout(id, arrangement({ splitY: 0.42, drawerOpen: false }), { immediate: true });
    release!();
    await inFlight;

    const exit = calls.find((call) => call.options.keepalive)!.options.body;
    const overtaken = calls.filter((call) => !call.options.keepalive).at(-1)!.options.body;
    expect(exit.layout.rev).toBeGreaterThan(overtaken.layout.rev);
    expect(server.stored).toMatchObject({ splitY: 0.42, drawerOpen: false });
  });
});
