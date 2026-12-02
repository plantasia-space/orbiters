import 'plantasia.space-design/styles.css';
import { roomStore, type RoomRole } from '../src/room/roomStore';
import { setRoomRoster } from '../src/room/roomRoster';
import { mountWaitingRoom } from '../src/room/mountWaitingRoom';
import { initI18n } from '../src/i18n/index';

/**
 * The waiting room, on its own, at whatever viewport you point at it.
 *
 * Reaching the real one costs a minted grant and a second browser, which is why "does this fit a
 * phone?" went unanswered until it was answered by a screenshot from her phone. This arms the same
 * two seams the collection boot arms — the roster seam and the room store — and mounts the REAL
 * component, so what you see here is what the room draws.
 *
 * There is no room client, so Ready/Start/Leave are inert and your own row reads "you" rather than
 * your display name. Everything this page exists to look at — the fit, the order, the wrapping — is
 * unaffected by that.
 *
 * Knobs, all on the query string:
 *   ?seats=2  how many seats the room holds
 *   &here=1   how many of them are taken (you included)
 *   &listeners=1  how many people are queued for a seat
 *   &code=0   drop the join code
 *   &gate=0   the older creator-presses-Start room instead of the ready gate
 *   &skipped=2  the "n items aren't included" line
 *   &role=player|listener  look at it as someone who is not the creator
 */
const params = new URLSearchParams(window.location.search);
const num = (key: string, fallback: number) => {
  const raw = Number.parseInt(params.get(key) ?? '', 10);
  return Number.isInteger(raw) && raw >= 0 ? raw : fallback;
};
const flag = (key: string, fallback: boolean) =>
  params.has(key) ? params.get(key) !== '0' : fallback;

const seats = num('seats', 2);
const here = Math.min(num('here', 1), seats);
const listeners = num('listeners', 0);
const role = params.get('role') || 'creator';

/**
 * The quick-play switch is creator-only AND grant-gated, so the harness draws it only when asked
 * for (`?grant=<anything>`) — and then answers its calls itself.
 *
 * The stub is not laziness. Left alone, the availability call resolves the viewer's auth, which asks
 * our API for a custom token, which (on a machine where you are signed in) succeeds, which loads the
 * Firebase SDK — an unbundled dependency graph the dev server transforms on demand, and the tab
 * stops responding for the length of it. Answering here keeps the page offline and instant, and it
 * makes the switch actually PRESSABLE: it moves, it comes back with the state it asked for, and
 * `?failswitch=1` makes every write refuse so the failure line can be looked at too.
 */
if (params.has('grant')) {
  const realFetch = window.fetch.bind(window);
  let publicNow = flag('available', false);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
    const json = (body: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    if (url.includes('/rooms/match?holding=')) {
      return json({ self: publicNow ? { availableUntil: null } : null });
    }
    if (/\/rooms\/[^/]+\/visibility$/.test(url)) {
      if (flag('failswitch', false)) return Promise.resolve(new Response('', { status: 500 }));
      publicNow = String(init?.body ?? '').includes('public');
      return json({ visibility: publicNow ? 'public' : 'private', availableUntil: null });
    }
    // Anything else is not this screen's business — and answering it "signed out" is what stops the
    // auth handshake from dragging the Firebase SDK in behind it.
    return url.includes('/auth/') ? Promise.resolve(new Response('', { status: 401 })) : realFetch(input as RequestInfo, init);
  };
}

const OTHERS = ['Fomes Dryadeus', 'Asparagus Officinalis', 'Allium Cepa'];

/** A stand-in cover, drawn as a diamond because real collection covers are composed as one. */
const COVER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
      '<polygon points="100,4 196,100 100,196 4,100" fill="#e8e2d0" stroke="#8a8570"/>' +
      '<polygon points="100,30 170,100 100,170 30,100" fill="none" stroke="#6b8f5a" stroke-width="6"/>' +
      '</svg>'
  );

const peers = [
  ...Array.from({ length: Math.max(0, here - 1) }, (_, i) => ({
    clientId: `peer-${i}`,
    displayName: OTHERS[i % OTHERS.length],
    role: 'player',
    ready: i % 2 === 0,
  })),
  ...Array.from({ length: listeners }, (_, i) => ({
    clientId: `listener-${i}`,
    displayName: OTHERS[(i + 1) % OTHERS.length],
    role: 'spectator',
  })),
];

setRoomRoster({
  deckCount: 4,
  players: seats,
  collection: {
    name: 'Maar World Records',
    image: flag('cover', true) ? COVER : null,
  },
  joinCode: flag('code', true) ? 'fomes-dryadeus-3540' : null,
});

roomStore.update({
  roomId: 'dev-harness-room',
  phase: 'gathering',
  // the URL's role, as is: the harness draws whatever it is asked to
  role: role as RoomRole,
  selfClientId: 'self',
  peers,
  shape: { voices: 4, players: seats },
  readyGate: flag('gate', true),
  minPlayers: 2,
  ready: flag('ready', false),
  listenerReason: role === 'listener' ? 'account-seated' : null,
});

// Every line on this screen comes through `getT()`, so the harness is unreadable until the
// dictionary is loaded — mount after, not before.
await initI18n();
mountWaitingRoom();
