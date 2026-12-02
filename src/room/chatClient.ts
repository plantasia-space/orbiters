/**
 * @file src/room/chatClient.ts
 * @description Room chat plumbing — no UI (the panel design is deferred). Sends `chat:message`
 * over the room socket, keeps an ordered store of the stamped messages the relay broadcasts
 * (backlog included), tracks per-message delivery, and applies a local mute set. The relay is the
 * authority: it stamps sender + seq + serverTs, and its echo back to the sender IS the delivery
 * receipt. A `room:error` carrying our msgId (rate limit, no display name) marks that message
 * failed, as does a timeout with no echo.
 *
 * Ordering: by relay `seq` (one counter per room), pending locals last in send order. Dedupe is by
 * `msgId` — a backlog replay after a reconnect can't double-insert, and the echo of our own send
 * upgrades the pending entry in place.
 *
 * Moderation seams:
 *  - `muteClient`/`unmuteClient` — a LOCAL mute set (clientIds); muted senders' messages are kept
 *    but filtered out of `getMessages()`.
 *  - `applyBlockSet` — account-level blocks (backend-driven, keyed by USER id — blocks only exist
 *    for logged-in senders; guests are covered by mute). Blocked senders' messages are dropped on
 *    receive and filtered out of reads.
 */

import { randomMsgId } from './wire';
import type { ChatMessageLike, ChatSender } from './chat/types';

export const CHAT_MAX_LENGTH = 500;
/** No relay echo within this window → the send is presumed lost. */
export const CHAT_DELIVERY_TIMEOUT_MS = 10_000;

export type ChatMessage = ChatMessageLike;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a relayed chat message; each field is checked before use
type Loose = Record<string, any>;

type Timer = ReturnType<typeof setTimeout>;

/**
 * @param deps.sendRaw — the room socket's raw send (buffered until joined).
 * @param deps.getClientId — own identity, read live (echo detection, self-mute
 *   guard). A thunk because a failed seat reclaim can switch the effective clientId mid-session.
 * @param [deps.schedule] injectable timer (tests).
 */
export function createChatClient({
  sendRaw,
  roomId,
  getClientId,
  now = () => Date.now(),
  schedule = (fn: () => void, ms: number) => setTimeout(fn, ms),
  cancel = (h: Timer) => clearTimeout(h),
}: { sendRaw: (msg: object) => void; roomId: string; getClientId: () => string; now?: () => number; schedule?: (fn: () => void, ms: number) => Timer; cancel?: (handle: Timer) => void; }) {
  /** @type {Map<string, ChatMessage>} msgId → message (the one store; order derived on read). */
  const byId: Map<string, ChatMessage> = new Map();
  /** msgId → pending delivery timer. */
  const timers = new Map<string, Timer>();
  const muted = new Set<string>();
  /** Blocked USER ids (account-level; guests have none and can only be muted). */
  let blockedUserIds = new Set<string>();
  const listeners = new Set<() => void>();
  const messageListeners = new Set<(message: ChatMessage, meta: { backlog: boolean }) => void>();

  function notify() {
    for (const fn of listeners) {
      try {
        fn();
      } catch (error) {
        console.warn('[room chat] listener failed', error);
      }
    }
  }

  /** Tell message listeners a NEW relay message was inserted (never the echo of a pending send). */
  function announceMessage(message: ChatMessage, meta: { backlog: boolean }) {
    for (const fn of messageListeners) {
      try {
        fn(message, meta);
      } catch (error) {
        console.warn('[room chat] message listener failed', error);
      }
    }
  }

  function isBlockedSender(from: ChatSender | null | undefined) {
    const userId = from?.userId;
    return typeof userId === 'string' && userId.length > 0 && blockedUserIds.has(userId);
  }

  function orderKey(message: ChatMessage) {
    // Relay-stamped messages order by seq; pending locals sort after everything stamped, by
    // send time (serverTs is null until the echo lands).
    return message.seq !== null ? message.seq : Number.MAX_SAFE_INTEGER;
  }

  function settleTimer(msgId: string) {
    const timer = timers.get(msgId);
    if (timer !== undefined) {
      try {
        cancel(timer);
      } catch {
        /* already fired */
      }
      timers.delete(msgId);
    }
  }

  function markFailed(msgId: string) {
    settleTimer(msgId);
    const message = byId.get(msgId);
    if (message && message.status === 'pending') {
      message.status = 'failed';
      notify();
    }
  }

  return {
    /**
     * Send one chat message. Returns the local msgId (track it in UI), or null when the text is
     * empty/too long after trimming.
     */
    send(text: unknown): string | null {
      const trimmed = typeof text === 'string' ? text.trim() : '';
      if (trimmed.length === 0 || trimmed.length > CHAT_MAX_LENGTH) return null;
      const msgId = randomMsgId();
      byId.set(msgId, {
        msgId,
        text: trimmed,
        from: { clientId: getClientId() },
        seq: null,
        serverTs: now(),
        status: 'pending',
      });
      timers.set(msgId, schedule(() => markFailed(msgId), CHAT_DELIVERY_TIMEOUT_MS));
      sendRaw({ type: 'chat:message', roomId, msgId, text: trimmed });
      notify();
      return msgId;
    },

    /**
     * A stamped `chat:message` from the relay (live broadcast — echo of our own send included).
     * `backlog: true` marks a ring-buffer replay (join/reconnect context, not a live arrival) so
     * message listeners can count it as unseen without treating it as breaking news.
     */
    receive(msg: Loose | null | undefined, { backlog = false }: { backlog?: boolean } = {}) {
      if (!msg?.msgId || typeof msg.text !== 'string') return;
      if (isBlockedSender(msg.from)) return; // account-level block: dropped outright
      const existing = byId.get(msg.msgId);
      if (existing) {
        // Only the same sender's copy may stamp it. The msgId is chosen by the SENDER and is public
        // once broadcast, so a message reusing it from anyone else is somebody claiming that id —
        // and adopting its sender would put another person's name on these words.
        // Our own unconfirmed sends also accept an echo under our CURRENT clientId: a failed seat
        // reclaim can change it after the send was written (a buffered send or a retry), and the
        // relay stamps the echo with the identity that was live when it went out.
        const sameSender = msg.from?.clientId === existing.from?.clientId;
        const ownUnconfirmed = existing.status !== 'delivered' && msg.from?.clientId === getClientId();
        if (!sameSender && !ownUnconfirmed) return;
        // The echo of our own send (or a backlog duplicate): adopt the relay stamps in place.
        settleTimer(msg.msgId);
        existing.seq = Number.isFinite(msg.seq) ? msg.seq : existing.seq;
        existing.serverTs = Number.isFinite(msg.serverTs) ? msg.serverTs : existing.serverTs;
        if (msg.from) existing.from = msg.from;
        existing.status = 'delivered';
        notify();
        return;
      }
      const message: ChatMessage = {
        msgId: msg.msgId,
        text: msg.text,
        from: msg.from ?? { clientId: null },
        seq: Number.isFinite(msg.seq) ? msg.seq : null,
        serverTs: Number.isFinite(msg.serverTs) ? msg.serverTs : null,
        status: 'delivered',
      };
      byId.set(msg.msgId, message);
      notify();
      announceMessage(message, { backlog });
    },

    /** The room's ring-buffer backlog from `room:joined` (already stamped; dedupes by msgId). */
    applyBacklog(messages: unknown) {
      if (!Array.isArray(messages)) return;
      for (const msg of messages) this.receive(msg, { backlog: true });
    },

    /** Re-send a FAILED message (same msgId, so the relay's echo still matches it). */
    retry(msgId: string) {
      const message = byId.get(msgId);
      if (!message || message.status !== 'failed') return false;
      message.status = 'pending';
      message.serverTs = now();
      settleTimer(msgId);
      timers.set(msgId, schedule(() => markFailed(msgId), CHAT_DELIVERY_TIMEOUT_MS));
      sendRaw({ type: 'chat:message', roomId, msgId, text: message.text });
      notify();
      return true;
    },

    /** A relay refusal carrying one of our msgIds (rate limit, missing display name…). */
    handleError(error: Loose | null | undefined) {
      if (error?.msgId && byId.has(error.msgId)) markFailed(error.msgId);
    },

    /** Ordered messages, muted senders filtered (pass includeMuted to see them anyway). */
    getMessages({ includeMuted = false }: { includeMuted?: boolean } = {}): ChatMessage[] {
      const all = [...byId.values()].sort((a, b) => {
        const d = orderKey(a) - orderKey(b);
        return d !== 0 ? d : (a.serverTs ?? 0) - (b.serverTs ?? 0);
      });
      const visible = all.filter((m) => !isBlockedSender(m.from));
      if (includeMuted) return visible;
      return visible.filter((m) => {
        const id = m.from?.clientId;
        return !id || !muted.has(id);
      });
    },

    // ── local mute (this device only) ──
    muteClient(id: string) {
      if (id && id !== getClientId()) {
        muted.add(id);
        notify();
      }
    },
    unmuteClient(id: string) {
      if (muted.delete(id)) notify();
    },
    isMuted(id: string) {
      return muted.has(id);
    },

    /**
     * Account-level block hook: replace the viewer's blocked USER id set (fetched from the
     * backend). Blocked senders' future messages are dropped on receive; their existing messages
     * are filtered out of reads from here on. Guests carry no userId, so they never match — local
     * mute covers them.
     */
    applyBlockSet(userIds: unknown) {
      blockedUserIds = new Set<string>(Array.isArray(userIds) ? userIds.filter(Boolean) : []);
      notify();
    },

    /** Is this sender userId in the viewer's block set right now? */
    isBlockedUser(userId: unknown) {
      return typeof userId === 'string' && blockedUserIds.has(userId);
    },

    /** Subscribe to store changes. Returns an unsubscribe fn. */
    subscribe(fn: () => void) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * Subscribe to NEW relay messages as they insert (never the echo upgrade of an own pending
     * send). Listener gets `(message, { backlog })` — backlog marks a ring-buffer replay. Blocked
     * senders never announce (dropped before insert); muted senders DO (check `isMuted`).
     * Returns an unsubscribe fn.
     */
    onMessage(fn: (message: ChatMessage, meta: { backlog: boolean }) => void) {
      if (typeof fn !== 'function') return () => {};
      messageListeners.add(fn);
      return () => messageListeners.delete(fn);
    },

    dispose() {
      for (const msgId of [...timers.keys()]) settleTimer(msgId);
      listeners.clear();
      messageListeners.clear();
    },
  };
}
