/**
 * @file src/room/chat/mountRoomChatPanel.tsx
 * @description The room's wiring for the shared chat rail. The rail itself — the dockable icon,
 * the peek, the message feed, the composer — is the design system's `ChatRail`, so this file
 * owns only what is genuinely about a room:
 *   - the transport (the room chat store: send, retry, the message list),
 *   - who each sender is (their role, stamped onto the message),
 *   - what the row menu offers (mute / report / view profile) and the dialogs behind it,
 *   - the viewer's platform block set (applied to hide messages; blocking itself lives on the
 *     profile page, not in the row menu).
 * Everything else is the library's, which is what lets the website mount the same rail later.
 *
 * Mounted lazily by the room client boot (same pattern as the gathering overlay), so non-room
 * boots never load any of this.
 */
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageSquareWarning, VolumeOff, Volume2 } from 'lucide-react';
import {
  ChatRail,
  type ChatRailMenuItem,
  type ChatRailMessage,
} from 'plantasia.space-design/react';
import { Icon, IconProvider } from 'plantasia.space-design/icons';
import 'plantasia.space-design/styles.css';
import notifications from '../../core/AppNotifications';
import { roomStore } from '../roomStore';
import { getRoomClient } from '../roomClient';
import { fetchViewerBlockedUserIds, resolveUserProfileUrl } from '../chatModeration';
import { resolveViewerAuth } from '../../auth/viewerAuth';
import { onAuthRoomIdentityUpgrade, resolveAuthRoomIdentity } from '../authIdentity';
import { Constants } from '../../config/Constants';
import { getHerbariumBase } from '../../utils/cdnAssets';
import {
  isChatPanelOpen,
  setChatPanelOpen,
  setChatPanelUnread,
  subscribeChatPanel,
} from './chatPanelState';
import { ReportChatMessageDialog } from './ReportChatMessageDialog';
import { RoomMemberAvatar } from '../RoomMemberAvatar';
import type { ChatMessageLike, ChatStoreLike, RoomRole } from './types';

const HOST_ID = 'orbiters-room-chat-root';
export const CHAT_INPUT_MAX = 500;

function showChatToast(text: string, type: string = 'info') {
  notifications.showToast(text, type, 4000, 'room-chat');
}

function RoomChatRail() {
  const [roomState, setRoomState] = useState(roomStore.state);
  const [version, setVersion] = useState(0);
  const [viewer, setViewer] = useState<{ userId: string | null; canModerate: boolean }>({
    userId: null,
    canModerate: false,
  });
  const [panelOpen, setPanelOpen] = useState(isChatPanelOpen);
  useEffect(() => subscribeChatPanel(() => setPanelOpen(isChatPanelOpen())), []);

  const [reportTarget, setReportTarget] = useState<ChatMessageLike | null>(null);
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());
  const blockedRef = useRef<Set<string>>(new Set());
  /**
   * Roles STICK once seen. The relay only reports a role while its owner is present, so looking it
   * up live would repaint everything a member had already said the moment they left. Remembering
   * the role we saw keeps history honest. (The durable fix is the relay stamping the role onto the
   * message itself; this holds the line until the wire carries it.)
   */
  const rolesRef = useRef<Map<string, RoomRole>>(new Map());
  /** Which messages arrived as a replay — they count as unread but must never flash a peek. */
  const backlogRef = useRef<Set<string>>(new Set());

  useEffect(() => roomStore.subscribe(() => setRoomState(roomStore.state)), []);

  const roomId = roomState.roomId;
  const client = getRoomClient();
  const chat = (client?.chat ?? null) as ChatStoreLike | null;
  const ownClientId = client?.clientId ?? null;
  const canWrite = Boolean(client?.displayName);

  // Re-read the store on every change; the rail decides for itself what is newly arrived.
  useEffect(() => {
    if (!chat) return undefined;
    return chat.subscribe(() => setVersion((v) => v + 1));
  }, [chat]);

  useEffect(() => {
    if (!chat) return undefined;
    return chat.onMessage((message, { backlog }) => {
      if (backlog) backlogRef.current.add(message.msgId);
    });
  }, [chat]);

  // Anything remembered here was only ever true of ONE room, so a CHANGE of room clears it — not
  // merely leaving one. A tab that hops straight from room to room replaces the client and the
  // store's room id in the same tick, so the rail never observes a room-less moment in between;
  // keying this on "the room is gone" carried the old room's roles, backlog and reports into the
  // new one. Running on mount as well is a no-op — everything is already empty.
  useEffect(() => {
    rolesRef.current.clear();
    backlogRef.current.clear();
    setReportedIds(new Set());
  }, [roomId]);

  // The viewer's platform block set, fetched once per room the way the website does, then applied
  // to the chat store (hide blocked users' messages). Logged out → empty set, chat still works.
  useEffect(() => {
    if (!chat || !roomId) return undefined;
    let cancelled = false;
    // A signed-in identity can land AFTER the snapshot below (the profile lookup can lose
    // authIdentity's bounded race at join — precisely when the token mint is down). The module
    // announces the improvement; without this the moderation UI would stay locked for the
    // room's whole life.
    const unsubscribeUpgrade = onAuthRoomIdentityUpgrade((identity) => {
      if (cancelled || !identity?.userId) return;
      setViewer((viewer) => ({ userId: viewer.userId ?? identity.userId, canModerate: true }));
    });
    (async () => {
      // "Signed in" must not require a bearer: the room identity is resolved from the session
      // cookie, so it stays truthful when the local token mint is down. Two signals decide —
      // a resolved bearer, or a cookie identity (`identity.userId` already folds in the Firebase
      // uid; `auth.userId` below only covers the identity lookup losing its bounded race at
      // join, which the upgrade subscription then repairs). Note `canModerate` is still only
      // "has an account", not a real moderation permission — the server enforces the actual
      // rules on block/report; a backend-sourced permission here is a separate modelling
      // decision.
      const [auth, identity] = await Promise.all([
        resolveViewerAuth(),
        resolveAuthRoomIdentity().catch(() => null),
      ]);
      if (cancelled) return;
      setViewer({
        userId: identity?.userId ?? auth.userId ?? null,
        canModerate: Boolean(auth.authToken || identity?.userId),
      });
      const blocked = await fetchViewerBlockedUserIds({ auth });
      if (cancelled) return;
      blockedRef.current = blocked;
      chat.applyBlockSet([...blocked]);
    })();
    return () => {
      cancelled = true;
      unsubscribeUpgrade();
    };
  }, [chat, roomId]);

  const peers = roomState.peers;
  const { railMessages, byId, mutedCount } = useMemo(() => {
    if (!chat) return { railMessages: [] as ChatRailMessage[], byId: new Map(), mutedCount: 0 };
    for (const peer of peers) {
      if (peer?.clientId && peer.role) rolesRef.current.set(peer.clientId, peer.role as RoomRole);
    }
    const source = chat.getMessages();
    const index = new Map<string, ChatMessageLike>();
    const mapped = source.map((message) => {
      index.set(message.msgId, message);
      const senderId = message.from?.clientId ?? null;
      return {
        id: message.msgId,
        text: message.text,
        authorId: senderId,
        authorName: message.from?.displayName || 'someone',
        role: senderId ? (rolesRef.current.get(senderId) ?? null) : null,
        status: message.status,
        history: backlogRef.current.has(message.msgId),
      } satisfies ChatRailMessage;
    });
    const hidden = chat.getMessages({ includeMuted: true }).length - source.length;
    return { railMessages: mapped, byId: index, mutedCount: hidden };
    // `version` is the chat store's change signal — the store mutates in place.
  }, [chat, version, peers]);

  /**
   * Open a sender's profile in a new tab. Blocking someone lives there, on the profile, rather than
   * in this menu: muting a voice in one room and cutting a person off across the whole platform are
   * different weights of decision, and only the first belongs one click deep in a chat row.
   *
   * The tab is opened synchronously and filled in after the lookup — a window.open() awaited behind
   * a fetch is a popup, and gets blocked.
   */
  const openSenderProfile = useCallback(async (userId: string) => {
    // Opened synchronously and filled in after the lookup: a window.open() awaited behind a fetch
    // reads as a popup and gets blocked. Deliberately WITHOUT 'noopener' — that flag makes
    // window.open return null, which orphans the tab on about:blank with no handle to redirect or
    // close it. The opener is severed below instead, which is what noopener was there for.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    const url = await resolveUserProfileUrl(userId, { rootBase: Constants?.ROOT_BASE });
    if (!url) {
      tab?.close();
      showChatToast('Could not open that profile.', 'error');
      return;
    }
    if (tab) tab.location.href = url;
    else window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  const menuFor = useCallback(
    (railMessage: ChatRailMessage): ChatRailMenuItem[] => {
      const message = byId.get(railMessage.id);
      const senderClientId = message?.from?.clientId ?? null;
      const senderUserId = message?.from?.userId ?? null;
      if (!message || !senderClientId || !chat) return [];
      const muted = chat.isMuted(senderClientId);
      const reported = reportedIds.has(message.msgId);
      const items: ChatRailMenuItem[] = [
        {
          key: 'mute',
          label: muted ? 'Unmute here' : 'Mute here',
          icon: muted ? <Volume2 /> : <VolumeOff />,
          onSelect: () =>
            muted ? chat.unmuteClient(senderClientId) : chat.muteClient(senderClientId),
        },
      ];
      if (viewer.canModerate) {
        items.push({
          key: 'report',
          label: reported ? 'Reported' : 'Report message',
          icon: <MessageSquareWarning />,
          disabled: reported,
          onSelect: () => setReportTarget(message),
        });
      }
      if (senderUserId && senderUserId !== viewer.userId) {
        items.push({
          key: 'profile',
          // The menu item type carries one icon and no trailing slot, so the xPlorer mark takes it
          // and the arrow rides in the label — it has to read as "this leaves the room" before it
          // is clicked, not after.
          label: `View ${message.from?.displayName || 'xPlorer'}'s profile ↗`,
          // a person is an xPlorer here: the catalog's own symbol, not a lucide stand-in
          icon: <Icon name="xplorer" aria-hidden style={{ width: 16, height: 16 }} />,
          onSelect: () => { void openSenderProfile(senderUserId); },
        });
      }
      return items;
    },
    [byId, chat, openSenderProfile, reportedIds, viewer.canModerate, viewer.userId],
  );

  /**
   * The sender's face, at the head of their line.
   *
   * Resolved from the ACCOUNT stamped on the message, not from the roster: a member who has left is
   * no longer in `peers`, and a lookup through the roster would blank the faces on everything they
   * already said — the same reason the role is remembered rather than looked up live. Guests carry
   * no account and fall back to their initial, which is the whole of a guest's face anywhere else
   * in the room too.
   *
   * The cache behind it is shared with the seat list, so a room fetches each person once however
   * many lines they write.
   */
  const avatarFor = useCallback(
    (railMessage: ChatRailMessage) => {
      const message = byId.get(railMessage.id);
      return (
        <RoomMemberAvatar
          userId={message?.from?.userId ?? null}
          name={railMessage.authorName}
          // The rail sizes its own slot off the line's text; fill it rather than restate a number.
          size="100%"
        />
      );
    },
    [byId],
  );

  const unmuteAll = useCallback(() => {
    if (!chat) return;
    for (const m of chat.getMessages({ includeMuted: true })) {
      const id = m.from?.clientId;
      if (id && chat.isMuted(id)) chat.unmuteClient(id);
    }
  }, [chat]);

  if (!roomId || !chat) return null;

  return (
    <div className="dark">
      <ChatRail
        messages={railMessages}
        ownId={ownClientId}
        canWrite={canWrite}
        /*
          The room's chat has ONE way in and ONE place to be: the bubble in the room's chrome opens
          it, and it hangs from that bubble at the top right. No floating dock, no drag, no
          remembered corner — the panel is where the button is, every time, on every device.
        */
        open={panelOpen}
        onOpenChange={setChatPanelOpen}
        hideTrigger
        defaultCorner="top-right"
        storageKey={null}
        /*
          Clear of the studio header, where the chat bubble sits beside the score, so the panel
          hangs from the bubble instead of over it. The header publishes its own measured height
          (2 rem on phones, 2.5 rem from `sm` up), so this follows it instead of restating one of
          those numbers.
        */
        topClearance="var(--orbiters-top-chrome, 0px)"
        onUnreadChange={setChatPanelUnread}
        maxLength={CHAT_INPUT_MAX}
        onSend={(text) => chat.send(text)}
        onRetry={(id) => chat.retry(id)}
        menuFor={menuFor}
        avatarFor={avatarFor}
        labels={{ placeholderDisabled: 'pick a display name to chat' }}
        footer={
          mutedCount > 0 ? (
            <>
              <span>
                {mutedCount === 1 ? '1 message muted' : `${mutedCount} messages muted`}
              </span>{' '}
              <button type="button" onClick={unmuteAll} data-room-chat-unmute-all>
                unmute all
              </button>
            </>
          ) : null
        }
      />
      <ReportChatMessageDialog
        open={reportTarget !== null}
        onOpenChange={(open: boolean) => {
          if (!open) setReportTarget(null);
        }}
        message={reportTarget}
        roomId={roomId}
        chat={chat}
        showToast={showChatToast}
        onReported={(msgId) =>
          setReportedIds((prev) => {
            const next = new Set(prev);
            next.add(msgId);
            return next;
          })
        }
      />
    </div>
  );
}

/** Mount the chat rail once per tab (idempotent; reads the live store + client, so it follows
 *  a replaced room without a remount and renders nothing outside room mode). */
export function mountRoomChatPanel() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(HOST_ID)) return;
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(
    <StrictMode>
      {/* its own React root, so it needs its own provider to read icons from this environment's CDN */}
      <IconProvider baseUrl={getHerbariumBase() || undefined}>
        <RoomChatRail />
      </IconProvider>
    </StrictMode>,
  );
}
