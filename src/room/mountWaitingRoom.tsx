/**
 * @file src/room/mountWaitingRoom.tsx
 * @description The waiting room: what everyone sees between arriving and the session starting.
 *
 * It is the design system's `Dialog`, mounted exactly the way the in-app Start-room dialog next
 * door mounts one — `dark orb-studio__portal-surface` on the content, which is what bridges the
 * chrome tokens onto portalled content. Without that class the library's own variants resolve
 * against the host document and come up unreadable (outline buttons paint black on black), so this
 * is not decoration: it is how a dialog is themed in this app.
 *
 * This is one screen for the whole room, not a host screen. Whoever is looking at it can invite —
 * a player waiting on two more should not have to ask the host to send the link — and the ONLY
 * thing that differs by role is who may press Start. That symmetry is deliberate: the room fills
 * faster when everybody in it can pull the next person in.
 *
 * It shows the collection you are about to play rather than the room id, because a picture of the
 * pool tells you where you are and an opaque id does not.
 *
 * Nothing here blocks the session from getting ready. The collection app boots underneath: the pool
 * is fetched, the first few releases are warmed, and the room client is armed — all while this is on
 * screen, so the wait is spent loading rather than idling. There is deliberately no progress readout
 * for that: the decks start EMPTY and nobody knows yet which cards will be dealt onto them, so a
 * "3 of 8 ready" number would be counting work the session may never need.
 *
 * Built to survive matchmaking: when there is no one to invite because the room is being FILLED
 * for you, the invite block is the only part that has to change.
 */
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, KeyRound, Link, Radius, Share2 } from 'lucide-react';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPortal,
  DialogTitle,
  Switch,
} from 'plantasia.space-design/react';
import 'plantasia.space-design/styles.css';
// This screen's own rules — the height cap, the phone rhythm, the painted portal surface — live in
// the app stylesheet, and this dialog opens BEFORE the collection app underneath it does. That app
// reaches its UI through a dynamic import, so waiting for it to pull the stylesheet in would mean
// painting the first frame unsized: a full-height cover, no column gap, and the overflow this file
// exists to avoid. Imported here so the rules arrive with the component that needs them. Bundlers
// dedupe it against the other importers.
import '../ui/react/orbitersUI.css';
import { roomStore } from './roomStore';
import { getAuthRoomIdentity } from './authIdentity';
import { RoomUserName } from './RoomUserCard';
import { RoomMemberAvatar } from './RoomMemberAvatar';
// Resolved at press time (not captured at mount) so a re-initialized room client is never stale.
import { CREATE_JOIN_TIMEOUT_MS, getRoomClient } from './roomClient';
import { getPlaygroundUrl, getRoomInviteUrl, getRoomSkippedCount } from './roomInvite';
import { buildStoryCard } from './shareStoryCard';
import { RoomShareDialog } from './RoomShareDialog';
import { getCurrentLanguage } from '../i18n/index';
import { getRoomGrantId } from './roomGrant';
import { refreshRoomAvailability, setRoomAvailability } from '../api/roomAvailabilityApi';
import { getRoomRoster } from './roomRoster';
import { primeRoomCues } from './roomCues';
import { subscribeToDepartures, subscribeToRoomReset } from './roomPresence';
import { getRoomIdFromUrl, getRoomPlayersFromUrl } from '../utils/urlParams';
import { getT } from '../i18n/index';

const HOST_ID = 'orbiters-room-overlay-root';

/**
 * How often the waiting room says "still here".
 *
 * A room is only offered to searchers while somebody is demonstrably still in
 * it. A quick-play searcher proves that by polling for candidates; someone
 * sitting here has no such errand, so this is theirs. Comfortably inside the
 * backend's presence window (45s), because a gap longer than it would drop a
 * live room off the board mid-wait.
 */
const AVAILABILITY_PING_MS = 20_000;

/**
 * The "available for matchmaking" switch, and the check-in that keeps it true.
 *
 * CREATOR ONLY, and not merely for permission. Mycelium refuses the change from
 * anyone else because `createdBy` is the one identity here that was actually
 * authenticated — the relay has none, and its `userId` is self-asserted. The same
 * wall means we cannot READ the flag on someone else's behalf either: the only
 * ways to show a guest the true state would be a copy in the relay (two homes for
 * one piece of state, which the design rejected outright) or an endpoint that
 * hands one person's room settings to another. So a guest is shown nothing rather
 * than something that might be wrong.
 */
function useRoomAvailability(isCreator: boolean) {
  const [grantId] = useState<string | null>(() => getRoomGrantId());
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // The same fact as `pending`, readable from inside a running ping — which was
  // started by an effect that closed over an older render and cannot see state.
  const pendingRef = useRef(false);

  const enabled = isCreator && Boolean(grantId);

  // Learn the current state on arrival, then keep saying "still here" for as long
  // as the room is being offered.
  //
  // Switched OFF there is nothing to hold up, so the ping stops with it — `available`
  // is in the deps for exactly that, and without it a room switched off would go
  // on scanning the whole board every 20s for the life of the waiting room. The
  // arrival read still runs either way: the switch has to show the truth before
  // anyone touches it.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const controller = new AbortController();

    const ping = async () => {
      // Never while a press is in flight. The answer would be the state from
      // BEFORE the press, and arriving after the optimistic move it would flip
      // the switch back under the person who just moved it.
      if (pendingRef.current) return;
      const state = await refreshRoomAvailability(grantId as string, { signal: controller.signal });
      // Null means "we could not tell" — a flaky call must not flip the switch
      // under someone who never touched it. Nor may a read that started before a
      // press land after it.
      if (cancelled || !state || pendingRef.current) return;
      setAvailable(state.visibility === 'public');
    };

    void ping();
    const timer = available ? setInterval(() => void ping(), AVAILABILITY_PING_MS) : null;
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearInterval(timer);
    };
  }, [available, enabled, grantId]);

  const toggle = useCallback(
    async (next: boolean) => {
      if (!enabled || pending) return;
      pendingRef.current = true;
      setPending(true);
      setFailed(false);
      // Moved optimistically: this is a web call, not a socket message, so it
      // lands a beat later than the press. Leaving the switch behind would read
      // as an unresponsive control.
      setAvailable(next);
      const state = await setRoomAvailability(grantId as string, next);
      pendingRef.current = false;
      setPending(false);
      if (state.ok) {
        setAvailable(state.visibility === 'public');
        return;
      }
      // Put it back and say so. This can fail while the socket is perfectly
      // healthy — it is a web call, not a socket message — and a silent revert
      // would look like the press never happened.
      setAvailable(!next);
      setFailed(true);
    },
    [enabled, grantId, pending]
  );

  return { show: enabled, available, pending, failed, toggle };
}

/** Roles that occupy a SEAT. A listener holds none, which is exactly what makes them a listener. */
const SEATED_ROLES = new Set(['creator', 'player']);

/**
 * May this viewer invite anyone?
 *
 * One answer for two readers that must not drift: the invite block decides whether to draw itself
 * with it, and the story card decides whether it is worth drawing at all with the same call. A
 * listener has no invitation to give — they are queued for a seat, not holding one — and a tab with
 * no invite URL has nothing to hand over. Before a role arrives, `role` is null and the invitation
 * is offered, which is the existing behaviour and the forgiving one.
 */
function canInvite(role: string | null | undefined, inviteUrl: string | null): boolean {
  if (!inviteUrl) return false;
  return !role || SEATED_ROLES.has(role);
}

interface Peer {
  clientId: string;
  displayName?: string;
  /** Platform account id, when this peer is signed in. Guests have none. */
  userId?: string | null;
  role?: string;
  /** Whether this peer has marked themselves ready. Absent from an older relay. */
  ready?: boolean;
}

interface Seat {
  key: string;
  name: string;
  /** What this seat can be looked up by — null for a guest, who has no card to show. */
  userId: string | null;
  isYou: boolean;
  isHost: boolean;
  /** Has this person said they are ready to begin? The relay's answer, never a local guess. */
  isReady: boolean;
}

/**
 * Everyone holding a seat, you first.
 *
 * `peers` is the relay's view of the OTHERS, but it is filtered by clientId anyway rather than
 * trusted to exclude us — a server that ever included self would otherwise show the viewer twice,
 * and a duplicated name in a two-person room reads as a bug in the room, not in the list.
 */
export function buildSeats(
  peers: Peer[],
  ownClientId: string | null,
  ownName: string,
  ownRole: string | null,
  youLabel: string,
  ownUserId: string | null = null,
  ownReady = false
): Seat[] {
  const seats: Seat[] = [];
  if (ownRole && SEATED_ROLES.has(ownRole)) {
    seats.push({
      key: ownClientId ?? 'self',
      name: ownName || youLabel,
      userId: ownUserId,
      isYou: true,
      isHost: ownRole === 'creator',
      // Our own flag is passed in rather than found in `peers`, for the same reason our name is:
      // the relay's peer list is everyone ELSE.
      isReady: ownReady,
    });
  }
  for (const peer of peers) {
    if (!peer?.clientId || peer.clientId === ownClientId) continue;
    if (!SEATED_ROLES.has(peer.role ?? '')) continue;
    seats.push({
      key: peer.clientId,
      name: peer.displayName || peer.clientId,
      userId: peer.userId ?? null,
      isYou: false,
      isHost: peer.role === 'creator',
      isReady: peer.ready === true,
    });
  }
  return seats;
}

/**
 * Everyone here who holds no seat — the people next in line.
 *
 * They were invisible until now, and that was a real gap rather than a tidy omission: a room whose
 * seats are full is precisely the room where somebody is waiting for one, and when a seat frees the
 * relay hands it to the longest-waiting listener. With nobody drawn, that promotion was
 * indistinguishable from nothing happening — the list simply went from two names to one, and the
 * person who had been waiting the whole time never appeared at all.
 *
 * Same shape as `buildSeats` and for the same reasons: you first, and the relay's peer list is
 * everyone else, so our own row is passed in rather than looked up.
 */
export function buildListeners(
  peers: Peer[],
  ownClientId: string | null,
  ownName: string,
  ownRole: string | null,
  youLabel: string,
  ownUserId: string | null = null
): Seat[] {
  const listeners: Seat[] = [];
  if (ownRole && !SEATED_ROLES.has(ownRole)) {
    listeners.push({
      key: ownClientId ?? 'self',
      name: ownName || youLabel,
      userId: ownUserId,
      isYou: true,
      isHost: false,
      isReady: false,
    });
  }
  for (const peer of peers) {
    if (!peer?.clientId || peer.clientId === ownClientId) continue;
    if (!peer.role || SEATED_ROLES.has(peer.role)) continue;
    listeners.push({
      key: peer.clientId,
      name: peer.displayName || peer.clientId,
      userId: peer.userId ?? null,
      isYou: false,
      isHost: false,
      // Readiness is a seat's question. A listener has nothing to be ready for until they have one.
      isReady: false,
    });
  }
  return listeners;
}

function WaitingRoom() {
  const [state, setState] = useState(roomStore.state);
  // Which of the two invitations was just copied, so the confirmation lands on the control that was
  // actually pressed. One flag for both would flash "copied" under the link when the code was taken.
  const [copied, setCopied] = useState<'link' | 'code' | null>(null);
  // Set only when the clipboard refuses the LINK (permission, insecure context). The link is no
  // longer permanently on screen, so this is what puts it there to be selected by hand — a safety
  // net that costs nothing until the moment it is needed. The CODE needs no such net: it is the
  // label of its own button, already on screen and readable.
  const [copyFailed, setCopyFailed] = useState(false);
  /**
   * The last person to leave, said in words under the roster.
   *
   * Before this, a peer who left simply vanished from the list — correct, and unreadable. It is
   * the visible twin of the departure cue and carries the whole meaning on its own, which is what
   * lets someone with sound off, or who is deaf, miss nothing.
   */
  const [departed, setDeparted] = useState<{ clientId: string; displayName: string } | null>(null);
  useEffect(() => roomStore.subscribe(() => setState(roomStore.state)), []);

  /*
    Arriving here does NOT unlock audio. This app is a different origin from the website, reached
    without a click, so the browser carries no user activation across and refuses to play anything
    until the person presses something — `primeRoomCues` runs on the first press below.
  */
  useEffect(() => {
    const stop = subscribeToDepartures(setDeparted);
    // A different room is a different set of people; whatever this line was saying is now about
    // somebody who was never here. This component survives a room change — see the mount guard at
    // the bottom of this file — so it has to be told.
    const stopReset = subscribeToRoomReset(() => setDeparted(null));

    // The FIRST press anywhere, whatever it is, is what wakes the sounds.
    //
    // On the document rather than on the dialog: the person who most needs the cues is the one
    // waiting for somebody, and they may copy the invite, flip the availability switch, click the
    // dimmed backdrop, or press nothing at all inside the panel for minutes. A listener scoped to
    // the dialog missed every press that landed beside it.
    //
    // NOT `once`. Priming can fail — audio still locked, the CDN briefly unreachable — and it
    // deliberately forgets a failed attempt so a later press can retry. With `once` there was no
    // later press: the listener had already retired, and a single unlucky first click left the
    // room silent for the life of the page. It is idempotent once it succeeds, so the cost of
    // keeping it is one no-op call per press.
    const prime = () => {
      void primeRoomCues();
    };
    document.addEventListener('pointerdown', prime, { capture: true });
    document.addEventListener('keydown', prime, { capture: true });

    return () => {
      stop();
      stopReset();
      document.removeEventListener('pointerdown', prime, { capture: true });
      document.removeEventListener('keydown', prime, { capture: true });
    };
  }, []);

  /*
    Stop saying somebody left once they are demonstrably back.

    A drop inside the relay's grace window reconnects under the SAME clientId, so the roster fills
    back in while the line beneath it still reads "Ana left the room." — a screen contradicting
    itself, which is worse than having said nothing.
  */
  useEffect(() => {
    if (!departed) return;
    const peers = (state.peers ?? []) as Peer[];
    if (peers.some((peer) => peer.clientId === departed.clientId)) setDeparted(null);
  }, [departed, state.peers]);

  const t = getT();
  // Read fresh each render rather than memoized on mount. These are cheap (a URL parse and two
  // module reads) and this only re-renders when the room store changes, but the boot URL is NOT
  // actually immutable — switching language rewrites it via `replaceState` — and an invite link
  // that quietly describes the URL from three minutes ago is the one bug this screen cannot have.
  const inviteUrl = getRoomInviteUrl();
  const skippedCount = getRoomSkippedCount();
  const roomRoster = getRoomRoster();
  const collection = roomRoster?.collection ?? null;
  // The room's own code, as the GRANT reported it on the collection read. Deliberately not read off
  // the boot URL: this is printed as THIS room's code, and a link is something anyone can hand you
  // with any code written on it.
  const joinCode = roomRoster?.joinCode ?? null;
  const deckCount = roomRoster?.deckCount ?? null;
  // The seat count is a room FACT, so it comes from the room: the relay states it on join and
  // tells everyone the same number. The boot URL carries it too and anyone can edit theirs, so it
  // is the last resort — for the moment before we are seated, and for a relay too old to say.
  const seatCount = state.shape?.players ?? getRoomPlayersFromUrl();

  const copyText = useCallback(async (text: string | null, which: 'link' | 'code') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard refused. Reveal the raw link so it can still be selected and copied by hand,
      // rather than leaving a button that silently does nothing. Nothing to reveal for the code —
      // it is already on screen as the button's own label.
      if (which === 'link') setCopyFailed(true);
    }
  }, []);

  const copyInvite = useCallback(() => copyText(inviteUrl, 'link'), [copyText, inviteUrl]);
  const copyJoinCode = useCallback(() => copyText(joinCode, 'code'), [copyText, joinCode]);

  /**
   * The room as a picture, drawn AHEAD of the press.
   *
   * Two reasons it cannot wait for the button. The card has to fetch the cover and the font, and
   * iOS refuses a share sheet raised after an `await` — the sheet must open in the same turn as the
   * gesture, so the file has to be sitting there when the finger lands. And a control that appears
   * only once its work is done is honest in a way a spinner is not: until the card exists there is
   * nothing to offer.
   *
   * It is rebuilt whenever what it depicts changes — a late-arriving cover, a language switch —
   * and the stale one is dropped, because a story showing the wrong collection is worse than none.
   */
  const [storyCard, setStoryCard] = useState<File | null>(null);
  // The press opens the preview, it does not share. What happens next is decided in there, where
  // the card can be looked at first — see `RoomShareDialog` for why a desktop must never be handed
  // straight to the OS sheet. Declared with the card because the rebuild below has to close it.
  const [sharing, setSharing] = useState(false);
  const collectionImage = collection?.image ?? null;
  const collectionName = collection?.name ?? null;
  // The card is drawn in words, so a language switch has to redraw it. Held in state and fed by the
  // app's own `languageChanged` event: this React root is not one of the listeners that switch
  // rebuilds, so reading the language at render would never see the change and the card would keep
  // the words it was born with.
  const [lang, setLang] = useState(getCurrentLanguage);
  useEffect(() => {
    const onLanguageChanged = () => setLang(getCurrentLanguage());
    window.addEventListener('languageChanged', onLanguageChanged);
    return () => window.removeEventListener('languageChanged', onLanguageChanged);
  }, []);
  // The same question the invite block asks. Nothing to draw for someone who cannot invite: the
  // button is not rendered for them, and a 1080×1920 canvas plus a cover fetch and a PNG encode is
  // a lot of work for a control that cannot appear.
  const invitable = canInvite(state.role, inviteUrl);
  useEffect(() => {
    let live = true;
    setStoryCard(null);
    // Close the preview too. It holds the card being replaced, and leaving it open would show the
    // old collection for a moment and then — once the new card landed — spring open again on its
    // own, because it is rendered on `storyCard && sharing`.
    setSharing(false);
    const link = invitable ? getPlaygroundUrl(lang) : null;
    // Without the site's origin there is no invitation to paint, only a code with nowhere to go.
    if (!link) return undefined;
    void buildStoryCard({
      coverUrl: collectionImage,
      collectionName,
      joinCode,
      invite: t('room.waiting.storyInvite'),
      codeLabel: t('room.waiting.storyCodeLabel'),
      link,
    }).then((blob) => {
      if (!live || !blob) return;
      const slug = (joinCode || 'session').replace(/[^a-z0-9-]/gi, '-');
      // "plantasia space", never "plantasia" — the product's name is both words, and this filename
      // is the one piece of it that lands in someone else's downloads folder.
      setStoryCard(new File([blob], `plantasia-space-${slug}.png`, { type: 'image/png' }));
    });
    return () => {
      live = false;
    };
    // `t` is not listed: it is a fresh function every render, and `lang` — which is what actually
    // decides the words it returns — is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionImage, collectionName, joinCode, lang, invitable]);

  /**
   * Leave the room and go back where this started.
   *
   * The relay is told FIRST and the navigation follows, because once the page is unloading there is
   * no send left to make — and a departure the relay never heard is a seat held for fifteen seconds
   * under someone who is already gone.
   *
   * `history.back()` is the return path because collection mode is entered by a full-page
   * navigation from the setup page, exactly as the studio's own "leave collection" does it. A room
   * opened from a pasted invite link has no such entry, so that case falls back to the site root
   * rather than leaving the press doing nothing at all.
   */
  const leaveRoom = useCallback(() => {
    getRoomClient()?.leaveRoom();
    if (typeof window === 'undefined') return;
    if (window.history.length > 1) window.history.back();
    else window.location.assign('/');
  }, []);

  // ABOVE the early return, with the other hooks. Every hook in this component
  // has to run on every render — React tracks them by call order, and a hook
  // placed after the `return null` below would simply not run on the renders
  // that take it, changing the count from one render to the next and throwing
  // the whole waiting room away. `state.role` is read inline rather than from
  // the `isCreator` const, which is not computed until after that return.
  const availability = useRoomAvailability(state.role === 'creator');

  // The veil a room boot opens with, before the room has said anything: the page is up by then and
  // nothing on it works yet — a deck pressed now is a deck the room has not dealt. A one-way latch:
  // it comes down when the room answers (`gathering` puts the dialog over it, `playing` is the
  // session), when it fails (`error`, set by the client's teardown), or when it has not answered in
  // the window the client itself gives a join — and it never comes back, so a teardown later on (a
  // lost connection mid-session resets the store to `idle`) cannot drop it over a running session.
  const [bootVeil, setBootVeil] = useState(() => getRoomIdFromUrl() !== null);
  const roomAnswered = state.phase !== 'idle' || Boolean(state.error);
  useEffect(() => {
    if (!bootVeil) return undefined;
    if (roomAnswered) {
      setBootVeil(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setBootVeil(false), CREATE_JOIN_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [bootVeil, roomAnswered]);

  // Focus goes to the room itself on open (see `onOpenAutoFocus`).
  const contentRef = useRef<HTMLDivElement>(null);

  if (bootVeil && !roomAnswered) {
    return <div className="dark orb-studio__portal-surface orb-room-waiting__scrim" aria-hidden />;
  }
  if (!state.roomId || state.phase !== 'gathering') return null;

  const client = getRoomClient();
  const ownClientId = client?.clientId ?? null;
  const ownName = client?.displayName ?? '';
  const isCreator = state.role === 'creator';
  const isListener = Boolean(state.role) && !SEATED_ROLES.has(state.role ?? '');

  // The viewer's own account id comes from the identity they registered with, not from the peer
  // list — the relay's peer list is everyone ELSE.
  const seats = buildSeats(
    (state.peers ?? []) as Peer[],
    ownClientId,
    ownName,
    state.role ?? null,
    t('room.waiting.you'),
    getAuthRoomIdentity()?.userId ?? null,
    state.ready === true
  );
  const listeners = buildListeners(
    (state.peers ?? []) as Peer[],
    ownClientId,
    ownName,
    state.role ?? null,
    t('room.waiting.you'),
    getAuthRoomIdentity()?.userId ?? null
  );
  // Only ever a shortfall: a room can hold more people than it has seats (listeners), and
  // "-1 seats open" is not a thing.
  const openSeats = seatCount ? Math.max(0, seatCount - seats.length) : 0;
  const isFull = seatCount !== null && openSeats === 0;
  const host = seats.find((seat) => seat.isHost);

  // How this room begins, and what is still missing before it can. All three read off the
  // relay's account of the room — the gate, the floor, and who has answered — so the button, the
  // line under it and the ticks in the seat list can never describe three different rooms.
  const readyGate = state.readyGate === true;
  const minPlayers = state.minPlayers ?? 1;
  const isReady = state.ready === true;
  // Being ready is a statement about YOURSELF, so it can be made in an empty room. You say yes, you
  // wait, and the moment the person you are waiting for says yes too the room starts under both of
  // you — nobody has to be watching the door to press something. The alternative (closing the
  // control until someone arrives) made the first person poll their own waiting room.
  //
  // The floor is still enforced, just not by this button: the relay records the flag either way and
  // refuses to start a room of one, so the two lines below are describing that refusal rather than
  // implementing it.
  const readyAlone = readyGate && isReady && seats.length < minPlayers;
  // Everyone who needs to be here is, we have answered, someone else has not.
  const waitingForOthers =
    readyGate && !readyAlone && isReady && seats.some((seat) => !seat.isReady);

  // What this screen is FOR, said in one line, and it changes as the room fills. A listener is told
  // what they are before anything else — otherwise the missing Start button reads as broken.
  let headline: string;
  // A listener because this account is already seated somewhere else says so, rather than "you're
  // listening in" — which, next to a visible empty chair, reads as the room refusing you for no
  // reason. It is also the honest answer to "why am I not playing?", which is a question only this
  // screen can answer.
  if (isListener && state.listenerReason === 'account-seated') {
    headline = t('room.waiting.alreadyHereHeadline');
  } else if (isListener) headline = t('room.waiting.listeningHeadline');
  else if (isFull) headline = t('room.waiting.everyoneHereHeadline');
  else if (openSeats > 0) headline = t('room.waiting.waitingForHeadline', { count: openSeats });
  else headline = t('room.waiting.inviteHeadline');

  const showInvite = canInvite(state.role, inviteUrl);

  // The room is being FILLED for you — the state this screen was written to
  // survive. The invitation is still there (a specific person is always worth
  // asking), but the headline stops saying "invite someone", because somebody
  // may well arrive without anyone inviting them.
  const beingFilled = availability.show && availability.available && !isFull;
  // Reassigned rather than folded into the chain above, because it depends on a
  // hook that has to run after the seat maths this screen is mostly about.
  if (beingFilled) headline = t('room.waiting.matchmakingHeadline');

  return (
    /*
      NOT modal, on purpose. A modal dialog marks every sibling of the portal `aria-hidden` and
      `pointer-events: none`, which is why the chat rail rendered next to this but could not be
      clicked or read by a screen reader — the one place two strangers are deliberately idle
      together was also the one place they could not talk. Nothing gates chat by phase; this was
      the whole of it.

      The trade is the library's scrim: Radix only renders the overlay in modal mode. So the dim is
      drawn here instead (`orb-room-waiting__scrim`, below) — the Studio's first-step veil, so the
      room reads as the one thing on screen. It stops under the room's header and under the chat
      rail, both of which stay reachable. Focus is not trapped, which is correct now that there
      is somewhere else on screen worth reaching.
    */
    <Dialog open modal={false}>
      {/*
        Not dismissible: there is nothing behind this to go back to until the room starts, so Escape
        and a click outside are both refused rather than dropping someone into a session they have
        not joined yet. Non-modal changes none of that — the handlers below still refuse. `dark` +
        the portal-surface bridge is this app's dialog idiom — the theme, and the token bridge that
        makes the library's variants resolve on portalled content.

        No close X (`showCloseButton={false}`): the dialog is controlled open with no change handler,
        so the X would be inert, and an inert control is worse than none.
      */}
      {/*
        The library's own dim is modal-only (see above), so the room brings its own: a portal of the
        same dialog, mounted before the content so it stacks under it at the same layer. Themed like
        the dialog (`dark` + the portal bridge) so the veil is the chrome's own background colour.
      */}
      <DialogPortal>
        <div className="dark orb-studio__portal-surface orb-room-waiting__scrim" aria-hidden />
      </DialogPortal>
      <DialogContent
        className="dark orb-studio__portal-surface orb-room-waiting"
        showCloseButton={false}
        // 22rem fitted the screen before it carried an availability switch. That
        // block adds a line of explanation next to a control, and at 22rem the
        // hint wrapped to three lines and the room code broke mid-word — so the
        // cap, not the content, was what looked wrong.
        //
        // The height cap and the phone rhythm live in `orb-room-waiting` rather than
        // here: they are media-queried, and there is no Tailwind pass in this app to
        // express that inline.
        style={{ maxWidth: '26rem' }}
        // Focus goes to the room, not into it. Radix focuses the first control it finds, which is
        // the quick-play switch, and a touch screen keeps that focus ring on it until something else
        // is tapped: the switch opened looking selected. The dialog itself takes focus instead, so it
        // is announced and Tab starts inside it, and no control is drawn as picked.
        ref={contentRef}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        {/*
          Centred on purpose. The library header is `text-center sm:text-left`, so on anything
          desktop-width it goes left — right for a form, wrong for this, where the title IS the
          room's status and sits above a centred cover. Set inline because this app has no Tailwind
          pass to add an `sm:` variant with.
        */}
        <DialogHeader style={{ textAlign: 'center' }}>
          <DialogTitle>{headline}</DialogTitle>
          <DialogDescription>
            {[collection?.name, deckCount ? t('room.waiting.decks', { count: deckCount }) : null]
              .filter(Boolean)
              .join(' · ')}
          </DialogDescription>
        </DialogHeader>

        <div
          className="orb-room-waiting__body"
          // The column gap is in the app stylesheet with the cover, and for the same reason: it
          // tightens on a phone, and an inline gap would outrank the media query that tightens it.
          style={{ display: 'flex', flexDirection: 'column', marginTop: '0.35rem' }}
        >
          <CollectionMark image={collection?.image ?? null} name={collection?.name ?? null} />

          <SeatList seats={seats} openSeats={openSeats} listeners={listeners} t={t} />

          {/*
            The same switch the room creation page sets — one state, two controls.
            Above the invitation because it is the wider door: it decides whether
            anyone can be sent here at all, while the code and link below decide
            who you personally ask.
          */}
          {availability.show ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: '0.4rem'
              }}
            >
              {/*
                A settings row, not a centred sentence: the label takes the whole line and the switch
                is pinned to the end of it. Centred, the row was a phrase with a control tacked onto
                the back of it — and on a phone, where the label needs two lines, that put the switch
                somewhere different depending on how the words happened to wrap. Now it is always in
                the same place, and the label is a wide target rather than four words.

                The quick-play mark is the same one the search tab carries, which says which feature
                this is faster than any wording could. It and the switch both refuse to shrink: they
                are the two fixed things in a row whose middle is free to wrap.
              */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <Radius aria-hidden style={{ width: '1rem', height: '1rem', opacity: 0.7, flexShrink: 0 }} />
                <label
                  htmlFor="room-available-for-matchmaking"
                  style={{ flex: 1, minWidth: 0, fontSize: '0.85rem', cursor: 'pointer' }}
                >
                  {t('room.waiting.availabilityHint')}
                </label>
                <Switch
                  id="room-available-for-matchmaking"
                  checked={availability.available}
                  disabled={availability.pending}
                  onCheckedChange={(next: boolean) => void availability.toggle(next)}
                  style={{ flexShrink: 0 }}
                />
              </div>
              {/*
                This is a web call, not a socket message, so it can fail while the
                room itself is perfectly healthy. Said plainly rather than left as
                a switch that quietly sprang back.
              */}
              {availability.failed ? (
                <span style={{ fontSize: '0.75rem', color: 'var(--color-destructive, #f87171)' }}>
                  {t('room.waiting.availabilityFailed')}
                </span>
              ) : null}
            </div>
          ) : null}

          {showInvite ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {/*
                The block's only line of instruction, and it is here only when it says something the
                buttons cannot. There used to be a label over each of them — "share the code" over a
                button showing the code, "send the link" over a button reading "copy link" — four
                pieces of text for two actions that already describe themselves, and on a phone four
                more lines to push everything else off the bottom. What survives is the one fact
                neither button carries: the seats are gone, so whoever comes now comes to listen.
              */}
              {isFull ? (
                <span style={{ fontSize: '0.75rem', opacity: 0.7 }}>
                  {t('room.waiting.inviteListener')}
                </span>
              ) : null}

              {/*
                The code first, and larger than the link, because it is the invitation that works on
                whoever is standing next to you — you say it out loud. The link is for the people who
                are not here. A room whose mint could not draw a code has none, and then the link is
                simply the whole of the invitation.

                The code IS the button: pressing the thing you are reading is the shortest path from
                saying it to sending it. Same key as the website's "enter code" control, so the thing
                you read out and the thing they type into are marked alike.
              */}
              {joinCode ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={copyJoinCode}
                    aria-label={t('room.waiting.codeCopy')}
                    style={{
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      fontSize: '1rem',
                      // Codes are minted words-with-hyphens and can outgrow this narrow dialog. The
                      // library button is one-line by decree (nowrap + fixed height), so a long code
                      // would silently overflow it — let it wrap at its hyphens and give the button
                      // its height back. `anywhere` is the net for a single over-long segment.
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      height: 'auto',
                      minHeight: '2.25rem',
                      paddingBlock: '0.4rem',
                    }}
                  >
                    <KeyRound />
                    {copied === 'code' ? t('room.waiting.copied') : joinCode}
                  </Button>
                </div>
              ) : null}

              {/*
                The link is a button too, not a field. A box you can put a cursor in says "type
                here", and this one refuses everything typed into it — it was only ever a place to
                READ a URL nobody reads. Both invitations are now the same gesture: press the thing,
                it is copied.
              */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                <Button type="button" variant="secondary" onClick={copyInvite}>
                  <Link />
                  {copied === 'link' ? t('room.waiting.copied') : t('room.waiting.copyLink')}
                </Button>
                {/*
                  Only once the clipboard has actually refused. Then the link has to be somewhere it
                  can be selected by hand, or the button is a control that does nothing.
                */}
                {copyFailed && inviteUrl ? (
                  <span
                    style={{
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      fontSize: '0.7rem',
                      opacity: 0.7,
                      wordBreak: 'break-all',
                      userSelect: 'all',
                    }}
                  >
                    {inviteUrl}
                  </span>
                ) : null}
              </div>

              {/*
                The third invitation, and the only one that survives being posted: the room drawn as
                a picture, with the code on it. A story strips the link a share carries and a painted
                URL cannot be tapped, so what the image SAYS is the whole of the invite.

                Rendered only once the card exists — there is nothing to offer before that. It says
                "share room" rather than "share image" because the room is what is being handed
                over; the picture is only how. Its own row, outside the link's group: that group is
                the link and the fallback that reveals it, and this belongs to neither.
              */}
              {storyCard ? (
                <Button type="button" variant="secondary" onClick={() => setSharing(true)}>
                  <Share2 />
                  {t('room.waiting.shareRoom')}
                </Button>
              ) : null}
            </div>
          ) : null}

          {/*
            Somebody left, said in words.

            Sticky rather than timed: a room you are waiting in is a screen you look away from, and
            a line that had already faded would leave the roster one short with no explanation —
            which is the exact bug this closes.

            Cleared only by something that makes it untrue: that person reappearing on the roster,
            or the room changing. NOT by this screen going away — it returns null rather than
            unmounting, so nothing would ever have run.

            Deliberately neutral about WHY. The relay reports a departure with no reason, so
            "disconnected" would be a guess, and a wrong guess reads worse than saying less.
          */}
          {departed ? (
            <span style={{ fontSize: '0.75rem', opacity: 0.7, textAlign: 'center' }}>
              {t('room.presence.left', { name: departed.displayName })}
            </span>
          ) : null}

          {/*
            How a room begins, and it is the RELAY that says which of these two it is — never a
            constant here, or two people on two builds would sit in one room looking at different
            answers and only one of them would be the one being enforced.

            Ready gate: there is no Start. Everyone seated answers for themselves and the
            room starts itself on the last yes, which is also the only way both players enter play
            on the same instant rather than one of them being told to by the other. A creator alone
            is refused — a multiplayer session is at least two people — and is told that plainly
            rather than being handed a button that would fail.

            Gate off: the older rule, unchanged. Start stays live even with empty seats, because a
            host who wants to begin anyway — playing alone, or testing — must not be locked out of
            their own room by a chair nobody is coming to sit in.
          */}
          {readyGate ? (
            isListener ? (
              <span style={{ fontSize: '0.8rem', opacity: 0.7, textAlign: 'center' }}>
                {t('room.waiting.waitingToStart')}
              </span>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {/* Once you have said yes the button itself turns green: your own answer lives here,
                    not as a label in your seat row. */}
                <Button
                  variant={isReady ? 'success' : 'default'}
                  // The room is portalled outside the app's theme scope, so the label must not lean
                  // on a theme's foreground: on the green, use the page's own background colour —
                  // the same ink as the check on a ready seat's face.
                  style={isReady ? { color: 'var(--background)' } : undefined}
                  onClick={() => getRoomClient()?.setReady(!isReady)}
                >
                  {isReady ? <Check /> : null}
                  {isReady ? t('room.waiting.readyYes') : t('room.waiting.ready')}
                </Button>
                {/*
                  One line under the button saying what is still being waited for, so a room that has
                  not started never reads as a room that is broken. Only shown once you have
                  answered — before that the thing being waited for is you, and the button already
                  says so.
                */}
                {readyAlone || waitingForOthers ? (
                  <span style={{ fontSize: '0.75rem', opacity: 0.7, textAlign: 'center' }}>
                    {readyAlone
                      ? t('room.waiting.readyAlone')
                      : t('room.waiting.readyWaiting')}
                  </span>
                ) : null}
              </div>
            )
          ) : isCreator ? (
            <Button onClick={() => getRoomClient()?.startRoom()}>{t('room.waiting.start')}</Button>
          ) : (
            <span style={{ fontSize: '0.8rem', opacity: 0.7, textAlign: 'center' }}>
              {host
                ? t('room.waiting.hostStarts', { name: host.name })
                : t('room.waiting.waitingToStart')}
            </span>
          )}

          {/*
            The way out. This dialog used to refuse Escape and outside clicks on the
            grounds that there was nothing behind it to go back to — but there is: the setup page
            this room was minted from, which is a full-page navigation away, so `history.back()`
            lands exactly there. The refusals stay, because leaving should be something you press
            rather than something a stray click does to you.

            It announces the departure before navigating, so the seat frees at once instead of being
            held through a grace window that exists to forgive accidents. `ghost` because this is the
            quietest thing on the screen — present, and never competing with Ready.
          */}
          <Button variant="ghost" onClick={leaveRoom} style={{ alignSelf: 'center' }}>
            {t('room.waiting.leave')}
          </Button>

          {/*
            What the creator's own access left out of the pool. Told here because this is where the
            creator now lands — they no longer pass a setup page that could have said it, and a room
            that quietly comes up shorter than the collection it was started from reads as a bug.
          */}
          {skippedCount > 0 ? (
            <span style={{ fontSize: '0.75rem', opacity: 0.7, textAlign: 'center' }}>
              {t('room.waiting.skippedItems', { count: skippedCount })}
            </span>
          ) : null}
        </div>
      </DialogContent>
      {/*
        A sibling of the waiting room, not a child of its body: it is a dialog of its own, and
        nesting it inside the content would put it under the scroll cap this screen sets on itself.
        Mounted only while it is open so the preview's object URL exists only for as long as it is
        being looked at.
      */}
      {storyCard && sharing ? (
        <RoomShareDialog
          open
          onOpenChange={setSharing}
          file={storyCard}
          inviteUrl={inviteUrl}
          onCopyLink={copyInvite}
          copied={copied === 'link'}
          t={t}
        />
      ) : null}
    </Dialog>
  );
}

/**
 * The collection, as a picture.
 *
 * A plain image, sized by the app stylesheet: the artwork already carries its own framing
 * (collection covers are composed as diamonds), and the library has no entity-image primitive to
 * reach for — `Avatar` is for people and would crop this to a circle. Note that `Avatar` could not
 * be used with a `style` prop anyway: it applies its `size` as an inline style and spreads caller
 * props AFTER it, so any style passed in silently wipes the dimensions.
 *
 * Renders nothing when the pool has no cover — an empty frame would just be a hole.
 */
function CollectionMark({ image, name }: { image: string | null; name: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!image || failed) return null;
  return (
    <img
      className="orb-room-waiting__cover"
      src={image}
      alt={name ?? ''}
      onError={() => setFailed(true)}
      // Sized in the app stylesheet, not here: it shrinks on a phone, where this was the single
      // biggest thing standing between the title and the controls, and an inline width would win
      // over the media query that does the shrinking.
      style={{ alignSelf: 'center' }}
    />
  );
}

/** Who is here: the chairs, the empty ones, and the people next in line for one. */
function SeatList({
  seats,
  openSeats,
  listeners,
  t,
}: {
  seats: Seat[];
  openSeats: number;
  listeners: Seat[];
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
      {seats.map((seat) => (
        <SeatRow key={seat.key} seat={seat} t={t} />
      ))}
      {Array.from({ length: openSeats }, (_, index) => (
        <div
          key={`open-${index}`}
          style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', opacity: 0.55 }}
        >
          <Avatar size={24}>
            <AvatarFallback>+</AvatarFallback>
          </Avatar>
          <span style={{ flex: 1, fontSize: '0.85rem' }}>{t('room.waiting.openSeat')}</span>
        </div>
      ))}
      {/*
        The queue, drawn only when there is one. Below the chairs and dimmed, because these people
        are in the room but not in the game yet — and the moment a chair frees, the top of this list
        moves up into it. Without this the promotion had nothing to move FROM: the seat list lost a
        name and gained one, and the person who had been waiting was never on screen either side of
        it, which reads as a seat quietly vanishing.
      */}
      {listeners.length > 0 ? (
        <>
          <span style={{ fontSize: '0.7rem', opacity: 0.55, marginTop: '0.15rem' }}>
            {t('room.waiting.listenersLabel')}
          </span>
          {listeners.map((listener) => (
            <SeatRow key={listener.key} seat={listener} t={t} />
          ))}
        </>
      ) : null}
    </div>
  );
}

/**
 * One seat. The row is deliberately the same row it always was — a face, a name, the badges.
 * Who somebody IS stays one gesture away (hover on a pointer, the info button on a phone), so
 * the list keeps reading as a list of chairs rather than a stack of profiles.
 *
 * A room holds at most four people, so every seat's card is loaded up front: that is the whole
 * session's cost, it gives each row a real face instead of a letter, and it makes opening
 * someone's card instant. Guests have no card — no avatar, no hover, no button, just their name.
 */
function SeatRow({
  seat,
  t,
}: {
  seat: Seat;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  return (
    // Laid out in orbitersUI.css (`orb-room-waiting__seat`): the name gives way and truncates, the
    // badges wrap under each other, and nothing in the row can push the room wider than the screen.
    <div className="orb-room-waiting__seat">
      {/* Ready is a small green check on the face, not a word in the row: it says the same thing,
          takes no width, and so can never push the row wider than the room. Only ever added — no
          check is "hasn't said yet", which needs no mark of its own. */}
      <span className="orb-room-waiting__seat-avatar">
        <RoomMemberAvatar userId={seat.userId} name={seat.name} size={22} />
        {seat.isReady ? (
          <span
            className="orb-room-waiting__seat-ready"
            role="img"
            aria-label={t('room.waiting.readyBadge')}
            title={t('room.waiting.readyBadge')}
          >
            <Check aria-hidden size={8} strokeWidth={3.5} />
          </span>
        ) : null}
      </span>
      <div className="orb-room-waiting__seat-name">
        <RoomUserName userId={seat.userId} name={seat.name}>
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: '0.85rem',
            }}
          >
            {seat.name}
          </span>
        </RoomUserName>
      </div>
      <div className="orb-room-waiting__seat-badges">
        {/* Quiet, borderless state labels — what `tone` is for. The bordered variants would
            shout, and these are the calmest thing in the room. */}
        {seat.isYou ? <Badge tone="info">{t('room.waiting.you')}</Badge> : null}
        {seat.isHost ? <Badge tone="neutral">{t('room.waiting.host')}</Badge> : null}
      </div>
    </div>
  );
}

/** Mount the waiting room once per tab (idempotent — a re-init reuses the existing host, and it
 *  reads the live store + client, so it follows a replaced room without a remount). */
export function mountWaitingRoom() {
  if (typeof document === 'undefined') return;
  let host = document.getElementById(HOST_ID);
  if (host) return;
  host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(
    <StrictMode>
      <WaitingRoom />
    </StrictMode>
  );
}
