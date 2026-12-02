// @vitest-environment jsdom
/**
 * The shared device-sensor toggle: one button between two people at one instrument.
 *
 * A sensor is not like the other shared controls, because it is somebody's actual phone. So the
 * switch and the device come apart, and that split is what this file pins:
 *
 *   - the SWITCH belongs to the DECK. Every client sees every deck's switch, whichever deck they
 *     are looking at, and whether or not they have ever opened the Sensors panel — the first build
 *     hung it off the one sensor controller, which is per CLIENT and follows the focused voice, so
 *     a press reached a peer only if that peer happened to be focused on the same deck AND had
 *     opened that panel. In a real two-client room it therefore synced nothing.
 *   - the DEVICE is this client's own, and only it can be on an axis. Whoever presses ON drives it;
 *     a peer's ON stands this device down and leaves the switch lit.
 *
 * The switch's on/off is the deck's own `x-sensor-enable` parameter; each test deck has a real
 * parameter manager (`makeSensorDecks`), and a press is what the room would publish from it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  applyRemoteSensor,
  applySensorSnapshot,
  attachSensorDevice,
  drivenDimensions,
  forgetVoiceSensorState,
  isDrivenLocally,
  isRoomActive,
  isSensorEnabled,
  pressSensor,
  resetSensorBridge,
  sensorDriver,
  setExternalTargets,
  setRoomSensorPublishers,
  subscribeVoiceSensors,
  syncDeviceToSwitch,
  voiceSensorSnapshot,
} from '../../src/input/sensorSwitches';
import { makeSensorDecks } from './sensorDecks';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const DECK_A = 'voice-a';
const DECK_B = 'voice-b';

let decks: Loose;
let published: Loose;
let device: Loose;
let focused: Loose;
let dimension: Loose;
const focusCalls: Loose[] = [];

/** Wire a room up the way the room client does. */
function joinRoom({ canEdit = () => true, hasDevice = true }: { canEdit?: Loose; hasDevice?: boolean } = {}) {
  decks.setCanEdit(canEdit);
  decks.presses.length = 0;
  published = decks.presses;
  focused = DECK_A;
  dimension = 'dim-1';
  const axes = { x: false, y: false, z: false };
  device = {
    created: 0,
    // Stateful, like the real controller: it remembers what it was told, so the bridge's
    // "say nothing to a device that already agrees" check is exercised rather than bypassed.
    setAxisActive: vi.fn((axis, on) => { (axes as Loose)[axis] = on === true; }),
    isAxisEnabled: (axis: Loose) => (axes as Loose)[axis] === true,
    axes,
  };
  setRoomSensorPublishers({
    params: decks.params,
    focusedVoice: () => focused,
    selfId: () => 'me',
    dimensionOf: () => dimension,
    focus: (voiceId) => { focusCalls.push(voiceId); focused = voiceId; },
    device: ({ create }: Loose) => {
      if (!hasDevice) return null;
      if (create) device.created += 1;
      return device;
    },
  });
}

/**
 * Let a moment pass. A peer's press lands at the top priority, the way every room write does, and
 * the parameter manager lets nothing lower overwrite it in the same instant; a player's own press a
 * moment later is an ordinary press.
 */
let clock = 1_000_000;
function later() {
  clock += 1_000;
  vi.setSystemTime(clock);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock);
  resetSensorBridge();
  decks = makeSensorDecks();
  setRoomSensorPublishers({ params: decks.params });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('solo, every deck has its own switch', () => {
  it('has no wire until a room brings one', () => {
    expect(isRoomActive()).toBe(false);
    joinRoom();
    expect(isRoomActive()).toBe(true);
  });

  it('lights X on the deck it was pressed on and nowhere else', () => {
    // The leak this store exists to end: one controller per client held one X, so pressing X on
    // deck II lit it on deck I, III and IV as well. Each deck's switch is its own now.
    pressSensor(DECK_B, 'x', true);

    expect(isSensorEnabled(DECK_B, 'x')).toBe(true);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
    expect(isSensorEnabled(DECK_B, 'y')).toBe(false);
  });

  it('works the attached device for the deck it is on', () => {
    const axes = { x: false, y: false, z: false };
    const device = {
      setAxisActive: vi.fn((axis, on) => { (axes as Loose)[axis] = on === true; }),
      isAxisEnabled: (axis: Loose) => (axes as Loose)[axis] === true,
    };
    attachSensorDevice(device);

    pressSensor(DECK_A, 'x', true);
    expect(device.setAxisActive).toHaveBeenCalledWith('x', true);
    expect(isDrivenLocally(DECK_A, 'x')).toBe(true); // solo, a lit switch is this client's

    pressSensor(DECK_A, 'x', false);
    expect(device.setAxisActive).toHaveBeenLastCalledWith('x', false);
  });

  it('names no driver: there is nobody else to name', () => {
    pressSensor(DECK_A, 'x', true);
    expect(sensorDriver(DECK_A, 'x')).toBeNull();
  });

  it('keeps the switches when the room ends — they are this client’s decks', () => {
    joinRoom();
    // The room test seam names the dimension; after the room the realm answers for the deck itself,
    // which for a voice nothing registered is `default`. Press where both agree.
    dimension = 'default';
    pressSensor(DECK_A, 'x', true);
    applyRemoteSensor(DECK_B, 'y', true, 'them');

    setRoomSensorPublishers({ params: decks.params }); // the room is gone; the decks are not

    expect(isRoomActive()).toBe(false);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(true);
    expect(isSensorEnabled(DECK_B, 'y')).toBe(true);
    expect(sensorDriver(DECK_B, 'y')).toBe('them'); // what the badge last knew; the next press clears it
  });

  it('announces a press on the document, for the phone mirror and the chrome', () => {
    const seen: Loose[] = [];
    const listener = (event: Loose) => seen.push(event.detail);
    document.addEventListener('sensorToggleChanged', listener);
    pressSensor(DECK_A, 'z', true);
    document.removeEventListener('sensorToggleChanged', listener);

    expect(seen).toEqual([{ axis: 'z', key: 'sZ', value: true, source: 'local', dimension: 'default', voiceId: DECK_A }]);
  });
});

describe('a sample goes only where this device is the driver', () => {
  it('routes to every lit switch solo — they are all this client’s', () => {
    setRoomSensorPublishers({ params: decks.params, focusedVoice: () => DECK_A, dimensionOf: () => 'dim-1' });
    pressSensor(DECK_A, 'x', true);
    expect(drivenDimensions(DECK_A, 'x')).toEqual(['dim-1']);
  });

  it('stops routing to an axis a peer claimed, however lit it still reads', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    expect(drivenDimensions(DECK_A, 'x')).toEqual(['dim-1']);

    applyRemoteSensor(DECK_A, 'x', true, 'them');

    expect(isSensorEnabled(DECK_A, 'x')).toBe(true); // the lamp is theirs now
    expect(drivenDimensions(DECK_A, 'x')).toEqual([]); // and so is the axis
    expect(device.setAxisActive).toHaveBeenLastCalledWith('x', false);
  });

  it('announces a peer’s press as `room`, so the paired phone’s mirror still hears it', () => {
    joinRoom();
    const seen: Loose[] = [];
    const listener = (event: Loose) => seen.push(event.detail.source);
    document.addEventListener('sensorToggleChanged', listener);
    applyRemoteSensor(DECK_A, 'x', true, 'them');
    document.removeEventListener('sensorToggleChanged', listener);
    expect(seen).toEqual(['room']);
  });
});

describe('a press focuses the deck it was made on — unless the selection already reaches it', () => {
  it('leaves a multi-selection alone when the pressed deck is in it', async () => {
    const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
    voiceRegistry.register(DECK_A, { id: DECK_A });
    voiceRegistry.register(DECK_B, { id: DECK_B });
    voiceRegistry.toggleSelection(DECK_B); // {A, B}, B primary
    try {
      pressSensor(DECK_A, 'x', true);
      expect(voiceRegistry.getSelection()).toEqual([DECK_A, DECK_B]);
      expect(voiceRegistry.activeId).toBe(DECK_B);
    } finally {
      voiceRegistry.clear();
    }
  });

  it('focuses a deck the selection does not reach', async () => {
    const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
    voiceRegistry.register(DECK_A, { id: DECK_A });
    voiceRegistry.register(DECK_B, { id: DECK_B });
    try {
      pressSensor(DECK_B, 'x', true);
      expect(voiceRegistry.activeId).toBe(DECK_B);
    } finally {
      voiceRegistry.clear();
    }
  });
});

describe('the paired phone reaches its own decks without the focus', () => {
  it('claims an axis on a deck the phone drives while the screen looks elsewhere', () => {
    joinRoom(); // focused on A
    setExternalTargets([DECK_B]);

    pressSensor(DECK_B, 'x', true);

    expect(focusCalls).toEqual([]); // the phone never moves the screen
    expect(sensorDriver(DECK_B, 'x')).toBe('me'); // and the room hears whose it is
    expect(isDrivenLocally(DECK_B, 'x')).toBe(true);
    expect(drivenDimensions(DECK_B, 'x')).toEqual(['dim-1']);
    expect(device.setAxisActive).not.toHaveBeenCalled(); // the phone feeds it, not this device
  });
});

describe('the switch belongs to the deck', () => {

  it('shows a peer’s press on a deck this client is NOT looking at', () => {
    joinRoom();
    focused = DECK_A;

    applyRemoteSensor(DECK_B, 'x', true, 'them');

    // The regression this exists for: keyed on the focused voice, this press was dropped and the
    // other player's toggle never lit.
    expect(isSensorEnabled(DECK_B, 'x')).toBe(true);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
  });

  it('shows a peer’s press on a client that has never opened the Sensors panel', () => {
    joinRoom({ hasDevice: false });

    applyRemoteSensor(DECK_A, 'y', true);

    // The controller is built lazily, on first use of that panel — and the player who is being
    // shown somebody else's switch has no reason to have opened it.
    expect(isSensorEnabled(DECK_A, 'y')).toBe(true);
  });

  it('keeps each deck’s switch to itself', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    applyRemoteSensor(DECK_B, 'z', true, 'them');

    // Only the names ride the snapshot's sensors; the on/off rides its parameters.
    expect(voiceSensorSnapshot(DECK_A)).toEqual({ x: { by: 'me' } });
    expect(voiceSensorSnapshot(DECK_B)).toEqual({ z: { by: 'them' } });
    expect(decks.value(DECK_A, 'x', 'dim-1')).toBe(1);
    expect(decks.value(DECK_B, 'x', 'dim-1')).toBe(0);
  });

  it('can answer for a deck nobody is looking at, so a snapshot carries it', () => {
    joinRoom();
    focused = DECK_A;
    applyRemoteSensor(DECK_B, 'x', true, 'them');
    focused = DECK_B;

    // A client publishes snapshots for every deck it holds, not just the focused one.
    expect(voiceSensorSnapshot(DECK_B)).toEqual({ x: { by: 'them' } });
  });

  it('says nothing about a deck nothing has been said about', () => {
    joinRoom();
    // Absent means "nothing to say", never "switch yours off".
    expect(voiceSensorSnapshot('voice-untouched')).toBeNull();
  });

  it('tells that deck’s toggle to re-read, and only that deck’s', () => {
    joinRoom();
    const onA = vi.fn();
    const onB = vi.fn();
    subscribeVoiceSensors(DECK_A, onA);
    subscribeVoiceSensors(DECK_B, onB);

    applyRemoteSensor(DECK_A, 'x', true);

    expect(onA).toHaveBeenCalled();
    expect(onB).not.toHaveBeenCalled();
  });
});

describe('a press is shared, and either player can switch it off', () => {
  it('publishes the press for the deck it was made on', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    pressSensor(DECK_A, 'x', false);

    expect(published).toEqual([[DECK_A, 'x', true], [DECK_A, 'x', false]]);
  });

  it('does not echo a peer’s press back', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true);
    expect(published).toEqual([]);
  });

  it('refuses a press in the same instant as a peer\'s, and says so', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true, 'them');

    // Same arbitration as every routed control: the room's write wins the instant it lands.
    expect(pressSensor(DECK_A, 'x', false)).toBe(false);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(true);
  });

  it('claims nothing with a press ON in the same instant as a peer\'s ON', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true, 'them');

    // The switch already reads on, so only who wrote last can tell this press was refused.
    expect(pressSensor(DECK_A, 'x', true)).toBe(false);
    expect(sensorDriver(DECK_A, 'x')).toBe('them');
    expect(isDrivenLocally(DECK_A, 'x')).toBe(false);
    expect(published).toEqual([]);
  });

  it('never lets a snapshot that changes nothing get in the way of the next press', () => {
    joinRoom();
    applySensorSnapshot(DECK_A, { dims: [['dim-1', { 'y-sensor-enable': 0 }], ['dim-2', { 'y-sensor-enable': 0 }]] });

    expect(pressSensor(DECK_A, 'y', true)).toBe(true);
    expect(isSensorEnabled(DECK_A, 'y')).toBe(true);
  });

  it('lets this player switch off what the other one switched on', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true);
    later();

    expect(pressSensor(DECK_A, 'x', false)).toBe(true);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
    expect(published).toEqual([[DECK_A, 'x', false]]);
  });

  it('refuses a press on a deck the room says is not this player’s', () => {
    joinRoom({ canEdit: () => false });

    expect(pressSensor(DECK_A, 'x', true)).toBe(false);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
    expect(published).toEqual([]);
  });
});

describe('whoever presses it on is the one driving', () => {
  it('puts this device on the axis of the deck it is focused on', () => {
    joinRoom();
    focused = DECK_A;

    pressSensor(DECK_A, 'x', true);

    expect(device.setAxisActive).toHaveBeenCalledWith('x', true);
    expect(isDrivenLocally(DECK_A, 'x')).toBe(true);
  });

  it('builds the controller on demand for a player who never opened the panel', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);

    // Switching it on IS the reason to have one — and the prompt that may follow is this player's,
    // because this player pressed it.
    expect(device.created).toBe(1);
  });

  it('drives the deck it was pressed on, by moving the device there first', () => {
    joinRoom();
    focused = DECK_A;

    pressSensor(DECK_B, 'x', true); // one device — so it goes where the press was

    expect(isSensorEnabled(DECK_B, 'x')).toBe(true);
    expect(published).toEqual([[DECK_B, 'x', true]]);
    // The alternative was a switch lit for everyone with nobody behind it, and pressing again a
    // no-op. The pairing button focuses the tile first for the same reason.
    expect(isDrivenLocally(DECK_B, 'x')).toBe(true);
    expect(device.setAxisActive).toHaveBeenCalledWith('x', true);
  });

  it('stands this device down when the other player claims the axis', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.setAxisActive.mockClear();

    applyRemoteSensor(DECK_A, 'x', true);

    expect(device.setAxisActive).toHaveBeenCalledWith('x', false);
    expect(isDrivenLocally(DECK_A, 'x')).toBe(false);
    expect(isSensorEnabled(DECK_A, 'x')).toBe(true); // …and the switch stays lit
  });

  it('never builds a controller just to stand one down', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true);

    // Nothing was running here, so there is nothing to switch off — and no permission to ask for.
    expect(device.created).toBe(0);
  });

  it('hands driving over on a press off and a press on again', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true); // they are driving
    later();
    pressSensor(DECK_A, 'x', false);
    pressSensor(DECK_A, 'x', true);

    expect(isDrivenLocally(DECK_A, 'x')).toBe(true);
  });
});

describe('the switch says WHOSE device is on it', () => {
  it('names this player when they press it', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    expect(sensorDriver(DECK_A, 'x')).toBe('me');
  });

  it('names the peer who pressed it', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true, 'them');
    expect(sensorDriver(DECK_A, 'x')).toBe('them');
  });

  it('follows a handover', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true, 'them');
    later();
    pressSensor(DECK_A, 'x', false);
    pressSensor(DECK_A, 'x', true);
    expect(sensorDriver(DECK_A, 'x')).toBe('me');
  });

  it('names nobody once it is switched off', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    pressSensor(DECK_A, 'x', false);
    // A face left on a dark toggle would be a small lie waiting to be read.
    expect(sensorDriver(DECK_A, 'x')).toBeNull();
  });

  it('carries the driver to a late joiner', () => {
    joinRoom();
    applySensorSnapshot(DECK_B, { dims: [['dim-1', { 'x-sensor-enable': 1 }]], sensors: { x: { by: 'them' } } });
    expect(sensorDriver(DECK_B, 'x')).toBe('them');
  });

  it('says nobody for an axis that is off', () => {
    joinRoom();
    expect(sensorDriver(DECK_A, 'x')).toBeNull();
  });
});

describe('a claim does not outlive the deck it was made on', () => {
  it('stops counting as driven once this client looks at another deck', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    expect(isDrivenLocally(DECK_A, 'x')).toBe(true);

    focused = DECK_B; // one controller, and it follows the focus

    // Otherwise this client's face stays on a switch nothing is driving — and the snapshot skips
    // that axis for good, because it believes the axis is still ours.
    expect(isDrivenLocally(DECK_A, 'x')).toBe(false);
  });

  it('lets a snapshot correct a deck this client has left', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    focused = DECK_B;

    applySensorSnapshot(DECK_A, { dims: [['dim-1', { 'x-sensor-enable': 0 }]] });

    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
  });
});

describe('the toggles hear about the room itself', () => {
  it('re-reads on the way IN, not only on the way out', () => {
    const listener = vi.fn();
    subscribeVoiceSensors(DECK_A, listener);

    joinRoom();

    // A toggle mounted before the room was rendering the controller's own answer; arriving in a
    // room changes which question it should be asking, and nothing else would tell it.
    expect(listener).toHaveBeenCalled();
  });

  it('does not leave a dead listener set behind per dealt voice', () => {
    joinRoom();
    const off = subscribeVoiceSensors(DECK_A, () => {});
    off();
    // Nothing observable to assert on but the absence of a leak: re-subscribing must still work.
    const seen = vi.fn();
    subscribeVoiceSensors(DECK_A, seen);
    applyRemoteSensor(DECK_A, 'x', true, 'them');
    expect(seen).toHaveBeenCalled();
  });
});

describe('the switch is per DIMENSION, like everything else about an axis', () => {
  it('keeps each dimension’s switch to itself', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);

    dimension = 'dim-2';

    // The regression: one switch per deck stayed lit on a dimension nothing was driving.
    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
    dimension = 'dim-1';
    expect(isSensorEnabled(DECK_A, 'x')).toBe(true);
  });

  it('tracks who is driving per dimension too', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    dimension = 'dim-2';
    applyRemoteSensor(DECK_A, 'x', true, 'them');

    expect(sensorDriver(DECK_A, 'x')).toBe('them');
    dimension = 'dim-1';
    expect(sensorDriver(DECK_A, 'x')).toBe('me');
  });

  it('takes this device off an axis the new dimension does not have switched on', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.setAxisActive.mockClear();

    dimension = 'dim-2';
    syncDeviceToSwitch(DECK_A);

    // The controller re-reads its OWN per-dimension enables on a dimension change and acts on them
    // by itself, so it could resume an axis from an earlier session while the room's switch — the
    // one everybody can see — read off.
    expect(device.setAxisActive).toHaveBeenCalledWith('x', false);
  });

  it('never STARTS an axis on a dimension change — that is not somebody pressing something', () => {
    joinRoom();
    applyRemoteSensor(DECK_A, 'x', true, 'them'); // on, but theirs
    device.setAxisActive.mockClear();

    syncDeviceToSwitch(DECK_A);

    expect(device.setAxisActive).not.toHaveBeenCalledWith('x', true);
  });
});

describe('the device and the switch cannot drift apart', () => {
  it('re-syncs a deck you come back to, after a peer switched it off while you were away', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.isAxisEnabled = () => true; // the controller still has it, as its own store would

    focused = DECK_B;
    applyRemoteSensor(DECK_A, 'x', false, 'them'); // cannot reach the controller from here
    focused = DECK_A;
    device.setAxisActive.mockClear();

    syncDeviceToSwitch(DECK_A);

    // Otherwise refocusing restores the axis from the controller's own store and starts the phone
    // under a toggle that reads off for everybody, including this player.
    expect(device.setAxisActive).toHaveBeenCalledWith('x', false);
  });

  it('resumes an axis this client still claims when the controller has drifted off', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.isAxisEnabled = () => false; // drifted: switch says ours, device says no
    device.setAxisActive.mockClear();

    syncDeviceToSwitch(DECK_A);

    // Standing down only would leave the switch lit with this player's face and nothing behind it.
    expect(device.setAxisActive).toHaveBeenCalledWith('x', true);
  });

  it('says nothing to a device that already agrees', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.isAxisEnabled = (a: Loose) => a === 'x';
    device.setAxisActive.mockClear();

    syncDeviceToSwitch(DECK_A);

    // Every write re-persists scoped state and mirrors to the paired phone over the wire.
    expect(device.setAxisActive).not.toHaveBeenCalled();
  });
});

describe('a press names a driver only when there is one', () => {
  it('focuses the deck it was pressed on, so the press really does drive it', () => {
    joinRoom();
    focused = DECK_A;
    focusCalls.length = 0;

    pressSensor(DECK_B, 'x', true);

    expect(focusCalls).toEqual([DECK_B]);
  });

  it('names nobody when the press could not put this device on the axis', () => {
    joinRoom({ hasDevice: false });

    pressSensor(DECK_A, 'x', true);

    expect(isSensorEnabled(DECK_A, 'x')).toBe(true); // still shared
    expect(sensorDriver(DECK_A, 'x')).toBeNull(); // but nobody's face on it
  });
});

describe('a snapshot is not a press', () => {
  it('materializes a deck a late joiner has heard nothing about', () => {
    joinRoom();
    applySensorSnapshot(DECK_B, {
      dims: [['dim-1', { 'x-sensor-enable': 1, 'y-sensor-enable': 0 }], ['dim-2', { 'y-sensor-enable': 1 }]],
      sensors: { x: { by: 'them' } },
    });

    expect(isSensorEnabled(DECK_B, 'x')).toBe(true);
    expect(voiceSensorSnapshot(DECK_B)).toEqual({ x: { by: 'them' } });
    // Every dimension it describes, not only the one playing.
    expect(decks.value(DECK_B, 'y', 'dim-2')).toBe(1);
    // A snapshot is not a press: nothing of it is published back.
    expect(published).toEqual([]);
  });

  it('ignores the on/off an OLDER peer\'s snapshot carries: it cannot see a newer build\'s press', () => {
    joinRoom();
    applySensorSnapshot(DECK_B, { dims: [['dim-1', {}]], sensors: { x: { on: true, by: 'them' } } });

    expect(isSensorEnabled(DECK_B, 'x')).toBe(false);
  });

  it('never takes an axis off the player driving it, in either direction', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.setAxisActive.mockClear();

    // Every co-owner publishes a snapshot built from its own view, so one that merely missed the
    // press describes the axis as off. Obeying it would release an axis nobody pressed.
    applySensorSnapshot(DECK_A, { dims: [['dim-1', { 'x-sensor-enable': 0 }]], sensors: { x: { on: false, by: null } } });

    expect(isSensorEnabled(DECK_A, 'x')).toBe(true);
    expect(isDrivenLocally(DECK_A, 'x')).toBe(true);
    expect(device.setAxisActive).not.toHaveBeenCalled();
  });

  it('ignores anything that is not a switch value', () => {
    joinRoom();
    applySensorSnapshot(DECK_A, { dims: [['dim-1', { 'x-sensor-enable': 'yes' }]], sensors: { x: 'yes', y: null } });
    expect(isSensorEnabled(DECK_A, 'x')).toBe(false);
    expect(voiceSensorSnapshot(DECK_A)).toBeNull();
  });
});

describe('when the room ends', () => {
  it('names no driver where the deck no longer has one to name', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);

    setRoomSensorPublishers({ params: decks.params });

    // Outside the room the deck answers for itself (`default` for a voice nothing registered), and
    // nobody claimed it there.
    expect(isRoomActive()).toBe(false);
    expect(voiceSensorSnapshot(DECK_A)).toBeNull();
  });

  it('forgets a deck’s switch when its voice goes, and leaves the device to the focus sync', () => {
    joinRoom();
    pressSensor(DECK_A, 'x', true);
    device.setAxisActive.mockClear();

    forgetVoiceSensorState(DECK_A);

    expect(voiceSensorSnapshot(DECK_A)).toBeNull();
    // Deliberately NOT stopped here: in production this runs after the voice has left the registry
    // and the focus has moved, so there is no deck for the controller to be stopped on. It was
    // written as a stand-down that could never fire. The focus change re-syncs instead.
    expect(device.setAxisActive).not.toHaveBeenCalled();
  });
});

describe('a Moon or Star dimension carries its own face', () => {
  it('names its driver in the snapshot, and a late joiner draws it', () => {
    decks = makeSensorDecks({ dims: ['dim-1', 'dim-2', 'moon:II'] });
    joinRoom();
    pressSensor(DECK_A, 'x', true, { dimensionId: 'moon:II' });

    const sensors = voiceSensorSnapshot(DECK_A);
    expect(sensors).toEqual({ 'moon:II': { x: { by: 'me' } } });

    // A late joiner: the switch rides the snapshot's dims, the face rides `sensors`.
    resetSensorBridge();
    decks = makeSensorDecks({ dims: ['dim-1', 'dim-2', 'moon:II'] });
    joinRoom();
    applySensorSnapshot(DECK_A, { dims: [['moon:II', { 'x-sensor-enable': 1 }]], sensors });

    expect(sensorDriver(DECK_A, 'x', 'moon:II')).toBe('me');
    expect(sensorDriver(DECK_A, 'x')).toBe(null);
  });
});
