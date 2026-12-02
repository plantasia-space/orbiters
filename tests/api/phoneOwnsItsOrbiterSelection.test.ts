// @vitest-environment jsdom
/**
 * The phone's decks are the phone's.
 *
 * A paired phone and the screen answer two different questions: the screen's focus/multi-focus is
 * "what am I editing with my hands", the phone's A/B/C/D set is "what is my tilt driving". They used
 * to be ONE set with two owners — the roster echoed `voiceRegistry.getSelection()` and a phone tap
 * called `setActive`/`addToSelection` — so each end silently repointed the other, and a sensor toggle
 * pressed with nothing lit on the phone ran into the realm-wide controller and drove every orbiter.
 *
 * These guard the separation itself, and the "empty means nothing" rule that hangs off it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** What the fakes recorded, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded calls, read loosely
type Recorded = Record<string, any>;
import { makeSensorDecks } from '../input/sensorDecks';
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
let manager: import('../../src/api/WebRTCManager').WebRTCManager;
/** Everything the manager sent down the DataChannel, so the roster can be read back. */
let sent: Recorded[];

/** A voice with just enough surface for the roster, the dimension fan-out and the sensor write. */
function makeVoice(id: string, dimensionId = 'dim-1', available: string[] | null = null) {
  const dimensions = available ?? [dimensionId];
  const writes: Recorded[] = [];
  return {
    id,
    writes,
    label: id,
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
  switches.setRoomSensorPublishers({ params: makeSensorDecks().params });
  const { WebRTCManager } = await import('../../src/api/WebRTCManager');
  manager = WebRTCManager.getInstance(() => {});
  manager.clientId = 'desktop-1';

  // A per-test array the stub closes over BY VALUE. The manager is a page-lifetime singleton that
  // never detaches its document listeners, so `vi.resetModules()` leaves every previous test's
  // manager still listening; a stub closing over a shared `let` would let those stale managers push
  // into whichever array is current and make this file's assertions read each other's traffic.
  const mine: Recorded[] = [];
  sent = mine;
  manager.sendMessageOverDataChannel = (message) => { mine.push(message); };
});

afterEach(() => {
  // Same reason: hand this manager's document listeners back before the next test builds another.
  document.removeEventListener('orbiters:dimension-changed', manager.handleDimensionChanged);
  document.removeEventListener('sensorToggleChanged', manager.handleSensorToggleEvent);
  for (const voice of voiceRegistry.all()) voiceRegistry.unregister(voice.id);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The most recent roster the manager published to the phone. */
function lastRoster(): Recorded {
  return [...sent].reverse().find((m) => m?.type === 'orbiters:list') ?? null as unknown as Recorded;
}

describe('the phone owns its own orbiter selection', () => {
  it('starts driving nothing, so a fresh pairing surprises nobody', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));

    // Registering the first voice makes it the screen's focus — the phone must not inherit that.
    expect(voiceRegistry.getSelection()).toEqual(['v-a']);
    expect(manager.getPhoneTargets()).toEqual([]);
    expect(manager.buildOrbitersListPayload().active).toEqual([]);
  });

  it('does not move the screen focus when the phone picks decks', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    voiceRegistry.register('v-c', makeVoice('v-c'));
    voiceRegistry.setActive('v-c'); // the player is holding C on screen

    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A', 'B'], ids: ['v-a', 'v-b'] });

    expect(manager.getPhoneTargets()).toEqual(['v-a', 'v-b']);
    expect(voiceRegistry.activeId).toBe('v-c');
    expect(voiceRegistry.getSelection()).toEqual(['v-c']);
  });

  it('does not move the phone when the screen focus changes', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });

    voiceRegistry.setActive('v-b'); // a click on screen
    manager.sendOrbitersList();

    expect(manager.getPhoneTargets()).toEqual(['v-a']);
    expect(lastRoster().active).toEqual(['A']);
  });

  it('drops sensor frames while the phone has no deck selected', () => {
    const a = makeVoice('v-a');
    voiceRegistry.register('v-a', a);

    manager.processExternalSensorData({ alpha: 10, beta: 20, gamma: 30 });

    expect(a.writes).toHaveLength(0);
  });

  it('refuses a sensor toggle from a phone driving nothing, and re-states the truth', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    manager.sendFullToggleStateDC = () => sent.push({ type: 'toggle:state' });

    // Prove the refusal by the controller never being ASKED — not by it happening not to exist.
    const { SensorController } = await import('../../src/input/SensorsController');
    const applyRemoteToggle = vi.fn();
    vi.spyOn(SensorController, 'getExistingInstance').mockReturnValue(<never>{
      applyRemoteToggle,
      toggleKeyToAxis: () => 'x',
      normalizeToggleState: (value: unknown) => value,
      setExternalTargetVoices: () => {},
    });

    manager.handleToggleMessage({ type: 'toggle', key: 'sX', value: true });

    expect(applyRemoteToggle).not.toHaveBeenCalled();
    expect(sent.some((m) => m.type === 'toggle:state')).toBe(true);
  });

  it('sends a dimension change only to the decks the phone drives', () => {
    const a = makeVoice('v-a');
    const b = makeVoice('v-b');
    const c = makeVoice('v-c');
    voiceRegistry.register('v-a', a);
    voiceRegistry.register('v-b', b);
    voiceRegistry.register('v-c', c);
    voiceRegistry.setActive('v-c');

    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A', 'B'], ids: ['v-a', 'v-b'] });
    manager.handleDimensionSet({ type: 'dimension:set', name: 'dim-1' });

    expect(a.writes.some((w) => w.kind === 'dimension')).toBe(true);
    expect(b.writes.some((w) => w.kind === 'dimension')).toBe(true);
    expect(c.writes.some((w) => w.kind === 'dimension')).toBe(false);
  });

  it('does not forward a sibling deck\'s dimension switch to the phone', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b', 'dim-2'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    sent.length = 0;

    // B switches dimension on screen. The phone is driving A, so this is not its news.
    document.dispatchEvent(new CustomEvent('orbiters:dimension-changed', {
      detail: { dimensionId: 'dim-2', voiceId: 'v-b' },
    }));
    expect(sent.some((m) => m?.type === 'dimension:active')).toBe(false);

    // A switches, and the phone hears about it.
    document.dispatchEvent(new CustomEvent('orbiters:dimension-changed', {
      detail: { dimensionId: 'dim-1', voiceId: 'v-a' },
    }));
    expect(sent.some((m) => m?.type === 'dimension:active')).toBe(true);
  });

  it('forgets a target whose orbiter closed', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A', 'B'], ids: ['v-a', 'v-b'] });

    voiceRegistry.unregister('v-b');

    expect(manager.getPhoneTargets()).toEqual(['v-a']);
  });
});

describe("a phone sample reaches the phone's decks and no others", () => {
  /** The controller's external write path on its own — the seam those dropped frames end at. */
  async function controllerWithTargets(ids: string[]) {
    const { SensorController } = await import('../../src/input/SensorsController');
    const controller = SensorController.getInstance({
      parameters: new Map(),
      denormalize: (value: number, min: number, max: number) => min + value * (max - min),
    });
    controller.setExternalTargetVoices(ids);
    return controller;
  }

  it('writes only the selected orbiters, leaving the focused one alone', async () => {
    const a = makeVoice('v-a');
    const b = makeVoice('v-b');
    const c = makeVoice('v-c');
    voiceRegistry.register('v-a', a);
    voiceRegistry.register('v-b', b);
    voiceRegistry.register('v-c', c);
    voiceRegistry.setActive('v-c'); // the screen is on C; the phone must not follow

    const controller = await controllerWithTargets(['v-a', 'v-b']);
    // Every deck's own switch is its gate, so the phone's decks have X on — and so does C, to prove
    // a lit switch on a deck the phone did not pick does not make it a target.
    for (const id of ['v-a', 'v-b', 'v-c']) switches.pressSensor(id, 'x', true);
    controller.commitExternalAxisValue('x', 0.5, 'dim-1' as never);

    // 0.5 denormalised against each voice's OWN 0..10 range.
    expect(a.writes).toEqual([{ kind: 'routed', name: 'x', dim: 'dim-1', value: 5 }]);
    expect(b.writes).toEqual([{ kind: 'routed', name: 'x', dim: 'dim-1', value: 5 }]);
    expect(c.writes).toEqual([]);
  });

  it('skips a selected deck whose own switch is off', async () => {
    const a = makeVoice('v-a');
    const b = makeVoice('v-b');
    voiceRegistry.register('v-a', a);
    voiceRegistry.register('v-b', b);

    const controller = await controllerWithTargets(['v-a', 'v-b']);
    switches.pressSensor('v-a', 'x', true); // B's X stays off

    controller.commitExternalAxisValue('x', 0.5, 'dim-1' as never);

    expect(a.writes).toHaveLength(1);
    expect(b.writes).toEqual([]);
  });

  it('writes nothing at all when the phone has selected no orbiter', async () => {
    const a = makeVoice('v-a');
    voiceRegistry.register('v-a', a);

    const controller = await controllerWithTargets([]);
    controller.commitExternalAxisValue('x', 0.5, 'dim-1' as never);

    expect(a.writes).toEqual([]);
  });
});

describe('the gates answer for the right client', () => {
  /** Stand in for the realm's sensor controller and record what the manager asks of it. */
  async function stubController() {
    const { SensorController } = await import('../../src/input/SensorsController');
    const calls: Record<'targets' | 'frames' | 'toggles', unknown[]> = { targets: [], frames: [], toggles: [] };
    vi.spyOn(SensorController, 'getExistingInstance').mockReturnValue(<never>{
      setExternalTargetVoices: (ids: string[]) => calls.targets.push(ids),
      setExternalSensorData: (data: unknown) => calls.frames.push(data),
      applyRemoteToggle: (...args: unknown[]) => calls.toggles.push(args),
      toggleKeyToAxis: () => 'x',
      normalizeToggleState: (v: unknown) => v,
    });
    return calls;
  }

  it('lets a shared consumer drive the screen focus — it can never be told a selection', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    voiceRegistry.setActive('v-b');
    const calls = await stubController();

    // A second tab that adopted the already-paired phone: no DataChannel, so no `orbiters:select`
    // will ever arrive. An empty phone set here is silence, not "drive none".
    manager.localSensorMode = 'shared-consumer';
    manager.processExternalSensorData({ alpha: 1, beta: 2, gamma: 3 });

    expect(calls.frames).toHaveLength(1);
    expect(calls.targets.at(-1)).toEqual(['v-b']);
  });

  it('keeps republishing the phone to the local relay while driving nothing', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    const published: Recorded[] = [];
    manager.localSensorMode = 'owned-direct';
    manager.localSourceId = 'src-1';
    manager.localSensorBridge = { publishFrame: (id: string, data: unknown) => published.push({ id, data }) } as unknown as typeof manager.localSensorBridge;

    // The owner has selected no deck. Its own orbiters get nothing — but the other tabs sharing this
    // phone made their own choices and are still owed the samples.
    manager.processExternalSensorData({ alpha: 1, beta: 2, gamma: 3 });

    expect(published).toHaveLength(1);
    expect(published[0].id).toBe('src-1');
  });

  it('re-states the real dimension when the phone drives nothing', () => {
    // The deck offers two dimensions and is playing dim-1. The phone asks for dim-2 while driving
    // nothing: the desktop must not move, and must not confirm the move either — otherwise the
    // phone's tabs sit on dim-2 and it stamps every later frame and toggle with it.
    voiceRegistry.register('v-a', makeVoice('v-a', 'dim-1', ['dim-1', 'dim-2']));
    const a = voiceRegistry.get('v-a');

    manager.handleDimensionSet({ type: 'dimension:set', name: 'dim-2' });

    expect((a as unknown as { writes: Recorded[] }).writes.some((w) => w.kind === 'dimension')).toBe(false);
    const active = sent.filter((m) => m?.type === 'dimension:active');
    expect(active).toHaveLength(1);
    expect(active[0].name).toBe('dim-1');
  });
});

describe('phone tilt is still a generator stream', () => {
  it('declares SensorController a generator without minting a router', async () => {
    const { SENSOR_SOURCE_ID } = await import('../../src/input/SensorsController');
    const { isGeneratorSource } = await import('../../src/input/source/InputRouter');

    // The phone path writes each target voice's own engine surface and never touches the router, so
    // the declaration cannot depend on a router having been built. Without this a room republishes
    // every tilt sample as an un-thinned hand commit.
    expect(isGeneratorSource(SENSOR_SOURCE_ID)).toBe(true);
  });
});

describe('what the phone is shown follows its primary deck', () => {
  it('re-describes the deck (tabs and lamps) when the primary target changes', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a', 'dim-1'));
    voiceRegistry.register('v-b', makeVoice('v-b', 'dim-2'));
    const { SensorController } = await import('../../src/input/SensorsController');
    SensorController.getInstance({ parameters: new Map() });
    manager.isDataChannelOpen = () => true;
    switches.pressSensor('v-b', 'z', true);

    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['B'], ids: ['v-b'] });

    const dims = sent.filter((m) => m.type === 'dimensions:list').pop();
    expect(dims?.active).toBe('dim-2');
    const lamps = sent.filter((m) => m.type === 'toggle:state' && m.dimension === 'dim-2').pop();
    expect(lamps?.states).toEqual({ sX: false, sY: false, sZ: true });
  });

  it('does not move the phone’s lamps for a switch on a deck it does not drive', () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-c', makeVoice('v-c'));
    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['A'], ids: ['v-a'] });
    sent.length = 0;

    switches.pressSensor('v-c', 'x', true); // the screen, on another deck

    expect(sent.some((m) => m.type === 'toggle')).toBe(false);
  });
});

describe("a phone toggle presses the phone's decks", () => {
  it('lights the switch on every deck the phone drives, and not on the focused one', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    voiceRegistry.register('v-c', makeVoice('v-c'));
    voiceRegistry.setActive('v-a'); // the screen holds A

    const { SensorController } = await import('../../src/input/SensorsController');
    const controller = SensorController.getInstance({ parameters: new Map() });
    controller.setExternalTargetVoices(['v-b', 'v-c']); // the phone drives B and C

    controller.applyRemoteToggle('sX', true);

    expect(switches.isSensorEnabled('v-b', 'x')).toBe(true);
    expect(switches.isSensorEnabled('v-c', 'x')).toBe(true);
    expect(switches.isSensorEnabled('v-a', 'x')).toBe(false);
    expect(voiceRegistry.activeId).toBe('v-a'); // and the screen did not move
  });

  it('presses nothing while the phone drives nothing', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    const { SensorController } = await import('../../src/input/SensorsController');
    const controller = SensorController.getInstance({ parameters: new Map() });
    controller.setExternalTargetVoices([]);

    controller.applyRemoteToggle('sX', true);

    expect(switches.isSensorEnabled('v-a', 'x')).toBe(false);
  });

  it('shows the phone its primary deck\'s lamps, and every lamp off when it drives nothing', async () => {
    voiceRegistry.register('v-a', makeVoice('v-a'));
    voiceRegistry.register('v-b', makeVoice('v-b'));
    voiceRegistry.setActive('v-a');
    const { SensorController } = await import('../../src/input/SensorsController');
    SensorController.getInstance({ parameters: new Map() });
    switches.pressSensor('v-a', 'x', true);
    switches.pressSensor('v-b', 'z', true);

    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: ['B'], ids: ['v-b'] });
    expect(manager.buildDimensionListPayload().states).toEqual({ 'dim-1': { sX: false, sY: false, sZ: true } });

    manager.handleOrbitersSelect({ type: 'orbiters:select', slots: [], ids: [] });
    expect(manager.buildDimensionListPayload().states).toEqual({ 'dim-1': { sX: false, sY: false, sZ: false } });
  });
});

describe('nothing may add decks the phone did not choose', () => {
  it('does not gang a local sensor sample over the screen selection while the phone holds targets', async () => {
    const a = makeVoice('v-a');
    const b = makeVoice('v-b');
    const c = makeVoice('v-c');
    voiceRegistry.register('v-a', a);
    voiceRegistry.register('v-b', b);
    voiceRegistry.register('v-c', c);
    // The screen is focused on ALL THREE (a layout grow extends the selection onto new stages).
    voiceRegistry.setActive('v-a');
    voiceRegistry.addToSelection('v-b');
    voiceRegistry.addToSelection('v-c');
    expect(voiceRegistry.getSelection()).toHaveLength(3);

    const { SensorController } = await import('../../src/input/SensorsController');
    const controller = SensorController.getInstance({
      parameters: new Map([['x', { isMultidimensional: true, min: 0, max: 10, dimensions: new Map() }]]),
      denormalize: (value: number, min: number, max: number) => min + value * (max - min),
      // The local branch writes the FOCUSED voice through the input router before it gangs; without
      // these the router throws and the gang under test never runs.
      setDimensionValue: () => {},
      setRawValue: () => {},
    });
    controller.setExternalTargetVoices(['v-a']); // the phone drives A alone

    // A sample that somehow reaches the LOCAL branch must not fan out over the screen's three.
    controller.commitAxisValue('x', 0.5, 'dim-1' as never, { isExternal: false });

    expect(b.writes).toEqual([]);
    expect(c.writes).toEqual([]);
  });

  it('still gangs when no phone is driving', async () => {
    const a = makeVoice('v-a');
    const b = makeVoice('v-b');
    voiceRegistry.register('v-a', a);
    voiceRegistry.register('v-b', b);
    voiceRegistry.setActive('v-a');
    voiceRegistry.addToSelection('v-b');

    const { SensorController } = await import('../../src/input/SensorsController');
    const controller = SensorController.getInstance({
      parameters: new Map([['x', { isMultidimensional: true, min: 0, max: 10, dimensions: new Map() }]]),
      denormalize: (value: number, min: number, max: number) => min + value * (max - min),
      // The local branch writes the FOCUSED voice through the input router before it gangs; without
      // these the router throws and the gang under test never runs.
      setDimensionValue: () => {},
      setRawValue: () => {},
    });
    controller.setExternalTargetVoices([]); // no phone
    switches.pressSensor('v-b', 'x', true); // the sibling's own switch is the gang's gate

    controller.commitAxisValue('x', 0.5, 'dim-1' as never, { isExternal: false });

    // The sibling still receives the gang — multi-focus for this client's OWN device is unchanged.
    expect(b.writes.some((w) => w.kind === 'param')).toBe(true);
  });
});
