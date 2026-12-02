/**
 * The studio header as a room fills it: the collection's name, and — while a scored room is
 * playing — the score beside it, in the same bar.
 *
 * The bar itself is the design system's `ScoreHeader` — the same component the website's composer
 * previews the score with, so what an author sees while writing and what a room sees while playing
 * cannot drift apart. This file owns only what is genuinely about a room: which sections the score
 * has, who is holding what right now, whether this client may steer, and the translations. Where
 * the bar sits, and the strip it reserves, belong to the studio (`StudioHeader`), which loads this
 * only in a room so a solo session never pulls room code in.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Dices } from 'lucide-react';
import {
  ScoreHeader,
  type ScoreHeaderAction,
  type ScoreHeaderPlayer,
  type ScoreHeaderTitle,
} from 'plantasia.space-design/react';
import { roomScore } from './roomScore';
import { roomStore } from './roomStore';
import { resolveDrawConfig } from './handDraw';
import { getRoomClient } from './roomClient';
import { getAuthRoomIdentity } from './authIdentity';
import {
  chatPanelUnread,
  setChatPanelOpen,
  subscribeChatPanel,
  toggleChatPanel,
} from './chat/chatPanelState';
import { getUserCard, loadUserCard, subscribeUserCards } from './userCards';
import { userCardAvatar } from './RoomUserCard';
import { getT } from '../i18n/index';

interface Peer {
  clientId: string;
  displayName?: string;
  userId?: string | null;
  role?: string;
}

type GrantTable = Record<string, Record<string, unknown>>;
/** One row of the resolved section table (`resolveScoreSections` in `scoreRuntime.js`). */
interface ScoreSection {
  id: string;
  name: string;
  durationMs: number;
  grants: unknown;
}

/** Two initials, so a stack still reads as people before any avatar has loaded. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '··';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/**
 * Everyone in the room by clientId, in the room's own order — which the store owns, so the faces
 * under a section here and the faces on a deck sit in the same order as each other.
 *
 * The viewer's own account id comes from the identity they registered with rather than from the
 * peer list, which is the relay's view of the OTHERS — the same reasoning the waiting room's seat
 * list follows.
 */
function buildDirectory(peers: Peer[], youLabel: string): Map<string, ScoreHeaderPlayer> {
  const directory = new Map<string, ScoreHeaderPlayer>();
  const byClientId = new Map(peers.filter((peer) => peer?.clientId).map((peer) => [peer.clientId, peer]));
  const client = getRoomClient();
  // Which client we are comes from the STORE, the same place the order does. Reading it off the
  // active client instead opens a window during a reconnect: the new client writes its id into the
  // store (and re-renders us) before it becomes the active one, and for that render we would not
  // recognise ourselves — the viewer would appear as a peer, showing their raw client id in place
  // of their name.
  const selfClientId = roomStore.state.selfClientId ?? null;
  for (const clientId of roomStore.memberOrder()) {
    const isSelf = clientId === selfClientId;
    const peer = byClientId.get(clientId);
    const displayName = isSelf ? client?.displayName ?? '' : peer?.displayName || clientId;
    const userId = (isSelf ? getAuthRoomIdentity()?.userId : peer?.userId) ?? null;
    const name = displayName || youLabel;
    directory.set(clientId, {
      id: clientId,
      name,
      avatarUrl: userCardAvatar(getUserCard(userId)),
      fallback: initialsOf(name),
    });
  }
  return directory;
}

/**
 * Who a grant table lets play, in the room's own order rather than the table's — a section whose
 * holders happen to hash differently must not reorder the faces under it.
 */
function holdersOf(grants: GrantTable, directory: Map<string, ScoreHeaderPlayer>): ScoreHeaderPlayer[] {
  const held = new Set<string>();
  for (const holders of Object.values(grants ?? {})) {
    for (const clientId of Object.keys(holders ?? {})) held.add(clientId);
  }
  return [...directory.keys()].filter((clientId) => held.has(clientId)).map((clientId) => directory.get(clientId)!);
}

/**
 * The dice: re-deal the room's hand.
 *
 * It is a header ACTION rather than one of the bar's own controls, because the bar is the design
 * system's `ScoreHeader` and the dice is not a score control — the score is not what it moves. The
 * roll is a NUDGE like every other: the relay folds one increment and rebroadcasts, and every
 * client re-derives the same new hand from the number. Nothing here computes a hand, and nothing
 * here publishes a value: two clients each incrementing locally would publish the same number and
 * lose a roll, and the relay has no cross-sender order to settle it with.
 *
 * `hidden` rather than a spliced array, so this stays one literal instead of a list assembled
 * conditionally — the bar itself is stable either way, since the actions are one child slot in a
 * fixed position and nothing inside it re-keys the controls around it.
 */
function diceAction(label: string, available: boolean): ScoreHeaderAction {
  return {
    id: 'roll',
    label,
    icon: <Dices />,
    hidden: !available,
    onClick: () => getRoomClient()?.nudgeScore('draw'),
  };
}

/**
 * The name alone until the room's score is playing — the waiting room, a room with no score — and
 * the name with the score beside it from then on. Nothing at all only when there is neither.
 */
export default function RoomScoreHeader({ title, trailing }: { title?: ScoreHeaderTitle; trailing?: ReactNode }) {
  const [, redraw] = useState(0);
  const bump = () => redraw((value) => value + 1);
  useEffect(() => roomScore.subscribe(bump), []);
  useEffect(() => roomStore.subscribe(bump), []);
  useEffect(() => subscribeUserCards(bump), []);
  useEffect(() => subscribeChatPanel(bump), []);

  const state = roomScore.current();
  const sections = roomScore.sections() as ScoreSection[] | null;
  const room = roomStore.state;
  const showing = Boolean(state && sections) && room.phase === 'playing';

  // Faces come from the public user card, the same lookup the waiting room and the chat rail use,
  // so a room fetches each person once however many surfaces show them.
  useEffect(() => {
    const ownUserId = getAuthRoomIdentity()?.userId ?? null;
    if (ownUserId) loadUserCard(ownUserId);
    for (const peer of room.peers as Peer[]) if (peer?.userId) loadUserCard(peer.userId);
  }, [room.peers]);

  if (!showing || !state || !sections) return title ? <ScoreHeader title={title} trailing={trailing} /> : null;

  const t = getT();
  const directory = buildDirectory(room.peers as Peer[], t('room.waiting.you'));
  // Any seated player may roll; a spectator may not — the same role test the nudge itself applies.
  // Only where a roll means anything: free, or a score that has run out. And only in a room that is
  // actually DEALING — the wire draw config is the room's answer, so a draw-disabled room (or one on
  // a relay too old to carry the draw at all) never shows a dice that could do nothing.
  const canRoll =
    resolveDrawConfig(room.draw).enabled &&
    (room.role === 'creator' || room.role === 'player') &&
    (state.free || state.ended);

  return (
    <ScoreHeader
      title={title}
      sections={sections.map((section, index) => ({
        id: section.id,
        name: section.name || t('room.score.section', { number: index + 1 }),
        durationMs: section.durationMs,
        players: holdersOf(section.grants as GrantTable, directory),
      }))}
      roomPlayers={holdersOf(roomScore.allGrants() as GrantTable, directory)}
      positionMs={state.positionMs}
      running={state.running}
      free={state.free}
      canControl={room.role === 'creator' || room.role === 'player'}
      onTogglePaused={() => getRoomClient()?.nudgeScore('pause')}
      onToggleFree={() => getRoomClient()?.nudgeScore('free')}
      onOpenChat={toggleChatPanel}
      chatUnread={chatPanelUnread()}
      // Inside the bar, to the LEFT of chat — chat owns the top-right corner in every room state,
      // rather than losing it to whatever control the room happens to be offering right now.
      actions={[diceAction(t('room.score.roll'), canRoll)]}
      trailing={trailing}
      // On phones the folded section list and the chat panel hang from the same corner of the same
      // bar, so opening one closes the other rather than stacking them. Only this direction needs
      // wiring: the list dismisses itself when the pointer lands anywhere outside it, the chat
      // bubble included.
      onMoreOpenChange={(open: boolean) => {
        if (open) setChatPanelOpen(false);
      }}
      // The folded list is a Radix portal under <body>, outside the bar's own inline tokens. That is
      // what the studio's portal-surface class is for: it reads the chrome theme's <body> mirror, so
      // a portalled menu themes exactly like the dock and the drawer do.
      moreContentClassName="orb-studio__portal-surface"
      labels={{
        progress: t('room.score.progress'),
        hold: t('room.score.hold'),
        release: t('room.score.release'),
        free: t('room.score.free'),
        freeOn: t('room.score.freeOn'),
        freeOff: t('room.score.freeOff'),
        chat: t('room.score.chat'),
        more: t('room.score.more'),
        next: t('room.score.next'),
      }}
    />
  );
}
