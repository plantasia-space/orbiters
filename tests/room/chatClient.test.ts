/**
 * Room chat plumbing: relay-seq ordering, msgId dedupe (backlog + own echo), delivered/failed
 * states, the local mute set, and the account-block hook.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createChatClient, CHAT_DELIVERY_TIMEOUT_MS, CHAT_MAX_LENGTH } from '../../src/room/chatClient';

const ME = 'client-me';
const PEER = 'client-peer';

function makeChat() {
  const sent: object[] = [];
  const chat = createChatClient({
    sendRaw: (m: object) => sent.push(m),
    roomId: 'r1',
    getClientId: () => ME,
    now: () => Date.now(),
  });
  return { chat, sent };
}

function stamped(msgId: string | null, seq: number, text: string, clientId = PEER, userId: string | null = null) {
  return { type: 'chat:message', roomId: 'r1', msgId, seq, serverTs: 1_000 + seq, text, from: { clientId, displayName: 'P', userId } };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('chat send + delivery', () => {
  it('sends trimmed text with a msgId and tracks the message as pending', () => {
    const { chat, sent } = makeChat();
    const msgId = chat.send('  hello  ');
    expect(sent[0]).toMatchObject({ type: 'chat:message', roomId: 'r1', msgId, text: 'hello' });
    expect(chat.getMessages()[0]).toMatchObject({ msgId, text: 'hello', status: 'pending' });
  });

  it('refuses empty and over-length messages', () => {
    const { chat, sent } = makeChat();
    expect(chat.send('   ')).toBeNull();
    expect(chat.send('x'.repeat(CHAT_MAX_LENGTH + 1))).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('the relay echo IS the delivery receipt (adopts seq + sender stamps in place)', () => {
    const { chat } = makeChat();
    const msgId = chat.send('hello');
    chat.receive({ ...stamped(msgId, 7, 'hello', ME) });
    const [message] = chat.getMessages();
    expect(message).toMatchObject({ msgId, status: 'delivered', seq: 7 });
    expect(chat.getMessages()).toHaveLength(1); // upgraded in place, not duplicated
  });

  it('no echo within the timeout → failed; a relay refusal with our msgId → failed immediately', () => {
    const { chat } = makeChat();
    const a = chat.send('first');
    vi.advanceTimersByTime(CHAT_DELIVERY_TIMEOUT_MS + 1);
    expect(chat.getMessages().find((m) => m.msgId === a)!.status).toBe('failed');

    const b = chat.send('second');
    chat.handleError({ type: 'room:error', code: 'rate-limited', msgId: b });
    expect(chat.getMessages().find((m) => m.msgId === b)!.status).toBe('failed');
  });
});

describe('chat ordering + dedupe', () => {
  it('orders by relay seq regardless of arrival order; pending locals sort last', () => {
    const { chat } = makeChat();
    chat.receive(stamped('m3', 3, 'three'));
    chat.receive(stamped('m1', 1, 'one'));
    chat.receive(stamped('m2', 2, 'two'));
    chat.send('mine (pending)');
    expect(chat.getMessages().map((m) => m.text)).toEqual(['one', 'two', 'three', 'mine (pending)']);
  });

  it('a backlog replay after reconnect cannot double-insert (msgId dedupe)', () => {
    const { chat } = makeChat();
    const backlog = [stamped('m1', 1, 'one'), stamped('m2', 2, 'two')];
    chat.applyBacklog(backlog);
    chat.applyBacklog(backlog); // replayed on the re-join
    chat.receive(stamped('m2', 2, 'two')); // and once more, live
    expect(chat.getMessages()).toHaveLength(2);
  });

  it('another sender reusing a delivered msgId cannot take over that message', () => {
    const { chat } = makeChat();
    chat.receive(stamped('m1', 1, 'words of the peer', PEER));
    chat.receive(stamped('m1', 9, 'whatever', 'client-impostor'));
    expect(chat.getMessages()).toEqual([
      expect.objectContaining({ msgId: 'm1', seq: 1, text: 'words of the peer', from: expect.objectContaining({ clientId: PEER }) }),
    ]);
  });

  it('a delivered own message keeps its stamp when a reused msgId arrives later', () => {
    const { chat } = makeChat();
    const msgId = chat.send('mine');
    chat.receive(stamped(msgId, 4, 'mine', ME));
    chat.receive(stamped(msgId, 11, 'mine', 'client-impostor'));
    expect(chat.getMessages()[0]).toMatchObject({ msgId, seq: 4, status: 'delivered', from: { clientId: ME } });
  });

  it('an own message that timed out is not delivered by somebody else reusing its msgId', () => {
    const { chat } = makeChat();
    const msgId = chat.send('mine');
    vi.advanceTimersByTime(CHAT_DELIVERY_TIMEOUT_MS + 1);
    chat.receive(stamped(msgId, 5, 'mine', 'client-impostor'));
    expect(chat.getMessages()[0]).toMatchObject({ msgId, status: 'failed', from: { clientId: ME } });
  });

  it('a backlog replay still fills in the relay stamps a live copy lacked', () => {
    const { chat } = makeChat();
    chat.receive({ ...stamped('m1', 0, 'one'), seq: undefined });
    chat.applyBacklog([stamped('m1', 7, 'one')]);
    expect(chat.getMessages()[0]).toMatchObject({ msgId: 'm1', seq: 7 });
  });
});

describe('chat moderation seams', () => {
  it('local mute filters a sender out of reads (kept in the store, reversible)', () => {
    const { chat } = makeChat();
    chat.receive(stamped('m1', 1, 'noisy'));
    chat.receive(stamped('m2', 2, 'fine', 'client-other'));
    chat.muteClient(PEER);
    expect(chat.isMuted(PEER)).toBe(true);
    expect(chat.getMessages().map((m) => m.text)).toEqual(['fine']);
    expect(chat.getMessages({ includeMuted: true })).toHaveLength(2);
    chat.unmuteClient(PEER);
    expect(chat.getMessages()).toHaveLength(2);
  });

  it('never mutes self', () => {
    const { chat } = makeChat();
    chat.muteClient(ME);
    expect(chat.isMuted(ME)).toBe(false);
  });

  it('applyBlockSet (userIds) drops a blocked sender on receive and hides their history', () => {
    const { chat } = makeChat();
    chat.receive(stamped('m1', 1, 'pre-block', PEER, 'user-peer'));
    chat.applyBlockSet(['user-peer']);
    expect(chat.isBlockedUser('user-peer')).toBe(true);
    chat.receive(stamped('m2', 2, 'post-block', PEER, 'user-peer'));
    expect(chat.getMessages({ includeMuted: true })).toHaveLength(0);
    chat.applyBlockSet([]); // unblock: dropped messages stay dropped, stored history returns
    expect(chat.getMessages().map((m) => m.text)).toEqual(['pre-block']);
  });

  it('blocks never touch guests (no userId) — mute is the tool for them', () => {
    const { chat } = makeChat();
    chat.applyBlockSet(['user-peer']);
    chat.receive(stamped('m1', 1, 'guest message', PEER, null));
    expect(chat.getMessages().map((m) => m.text)).toEqual(['guest message']);
  });
});

describe('chat retry', () => {
  it('re-sends a failed message with the SAME msgId and returns it to pending', () => {
    const { chat, sent } = makeChat();
    const msgId = chat.send('hello');
    vi.advanceTimersByTime(CHAT_DELIVERY_TIMEOUT_MS + 1);
    expect(chat.getMessages()[0].status).toBe('failed');
    expect(chat.retry(msgId!)).toBe(true);
    expect(chat.getMessages()[0].status).toBe('pending');
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ type: 'chat:message', msgId, text: 'hello' });
    // The late echo still settles the retried message.
    chat.receive(stamped(msgId, 5, 'hello', ME));
    expect(chat.getMessages()[0].status).toBe('delivered');
  });

  it('retry refuses anything not failed (pending, delivered, unknown)', () => {
    const { chat } = makeChat();
    const msgId = chat.send('hello');
    expect(chat.retry(msgId!)).toBe(false); // still pending
    chat.receive(stamped(msgId, 1, 'hello', ME));
    expect(chat.retry(msgId!)).toBe(false); // delivered
    expect(chat.retry('nope')).toBe(false); // unknown
  });

  it('a retry after the clientId changed is re-attributed, so the new echo settles it', () => {
    let clientId = ME;
    const chat = createChatClient({
      sendRaw: () => {},
      roomId: 'r1',
      getClientId: () => clientId,
      now: () => Date.now(),
    });
    const msgId = chat.send('hello');
    vi.advanceTimersByTime(CHAT_DELIVERY_TIMEOUT_MS + 1);
    clientId = 'client-me-adopted'; // seat reclaim failed: a new effective identity
    expect(chat.retry(msgId!)).toBe(true);
    chat.receive(stamped(msgId, 3, 'hello', 'client-me-adopted'));
    expect(chat.getMessages()[0]).toMatchObject({ status: 'delivered', from: { clientId: 'client-me-adopted' } });
  });

  it('a pending send buffered across an identity change settles on the new-id echo', () => {
    let clientId = ME;
    const chat = createChatClient({
      sendRaw: () => {},
      roomId: 'r1',
      getClientId: () => clientId,
      now: () => Date.now(),
    });
    const msgId = chat.send('hello'); // written while reconnecting, flushed after re-registering
    clientId = 'client-me-adopted';
    chat.receive(stamped(msgId, 4, 'hello', 'client-me-adopted'));
    expect(chat.getMessages()[0]).toMatchObject({ status: 'delivered', from: { clientId: 'client-me-adopted' } });
  });

  it('a delivered message never takes a new sender, even our own current id', () => {
    const { chat } = makeChat();
    chat.receive(stamped('m1', 1, 'peer words', PEER));
    chat.receive(stamped('m1', 2, 'peer words', ME));
    expect(chat.getMessages()[0].from).toMatchObject({ clientId: PEER });
  });

  it('a retried message that times out again goes back to failed', () => {
    const { chat } = makeChat();
    const msgId = chat.send('hello');
    vi.advanceTimersByTime(CHAT_DELIVERY_TIMEOUT_MS + 1);
    chat.retry(msgId!);
    vi.advanceTimersByTime(CHAT_DELIVERY_TIMEOUT_MS + 1);
    expect(chat.getMessages()[0].status).toBe('failed');
  });
});

describe('chat message events (new-message listeners)', () => {
  it('announces NEW relay inserts with the backlog flag; never the echo of an own pending send', () => {
    const { chat } = makeChat();
    const events: unknown[] = [];
    chat.onMessage((message, meta) => events.push([message.msgId, meta.backlog]));
    const mine = chat.send('mine');
    chat.receive(stamped(mine, 1, 'mine', ME)); // own echo: upgrade in place, no event
    chat.receive(stamped('m2', 2, 'live peer'));
    chat.applyBacklog([stamped('m2', 2, 'live peer'), stamped('m3', 3, 'backlog peer')]);
    expect(events).toEqual([
      ['m2', false],
      ['m3', true], // m2's replay deduped — only the new backlog entry announces
    ]);
  });

  it('blocked senders never announce; unsubscribe stops events', () => {
    const { chat } = makeChat();
    const events: unknown[] = [];
    const unsubscribe = chat.onMessage((message) => events.push(message.msgId));
    chat.applyBlockSet(['user-bad']);
    chat.receive(stamped('m1', 1, 'dropped', PEER, 'user-bad'));
    chat.receive(stamped('m2', 2, 'kept', PEER));
    unsubscribe();
    chat.receive(stamped('m3', 3, 'after'));
    expect(events).toEqual(['m2']);
  });
});

describe('chat change notifications', () => {
  it('notifies subscribers on send, receive, and status changes; unsubscribe stops them', () => {
    const { chat } = makeChat();
    let notifications = 0;
    const unsubscribe = chat.subscribe(() => {
      notifications += 1;
    });
    const msgId = chat.send('hello'); // 1
    chat.receive(stamped(msgId, 1, 'hello', ME)); // 2 (delivered)
    chat.receive(stamped('m2', 2, 'peer')); // 3
    unsubscribe();
    chat.receive(stamped('m3', 3, 'more'));
    expect(notifications).toBe(3);
  });
});
