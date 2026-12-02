// @vitest-environment jsdom
/**
 * The phone picks World, Moon or Star, and the sensors drive that body's axes.
 *
 * The World's dimensions stay as an older phone reads them; the Moon's and the Star's ride beside
 * them (`bodies`, `body`, `bodyDimension`), the phone's pick moves the camera and the stage's pick,
 * and its frames and toggles name the dimension they are for.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeSensorDecks } from '../input/sensorDecks';
import type { WebRTCManager as Manager } from '../../src/api/WebRTCManager';

/** A message the manager sent the phone, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the wire messages are read loosely
type Sent = { type?: string; [field: string]: any };

/** The switch store, imported AFTER the module reset so it is the instance the controller uses. */
let switches: typeof import('../../src/input/sensorSwitches');

vi.mock('../../src/core/AppNotifications', () => ({
  default: { showToast: () => {}, closeModal: () => {}, showUniversalModal: () => Promise.resolve() },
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

class FakePeerConnection {
  createDataChannel() { return { send() {}, close() {}, readyState: 'open' }; }
  createOffer() { return Promise.resolve({ type: 'offer', sdp: 'x' }); }
  setLocalDescription() { return Promise.resolve(); }
  setRemoteDescription() { return Promise.resolve(); }
  addIceCandidate() { return Promise.resolve(); }
  close() {}
}

class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  readyState = 1;
  constructor() { FakeWebSocket.last = this; }
  send() {}
  close() {}
}

let voiceRegistry: typeof import('../../src/voice/VoiceRegistry').voiceRegistry;
let manager: Manager;
/** The camera module, imported after the reset so it is the one the manager listens to. */
let camera: typeof import('../../src/world/cameraFocus');
/** Everything the manager sent down the DataChannel, so the roster can be read back. */
let sent: Sent[];

/** A voice with just enough surface for the roster, the dimension fan-out and the sensor write. */
function makeVoice(id: string, dimensionId = 'dim-1', available: string[] | null = null, bodies: Record<string, string[]> = { moon: ['I', 'II'], star: [] }) {
  const dimensions = available ?? [dimensionId];
  const writes: Record<string, unknown>[] = [];
  return {
    id,
    writes,
    label: id,
    rack: { modules: { getAxes: () => ({}), bodyDimensions: () => bodies, subscribe: () => () => {} } },
    worldMode: {
      modes: { edit: { activeStackId: 'deck-i', activeDimensionId: dimensionId } },
      getActiveDimensionId: () => dimensionId,
      getAvailableDimensions: () => dimensions.map((d) => ({ id: d, label: d })),
      setActiveDimension: (next: string) => writes.push({ kind: 'dimension', next }),
    },
    parameterManager: {
      parameters: new Map([['x', { isMultidimensional: true, min: 0, max: 10, dimensions: new Map() }]]),
      denormalize: (value: number, min: number, max: number) => min + value * (max - min),
      isParameterDimensionLocked: () => false,
      // SensorController rebinds to the ACTIVE voice's manager on construction, and its input router
      // dispatches through these — a read-only fake makes the local branch throw before it can gang.
      setDimensionValue: (name: string, dim: string, value: number) => writes.push({ kind: 'routed', name, dim, value }),
      setRawValue: (name: string, value: number) => writes.push({ kind: 'routed', name, dim: null, value }),
    },
    engineCommands: {
      params: {
        setDimensionValue: (name: string, dim: string, value: number) => writes.push({ kind: 'param', name, dim, value }),
        setValue: (name: string, value: number) => writes.push({ kind: 'param', name, dim: null, value }),
      },
    },
  };
}

beforeEach(async () => {
  FakeWebSocket.last = null;
  Object.defineProperty(navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    configurable: true,
  });
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
  vi.stubGlobal('RTCSessionDescription', class {});
  vi.resetModules();

  ({ voiceRegistry } = await import('../../src/voice/VoiceRegistry'));
  switches = await import('../../src/input/sensorSwitches');
  switches.resetSensorBridge();
  // Each deck's switches live in its own parameter manager; these voices' fakes carry none.
  switches.setRoomSensorPublishers({ params: makeSensorDecks({ dims: ['dim-1', 'dim-2', 'moon:I', 'moon:II'] }).params });
  camera = await import('../../src/world/cameraFocus');
  const { WebRTCManager } = await import('../../src/api/WebRTCManager');
  manager = WebRTCManager.getInstance(() => {});
  manager.clientId = 'desktop-1';

  // A per-test array the stub closes over BY VALUE. The manager is a page-lifetime singleton that
  // never detaches its document listeners, so `vi.resetModules()` leaves every previous test's
  // manager still listening; a stub closing over a shared `let` would let those stale managers push
  // into whichever array is current and make this file's assertions read each other's traffic.
  const mine: Sent[] = [];
  sent = mine;
  manager.sendMessageOverDataChannel = (message: Sent) => { mine.push(message); };
});

afterEach(() => {
  // Same reason: hand this manager's document listeners back before the next test builds another.
  document.removeEventListener('orbiters:dimension-changed', manager.handleDimensionChanged);
  document.removeEventListener('sensorToggleChanged', manager.handleSensorToggleEvent);
  for (const voice of voiceRegistry.all()) voiceRegistry.unregister(voice.id);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});


const last = (type: string): Sent => [...sent].reverse().find((m) => m?.type === type) ?? null as unknown as Sent;

describe('the phone is told the bodies', () => {
  it('names the Moon and Star dimensions switched on, and keeps the World as an older phone reads it', () => {
    voiceRegistry.register('v-a', makeVoice('v-a', 'dim-1', ['dim-1', 'dim-2']));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });

    manager.sendDimensionsList();
    const list = last('dimensions:list');

    expect(list.items).toEqual(['dim-1', 'dim-2']);
    expect(list.active).toBe('dim-1');
    expect(list.bodies).toEqual({ moon: [{ id: 'moon:I', label: 'I' }, { id: 'moon:II', label: 'II' }], star: [] });
    expect(list.body).toBe('world');
    expect(list.bodyDimension).toBe(null);
  });

  it('follows the desktop camera onto a body', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    manager.isDataChannelOpen = () => true;
    sent.length = 0;

    camera.setCameraFocus('v-a', 'moon');
    camera.setCameraAxes('v-a', 'moon:II');
    await Promise.resolve();

    expect(sent.filter((m) => m.type === 'body:active')).toEqual([{ type: 'body:active', body: 'moon', dimension: 'moon:II' }]);
  });

  it('does not follow a deck the phone is not driving', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    manager.isDataChannelOpen = () => true;
    sent.length = 0;

    camera.setCameraFocus('v-b', 'moon');
    await Promise.resolve();

    expect(sent.some((m) => m.type === 'body:active')).toBe(false);
  });
});

describe("the phone's pick", () => {
  it('takes every deck it drives to the body, and asks the stage for the dimension', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    voiceRegistry.register('v-c', makeVoice('v-c'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A', 'B'], ids: ['v-a', 'v-b'] });
    const asked: [string, string | null][] = [];
    camera.subscribeCameraAxesRequests((voiceId: string, dimensionId: string | null) => asked.push([voiceId, dimensionId]));

    manager.handleBodySet({ type: 'body:set', body: 'moon', dimension: 'moon:II' });

    expect(camera.getCameraFocus('v-a')).toBe('moon');
    expect(camera.getCameraFocus('v-b')).toBe('moon');
    expect(camera.getCameraFocus('v-c')).toBe('world');
    expect(asked).toEqual([['v-a', 'moon:II'], ['v-b', 'moon:II']]);
    // A deck no stage shows still turns on the picked dimension.
    expect(camera.getCameraAxes('v-a')).toBe('moon:II');
    expect(last('body:active')).toEqual({ type: 'body:active', body: 'moon', dimension: 'moon:II' });
  });

  it('refuses a dimension the deck has not switched on, and re-states the truth', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });

    manager.handleBodySet({ type: 'body:set', body: 'star', dimension: 'star:I' });

    expect(camera.getCameraFocus('v-a')).toBe('world');
    expect(last('body:active')).toEqual({ type: 'body:active', body: 'world', dimension: null });
  });

  it('back to the World leaves the dimension to the World', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    camera.setCameraFocus('v-a', 'moon');

    manager.handleBodySet({ type: 'body:set', body: 'world', dimension: 'moon:I' });

    expect(camera.getCameraFocus('v-a')).toBe('world');
    expect(last('body:active')).toEqual({ type: 'body:active', body: 'world', dimension: null });
  });
});

describe("the sensors drive the picked body's axes", () => {
  async function controller() {
    const { SensorController } = await import('../../src/input/SensorsController');
    return SensorController.getInstance({ parameters: new Map(), denormalize: (v: number, min: number, max: number) => min + v * (max - min) });
  }

  it("presses the Moon dimension's switch, not the World's", async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    await controller();
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });

    manager.handleToggleMessage({ type: 'toggle', key: 'sX', value: true, dimension: 'moon:II' });

    expect(switches.isSensorEnabledOn('v-a', 'moon:II', 'x')).toBe(true);
    expect(switches.isSensorEnabledOn('v-a', 'dim-1', 'x')).toBe(false);
    // The store does not echo a remote press: the phone is told how it landed.
    expect(sent.filter((m) => m.type === 'toggle:state' && m.dimension === 'moon:II').pop()?.states.sX).toBe(true);
  });

  it('a World dimension in a toggle still means the one the deck is playing', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    await controller();
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });

    manager.handleToggleMessage({ type: 'toggle', key: 'sY', value: true, dimension: 'dim-1' });

    expect(switches.isSensorEnabledOn('v-a', 'dim-1', 'y')).toBe(true);
  });

  it('a frame named for a Moon dimension writes that dimension', async () => {
    const a = makeVoice('v-a');
    voiceRegistry.register('v-a', a);
    const sensors = await controller();
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    switches.pressSensor('v-a', 'x', true, { dimensionId: 'moon:II' });

    sensors.commitExternalAxisValue('x', 0.5, 'moon:II' as never);

    expect(a.writes).toEqual([{ kind: 'routed', name: 'x', dim: 'moon:II', value: 5 }]);
  });

  it('writes a single Orbiter, whose voice carries no engine commands, through its parameter manager', async () => {
    const a = makeVoice('v-a');
    delete (a as { engineCommands?: unknown }).engineCommands;
    voiceRegistry.register('v-a', a);
    const sensors = await controller();
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    switches.pressSensor('v-a', 'x', true);

    sensors.commitExternalAxisValue('x', 0.5, null);

    expect(a.writes).toEqual([{ kind: 'routed', name: 'x', dim: 'dim-1', value: 5 }]);
  });

  it('writes an axis that is not per dimension too', async () => {
    const a = makeVoice('v-a');
    delete (a as { engineCommands?: unknown }).engineCommands;
    a.parameterManager.parameters.set('x', { isMultidimensional: false, min: 0, max: 10, dimensions: new Map() });
    voiceRegistry.register('v-a', a);
    const sensors = await controller();
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    switches.pressSensor('v-a', 'x', true);

    sensors.commitExternalAxisValue('x', 0.5, null);

    expect(a.writes).toEqual([{ kind: 'routed', name: 'x', dim: null, value: 5 }]);
  });

  it('makes the sensor controller when a phone frame arrives before anything made it, and hands it the frame', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    const { SensorController } = await import('../../src/input/SensorsController');
    const frames: unknown[] = [];
    const made = { setExternalTargetVoices: () => {}, setExternalSensorData: (data: unknown) => frames.push(data) };
    vi.spyOn(SensorController, 'getExistingInstance').mockReturnValue(null);
    const getInstance = vi.spyOn(SensorController, 'getInstance').mockReturnValue(made as never);

    manager.processExternalSensorData({ alpha: 1, beta: 2, gamma: 3 }, 'dim-1');

    expect(getInstance).toHaveBeenCalled();
    expect(frames).toEqual([{ alpha: 1, beta: 2, gamma: 3 }]);
  });

  it('hands a frame on with its Moon dimension, and a World one as the deck playing', async () => {
    const sensors = await controller();
    sensors.useExternalSensors = true;
    const frames: unknown[][] = [];
    sensors.processSensorData = (...args: unknown[]) => { frames.push(args); };

    sensors.setExternalSensorData({ alpha: 0, beta: 0, gamma: 0 }, 'dim-2' as never);
    sensors.setExternalSensorData({ alpha: 0, beta: 0, gamma: 0 }, 'moon:I' as never);

    expect(frames.map((f) => f[2])).toEqual([null, 'moon:I']);
  });

  it('presses a Moon switch only on the decks that have that dimension on', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b', 'dim-1', null, { moon: ['I'], star: [] }));
    await controller();
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A', 'B'], ids: ['v-a', 'v-b'] });

    manager.handleToggleMessage({ type: 'toggle', key: 'sX', value: true, dimension: 'moon:II' });

    expect(switches.isSensorEnabledOn('v-a', 'moon:II', 'x')).toBe(true);
    expect(switches.isSensorEnabledOn('v-b', 'moon:II', 'x')).toBe(false);
  });

  it('relays a frame to the other tabs with its dimension', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    const published: { id: string; data: Record<string, unknown> }[] = [];
    manager.localSensorMode = 'owned-direct';
    manager.localSourceId = 'src-1';
    manager.localSensorBridge = { publishFrame: (id: string, data: Record<string, unknown>) => published.push({ id, data }) } as unknown as Manager['localSensorBridge'];

    manager.processExternalSensorData({ alpha: 1, beta: 2, gamma: 3 }, 'moon:II');

    expect(published[0].data.dimension).toBe('moon:II');
  });
});

describe('following the desktop while the phone pick lands', () => {
  it('tells the phone a pick made on screen just after its own, once its own has landed', async () => {
    vi.useFakeTimers();
    try {
      voiceRegistry.register('v-a', makeVoice('v-a'));
      manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
      manager.isDataChannelOpen = () => true;
      manager.handleBodySet({ type: 'body:set', body: 'moon', dimension: 'moon:II' });
      sent.length = 0;

      camera.setCameraAxes('v-a', 'moon:I'); // a tap on screen, 100 ms later
      await Promise.resolve();
      expect(sent.some((m) => m.type === 'body:active')).toBe(false);

      vi.advanceTimersByTime(600);
      await Promise.resolve();
      expect(last('body:active')).toEqual({ type: 'body:active', body: 'moon', dimension: 'moon:I' });
    } finally {
      vi.useRealTimers();
    }
  });
});
