/**
 * Chat moderation backend seams: the viewer block-set fetch (paginated, guest-degrading), the
 * block call, and the chat-message report payload — especially the embedded snapshot, which is
 * the ONLY persistence an ephemeral chat message ever gets.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  buildChatContext,
  buildChatMessageSnapshot,
  REPORT_CONTEXT_AFTER,
  REPORT_CONTEXT_BEFORE,
  blockUser,
  fetchViewerBlockedUserIds,
  submitChatMessageReport,
} from '../../src/room/chatModeration';
import type { ChatMessageLike } from '../../src/room/chat/types';

const AUTH = { authToken: 'token-1', userId: 'user-me' };

function jsonResponse(data: unknown, { ok = true, status = 200 }: { ok?: boolean; status?: number } = {}) {
  return { ok, status, json: async () => data };
}

const MESSAGE: ChatMessageLike = {
  msgId: 'msg-1',
  text: 'rude words',
  from: { clientId: 'client-peer', userId: 'user-peer', displayName: 'Peer' },
  seq: 42,
  serverTs: 1_700_000_000_000,
  status: 'delivered',
};

describe('fetchViewerBlockedUserIds', () => {
  it('pages through the blocks endpoint and collects blocked userIds', async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          blocks: [{ blockedUserId: 'user-a' }, { blockedUserId: 'user-b' }],
          hasNextPage: true,
          cursor: 'c2',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, blocks: [{ blockedUserId: 'user-c' }], hasNextPage: false }),
      );
    const set = await fetchViewerBlockedUserIds({ fetchApi, auth: AUTH });
    expect([...set].sort()).toEqual(['user-a', 'user-b', 'user-c']);
    expect(fetchApi).toHaveBeenCalledTimes(2);
    expect(fetchApi.mock.calls[1][0]).toContain('cursor=c2');
    expect(fetchApi.mock.calls[0][1]).toMatchObject({ authToken: 'token-1' });
  });

  it('degrades to an empty set when logged out or when the endpoint fails', async () => {
    // No bearer is not a reason to skip the request — the session cookie may authenticate it.
    // A signed-out visitor is simply answered with a 401, which degrades to the empty set.
    const unauthorized = vi.fn().mockResolvedValue(jsonResponse({}, { ok: false, status: 401 }));
    expect(await fetchViewerBlockedUserIds({ fetchApi: unauthorized, auth: { authToken: null, userId: null } })).toEqual(
      new Set(),
    );
    expect(unauthorized).toHaveBeenCalledTimes(1);
    const failing = vi.fn().mockRejectedValue(new Error('network down'));
    expect(await fetchViewerBlockedUserIds({ fetchApi: failing, auth: AUTH })).toEqual(new Set());
  });
});

describe('blockUser', () => {
  it('posts the standard platform block', async () => {
    const fetchApi = vi.fn().mockResolvedValue(jsonResponse({ success: true }));
    const result = await blockUser('user-peer', { fetchApi, auth: AUTH });
    expect(result).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith('/me/users/blocks', {
      method: 'POST',
      authToken: 'token-1',
      body: { blockedUserId: 'user-peer' },
    });
  });

  it('treats alreadyBlocked as success and refuses when logged out', async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(jsonResponse({ success: false, alreadyBlocked: true }, { ok: false, status: 409 }));
    expect(await blockUser('user-peer', { fetchApi, auth: AUTH })).toEqual({ ok: true, alreadyBlocked: true });
    // The request still goes out without a bearer (the cookie may authenticate it); only the
    // server's 401 means "signed out", and it is answered with the sign-in hint.
    const unauthorized = vi.fn().mockResolvedValue(jsonResponse({}, { ok: false, status: 401 }));
    expect(await blockUser('user-peer', { fetchApi: unauthorized, auth: { authToken: null } as { authToken: string | null; userId: string | null } })).toEqual({
      ok: false,
      message: 'Sign in to block someone.',
    });
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('chat-message report', () => {
  it('the snapshot embeds everything a moderator needs from an ephemeral message', () => {
    expect(buildChatMessageSnapshot(MESSAGE, 'room-9')).toEqual({
      text: 'rude words',
      sender: { clientId: 'client-peer', userId: 'user-peer', displayName: 'Peer' },
      roomId: 'room-9',
      serverTs: 1_700_000_000_000,
      seq: 42,
    });
  });

  it('snapshot caps text at the chat limit and nulls what it cannot know', () => {
    const snapshot = buildChatMessageSnapshot(
      { msgId: 'm', text: 'x'.repeat(600), from: { clientId: 'c' }, seq: null, serverTs: null } as ChatMessageLike,
      null,
    );
    expect(snapshot.text).toHaveLength(500);
    expect(snapshot.sender).toEqual({ clientId: 'c', userId: null, displayName: null });
    expect(snapshot.roomId).toBeNull();
    expect(snapshot.serverTs).toBeNull();
    expect(snapshot.seq).toBeNull();
  });

  it('submits the same structured body comments send, plus target + snapshot', async () => {
    const fetchApi = vi.fn().mockResolvedValue(jsonResponse({ success: true }));
    const result = await submitChatMessageReport(
      {
        message: MESSAGE,
        roomId: 'room-9',
        reasonCategory: 'safetyConduct',
        reasonCode: 'harassmentAbuse',
        details: '  context here  ',
      },
      { fetchApi, auth: AUTH },
    );
    expect(result).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith('/reports', {
      method: 'POST',
      authToken: 'token-1',
      body: {
        targetType: 'chat-message',
        targetId: 'msg-1',
        reasonCategory: 'safetyConduct',
        reasonCode: 'harassmentAbuse',
        issueSurface: 'directMessage',
        goodFaithConfirmed: true,
        snapshot: buildChatMessageSnapshot(MESSAGE, 'room-9'),
        details: 'context here',
      },
    });
  });

  it('maps 409 to alreadyReported, failures to a readable message, logged-out to a sign-in hint', async () => {
    const conflict = vi.fn().mockResolvedValue(jsonResponse({ alreadyReported: true }, { ok: false, status: 409 }));
    expect(
      (await submitChatMessageReport({ message: MESSAGE, roomId: 'r', reasonCategory: 'other', reasonCode: 'somethingElse' }, { fetchApi: conflict, auth: AUTH })).alreadyReported,
    ).toBe(true);

    const failing = vi.fn().mockResolvedValue(jsonResponse({ message: 'Invalid targetType' }, { ok: false, status: 400 }));
    const failed = await submitChatMessageReport(
      { message: MESSAGE, roomId: 'r', reasonCategory: 'other', reasonCode: 'somethingElse' },
      { fetchApi: failing, auth: AUTH },
    );
    expect(failed).toEqual({ ok: false, message: 'Invalid targetType' });

    const unauthorized = vi.fn().mockResolvedValue(jsonResponse({}, { ok: false, status: 401 }));
    const loggedOut = await submitChatMessageReport(
      { message: MESSAGE, roomId: 'r', reasonCategory: 'other', reasonCode: 'somethingElse' },
      { fetchApi: unauthorized, auth: { authToken: null, userId: null } },
    );
    expect(loggedOut).toEqual({ ok: false, message: 'Sign in to report.' });
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('buildChatContext — the conversation a moderator needs to judge the message', () => {
  const line = (n: number) => ({
    msgId: `msg-${n}`,
    text: `line ${n}`,
    from: { clientId: `client-${n}`, userId: `user-${n}`, displayName: `Peer ${n}` },
    seq: n,
    serverTs: 1_700_000_000_000 + n,
  } as ChatMessageLike);
  const storeOf = (messages: ChatMessageLike[]) => ({ getMessages: () => messages });

  it('captures both sides of the reported message and excludes it', () => {
    const transcript = [line(1), line(2), line(3), line(4), line(5)];
    const context = buildChatContext(transcript[2], storeOf(transcript));
    expect(context.map((c) => c.text)).toEqual(['line 1', 'line 2', 'line 4', 'line 5']);
    expect(context[0].sender).toEqual({ clientId: 'client-1', userId: 'user-1', displayName: 'Peer 1' });
    expect(context[0].seq).toBe(1);
  });

  it('clamps each side independently, so a message reported on arrival still carries its lead-up', () => {
    const transcript = Array.from({ length: 200 }, (_, i) => line(i));
    const target = transcript[199];
    const context = buildChatContext(target, storeOf(transcript));
    expect(context).toHaveLength(REPORT_CONTEXT_BEFORE);
    expect(context.at(-1)!.text).toBe('line 198');

    const first = buildChatContext(transcript[0], storeOf(transcript));
    expect(first).toHaveLength(REPORT_CONTEXT_AFTER);
    expect(first[0].text).toBe('line 1');
  });

  it('never exceeds the window the API accepts', () => {
    const transcript = Array.from({ length: 500 }, (_, i) => line(i));
    const context = buildChatContext(transcript[250], storeOf(transcript));
    expect(context).toHaveLength(REPORT_CONTEXT_BEFORE + REPORT_CONTEXT_AFTER);
  });

  it('drops empty lines and survives a missing or broken store', () => {
    const transcript = [line(1), { ...line(2), text: '   ' }, line(3)];
    expect(buildChatContext(transcript[2], storeOf(transcript)).map((c) => c.text)).toEqual(['line 1']);

    expect(buildChatContext(line(1), null)).toEqual([]);
    expect(buildChatContext(line(1), { getMessages: () => { throw new Error('boom'); } })).toEqual([]);
    // A message the store has never seen yields no context rather than a wrong window.
    expect(buildChatContext(line(99), storeOf([line(1), line(2)]))).toEqual([]);
  });

  it('reads the transcript the reporter saw, muted senders included', () => {
    const getMessages = vi.fn(() => [line(1), line(2)]);
    buildChatContext(line(2), { getMessages });
    expect(getMessages).toHaveBeenCalledWith({ includeMuted: true });
  });

  it('rides along on the snapshot, and is omitted entirely when there is none', () => {
    const transcript = [line(1), line(2)];
    const withContext = buildChatMessageSnapshot(transcript[1], 'room-9', storeOf(transcript));
    expect(withContext.context!.map((c) => c.text)).toEqual(['line 1']);
    expect(buildChatMessageSnapshot(transcript[1], 'room-9')).not.toHaveProperty('context');
  });
});

describe('buildChatContext — a hostile neighbour cannot veto being reported near', () => {
  it("drops a hostile neighbour's unusable identity but keeps their line", () => {
    // The relay caps no identity string, so a peer can hold a 300-character name. The reports API
    // rejects identities past its caps — so sending one raw would 400 the whole report, letting
    // anyone make the messages around them unreportable just by renaming themselves.
    const line = (n: number) => ({
      msgId: `msg-${n}`,
      text: `line ${n}`,
      from: { clientId: `c-${n}`, userId: `user-${n}`, displayName: `Peer ${n}` },
      seq: n,
      serverTs: 1_700_000_000_000 + n,
    } as ChatMessageLike);
    const transcript = [line(1), line(2), line(3)];
    transcript[0] = {
      ...line(1),
      from: { clientId: 'c'.repeat(200), userId: 'u'.repeat(200), displayName: 'n'.repeat(400) },
    };

    const context = buildChatContext(transcript[1], { getMessages: () => transcript });
    const hostile = context.find((entry) => entry.seq === 1);

    expect(hostile!.text).toBe('line 1');
    expect(hostile!.sender).toEqual({ clientId: null, userId: null, displayName: null });
    // Never truncated: half an id is a different id, half a name is a different name.
    expect(context.find((entry) => entry.seq === 3)!.sender.displayName).toBe('Peer 3');
  });

  it('records which side of the reported message each line sat on', () => {
    const line = (n: number) => ({
      msgId: `msg-${n}`,
      text: `line ${n}`,
      from: { clientId: `c-${n}`, userId: `user-${n}`, displayName: `Peer ${n}` },
      seq: n,
      serverTs: 1_700_000_000_000 + n,
    } as ChatMessageLike);
    const transcript = [line(1), line(2), line(3), line(4)];
    const context = buildChatContext(transcript[1], { getMessages: () => transcript });

    // Placement is recorded at capture time, not inferred later from relay stamps that may be
    // missing or repeated.
    expect(context.map((entry) => [entry.seq, entry.position])).toEqual([
      [1, 'before'], [3, 'after'], [4, 'after'],
    ]);
  });
});
