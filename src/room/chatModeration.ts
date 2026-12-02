/**
 * @file src/room/chatModeration.ts
 * @description Backend-facing moderation for room chat: the viewer's block set (hide messages
 * from xPlorers they blocked anywhere on the platform), blocking an xPlorer, and
 * reporting a chat message. All three ride the SAME auth + endpoints the rest of the platform
 * uses (session cookie → mycelium) — chat adds no new backend concepts. Because
 * chat is ephemeral (no message is stored anywhere), a report EMBEDS a snapshot of the message
 * so moderators can act without any chat storage existing.
 *
 * Every request goes out regardless of whether a bearer resolved — the session cookie
 * authenticates it on its own. Logged-out viewers degrade gracefully: the server answers 401,
 * which yields an empty block set and a "sign in" message on block/report (mute stays — it is
 * local and needs no account).
 */

import { fetchJsonFromApi } from '../api/httpClient';
import { loadUserCard } from './userCards';
import { resolveViewerAuth } from '../auth/viewerAuth';
import type { ChatMessageLike } from './chat/types';

/** The chat store slice a report reads its context from. */
type ChatTranscript = { getMessages?: (options?: { includeMuted?: boolean }) => ChatMessageLike[] } | null;
type ModerationAuth = { authToken: string | null; userId: string | null } | null;

/** One neighbouring message, as a report carries it. */
export interface ReportContextEntry {
  text: string;
  sender: { clientId: string | null; userId: string | null; displayName: string | null };
  serverTs: number | null;
  seq: number | null;
  position: 'before' | 'after';
}

/**
 * Did the server reject the request's AUTH (as opposed to the request itself)? 401 and 403 both
 * count. Returns true when the caller should show its "sign in" message.
 */
function authRejected(response: Response) {
  return response.status === 401 || response.status === 403;
}

/** Snapshot text cap — mirrors the chat message cap so a report can always carry the whole text. */
export const REPORT_SNAPSHOT_TEXT_MAX = 500;

/**
 * How much conversation travels with a report, on each side of the reported message. A single line
 * read alone is usually unjudgeable — the same sentence can be abuse or a running joke depending on
 * what came before it — so the window is what makes a moderator's decision possible at all.
 * Must not exceed the server's CHAT_CONTEXT_BEFORE_MAX / CHAT_CONTEXT_AFTER_MAX: the API rejects an
 * oversized window rather than trimming it.
 */
export const REPORT_CONTEXT_BEFORE = 30;
export const REPORT_CONTEXT_AFTER = 30;

/**
 * The viewer's platform-wide block set (userIds they blocked), for hiding those users' chat
 * messages. Pages through the existing blocks endpoint; any failure — including simply not being
 * logged in — resolves to an EMPTY set (chat must keep working for guests).
 */
export async function fetchViewerBlockedUserIds({ fetchApi = fetchJsonFromApi, auth = null }: {
  fetchApi?: typeof fetchJsonFromApi;
  auth?: ({ authToken: string | null; userId: string | null; } | null);
} = {}): Promise<Set<string>> {
  // Sent even without a bearer — the session cookie authenticates it; signed out just 401s.
  const { authToken } = auth ?? (await resolveViewerAuth());
  const set = new Set<string>();
  let cursor: string | null = null;
  try {
    // Typical block lists are tiny; the page cap only bounds a pathological account.
    for (let page = 0; page < 10; page += 1) {
      const params = new URLSearchParams({ limit: '50' });
      if (cursor) params.set('cursor', cursor);
      const response = await fetchApi(`/me/users/blocks?${params.toString()}`, { authToken });
      if (!response?.ok) {
        break;
      }
      const data = await response.json().catch(() => null);
      if (!data?.success || !Array.isArray(data.blocks)) break;
      for (const entry of data.blocks) {
        if (entry?.blockedUserId) set.add(entry.blockedUserId);
      }
      if (!data.hasNextPage || !data.cursor) break;
      cursor = data.cursor;
    }
  } catch {
    /* network/auth hiccup — an incomplete set is still better than none */
  }
  return set;
}

/**
 * Block a user (the standard platform block — hides them here AND everywhere blocks apply).
 */
export async function blockUser(blockedUserId: string, { fetchApi = fetchJsonFromApi, auth = null }: { fetchApi?: typeof fetchJsonFromApi; auth?: ModerationAuth } = {}): Promise<{ ok: boolean; alreadyBlocked?: boolean; message?: string; }> {
  // Sent even without a bearer — the session cookie authenticates it. Only the server's 401
  // means "not signed in"; a failed local token mint must not lock a signed-in user out.
  const { authToken } = auth ?? (await resolveViewerAuth());
  try {
    const response = await fetchApi('/me/users/blocks', {
      method: 'POST',
      authToken,
      body: { blockedUserId },
    });
    if (authRejected(response)) return { ok: false, message: 'Sign in to block someone.' };
    const data = await response.json().catch(() => ({}));
    if (data?.alreadyBlocked) return { ok: true, alreadyBlocked: true };
    if (!response.ok) return { ok: false, message: data?.message || 'Blocking failed.' };
    return { ok: true };
  } catch {
    return { ok: false, message: 'Blocking failed.' };
  }
}

/** Identity caps the reports API enforces. Anything longer is unusable, so it is dropped here. */
const REPORT_SNAPSHOT_ID_MAX = 128;
const REPORT_SNAPSHOT_NAME_MAX = 256;

/**
 * A context line's sender field, kept only if the reports API would accept it. The relay caps no
 * identity string, so a peer can hold a 300-character name; sending it would have the API reject
 * the whole report and hand that peer a veto over being reported near. Dropped rather than cut —
 * half an id is a different id.
 */
function usableIdentity(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

/**
 * One line of surrounding conversation, shaped the way the reports API stores it.
 * `position` records which side of the reported message it sat on, so the moderator's view can
 * rebuild the thread without inferring order from stamps the relay may not have set.
 */
function buildContextEntry(message: ChatMessageLike, position: 'before' | 'after'): ReportContextEntry {
  return {
    text: String(message?.text ?? '').slice(0, REPORT_SNAPSHOT_TEXT_MAX),
    sender: {
      clientId: usableIdentity(message?.from?.clientId, REPORT_SNAPSHOT_ID_MAX),
      userId: usableIdentity(message?.from?.userId, REPORT_SNAPSHOT_ID_MAX),
      displayName: usableIdentity(message?.from?.displayName, REPORT_SNAPSHOT_NAME_MAX),
    },
    serverTs: Number.isFinite(message?.serverTs) ? message.serverTs : null,
    seq: Number.isFinite(message?.seq) ? message.seq : null,
    position,
  };
}

/**
 * The conversation around the reported message, oldest first, excluding the message itself.
 *
 * Takes the surrounding window from the transcript the reporter was actually looking at — muted
 * senders included, since a moderator judging the exchange needs the lines the reporter saw being
 * answered, not a transcript filtered by one viewer's mutes. Empty lines are dropped (the server
 * skips them anyway) and the window is clamped on each side independently, so a message reported
 * the instant it arrives still carries everything that led up to it.
 *
 * @param message the reported message
 */
export function buildChatContext(message: ChatMessageLike, chat: ChatTranscript): ReportContextEntry[] {
  if (!chat || typeof chat.getMessages !== 'function' || !message?.msgId) return [];
  let transcript: ChatMessageLike[];
  try {
    transcript = chat.getMessages({ includeMuted: true });
  } catch {
    return [];
  }
  if (!Array.isArray(transcript) || !transcript.length) return [];

  const index = transcript.findIndex((entry) => entry?.msgId === message.msgId);
  if (index === -1) return [];

  const keep = (entry: ChatMessageLike) => String(entry?.text ?? '').trim().length > 0;
  const before = transcript
    .slice(Math.max(0, index - REPORT_CONTEXT_BEFORE), index)
    .filter(keep)
    .map((entry) => buildContextEntry(entry, 'before'));
  const after = transcript
    .slice(index + 1, index + 1 + REPORT_CONTEXT_AFTER)
    .filter(keep)
    .map((entry) => buildContextEntry(entry, 'after'));
  return [...before, ...after];
}

/**
 * Build the embedded snapshot a chat-message report carries: everything a moderator needs,
 * captured at report time, because the message itself evaporates with the room.
 * @param message a chat store message (see chatClient's ChatMessage)
 * @param [chat]
 *   the chat store, for capturing the surrounding conversation
 */
export function buildChatMessageSnapshot(message: ChatMessageLike, roomId: string | null, chat: ChatTranscript = null) {
  const context = buildChatContext(message, chat);
  return {
    text: String(message?.text ?? '').slice(0, REPORT_SNAPSHOT_TEXT_MAX),
    sender: {
      clientId: message?.from?.clientId ?? null,
      userId: message?.from?.userId ?? null,
      displayName: message?.from?.displayName ?? null,
    },
    roomId: roomId ?? null,
    serverTs: Number.isFinite(message?.serverTs) ? message.serverTs : null,
    seq: Number.isFinite(message?.seq) ? message.seq : null,
    ...(context.length ? { context } : {}),
  };
}

/**
 * Submit a chat-message report through the platform's one reports endpoint. Same structured body
 * comments send, plus the embedded snapshot; targetId is the relay message id.
 */
export async function submitChatMessageReport(
  { message, roomId, reasonCategory, reasonCode, details, copyright, chat = null }: {
    message: ChatMessageLike; roomId: string | null; reasonCategory?: string; reasonCode?: string;
    details?: string; copyright?: object;
    chat?: ChatTranscript;
  },
  { fetchApi = fetchJsonFromApi, auth = null }: {
    fetchApi?: typeof fetchJsonFromApi;
    auth?: ({ authToken: string | null; userId: string | null; } | null);
  } = {},
): Promise<{ ok: boolean; alreadyReported?: boolean; message?: string; }> {
  // Same transport rule as blocking: send it, let the cookie authenticate, read the answer.
  const { authToken } = auth ?? (await resolveViewerAuth());
  const payload: Record<string, unknown> = {
    targetType: 'chat-message',
    targetId: message?.msgId,
    reasonCategory,
    reasonCode,
    issueSurface: 'directMessage',
    goodFaithConfirmed: true,
    snapshot: buildChatMessageSnapshot(message, roomId, chat),
  };
  const trimmedDetails = typeof details === 'string' ? details.trim() : '';
  if (trimmedDetails) payload.details = trimmedDetails;
  if (copyright) payload.copyright = copyright;
  try {
    const response = await fetchApi('/reports', { method: 'POST', authToken, body: payload });
    if (authRejected(response)) return { ok: false, message: 'Sign in to report.' };
    const data = await response.json().catch(() => ({}));
    if (response.status === 409 || data?.alreadyReported) return { ok: true, alreadyReported: true };
    if (!response.ok) return { ok: false, message: data?.message || 'Report failed to send.' };
    return { ok: true };
  } catch {
    return { ok: false, message: 'Report failed to send.' };
  }
}

/**
 * Resolve a chat sender's public profile URL from the only identity a chat row carries — a userId.
 * Chat messages never carry a username (the relay only passes clientId / userId / displayName),
 * and the profile route is `/{locale}/{username}`, so the username has to be looked up.
 *
 * Goes through the shared room-wide user-card cache: the same person's card is very likely
 * already loaded for their seat in the waiting room, and if it is not, the one request made here
 * serves that seat too. This used to fetch the card just for the username and discard the rest.
 *
 * @returns absolute profile URL, or null when it cannot be resolved
 */
export async function resolveUserProfileUrl(userId: string | null | undefined, { fetchApi = fetchJsonFromApi, rootBase = null }: { fetchApi?: typeof fetchJsonFromApi; rootBase?: string | null; } = {}): Promise<string | null> {
  if (!userId) return null;
  const base = String(rootBase || '').replace(/\/+$/, '');
  if (!base) return null;
  const card = await loadUserCard(userId, { fetchApi });
  const username = card?.username || null;
  if (!username) return null;
  return `${base}/en/${encodeURIComponent(username)}`;
}
