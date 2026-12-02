// @vitest-environment jsdom
/**
 * What the MIDI runtime DOES, read from the outside: controls register the way the React hooks
 * register them, saved bindings come from the slice source, messages arrive on the wire, and what is
 * observed is what a player would notice — a parameter moving, an action firing, a light on the
 * controller, a save going out.
 *
 * Nothing here reaches into the controller's own fields or methods. Only the edges are stood in for:
 * the MIDI ports, where slices are kept, the learn overlays, the player's MIDI settings and the
 * instrument the unlearned notes play. That is what lets these pin behaviour across a rebuild of
 * everything in between.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Bytes = number[];
type Write = { axis: string; dimensionId: string | null; value: number };

const h = vi.hoisted(() => ({
  /** Saved bindings per slice, as the server holds them. */
  server: new Map<string, Record<string, unknown>>(),
  /** While set, a slice load waits for it. */
  loadGate: null as Promise<void> | null,
  /** While set, a save waits for it. */
  saveGate: null as Promise<void> | null,
  saves: [] as Array<{ scope: string; entityId: string; parameterId: string; binding: unknown }>,
  clears: [] as Array<{ scope: string; entityId: string; parameterId: string }>,
  identityListeners: new Set<() => void>(),
  connection: null as null | { emit(bytes: number[], timeStamp?: number): void; port(port: { id: string; type: string; state: string }): void },
  /** Every message group sent back to the controller (feedback). */
  sent: [] as number[][][],
  /** Messages the instrument played. */
  played: [] as number[][],
  /** What the MIDI Monitor read, and inputs whose notes were ended. */
  monitored: [] as unknown[][],
  released: [] as string[],
  /** Keys the instrument is sounding. */
  held: new Set<number>(),
  settings: { takeover: 'none', autofocus: false },
}));

vi.mock('../../src/config/Constants', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  MIDI_SUPPORTED: true,
}));

vi.mock('../../src/input/notes/notePlayer.ts', () => ({
  monitorMidi: vi.fn((status: number, data1: number, data2: number, device: unknown) => {
    h.monitored.push([status, data1, data2, device]);
  }),
  playMidi: vi.fn((status: number, data1: number, data2: number) => {
    h.played.push([status, data1, data2]);
    if ((status & 0xf0) === 0x90 && data2 > 0) h.held.add(data1);
    return true;
  }),
  // A key the instrument is sounding ends there: its release is the instrument's, whatever was learned since.
  endHeldMidiNote: vi.fn((status: number, data1: number, data2: number) => {
    const isOff = (status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && data2 === 0);
    if (!isOff || !h.held.has(data1)) return false;
    h.held.delete(data1);
    h.played.push([status, data1, data2]);
    return true;
  }),
  releaseMidiDevice: vi.fn((id: string) => {
    h.released.push(id);
    return 0;
  }),
}));

vi.mock('../../src/input/midi/midiSliceSource', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  loadMidiSlices: vi.fn(async (keys: string[]) => {
    // What the server holds when the request goes out is what it answers, however late.
    const answer = new Map(
      keys.map((key) => [key, { slice: { ...(h.server.get(key) ?? {}) }, source: 'network', outcome: 'network', observedAt: 0 }]),
    );
    if (h.loadGate) await h.loadGate;
    return answer;
  }),
  saveMidiBinding: vi.fn(async (args: (typeof h.saves)[number]) => {
    if (h.saveGate) await h.saveGate;
    h.saves.push(args);
  }),
  clearMidiBinding: vi.fn(async (args: (typeof h.clears)[number]) => {
    h.clears.push(args);
  }),
  forgetMidiSlices: vi.fn(),
  onMidiIdentityChange: (listener: () => void) => {
    h.identityListeners.add(listener);
    return () => h.identityListeners.delete(listener);
  },
}));

vi.mock('../../src/input/midi/MidiConnectionManager', () => ({
  MidiConnectionManager: class {
    handlers = new Set<(payload: unknown) => void>();
    constructor() {
      h.connection = this;
    }
    ensureAccess() {
      return Promise.resolve();
    }
    onMessage(handler: (payload: unknown) => void) {
      this.handlers.add(handler);
      return () => this.handlers.delete(handler);
    }
    stateHandlers = new Set<(payload: unknown) => void>();
    onStateChange(handler: (payload: unknown) => void) {
      this.stateHandlers.add(handler);
      return () => this.stateHandlers.delete(handler);
    }
    port(port: { id: string; type: string; state: string }) {
      this.stateHandlers.forEach((handler) => handler({ port }));
    }
    getConnectedInputs() {
      return [{ id: 'dev-1', name: 'Twister', state: 'connected' }];
    }
    getConnectedOutputs() {
      return [{ id: 'out-1', state: 'connected', connection: 'open' }];
    }
    send({ messages }: { messages: number[][] }) {
      h.sent.push(messages);
      return true;
    }
    emit(bytes: number[], timeStamp = performance.now()) {
      const [status = 0, data1 = 0, data2 = 0] = bytes;
      const payload = {
        rawEvent: { data: bytes, timeStamp },
        sourceId: 'dev-1',
        channel: status & 0x0f,
        data: { status, data1, data2, bytes },
        input: { id: 'dev-1', name: 'Twister', manufacturer: null },
      };
      this.handlers.forEach((handler) => handler(payload));
    }
  },
}));

vi.mock('../../src/ui/midi/MidiOverlayManager', () => ({
  MidiOverlayManager: class {
    activate() {}
    deactivate() {}
    ensureOverlayForElement() {}
    refresh() {}
    refreshScopeTints() {}
  },
}));

vi.mock('../../src/ui/midi/MidiLearnUiController', () => ({
  MidiLearnUiController: class {
    options: { onEnter?: () => void; onExit?: () => void; onStartLearn?: (element: HTMLElement, id: string) => void };
    constructor(options: MidiLearnUiController['options']) {
      this.options = options;
    }
    enable() {
      this.options.onEnter?.();
      return true;
    }
    disable() {
      this.options.onExit?.();
      return true;
    }
    startLearnForElement(element: HTMLElement) {
      this.options.onStartLearn?.(element, element.id);
    }
    highlightWidget() {}
    unhighlightWidget() {}
    ensureOverlayForElement() {}
    refreshOverlays() {}
  },
}));
type MidiLearnUiController = { options: { onEnter?: () => void; onExit?: () => void; onStartLearn?: (element: HTMLElement, id: string) => void } };

vi.mock('../../src/input/midi/midiControlSettings', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  getTakeoverMode: () => h.settings.takeover,
  isAutofocusEnabled: () => h.settings.autofocus,
}));

vi.mock('../../src/input/midi/uiComponents', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  setScopedState: vi.fn(),
}));

const { MIDIController } = await import('../../src/input/midi/MIDIController');
const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
const { roomStore } = await import('../../src/room/roomStore');
const { buildLayeredKey } = await import('../../src/input/midi/uiComponents');
const { qualifyForSlot } = await import('../../src/input/midi/sliceKeys');
const uiComponents = await import('../../src/input/midi/uiComponents');
const { resetConfigurationMirror } = await import('../../src/config/configurationMirror');
const { LEARN_WINDOW_MS, LEARN_WINDOW_SLOW_MS } = await import('../../src/input/midi/engine/learn');
const { getCameraAxes, getCameraFocus, setCameraAxes, setCameraFocus, subscribeCameraAxesRequests } = await import('../../src/world/cameraFocus');

const STACK = 'stack-1';
const key = (dimensionId: string, componentId = 'x.knob') => buildLayeredKey(componentId, STACK, dimensionId);
const cc7 = (number: number, channel = 0) => ({ v: 2, type: 'cc', channel, number });

/** A voice's parameters, as much of them as MIDI reads and writes. */
class FakeParameterManager {
  writes: Write[] = [];
  values = new Map<string, number>();
  parameters = new Map<string, { min: number; max: number }>([
    ['x', { min: 0, max: 1 }],
    ['bpm', { min: 60, max: 180 }],
  ]);
  private subscribers = new Map<string, Set<{ onParameterChanged(name: string, value: number): void }>>();
  constructor(private readonly activeDimension: () => string) {}
  getParameter(axis: string) {
    return this.parameters.get(axis) ?? null;
  }
  getRawValue(axis: string) {
    return this.values.get(`${axis}|`) ?? this.parameters.get(axis)?.min ?? 0;
  }
  getDimensionValue(axis: string, dimensionId: string) {
    return this.values.get(`${axis}|${dimensionId}`) ?? this.parameters.get(axis)?.min ?? 0;
  }
  setDimensionValue(axis: string, dimensionId: string, value: number) {
    this.writes.push({ axis, dimensionId, value });
    this.values.set(`${axis}|${dimensionId}`, value);
  }
  setRawValue(axis: string, value: number) {
    this.writes.push({ axis, dimensionId: null, value });
    this.values.set(`${axis}|`, value);
  }
  getActiveDimension() {
    return this.activeDimension();
  }
  subscribe(controller: { onParameterChanged(name: string, value: number): void }, name: string) {
    if (!this.subscribers.has(name)) this.subscribers.set(name, new Set());
    this.subscribers.get(name)!.add(controller);
  }
  unsubscribe(controller: { onParameterChanged(name: string, value: number): void }, name: string) {
    this.subscribers.get(name)?.delete(controller);
  }
  /** The parameters something is subscribed to. */
  followed() {
    return [...this.subscribers.entries()].filter(([, set]) => set.size).map(([name]) => name);
  }
  /** The parameter changing for some other reason than MIDI (a click, an automation). */
  change(name: string, value: number) {
    this.subscribers.get(name)?.forEach((controller) => controller.onParameterChanged(name, value));
  }
}

interface FakeVoice {
  id: string;
  /** A shared session's say over a dimension switch; null: no gate. */
  gate: null | (() => boolean);
  parameterManager: FakeParameterManager;
  dataManager: { activeConfigRequest: { orbiterId: string }; currentConfigKey: string };
  worldMode: {
    modes: { edit: { activeDimensionId: string; activeStackId: string; setActiveDimension(id: string): void } };
    activeStackId: string;
    dimensionList: Array<{ id: string; label: string }>;
    setActiveDimension(id: string): boolean;
  };
}

/** A voice showing `orbiterId`, on dimension `D1` of `D1`–`D3`. */
function addVoice(id: string, orbiterId: string): FakeVoice {
  const edit = {
    activeDimensionId: 'D1',
    activeStackId: STACK,
    setActiveDimension(dimensionId: string) {
      edit.activeDimensionId = dimensionId;
    },
  };
  const voice: FakeVoice = {
    id,
    gate: null,
    parameterManager: new FakeParameterManager(() => edit.activeDimensionId),
    dataManager: { activeConfigRequest: { orbiterId }, currentConfigKey: `${orbiterId}-config` },
    worldMode: {
      modes: { edit },
      activeStackId: STACK,
      dimensionList: [
        { id: 'D1', label: 'One' },
        { id: 'D2', label: 'Two' },
        { id: 'D3', label: 'Three' },
      ],
      setActiveDimension(dimensionId: string) {
        if (voice.gate && !voice.gate()) return false;
        edit.activeDimensionId = dimensionId;
        document.dispatchEvent(new CustomEvent('orbiters:dimension-changed', { detail: { dimensionId } }));
        return true;
      },
    },
  };
  voiceRegistry.register(id, voice);
  return voice;
}

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

type Controller = InstanceType<typeof MIDIController>;

/** A fresh controller, with MIDI open and the first voice's parameters attached. */
async function boot(): Promise<Controller> {
  (MIDIController as unknown as { instance: unknown }).instance = null;
  const controller = new MIDIController();
  const active = voiceRegistry.getActive() as FakeVoice | null;
  controller.setParameterManager(active?.parameterManager ?? null);
  await controller.activateMIDI();
  await flush();
  return controller;
}

interface TargetOptions {
  id: string;
  voiceId?: string | null;
  componentId?: string;
  componentType?: string;
  scope?: 'DIMENSION' | 'GLOBAL';
  axis?: string;
  min?: number;
  max?: number;
  dimensionId?: string;
  persistenceScope?: { scope: string; entityId: string };
  onTrigger?: () => void;
  onToggle?: () => void;
  selectCount?: number;
  onSelectIndex?: (index: number) => void;
  onValue?: (value: number) => void;
  selectIndex?: () => number;
  valuePosition?: () => number | null;
}

/** A control registering itself, the way the React hooks do. */
async function register(controller: Controller, options: TargetOptions): Promise<HTMLElement> {
  const element = document.createElement('div');
  element.id = options.id;
  document.body.appendChild(element);
  controller.registerMidiLearnTarget({
    componentId: 'x.knob',
    componentType: 'knob',
    scope: 'DIMENSION',
    axis: 'x',
    min: 0,
    max: 1,
    ...options,
    element,
  });
  await flush();
  // What the MIDI panel does when it opens: loads every present slice and re-applies them.
  await controller.loadPersistedMappings(true);
  return element;
}

const wire = (bytes: Bytes) => h.connection!.emit(bytes);
const cc = (number: number, value: number, channel = 0) => wire([0xb0 | channel, number, value]);
const noteOn = (note: number, velocity = 100, channel = 0) => wire([0x90 | channel, note, velocity]);
const noteOff = (note: number, channel = 0) => wire([0x80 | channel, note, 0]);

const writesOf = (voice: FakeVoice) => voice.parameterManager.writes;

beforeEach(() => {
  voiceRegistry.clear();
  roomStore.reset();
  h.server.clear();
  h.loadGate = null;
  h.saveGate = null;
  h.saves.length = 0;
  h.clears.length = 0;
  h.identityListeners.clear();
  h.sent.length = 0;
  h.played.length = 0;
  h.held.clear();
  h.monitored.length = 0;
  h.released.length = 0;
  h.settings.takeover = 'none';
  h.settings.autofocus = false;
  vi.mocked(uiComponents.setScopedState).mockClear();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
  roomStore.reset();
  voiceRegistry.clear();
});

describe('a saved binding drives its control', () => {
  it('moves a dimension knob on its own voice, at the dimension it was learned on', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(21, 127);

    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D1', value: 1 }]);
    expect(uiComponents.setScopedState).toHaveBeenCalledTimes(1);
  });

  it('drives a dimension that is not showing, and leaves the view where it is', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(22, 127);

    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D2', value: 1 }]);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D1');
  });

  it('with autofocus on, brings the dimension it drives into view', async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(22, 127);

    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D2');
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D2', value: 1 }]);
  });

  it("holds a Moon's binding while the World shows, and autofocus moves across bodies", async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    setCameraFocus('A', 'world');
    const requests: Array<string | null> = [];
    // The stage, as play's: a request picks the dimension and takes the camera to its body.
    const stop = subscribeCameraAxesRequests((voiceId: string, dimensionId: string | null) => {
      if (voiceId !== 'A') return;
      requests.push(dimensionId);
      setCameraFocus('A', dimensionId ? (dimensionId.split(':')[0] as 'moon' | 'star') : 'world');
      setCameraAxes('A', dimensionId);
    });
    h.server.set('orbiter:orb-A', { [key('D2')]: cc7(21), [key('star:I')]: cc7(22) });
    const controller = await boot();
    // One knob, showing the World's dimension in focus.
    await register(controller, { id: 'knob', voiceId: 'A' });

    cc(22, 127);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'star:I', value: 1 }]);
    // The Star's dimension comes into view: the stage is asked to pick it, and takes the camera there.
    expect(getCameraFocus('A')).toBe('star');
    expect(getCameraAxes('A')).toBe('star:I');
    expect(requests).toEqual(['star:I']);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D1');

    // Past the cooldown, a World binding brings the World back, on its own dimension.
    await new Promise((resolve) => setTimeout(resolve, 260));
    a.parameterManager.writes.length = 0;
    cc(21, 0);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D2', value: 0 }]);
    expect(getCameraFocus('A')).toBe('world');
    expect(requests).toEqual(['star:I', null]);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D2');
    stop();
  });

  it("with autofocus off, a Moon's binding moves its dimension and leaves the view", async () => {
    const a = addVoice('A', 'orb-A');
    setCameraFocus('A', 'world');
    h.server.set('orbiter:orb-A', { [key('moon:II')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob', voiceId: 'A' });

    cc(22, 127);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'moon:II', value: 1 }]);
    expect(getCameraFocus('A')).toBe('world');
  });

  it("a jam toggle flips its parameter on the dimension it was learned on, whichever it shows", async () => {
    const a = addVoice('A', 'orb-A');
    setCameraFocus('A', 'world');
    h.server.set('orbiter:orb-A', { [key('moon:I', 'x.toggle')]: cc7(41) });
    const controller = await boot();
    const onToggle = vi.fn();
    await register(controller, { id: 'jam', voiceId: 'A', componentId: 'x.toggle', componentType: 'toggle', axis: 'x-toggle', onToggle });

    cc(41, 127);
    cc(41, 0);
    expect(writesOf(a)).toEqual([{ axis: 'x-toggle', dimensionId: 'moon:I', value: 1 }]);
    cc(41, 127);
    expect(writesOf(a).at(-1)).toEqual({ axis: 'x-toggle', dimensionId: 'moon:I', value: 0 });
    // The World's toggle on screen is not the one it flips.
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('writes a control bound across every dimension straight to its parameter', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { tempo: cc7(30) });
    const controller = await boot();
    await register(controller, { id: 'bpm', voiceId: 'A', componentId: 'tempo', scope: 'GLOBAL', axis: 'bpm', min: 60, max: 180 });

    cc(30, 127);

    expect(writesOf(a)).toEqual([{ axis: 'bpm', dimensionId: null, value: 180 }]);
  });

  it('reads a 14-bit pair at its full resolution', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: { v: 2, type: 'cc14', channel: 0, number: 3 } });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(3, 64);
    cc(35, 1);

    const last = writesOf(a).at(-1)!;
    expect(last.dimensionId).toBe('D1');
    expect(last.value).toBeCloseTo((64 * 128 + 1) / 16383, 6);
  });

  it('steps an endless encoder from where the parameter is, and shows it on the ring', async () => {
    const a = addVoice('A', 'orb-A');
    a.parameterManager.values.set('x|D1', 0.5);
    h.server.set('orbiter:orb-A', { [key('D1')]: { v: 2, type: 'cc', channel: 0, number: 20, encoding: 'twos' } });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(20, 1);

    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D1', value: 0.5 + 1 / 256 }]);
    expect(h.sent).toContainEqual([[0xb0, 20, Math.round((0.5 + 1 / 256) * 127)]]);
  });

  it('steps an encoder with no takeover: a relative step never waits to catch up', async () => {
    h.settings.takeover = 'pick-up';
    const a = addVoice('A', 'orb-A');
    a.parameterManager.values.set('x|D1', 0.5);
    h.server.set('orbiter:orb-A', { [key('D1')]: { v: 2, type: 'cc', channel: 0, number: 20, encoding: 'twos' } });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(20, 127);

    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D1', value: 0.5 - 1 / 256 }]);
  });

  it('with pick-up, a fader far from its parameter waits until it reaches it', async () => {
    h.settings.takeover = 'pick-up';
    const a = addVoice('A', 'orb-A');
    a.parameterManager.values.set('x|D1', 0.5);
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(21, 0);
    cc(21, 20);
    expect(writesOf(a)).toEqual([]);
    cc(21, 64);
    cc(21, 70);
    expect(writesOf(a).map((write) => write.value)).toEqual([64 / 127, 70 / 127]);
  });

  it('re-arms on the next touch when something else moved the parameter while the fader rested', async () => {
    h.settings.takeover = 'pick-up';
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const a = addVoice('A', 'orb-A');
    a.parameterManager.values.set('x|D1', 64 / 127);
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(21, 64);
    cc(21, 70);
    expect(writesOf(a).map((write) => write.value)).toEqual([64 / 127, 70 / 127]);
    // The screen moves the parameter to the top; a second later the fader is touched again.
    a.parameterManager.values.set('x|D1', 1);
    clock.mockReturnValue(1000);
    cc(21, 75);
    cc(21, 90);
    expect(writesOf(a)).toHaveLength(2);
    cc(21, 127);
    expect(writesOf(a).map((write) => write.value)).toEqual([64 / 127, 70 / 127, 1]);
    clock.mockRestore();
  });

  it('after a rest the fader\'s first message only says where it is: no false crossing from a stale position', async () => {
    h.settings.takeover = 'pick-up';
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const a = addVoice('A', 'orb-A');
    a.parameterManager.values.set('x|D1', 0.5);
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(21, 10);
    // Moved on another hardware bank meanwhile: it comes back far past the value.
    clock.mockReturnValue(5000);
    cc(21, 115);
    expect(writesOf(a)).toEqual([]);
    clock.mockReturnValue(5010);
    cc(21, 60);
    expect(writesOf(a).map((write) => write.value)).toEqual([60 / 127]);
    clock.mockRestore();
  });

  it('a change of mode applies on the next touch, with no reload', async () => {
    h.settings.takeover = 'none';
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const a = addVoice('A', 'orb-A');
    a.parameterManager.values.set('x|D1', 0.5);
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(21, 10);
    expect(writesOf(a).map((write) => write.value)).toEqual([10 / 127]);
    a.parameterManager.values.set('x|D1', 1);
    h.settings.takeover = 'pick-up';
    clock.mockReturnValue(1000);
    cc(21, 20);
    expect(writesOf(a)).toHaveLength(1);
    clock.mockRestore();
  });
});

describe('actions fire once per message', () => {
  it('a kick fires on a press, once', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'kick.a')]: cc7(40) });
    const controller = await boot();
    const onTrigger = vi.fn();
    await register(controller, { id: 'kick', voiceId: 'A', componentId: 'kick.a', componentType: 'kick', onTrigger });

    cc(40, 127);
    expect(onTrigger).toHaveBeenCalledTimes(1);
    cc(40, 127);
    expect(onTrigger).toHaveBeenCalledTimes(1);
    cc(40, 0);
    cc(40, 127);
    expect(onTrigger).toHaveBeenCalledTimes(2);
  });

  it('a toggle flips on a press, once', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'lfo.out')]: cc7(41) });
    const controller = await boot();
    const onToggle = vi.fn();
    await register(controller, { id: 'toggle', voiceId: 'A', componentId: 'lfo.out', componentType: 'toggle', axis: undefined, onToggle });

    cc(41, 127);
    cc(41, 0);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('a select steps to the option under the knob, once per option', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'lfo.rate')]: cc7(42) });
    const controller = await boot();
    const onSelectIndex = vi.fn();
    await register(controller, {
      id: 'select',
      voiceId: 'A',
      componentId: 'lfo.rate',
      componentType: 'select',
      selectCount: 4,
      onSelectIndex,
    });

    cc(42, 127);
    cc(42, 120);
    expect(onSelectIndex.mock.calls).toEqual([[3]]);
    cc(42, 0);
    expect(onSelectIndex.mock.calls).toEqual([[3], [0]]);
  });

  it('a relayed control is handed each value: a note at its velocity, then 0', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'drum.pad': { v: 2, type: 'note', channel: 9, number: 36 } });
    const controller = await boot();
    const onValue = vi.fn();
    await register(controller, { id: 'pad', voiceId: 'A', componentId: 'drum.pad', componentType: 'value', scope: 'GLOBAL', onValue });

    noteOn(36, 90, 9);
    noteOff(36, 9);

    expect(onValue.mock.calls).toEqual([[90], [0]]);
    // A learned key is the control's, not the instrument's.
    expect(h.played).toEqual([]);
  });

  it('a press on a dimension that is not showing fires once, while autofocus brings it into view', async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D2', 'lfo.out')]: cc7(41) });
    const controller = await boot();
    const onToggle = vi.fn();
    await register(controller, { id: 'toggle', voiceId: 'A', componentId: 'lfo.out', componentType: 'toggle', axis: undefined, onToggle });

    cc(41, 127);

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D2');
  });

  it('a key held on the instrument and then learned still ends on the instrument', async () => {
    const a = addVoice('A', 'orb-A');
    const controller = await boot();
    const knob = await register(controller, { id: 'knob-a', voiceId: 'A' });

    noteOn(50, 100);
    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knob);
    noteOff(50);

    expect(h.played).toEqual([[0x90, 50, 100], [0x80, 50, 0]]);
    expect(h.saves).toEqual([]);
    controller.exitMidiLearnMode();
    expect(writesOf(a)).toEqual([]);
  });

  it('one pad bound on two dimensions flips its toggle once, on the dimension in view', async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'lfo.out')]: cc7(41), [key('D2', 'lfo.out')]: cc7(41) });
    const controller = await boot();
    const onToggle = vi.fn();
    await register(controller, { id: 'toggle', voiceId: 'A', componentId: 'lfo.out', componentType: 'toggle', axis: undefined, onToggle });

    cc(41, 127);

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D1');
  });

  it('an unlearned key plays the instrument', async () => {
    addVoice('A', 'orb-A');
    await boot();

    noteOn(60, 100);

    expect(h.played).toEqual([[0x90, 60, 100]]);
  });
});

describe('a room: a deck this player does not hold', () => {
  const notMine = () => {
    roomStore.setVoiceOrder(['A']);
    roomStore.update({ roomId: 'r1', phase: 'playing', selfClientId: 'me', grants: { 0: { them: {} } } });
  };

  it('a knob moves nothing, and stores nothing', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    notMine();

    cc(21, 127);

    expect(writesOf(a)).toEqual([]);
    expect(uiComponents.setScopedState).not.toHaveBeenCalled();
  });

  it('a relayed control is handed nothing', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'drum.pad': { v: 2, type: 'note', channel: 9, number: 36 } });
    const controller = await boot();
    const onValue = vi.fn();
    await register(controller, { id: 'pad', voiceId: 'A', componentId: 'drum.pad', componentType: 'value', scope: 'GLOBAL', onValue });
    notMine();

    noteOn(36, 90, 9);

    expect(onValue).not.toHaveBeenCalled();
  });

  it('a kick fires nothing', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'kick.a')]: cc7(40) });
    const controller = await boot();
    const onTrigger = vi.fn();
    await register(controller, { id: 'kick', voiceId: 'A', componentId: 'kick.a', componentType: 'kick', onTrigger });
    notMine();

    cc(40, 127);

    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('a toggle flips nothing', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'lfo.out')]: cc7(41) });
    const controller = await boot();
    const onToggle = vi.fn();
    await register(controller, { id: 'toggle', voiceId: 'A', componentId: 'lfo.out', componentType: 'toggle', axis: undefined, onToggle });
    notMine();

    cc(41, 127);

    expect(onToggle).not.toHaveBeenCalled();
  });

  it('a select steps nowhere', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1', 'lfo.rate')]: cc7(42) });
    const controller = await boot();
    const onSelectIndex = vi.fn();
    await register(controller, { id: 'select', voiceId: 'A', componentId: 'lfo.rate', componentType: 'select', selectCount: 4, onSelectIndex });
    notMine();

    cc(42, 127);

    expect(onSelectIndex).not.toHaveBeenCalled();
  });
});

describe('where a binding is kept', () => {
  async function twoStages() {
    const a = addVoice('A', 'orb-A');
    const b = addVoice('B', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    h.server.set('collection:col-1', {
      [qualifyForSlot(key('D1'), 1)]: cc7(30),
      [qualifyForSlot(key('D1'), 2)]: cc7(31),
    });
    const controller = await boot();
    const resolver = (voiceId: string) => ({ A: 1, B: 2 })[voiceId] ?? null;
    controller.setSlotResolver(resolver);
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    await register(controller, { id: 'knob-b', voiceId: 'B' });
    return { a, b, controller };
  }

  it('two stages of one Orbiter share its bindings', async () => {
    const { a, b } = await twoStages();

    cc(21, 127);

    expect(writesOf(a)).toHaveLength(1);
    expect(writesOf(b)).toHaveLength(1);
  });

  it('on the collection, each stage reads only its own, and switching back restores the Orbiter', async () => {
    const { a, b, controller } = await twoStages();

    controller.setCollectionMappingContext({ collectionId: 'col-1', enabled: true });
    await flush();
    cc(21, 127);
    expect(writesOf(a)).toEqual([]);
    expect(writesOf(b)).toEqual([]);
    cc(30, 127);
    expect(writesOf(a)).toHaveLength(1);
    expect(writesOf(b)).toHaveLength(0);
    cc(31, 127);
    expect(writesOf(b)).toHaveLength(1);
    expect(writesOf(a)).toHaveLength(1);

    controller.setCollectionMappingContext({ collectionId: 'col-1', enabled: false });
    await flush();
    a.parameterManager.writes.length = 0;
    b.parameterManager.writes.length = 0;
    cc(30, 0);
    expect(writesOf(a)).toEqual([]);
    cc(21, 0);
    expect(writesOf(a)).toHaveLength(1);
    expect(writesOf(b)).toHaveLength(1);
  });

  it('a control that names its own slice keeps it, whatever the collection choice', async () => {
    addVoice('A', 'orb-A');
    h.server.set('collection:col-1', { 'shell.next': cc7(50) });
    const controller = await boot();
    controller.setSlotResolver(() => 1);
    controller.setCollectionMappingContext({ collectionId: 'col-1', enabled: true });
    const onTrigger = vi.fn();
    await register(controller, {
      id: 'next',
      voiceId: 'A',
      componentId: 'shell.next',
      componentType: 'kick',
      scope: 'GLOBAL',
      persistenceScope: { scope: 'collection', entityId: 'col-1' },
      onTrigger,
    });

    cc(50, 127);

    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('a control that names one collection keeps it while the stages map into another', async () => {
    addVoice('A', 'orb-A');
    h.server.set('collection:col-shell', { 'shell.next': cc7(50) });
    h.server.set('collection:col-1', { 'shell.next': cc7(51) });
    const controller = await boot();
    controller.setSlotResolver(() => 1);
    controller.setCollectionMappingContext({ collectionId: 'col-1', enabled: true });
    const onTrigger = vi.fn();
    await register(controller, {
      id: 'next',
      voiceId: 'A',
      componentId: 'shell.next',
      componentType: 'kick',
      scope: 'GLOBAL',
      persistenceScope: { scope: 'collection', entityId: 'col-shell' },
      onTrigger,
    });

    cc(51, 127);
    expect(onTrigger).not.toHaveBeenCalled();
    cc(50, 127);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('a binding learned on one Orbiter never reaches another that shares the control', async () => {
    const a = addVoice('A', 'orb-A');
    const b = addVoice('B', 'orb-B');
    const controller = await boot();
    const knobA = await register(controller, { id: 'knob-a', voiceId: 'A' });
    await register(controller, { id: 'knob-b', voiceId: 'B' });

    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knobA);
    noteOn(50, 127);
    controller.exitMidiLearnMode();
    await flush();
    noteOn(50, 127);

    expect(writesOf(a)).toHaveLength(1);
    expect(writesOf(b)).toEqual([]);
    expect(h.saves).toEqual([expect.objectContaining({ entityId: 'orb-A' })]);
  });

  it('a binding learned on one stage reaches every stage of that Orbiter, and leaves them all when cleared', async () => {
    const a = addVoice('A', 'orb-A');
    const b = addVoice('B', 'orb-A');
    const controller = await boot();
    const knobA = await register(controller, { id: 'knob-a', voiceId: 'A' });
    await register(controller, { id: 'knob-b', voiceId: 'B' });

    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knobA);
    noteOn(50, 127);
    controller.exitMidiLearnMode();
    await flush();

    expect(h.saves).toEqual([
      expect.objectContaining({ scope: 'orbiter', entityId: 'orb-A', parameterId: key('D1'), binding: expect.objectContaining({ type: 'note', number: 50 }) }),
    ]);
    noteOn(50, 127);
    expect(writesOf(a)).toHaveLength(1);
    expect(writesOf(b)).toHaveLength(1);

    controller.clearMidiMapping('knob-a');
    await flush();
    noteOn(50, 127);
    expect(writesOf(a)).toHaveLength(1);
    expect(writesOf(b)).toHaveLength(1);
    expect(h.clears).toEqual([expect.objectContaining({ scope: 'orbiter', entityId: 'orb-A', parameterId: key('D1') })]);
  });
});

describe('older bindings, and clearing', () => {
  it('moves a binding saved before dimensions existed onto the dimension in view', async () => {
    const a = addVoice('A', 'orb-A');
    // Version-less: a 1-based channel, no type.
    h.server.set('orbiter:orb-A', { 'x.knob': { channel: 1, cc: 21 } });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    cc(21, 127);

    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D1', value: 1 }]);
  });

  it('clearing a control takes off the binding on the dimension in view and keeps the others', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21), [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    controller.clearMidiMapping('knob-a');
    await flush();

    cc(21, 127);
    expect(writesOf(a)).toEqual([]);
    cc(22, 127);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D2', value: 1 }]);
    expect(h.clears.map((entry) => entry.parameterId)).toEqual([key('D1')]);
  });

  it('clearing right after moving a hidden dimension takes off that one, as its badge shows', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21), [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    cc(22, 127);
    a.parameterManager.writes.length = 0;

    controller.clearMidiMapping('knob-a');
    await flush();

    cc(22, 0);
    expect(writesOf(a)).toEqual([]);
    cc(21, 0);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D1', value: 0 }]);
    expect(h.clears.map((entry) => entry.parameterId)).toEqual([key('D2')]);
  });
});

describe('one control across bodies', () => {
  it('showing the Moon, clearing after a World binding moved takes off the World one, as its badge shows', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21), [key('moon:I')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob', voiceId: 'A', dimensionId: 'moon:I' });
    cc(21, 127);
    a.parameterManager.writes.length = 0;

    controller.clearMidiMapping('knob');
    await flush();

    cc(21, 0);
    expect(writesOf(a)).toEqual([]);
    cc(22, 0);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'moon:I', value: 0 }]);
    expect(h.clears.map((entry) => entry.parameterId)).toEqual([key('D1')]);
  });

  it('a knob learned on the World and on the Moon moves both and keeps the view where it is', async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    setCameraFocus('A', 'world');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21), [key('moon:I')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob', voiceId: 'A' });

    cc(21, 127);
    await new Promise((resolve) => setTimeout(resolve, 260));
    cc(21, 0);
    expect(writesOf(a)).toEqual([
      { axis: 'x', dimensionId: 'D1', value: 1 },
      { axis: 'x', dimensionId: 'moon:I', value: 1 },
      { axis: 'x', dimensionId: 'D1', value: 0 },
      { axis: 'x', dimensionId: 'moon:I', value: 0 },
    ]);
    expect(getCameraFocus('A')).toBe('world');
  });

  it('a shared session that gates dimension switches keeps the view off another body', async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    setCameraFocus('A', 'world');
    (a.worldMode as { canSwitchDimension?: () => boolean }).canSwitchDimension = () => false;
    h.server.set('orbiter:orb-A', { [key('star:I')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob', voiceId: 'A' });

    cc(22, 127);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'star:I', value: 1 }]);
    expect(getCameraFocus('A')).toBe('world');
  });
});

describe('a control going away, and the person changing', () => {
  it('a removed control is driven no more', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21), [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    controller.unregisterMidiLearnTarget('knob-a');
    cc(21, 127);
    cc(22, 127);

    expect(writesOf(a)).toEqual([]);
  });

  it('shows a parameter change on the controller while the control is there', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    a.parameterManager.change('x', 1);

    expect(h.sent).toContainEqual([[0xb0, 21, 127]]);
  });

  it('shows a change of a parameter registered after the voice handed its manager over (an Orbiter boots that way)', async () => {
    const a = addVoice('A', 'orb-A');
    a.parameterManager.parameters.delete('x');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    a.parameterManager.parameters.set('x', { min: 0, max: 1 });
    a.parameterManager.change('x', 1);

    expect(h.sent).toContainEqual([[0xb0, 21, 127]]);
  });

  it('lets go of a parameter once no binding shows it', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    const followed = () => a.parameterManager.followed();

    expect(followed()).toEqual(['x']);
    controller.unregisterMidiLearnTarget('knob-a');
    expect(followed()).toEqual([]);
  });

  it('shows the focused tile\'s parameter when another tile bound the same parameter first', async () => {
    const a = addVoice('A', 'orb-A');
    addVoice('B', 'orb-B');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    h.server.set('orbiter:orb-B', { [key('D1')]: cc7(31) });
    const controller = await boot();
    await register(controller, { id: 'knob-b', voiceId: 'B' });
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    a.parameterManager.change('x', 1);

    expect(h.sent).toEqual([[[0xb0, 21, 127]]]);
  });

  it('shows nothing on the controller once the control is gone', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    controller.unregisterMidiLearnTarget('knob-a');
    a.parameterManager.change('x', 1);

    expect(h.sent).toEqual([]);
  });

  it('shows a parameter with the binding of its own tile, when another Orbiter maps the same control elsewhere', async () => {
    const a = addVoice('A', 'orb-A');
    addVoice('B', 'orb-B');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    h.server.set('orbiter:orb-B', { [key('D1')]: cc7(31) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    await register(controller, { id: 'knob-b', voiceId: 'B' });

    a.parameterManager.change('x', 1);

    expect(h.sent).toEqual([[[0xb0, 21, 127]]]);
  });

  it('a tile that has gone shows nothing for the tile in focus', async () => {
    const a = addVoice('A', 'orb-A');
    addVoice('B', 'orb-B');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    h.server.set('orbiter:orb-B', { [key('D1')]: cc7(31) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    await register(controller, { id: 'knob-b', voiceId: 'B' });
    voiceRegistry.unregister('B');

    a.parameterManager.change('x', 1);

    expect(h.sent).toEqual([[[0xb0, 21, 127]]]);
  });

  it('a control removed while its bindings were still loading is not driven when they land', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    let open!: () => void;
    h.loadGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const controller = await boot();
    const element = document.createElement('div');
    element.id = 'knob-a';
    document.body.appendChild(element);
    controller.registerMidiLearnTarget({ id: 'knob-a', element, componentId: 'x.knob', voiceId: 'A', axis: 'x', min: 0, max: 1 });

    controller.unregisterMidiLearnTarget('knob-a');
    open();
    h.loadGate = null;
    await flush();
    cc(21, 127);
    a.parameterManager.change('x', 1);

    expect(writesOf(a)).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it('a knob learn already listening is dropped with its control', async () => {
    const a = addVoice('A', 'orb-A');
    const controller = await boot();
    const knob = await register(controller, { id: 'knob-a', voiceId: 'A' });
    vi.useFakeTimers();

    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knob);
    cc(21, 10);
    cc(21, 11);
    controller.unregisterMidiLearnTarget('knob-a');
    vi.advanceTimersByTime(2000);
    vi.useRealTimers();
    await flush();

    expect(h.saves).toEqual([]);
    controller.exitMidiLearnMode();
    cc(21, 127);
    a.parameterManager.change('x', 1);
    expect(writesOf(a)).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it('a control removed while it was being learned learns nothing', async () => {
    const a = addVoice('A', 'orb-A');
    const controller = await boot();
    const knob = await register(controller, { id: 'knob-a', voiceId: 'A' });

    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knob);
    controller.unregisterMidiLearnTarget('knob-a');
    noteOn(50, 127);
    await flush();

    expect(h.saves).toEqual([]);
    controller.exitMidiLearnMode();
    noteOn(50, 127);
    expect(writesOf(a)).toEqual([]);
  });

  it('when someone else sits down, nothing the last person learned drives anything', async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21), [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    h.server.clear();
    h.identityListeners.forEach((listener) => listener());
    await flush();
    h.sent.length = 0;

    cc(21, 127);
    cc(22, 127);
    a.parameterManager.change('x', 1);

    expect(writesOf(a)).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("a load the last person started, landing late, does not bring their bindings back", async () => {
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(21) });
    let open!: () => void;
    h.loadGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const controller = await boot();
    const element = document.createElement('div');
    element.id = 'knob-a';
    document.body.appendChild(element);
    controller.registerMidiLearnTarget({ id: 'knob-a', element, componentId: 'x.knob', voiceId: 'A', axis: 'x', min: 0, max: 1 });

    h.server.clear();
    resetConfigurationMirror();
    h.identityListeners.forEach((listener) => listener());
    open();
    h.loadGate = null;
    await flush();
    cc(21, 127);

    expect(writesOf(a)).toEqual([]);
  });

  it('a learn whose save lands after someone else sat down does not come back', async () => {
    const a = addVoice('A', 'orb-A');
    const controller = await boot();
    const knob = await register(controller, { id: 'knob-a', voiceId: 'A' });
    let finishSave!: () => void;
    h.saveGate = new Promise<void>((resolve) => {
      finishSave = resolve;
    });

    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knob);
    noteOn(50, 127);
    controller.exitMidiLearnMode();
    // The order the sign-in edge runs them in.
    resetConfigurationMirror();
    h.identityListeners.forEach((listener) => listener());
    await flush();
    finishSave();
    h.saveGate = null;
    await flush();

    noteOn(50, 127);
    expect(writesOf(a)).toEqual([]);
  });
});

describe('the wire and the instrument', () => {
  const device = { id: 'dev-1', name: 'Twister' };

  it('hands an unlearned key to the instrument, on and off, with its velocity', async () => {
    addVoice('A', 'orb-A');
    await boot();
    noteOn(60, 100);
    noteOff(60);
    expect(h.played).toEqual([[0x90, 60, 100], [0x80, 60, 0]]);
  });

  it('plays the pitch a pad learned, on another channel', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'drum.pad': { v: 2, type: 'note', channel: 9, number: 36 } });
    const controller = await boot();
    await register(controller, { id: 'pad', voiceId: 'A', componentId: 'drum.pad', componentType: 'value', scope: 'GLOBAL', onValue: vi.fn() });
    noteOn(36, 90, 0);
    expect(h.played).toEqual([[0x90, 36, 90]]);
  });

  it('bends always, and sends the mod wheel to the notes until it is learned', async () => {
    const a = addVoice('A', 'orb-A');
    const controller = await boot();
    wire([0xe0, 0, 0x60]);
    cc(1, 64);
    expect(h.played).toEqual([[0xe0, 0, 0x60], [0xb0, 1, 64]]);

    h.server.set('orbiter:orb-A', { [key('D1')]: cc7(1) });
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    h.played.length = 0;
    cc(1, 127);
    expect(h.played).toEqual([]);
    expect(writesOf(a)).toEqual([{ axis: 'x', dimensionId: 'D1', value: 1 }]);
  });

  it('keeps a learned 14-bit mod wheel off the instrument, on both its halves', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D1')]: { v: 2, type: 'cc14', channel: 0, number: 1 } });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });
    cc(1, 64);
    cc(33, 1);
    cc(1, 65);
    expect(h.played).toEqual([]);
  });

  it('leaves an unlearned controller to nobody, and the Monitor reads every message first', async () => {
    const a = addVoice('A', 'orb-A');
    await boot();
    const kinds = [[0xb0, 74, 90], [0xe0, 0, 0x60], [0xa0, 60, 40], [0xd0, 55, 0], [0x90, 60, 100]];
    kinds.forEach((bytes) => wire(bytes));
    expect(h.monitored).toEqual(kinds.map(([status, data1, data2]) => [status, data1, data2, device]));
    expect(h.played.map(([status]) => status)).toEqual([0xe0, 0xd0, 0x90]);
    expect(writesOf(a)).toEqual([]);
  });

  it('ends the notes of an input that disconnects, and only for an input', async () => {
    addVoice('A', 'orb-A');
    await boot();
    h.connection!.port({ id: 'dev-1', type: 'input', state: 'disconnected' });
    h.connection!.port({ id: 'out-1', type: 'output', state: 'disconnected' });
    h.connection!.port({ id: 'dev-1', type: 'input', state: 'connected' });
    expect(h.released).toEqual(['dev-1']);
  });

  it('learns a key in learn mode instead of playing it', async () => {
    addVoice('A', 'orb-A');
    const controller = await boot();
    const knob = await register(controller, { id: 'knob-a', voiceId: 'A' });
    controller.enableMidiLearn();
    controller.startMidiLearnForElement(knob);
    noteOn(40, 100);
    await flush();
    expect(h.played).toEqual([]);
    expect(h.saves).toEqual([expect.objectContaining({ binding: expect.objectContaining({ type: 'note', number: 40 }) })]);
  });
});

describe('learning a control at its own resolution', () => {
  async function learning(options: Partial<TargetOptions> = {}) {
    addVoice('A', 'orb-A');
    const controller = await boot();
    const element = await register(controller, { id: 'knob-a', voiceId: 'A', ...options });
    vi.useFakeTimers();
    controller.enableMidiLearn();
    controller.startMidiLearnForElement(element);
    return { controller, element };
  }
  const settle = async () => {
    vi.useRealTimers();
    await flush();
  };

  it('learns a knob that sends coarse and fine halves as a 14-bit pair, once the window closes', async () => {
    await learning();
    for (let i = 0; i < 4; i += 1) {
      h.connection!.emit([0xb0, 3, 60 + i], i * 15);
      h.connection!.emit([0xb0, 35, i * 10], i * 15 + 0.5);
    }
    expect(h.saves).toEqual([]);
    vi.advanceTimersByTime(LEARN_WINDOW_MS);
    await settle();
    expect(h.saves).toEqual([expect.objectContaining({ binding: expect.objectContaining({ type: 'cc14', number: 3, channel: 0 }) })]);
  });

  it('gives a slowly turned encoder a longer window, and learns how it counts', async () => {
    await learning();
    h.connection!.emit([0xb0, 20, 1], 0);
    vi.advanceTimersByTime(LEARN_WINDOW_MS);
    h.connection!.emit([0xb0, 20, 1], 600);
    h.connection!.emit([0xb0, 20, 1], 900);
    vi.advanceTimersByTime(LEARN_WINDOW_SLOW_MS);
    await settle();
    expect(h.saves).toEqual([expect.objectContaining({ binding: expect.objectContaining({ type: 'cc', number: 20, encoding: 'twos' }) })]);
  });

  it('keeps an encoder learned on a control that reads values itself as a plain CC', async () => {
    await learning({ componentId: 'fader', componentType: 'value', scope: 'GLOBAL', onValue: vi.fn() });
    [0, 20, 40, 60].forEach((t) => h.connection!.emit([0xb0, 20, 1], t));
    vi.advanceTimersByTime(LEARN_WINDOW_MS);
    await settle();
    expect(h.saves).toEqual([expect.objectContaining({ binding: { v: 2, type: 'cc', channel: 0, number: 20, deviceId: 'midi-device' } })]);
  });

  it('binds nothing when learn mode was left before the window closed, even if the same control is picked again', async () => {
    const { controller, element } = await learning();
    h.connection!.emit([0xb0, 74, 10], 0);
    controller.exitMidiLearnMode();
    controller.enableMidiLearn();
    controller.startMidiLearnForElement(element);
    vi.advanceTimersByTime(LEARN_WINDOW_SLOW_MS);
    await settle();
    expect(h.saves).toEqual([]);
  });
});

describe('autofocus and a shared session', () => {
  it("does not switch a dimension the session refuses, and a refusal does not hold the next switch back", async () => {
    h.settings.autofocus = true;
    const a = addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { [key('D2')]: cc7(22) });
    const controller = await boot();
    await register(controller, { id: 'knob-a', voiceId: 'A' });

    a.gate = () => false;
    cc(22, 100);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D1');

    a.gate = () => true;
    cc(22, 110);
    expect(a.worldMode.modes.edit.activeDimensionId).toBe('D2');
  });
});

describe('an endless encoder on a picker or a mixer control', () => {
  const twos = (number: number) => ({ v: 2, type: 'cc', channel: 0, number, encoding: 'twos' });

  it('steps a picker one option per click from the one chosen, stops at the ends, and lights its ring', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'key-root': twos(70) });
    const controller = await boot();
    let root = 11;
    const onSelectIndex = vi.fn((index: number) => {
      root = index;
    });
    await register(controller, {
      id: 'root', voiceId: 'A', componentId: 'key-root', componentType: 'select', scope: 'GLOBAL',
      selectCount: 12, onSelectIndex, selectIndex: () => root,
    });

    // Past the last option it stays there.
    cc(70, 1);
    expect(onSelectIndex).not.toHaveBeenCalled();
    cc(70, 127);
    cc(70, 127);
    expect(onSelectIndex.mock.calls).toEqual([[10], [9]]);
    // A quick turn ends on the ring showing where it stopped, once the feedback throttle lets it out.
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(h.sent.at(-1)).toEqual([[0xb0, 70, Math.round((9 / 11) * 127)]]);

    // And before the first.
    root = 0;
    onSelectIndex.mockClear();
    cc(70, 127);
    expect(onSelectIndex).not.toHaveBeenCalled();
  });

  it('a knob still sweeps the same picker by value', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'key-root': cc7(71) });
    const controller = await boot();
    const onSelectIndex = vi.fn();
    await register(controller, {
      id: 'root', voiceId: 'A', componentId: 'key-root', componentType: 'select', scope: 'GLOBAL',
      selectCount: 12, onSelectIndex, selectIndex: () => 3,
    });
    cc(71, 127);
    expect(onSelectIndex.mock.calls).toEqual([[11]]);
  });

  it('a knob reaching the option chosen in the menu since still picks it', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'key-root': cc7(71) });
    const controller = await boot();
    let root = 0;
    const onSelectIndex = vi.fn((index: number) => {
      root = index;
    });
    await register(controller, {
      id: 'root', voiceId: 'A', componentId: 'key-root', componentType: 'select', scope: 'GLOBAL',
      selectCount: 12, onSelectIndex, selectIndex: () => root,
    });

    cc(71, 127);
    expect(root).toBe(11);
    root = 2; // picked in the menu
    cc(71, 126);
    expect(onSelectIndex.mock.calls).toEqual([[11], [11]]);
  });

  it('moves a fader from where it is, and lights its ring', async () => {
    addVoice('A', 'orb-A');
    h.server.set('orbiter:orb-A', { 'mixer-world-I': twos(72) });
    const controller = await boot();
    const onValue = vi.fn();
    await register(controller, {
      id: 'fader', voiceId: 'A', componentId: 'mixer-world-I', componentType: 'value', scope: 'GLOBAL',
      onValue, valuePosition: () => 0.5,
    });

    cc(72, 2);

    expect(onValue).toHaveBeenCalledTimes(1);
    expect(onValue.mock.calls[0][0]).toBeCloseTo((0.5 + 2 / 256) * 127, 6);
    expect(h.sent.at(-1)).toEqual([[0xb0, 72, Math.round((0.5 + 2 / 256) * 127)]]);
  });

  it('learns an encoder as one where the control can step, and as a plain CC where it cannot', async () => {
    addVoice('A', 'orb-A');
    const controller = await boot();
    const fader = await register(controller, {
      id: 'fader', voiceId: 'A', componentId: 'mixer-world-I', componentType: 'value', scope: 'GLOBAL',
      onValue: vi.fn(), valuePosition: () => 0.5,
    });
    const pad = await register(controller, { id: 'pad', voiceId: 'A', componentId: 'drum.knob', componentType: 'value', scope: 'GLOBAL', onValue: vi.fn() });
    vi.useFakeTimers();
    controller.enableMidiLearn();

    controller.startMidiLearnForElement(fader);
    [0, 20, 40, 60].forEach((t) => h.connection!.emit([0xb0, 20, 1], t));
    vi.advanceTimersByTime(LEARN_WINDOW_MS);
    controller.startMidiLearnForElement(pad);
    [100, 120, 140, 160].forEach((t) => h.connection!.emit([0xb0, 21, 1], t));
    vi.advanceTimersByTime(LEARN_WINDOW_MS);
    vi.useRealTimers();
    await flush();

    expect(h.saves.map((save) => save.binding)).toEqual([
      expect.objectContaining({ number: 20, encoding: 'twos' }),
      expect.not.objectContaining({ encoding: expect.anything() }),
    ]);
  });
});
