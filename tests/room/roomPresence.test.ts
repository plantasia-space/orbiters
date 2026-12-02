// @vitest-environment jsdom
/**
 * Saying that somebody arrived or left.
 *
 * Almost everything worth testing here is about what is NOT said. Walking into a room that
 * already has people in it is one arrival, ours, not three. A person whose name resolves late has
 * not walked in again. And once the session is playing, nothing may make a sound — the constraint
 * the whole interface-sound layer is built around, and the one a refactor is most likely to break
 * quietly, because losing it produces no error and no failing render.
 *
 * The single exception is the cue marking the session BEGINNING, which lands on the boundary
 * rather than over the music.
 *
 * NOTHING HERE TELLS THE ANNOUNCER WHETHER THE WAITING ROOM IS OPEN. It derives that from the
 * room's phase, and these tests drive only the phase — deliberately, because the earlier version
 * had a setter for it, every test passed, and the real app still had it stuck on: the waiting-room
 * component returns null when the session starts instead of unmounting, so its cleanup never ran.
 * Mid-session departures then played a cue over the music and showed no toast.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RoomPeer, RoomPhase } from '../../src/room/roomStore';

const played: string[] = [];
const toasts: Array<{ message: string; type: unknown; kind: unknown }> = [];

vi.mock('../../src/room/roomCues', () => ({
  playRoomCue: (id: string) => {
    played.push(id);
    return true;
  },
  setRoomCuesArmed: vi.fn(),
  refreshCuePreference: vi.fn(async () => {}),
}));

vi.mock('../../src/core/AppNotifications', () => ({
  default: {
    showToast: (message: string, type: unknown, _duration: unknown, kind: unknown) => toasts.push({ message, type, kind }),
  },
}));

vi.mock('../../src/i18n/index', () => ({
  // Enough to assert the name reaches the copy, without depending on the wording.
  getT: () => (key: string, vars?: { name?: string }) => (vars?.name ? `${key}:${vars.name}` : key),
}));

const { roomStore } = await import('../../src/room/roomStore');
const { startRoomPresence, stopRoomPresence, subscribeToDepartures, subscribeToRoomReset } =
  await import('../../src/room/roomPresence');
const { setRoomCuesArmed } = await import('../../src/room/roomCues');

const peer = (clientId: string, displayName?: string): RoomPeer => ({ clientId, displayName });
const setPeers = (peers: RoomPeer[]) => roomStore.update({ peers });
const setPhase = (phase: RoomPhase) => roomStore.update({ phase });

/**
 * Take the baseline.
 *
 * The first store change after starting is the room as we found it, never a set of arrivals, so
 * tests about what happens NEXT have to spend it deliberately.
 */
const seedWith = (peers: RoomPeer[]) => {
  setPeers(peers);
  played.length = 0;
  toasts.length = 0;
};

/** Start the session for real: the transition, not a flag. */
const startSession = () => {
  setPhase('playing');
  played.length = 0;
  toasts.length = 0;
};

beforeEach(() => {
  played.length = 0;
  toasts.length = 0;
  // Gathering before we start watching, so the layer begins armed exactly as it does in a room.
  roomStore.update({ roomId: 'room-a', peers: [], phase: 'gathering' });
  startRoomPresence();
});

afterEach(() => {
  stopRoomPresence();
  vi.mocked(setRoomCuesArmed).mockClear();
});

describe('arrivals', () => {
  it('does not announce the people already in a room you just walked into', () => {
    // The first snapshot is three people sitting there, not three arrivals. Without the seed guard
    // this fires three cues at once the moment the room comes up.
    setPeers([peer('a', 'Ana'), peer('b', 'Bo'), peer('c', 'Cy')]);
    expect(played).toEqual([]);
  });

  it('announces someone who arrives after that', () => {
    seedWith([peer('a', 'Ana')]);
    setPeers([peer('a', 'Ana'), peer('b', 'Bo')]);
    expect(played).toEqual(['someone-joined']);
  });

  it('treats a late name resolution as the same person, not a new one', () => {
    seedWith([peer('a', 'guest-4821')]);
    // Same clientId, real name arrives once the account resolves. Announcing this would be a cue
    // for somebody who has been sitting there the whole time.
    setPeers([peer('a', 'Ana')]);
    expect(played).toEqual([]);
  });

  it('makes no SOUND about arrivals once the session is playing, but says it in words', () => {
    // The constraint is that nothing plays over somebody's music — not that nothing is said. A
    // mid-session arrival is the twin of the mid-session departure toast, and it used to be missing
    // entirely, which left the departure toast as the last word about a person who had come back.
    seedWith([peer('a', 'Ana')]);
    startSession();
    setPeers([peer('a', 'Ana'), peer('b', 'Bo')]);
    expect(played).toEqual([]);
    expect(toasts).toEqual([
      { message: 'room.presence.joined:Bo', type: 'success', kind: undefined },
    ]);
  });

  it('says someone is BACK when they had left this room, not that they joined', () => {
    // The refresh case, and the one she asked for: a drop inside the relay's grace window returns
    // under the SAME clientId, so the room genuinely knows the difference and should not tell a
    // returning player they have just arrived.
    seedWith([peer('a', 'Ana'), peer('b', 'Bo')]);
    startSession();
    setPeers([peer('a', 'Ana')]);          // Bo refreshes
    setPeers([peer('a', 'Ana'), peer('b', 'Bo')]); // ...and comes back

    expect(toasts).toEqual([
      { message: 'room.presence.left:Bo', type: 'info', kind: undefined },
      { message: 'room.presence.back:Bo', type: 'success', kind: undefined },
    ]);
  });

  it('says BACK only once — a second visit by the same person is a fresh arrival', () => {
    // The return is spent when it is announced. Someone who leaves, returns, and later joins again
    // after a real departure is not perpetually "back".
    seedWith([peer('a', 'Ana'), peer('b', 'Bo')]);
    startSession();
    setPeers([peer('a', 'Ana')]);
    setPeers([peer('a', 'Ana'), peer('b', 'Bo')]);
    toasts.length = 0;
    // Bo is here; a DIFFERENT newcomer arrives and must not inherit Bo's "back".
    setPeers([peer('a', 'Ana'), peer('b', 'Bo'), peer('c', 'Cy')]);

    expect(toasts).toEqual([
      { message: 'room.presence.joined:Cy', type: 'success', kind: undefined },
    ]);
  });

  it('does not carry a departure across rooms', () => {
    // A clientId means nothing in another room, so arriving in a NEW room is never a return.
    seedWith([peer('a', 'Ana'), peer('b', 'Bo')]);
    startSession();
    setPeers([peer('a', 'Ana')]);          // Bo leaves room-a
    roomStore.update({ roomId: 'room-b', peers: [], phase: 'playing' });
    toasts.length = 0;
    setPeers([peer('b', 'Bo')]);           // the same clientId turns up in room-b

    expect(toasts).toEqual([
      { message: 'room.presence.joined:Bo', type: 'success', kind: undefined },
    ]);
  });
});

describe('departures', () => {
  it('in the waiting room: a cue, and its listeners told', () => {
    const seen: unknown[] = [];
    const stop = subscribeToDepartures(({ displayName }) => seen.push(displayName));
    seedWith([peer('a', 'Ana'), peer('b', 'Bo')]);
    setPeers([peer('b', 'Bo')]);

    expect(played).toEqual(['someone-left']);
    expect(seen).toEqual(['Ana']);
    // No toast: the waiting room shows its own line, and two of the same thing is one too many.
    expect(toasts).toEqual([]);
    stop();
  });

  it('mid-session: words only, and NO sound', () => {
    // HER BUG, and the reason nothing here may be told what the screen is doing. The waiting-room
    // component returns null when the session starts rather than unmounting, so the old
    // screen-owned flag stayed true all session: departures played a cue over the music and showed
    // no toast — exactly backwards.
    const seen: unknown[] = [];
    const stop = subscribeToDepartures(({ displayName }) => seen.push(displayName));
    seedWith([peer('a', 'Ana'), peer('b', 'Bo')]);
    startSession();
    setPeers([peer('b', 'Bo')]);

    expect(played).toEqual([]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toContain('Ana');
    expect(seen).toEqual(['Ana']);
    stop();
  });

  it('names a peer who never had one rather than saying nothing', () => {
    seedWith([peer('a', ''), peer('b', 'Bo')]);
    startSession();
    setPeers([peer('b', 'Bo')]);
    // A blank name must not produce " left the room." with a hole at the front.
    expect(toasts[0].message).toContain('room.presence.someone');
  });

  it('announces each of several departures at once', () => {
    const seen: unknown[] = [];
    const stop = subscribeToDepartures(({ displayName }) => seen.push(displayName));
    seedWith([peer('a', 'Ana'), peer('b', 'Bo'), peer('c', 'Cy')]);
    setPeers([peer('c', 'Cy')]);
    expect(seen.sort()).toEqual(['Ana', 'Bo']);
    stop();
  });

  it('a listener that throws does not stop the others being told', () => {
    const seen: unknown[] = [];
    const stopBad = subscribeToDepartures(() => {
      throw new Error('surface exploded');
    });
    const stopGood = subscribeToDepartures(({ displayName }) => seen.push(displayName));
    seedWith([peer('a', 'Ana')]);
    setPeers([]);
    expect(seen).toEqual(['Ana']);
    stopBad();
    stopGood();
  });
});

describe('arming', () => {
  it('is armed while gathering and silenced once the session plays', () => {
    expect(setRoomCuesArmed).toHaveBeenLastCalledWith(true);
    setPhase('playing');
    expect(setRoomCuesArmed).toHaveBeenLastCalledWith(false);
  });

  it('stopping leaves the layer silent', () => {
    stopRoomPresence();
    // Whatever happens after a room ends, it must not be able to make a sound.
    expect(setRoomCuesArmed).toHaveBeenLastCalledWith(false);
  });
});

describe('the session starting', () => {
  it('says so when the room goes from gathering to playing', () => {
    seedWith([peer('a', 'Ana')]);
    setPhase('playing');
    expect(played).toEqual(['session-starting']);
  });

  it('sounds on the very transition that silences the layer', () => {
    // If this cue needed the layer armed it could only ever fire in a race with its own
    // disarming — which is why the start cue is emitted before the arming is synced.
    seedWith([peer('a', 'Ana')]);
    setPhase('playing');
    expect(played).toEqual(['session-starting']);
    expect(setRoomCuesArmed).toHaveBeenLastCalledWith(false);
  });

  it('says it exactly once, not on every later change', () => {
    seedWith([peer('a', 'Ana')]);
    setPhase('playing');
    setPeers([peer('a', 'Ana'), peer('b', 'Bo')]);
    setPeers([peer('b', 'Bo')]);
    expect(played.filter((cue) => cue === 'session-starting')).toHaveLength(1);
  });

  it('does not fire for other phase changes', () => {
    seedWith([]);
    setPhase('idle');
    expect(played).toEqual([]);
  });
});

describe('leaving a room, and going to another', () => {
  /** What tearing a room down actually does to the store: `RoomStore.reset()`, in one write. */
  const teardown = () => roomStore.update({ roomId: null, peers: [], phase: 'idle' });

  /**
   * Landing in a room, the way the relay actually does it.
   *
   * `room:joined` writes roomId, phase and peers in ONE `store.update` — worth modelling exactly,
   * because a two-step version (id first, people after) would let the announcer take an empty room
   * as its baseline and then greet everyone who was already sitting there.
   */
  const joinRoom = (roomId: string, peers: RoomPeer[]) => roomStore.update({ roomId, phase: 'gathering', peers });

  it('does not announce everyone as leaving when YOU are the one leaving', () => {
    // Disposing the client resets the store: peers empty, phase back to idle. Read as an ordinary
    // change, that is "all three left at once" — three toasts, at the moment you close the room.
    const seen: unknown[] = [];
    const stop = subscribeToDepartures(({ displayName }) => seen.push(displayName));
    seedWith([peer('a', 'Ana'), peer('b', 'Bo'), peer('c', 'Cy')]);
    teardown();

    expect(seen).toEqual([]);
    expect(toasts).toEqual([]);
    expect(played).toEqual([]);
    stop();
  });

  it('does not announce the second room in a tab as a crowd arriving', () => {
    // Room A, then room B in the same tab. The baseline has to be retaken, or B's occupants all
    // look like arrivals — exactly what the seed guard exists to prevent, defeated by a room swap.
    seedWith([peer('a', 'Ana')]);
    teardown();
    played.length = 0;
    joinRoom('room-b', [peer('x', 'Xu'), peer('y', 'Yi'), peer('z', 'Ze')]);

    expect(played).toEqual([]);
  });

  it('tells its surfaces to forget what they were saying', () => {
    // A line reading "Ana left the room." must not follow you into a room Ana was never in.
    let resets = 0;
    const stop = subscribeToRoomReset(() => {
      resets += 1;
    });
    seedWith([peer('a', 'Ana')]);
    teardown();
    expect(resets).toBe(1);
    stop();
  });

  it('a reset still announces real departures in the NEW room', () => {
    // The guard must not leave the announcer permanently seeded-shut.
    const seen: unknown[] = [];
    const stop = subscribeToDepartures(({ displayName }) => seen.push(displayName));
    seedWith([peer('a', 'Ana')]);
    joinRoom('room-b', [peer('x', 'Xu'), peer('y', 'Yi')]);
    setPeers([peer('y', 'Yi')]);

    // Xu really left room B. Ana was never announced — she belongs to a room we are no longer in.
    expect(seen).toEqual(['Xu']);
    stop();
  });
});

describe('subscription', () => {
  it('starting twice does not double every announcement', () => {
    startRoomPresence();
    seedWith([peer('a', 'Ana')]);
    setPeers([peer('a', 'Ana'), peer('b', 'Bo')]);
    expect(played).toEqual(['someone-joined']);
  });
});
