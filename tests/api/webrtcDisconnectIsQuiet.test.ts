// @vitest-environment jsdom
/**
 * Losing a phone must not seize the screen.
 *
 * Putting the phone down mid-performance is usually deliberate, and a modal over the instrument
 * stops the playing to dismiss it. Every disconnect path therefore reports with a TOAST and nothing
 * else; re-pairing is user-initiated from the header's device button. This guards against a dialog
 * creeping back onto any of the disconnect paths (relay message, socket close, ICE drop, data-channel
 * close) or onto plain relay registration, which is plumbing rather than a user intent.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** What the fakes recorded, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded calls, read loosely
type Recorded = Record<string, any>;

const toasts: Recorded[] = [];

vi.mock('../../src/core/AppNotifications', () => ({
  default: {
    showToast: (message: string, kind: string) => toasts.push({ message, kind }),
    closeModal: () => {},
    showUniversalModal: () => Promise.resolve(),
  },
}));
vi.mock('../../src/i18n/index', () => ({ getT: () => (key: string) => key }));
vi.mock('../../src/sensors/LocalSensorRegistry', () => ({
  LocalSensorRegistry: class {
    instanceId = 'test-instance';
    sessionKey = 'test-session';
    connect() {}
    disconnect() {}
    getAvailableSources() { return []; }
    onSourcesChanged() { return () => {}; }
    publishOwnerConnected() {}
    publishOwnerDisconnected() {}
    publishSource() {}
    removeSource() {}
    heartbeat() {}
  },
}));
vi.mock('../../src/sensors/LocalSensorBridge', () => ({
  LocalSensorBridge: class {
    connect() {}
    disconnect() {}
    publish() {}
    onMessage() { return () => {}; }
  },
}));

/** Enough of RTCPeerConnection for `createAndSendOffer` to build its data channel in jsdom. */
class FakePeerConnection {
  createDataChannel() {
    return { send() {}, close() {}, readyState: 'open' };
  }
  createOffer() {
    return Promise.resolve({ type: 'offer', sdp: 'x' });
  }
  setLocalDescription() {
    return Promise.resolve();
  }
  setRemoteDescription() {
    return Promise.resolve();
  }
  addIceCandidate() {
    return Promise.resolve();
  }
  close() {}
}

/** Capture the socket the manager opens so the test can push relay messages at it. */
class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  readyState = 1;
  onclose: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    FakeWebSocket.last = this;
  }
  send() {}
  close() {}
}

let pairingEvents: Recorded[];
let onPairing: (event: Event) => void;

beforeEach(async () => {
  toasts.length = 0;
  FakeWebSocket.last = null;
  pairingEvents = [];
  onPairing = (e) => pairingEvents.push(e);
  document.addEventListener('orbiters:sensor-pairing', onPairing);

  Object.defineProperty(navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    configurable: true,
  });
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
  vi.stubGlobal('RTCSessionDescription', class {});
  vi.resetModules();
});

afterEach(() => {
  document.removeEventListener('orbiters:sensor-pairing', onPairing);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A desktop manager with its relay socket stubbed out.
 *  `registered` marks the session as known to the relay — the dialog builders defer while there is no
 *  client id, so without it a disconnect would look quiet for the wrong reason. */
async function makeManager({ registered = true } = {}) {
  const { WebRTCManager } = await import('../../src/api/WebRTCManager');
  const manager = WebRTCManager.getInstance(() => {});
  if (registered) manager.clientId = 'desktop-1';
  return { manager, socket: FakeWebSocket.last };
}

function relaySend(socket: FakeWebSocket | null, message: unknown) {
  socket!.onmessage!({ data: JSON.stringify(message) });
}

describe('a dropped phone reports quietly', () => {
  it('opens no dialog when the relay says the phone disconnected — just a toast', async () => {
    const { socket } = await makeManager();
    expect(socket).toBeTruthy();

    relaySend(socket, { type: 'mobileDisconnected' });

    expect(toasts.map((t) => t.message)).toContain('notifications.mobileDeviceDisconnected');
    expect(pairingEvents).toHaveLength(0);
  });

  it('opens no dialog merely because the desktop registered with the relay', async () => {
    const { manager, socket } = await makeManager({ registered: false });

    relaySend(socket, { type: 'registered', clientId: 'desktop-1' });

    expect(manager.clientId).toBe('desktop-1');
    expect(pairingEvents).toHaveLength(0);
  });

  it('opens no dialog when the socket closes on a live connection — just a toast', async () => {
    const { manager, socket } = await makeManager();
    manager.isConnected = true;

    socket!.onclose?.({});

    expect(toasts.map((t) => t.message)).toContain('notifications.connectionLost');
    expect(pairingEvents).toHaveLength(0);
  });
});

describe('the header sees a consistent story at every connection-changed event', () => {
  /** The header reads "connected?" and "has a device paired?" in the SAME handler, so both must
   *  already be true when a pairing is announced. They were written in the other order, so the first
   *  pair was announced while "has paired" still said no and the button stayed hidden until some
   *  later event happened to re-read it — which is why switching panels made it appear. */
  it('reports hasPaired=true in the very event that announces the first pairing', async () => {
    const { manager } = await makeManager();
    const seen: Recorded[] = [];
    const onChange = (e: Event) => seen.push({
      connected: (e as CustomEvent).detail.connected,
      hasPaired: manager.hasPairedThisSession,
    });
    document.addEventListener('orbiters:connection-changed', onChange);

    // Drive the REAL pairing path, so the ordering inside `dataChannel.onopen` is what's under test —
    // asserting on hand-written field writes here would pass with the fields in either order.
    manager.targetClientId = 'phone-1';
    manager.createAndSendOffer();
    (manager.dataChannel as unknown as { onopen: () => void }).onopen();

    document.removeEventListener('orbiters:connection-changed', onChange);
    expect(seen).toEqual([{ connected: true, hasPaired: true }]);
  });

  it('still reports hasPaired=true in the event that announces the drop', async () => {
    const { manager } = await makeManager();
    manager.hasPairedThisSession = true;
    manager.isConnected = true;

    const seen: Recorded[] = [];
    const onChange = (e: Event) => seen.push({
      connected: (e as CustomEvent).detail.connected,
      hasPaired: manager.hasPairedThisSession,
    });
    document.addEventListener('orbiters:connection-changed', onChange);

    manager.isConnected = false; // the phone goes away

    document.removeEventListener('orbiters:connection-changed', onChange);
    // Button must stay on screen and flip to its disconnected state, never vanish.
    expect(seen).toEqual([{ connected: false, hasPaired: true }]);
  });
});

describe('the device button offers the step that actually comes next', () => {
  it('offers a FIRST pairing before any device has connected', async () => {
    const { manager } = await makeManager();

    manager.handleConnectionButtonClick();

    expect(pairingEvents).toHaveLength(1);
    expect(pairingEvents[0].detail.reconnect).toBe(false);
  });

  it('offers RECONNECT once a device has paired and dropped', async () => {
    const { manager, socket } = await makeManager();
    manager.isConnected = true;

    relaySend(socket, { type: 'mobileDisconnected' }); // the phone goes away — quietly
    expect(pairingEvents).toHaveLength(0);

    manager.handleConnectionButtonClick();

    expect(pairingEvents).toHaveLength(1);
    expect(pairingEvents[0].detail.reconnect).toBe(true);
  });

  it('still opens when a previous dialog was taken away without telling us', async () => {
    const { manager, socket } = await makeManager();
    manager.isConnected = true;
    relaySend(socket, { type: 'mobileDisconnected' });

    manager.handleConnectionButtonClick();
    // React can discard the dialog without the close callback ever running — the tile unmounts, the
    // feed cell scrolls away, the active voice changes. The manager still believes one is on screen.
    manager.isDisconnectionModalVisible = true;
    pairingEvents.length = 0;

    manager.handleConnectionButtonClick();

    // With no automatic dialogs left, a swallowed press would mean no route back to pairing at all.
    expect(pairingEvents).toHaveLength(1);
    expect(pairingEvents[0].detail.reconnect).toBe(true);
  });

  it('can be pressed again after the dialog is dismissed', async () => {
    const { manager, socket } = await makeManager();
    manager.isConnected = true;
    relaySend(socket, { type: 'mobileDisconnected' });

    manager.handleConnectionButtonClick();
    manager.notifyPairingClosed(); // the user closes it
    manager.handleConnectionButtonClick();

    expect(pairingEvents).toHaveLength(2);
    expect(pairingEvents.every((e) => e.detail.reconnect === true)).toBe(true);
  });
});
