// @vitest-environment jsdom
/**
 * Play mode's capabilities: one realm registry every caller shares. The UI reaches it through
 * EngineContext; the assistant calls it directly and gets the same names, checks and reasons.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DRUM_SEQUENCER_ID } from '../../src/rack/drumPattern';
import { DEFAULT_PATTERN } from '../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import type { Clip, DrumHit, DrumPattern } from '../../src/rack/types';
import type { AutomationLane } from '../../src/audio/modules/automationPlayer';
import { CHANNEL_SLOT } from '../../src/rack/constants';

async function load() {
  const caps = await import('../../src/ui/react/engine/playCapabilities');
  const { createEngineContext } = await import('../../src/ui/react/engine/createEngineContext');
  const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
  const { Deck } = await import('../../src/voice/Deck');
  const errors = await import('plantasia.space-orchidea/capabilities');
  return { ...caps, createEngineContext, voiceRegistry, Deck, errors };
}

const pm = () => ({ getDimensionValue: vi.fn(), getParameter: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), setRawValue: vi.fn(), setDimensionValue: vi.fn() });
const transportController = () => ({
  getState: vi.fn(() => 'stopped'), isPlaying: vi.fn(() => false), play: vi.fn(), pause: vi.fn(), stop: vi.fn(), toggle: vi.fn(),
});

describe('play capabilities', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('lists every play action with a description and an input schema', async () => {
    const { playRegistry } = await load();
    const catalog = playRegistry().list();
    const names = catalog.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining([
      'realm.voices', 'transport.play', 'transport.pause', 'transport.stop', 'transport.toggle', 'transport.state',
      'transport.pauseAll', 'transport.seek', 'transport.cue', 'loop.setActive', 'loop.engage', 'loop.setRange',
      'deck.setLaunchGrid', 'deck.setWarp', 'deck.setTempo', 'deck.setGridMarker', 'deck.setMeter', 'deck.unlockSpeed',
      'sync.setEnabled', 'dimension.select', 'view.openPanel', 'view.focusCamera', 'sensors.setEnabled', 'sensors.calibrate',
      'midi.toggleLearn', 'midi.exitLearn', 'midi.loadMappings',
      'axis.set', 'toggle.set', 'gain.set', 'param.set', 'transport.position', 'loop.state', 'axis.values', 'toggle.values',
      'dimension.list', 'panel.list', 'deck.state', 'sync.state', 'lfo.state', 'sensors.state', 'sensors.pairing',
      'view.state', 'sensors.connect', 'sensors.useDevice', 'sensors.pairNew', 'sensors.closePairing',
      'view.fullscreen', 'view.share', 'view.setTooltips', 'view.setPerformanceMode', 'capture.open',
      'note.play', 'note.release', 'notes.panic', 'snapshot.capture', 'snapshot.save', 'snapshot.recall', 'snapshot.rename',
      'snapshot.loadSlots', 'snapshot.setGlide', 'snapshot.stopGlide',
      'automation.setLane', 'clip.edit', 'clip.setPlaces', 'slot.edit', 'mixer.set', 'mix.setSwitch', 'history.undo', 'history.redo', 'history.state',
    ]));
    for (const cap of catalog) {
      expect(cap.description, cap.name).not.toBe('');
      expect(cap.inputSchema.type, cap.name).toBe('object');
      // Undoable: the content a player builds while playing, nothing of a performance.
      expect(cap.reversible, cap.name).toBe(['automation.setLane', 'clip.edit', 'clip.setPlaces', 'slot.edit', 'mixer.set', 'mix.setSwitch', 'loop.setRange', 'transport.cue', 'deck.setGridMarker'].includes(cap.name));
    }
  });

  it('the UI and the assistant reach the same action', async () => {
    const { playRegistry, createEngineContext } = await load();
    const tc = transportController();
    const ctx = createEngineContext({ parameterManager: pm() as never, transportController: tc as never });
    ctx.transport.play();
    await playRegistry().invoke('transport.stop', {}, { source: 'orchidea', mode: 'commit' });
    expect(tc.play).toHaveBeenCalledTimes(1);
    expect(tc.stop).toHaveBeenCalledTimes(1);
    expect(playRegistry().invokeSync('transport.state', {})).toBe('stopped');
  });

  it('refuses with a reason the assistant can read, and the UI control just does nothing', async () => {
    const { playRegistry, createEngineContext, errors } = await load();
    const ctx = createEngineContext({ parameterManager: pm() as never });
    expect(() => ctx.transport.play()).not.toThrow();
    expect(() => playRegistry().invokeSync('transport.play', {})).toThrow(errors.PrecheckError);
    let refusal: unknown = null;
    try {
      playRegistry().invokeSync('transport.play', { voice: 'nobody' });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(errors.PrecheckError);
    expect((refusal as { reason: string }).reason).toBe('unknownVoice');
    expect(() => playRegistry().invokeSync('transport.seek', { sec: 'soon' })).toThrow(errors.ValidationError);
  });

  it("refuses warp on a deck that can't stretch", async () => {
    const { playRegistry, createEngineContext, voiceRegistry, Deck } = await load();
    const deck = new Deck({ voiceId: 'A', collection: true });
    voiceRegistry.register('A', { id: 'A', deck });
    createEngineContext({ parameterManager: pm() as never, voiceId: 'A' });
    // A fresh deck has no track tempo yet.
    expect(() => playRegistry().invokeSync('deck.setWarp', { voice: 'A', on: true })).toThrow(/tempoMissing/);
    expect(() => playRegistry().invokeSync('deck.setWarp', { voice: 'A', on: false })).not.toThrow();
  });

  it('an action on a focused voice follows the other focused voices, whoever calls it', async () => {
    const { playRegistry, createEngineContext, voiceRegistry, Deck } = await load();
    for (const id of ['A', 'B', 'C']) voiceRegistry.register(id, { id, deck: new Deck({ voiceId: id, collection: true }) });
    voiceRegistry.toggleSelection('A');
    voiceRegistry.toggleSelection('B');
    for (const id of ['A', 'B', 'C']) createEngineContext({ parameterManager: pm() as never, voiceId: id });
    playRegistry().invokeSync('deck.setLaunchGrid', { voice: 'A', bars: 4 }, { source: 'orchidea', mode: 'commit' });
    expect(voiceRegistry.get('B')!.deck.launchGridBars).toBe(4);
    expect(voiceRegistry.get('C')!.deck.launchGridBars).toBe(1);
    expect(playRegistry().invokeSync('realm.voices', {})).toEqual(expect.arrayContaining(['A', 'B', 'C']));
  });

  it('a hand on an axis, a gain fader or a knob is axis.set, gain.set or param.set, live while it moves', async () => {
    const { createEngineContext } = await load();
    const { INPUT_GAIN_PARAM } = await import('../../src/audio/gainStageParams');
    const manager = pm();
    const ctx = createEngineContext({ parameterManager: manager as never });
    const hand = { onParameterChanged: vi.fn() };
    ctx.params.setDimensionValue('x', 'd1', 0.7, hand, 10, { updateIntent: 'live' });
    ctx.params.setValue(INPUT_GAIN_PARAM, -6, hand, 10, { updateIntent: 'commit' });
    ctx.params.setValue('sync-track-bpm', 120, hand, 10, { updateIntent: 'commit', notifyIfUnchanged: true });
    expect(manager.setDimensionValue).toHaveBeenCalledWith('x', 'd1', 0.7, hand, 10, { updateIntent: 'live' });
    expect(manager.setRawValue).toHaveBeenCalledWith(INPUT_GAIN_PARAM, -6, hand, 10, { updateIntent: 'commit' });
    expect(manager.setRawValue).toHaveBeenCalledWith('sync-track-bpm', 120, hand, 10, { updateIntent: 'commit', notifyIfUnchanged: true });
  });

  it('the assistant moves an axis and sets a gain by name, writing as the assistant', async () => {
    const { playRegistry, createEngineContext } = await load();
    const { PREMIX_PARAM } = await import('../../src/audio/gainStageParams');
    const manager = pm();
    createEngineContext({ parameterManager: manager as never });
    playRegistry().invokeSync('axis.set', { axis: 'z', value: 0.25 }, { source: 'orchidea', mode: 'preview' });
    playRegistry().invokeSync('gain.set', { stage: 'premix', value: -3 }, { source: 'orchidea', mode: 'commit' });
    expect(manager.setRawValue).toHaveBeenCalledWith('z', 0.25, 'orchidea', 100, { updateIntent: 'live' });
    expect(manager.setRawValue).toHaveBeenCalledWith(PREMIX_PARAM, -3, 'orchidea', 100, { updateIntent: 'commit' });
    expect(() => playRegistry().invokeSync('axis.set', { axis: 'w', value: 0 })).toThrow(/must be one of/);
  });

  it('the assistant captures the play state and recalls it, whole or not at all', async () => {
    const { playRegistry, createEngineContext, errors } = await load();
    const { ParameterManager } = await import('../../src/core/ParameterManager');
    const manager = new ParameterManager();
    manager.addMultidimensionalParameter('x', ['EW::I', 'EW::II'], 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    createEngineContext({ parameterManager: manager as never });
    const hand = (dimension: string, value: number) => manager.setDimensionValue('x', dimension, value, 'hand', 2, { updateIntent: 'commit' });
    hand('EW::I', 90);
    hand('EW::II', -45);
    const snapshot = playRegistry().invokeSync('snapshot.capture', {});
    expect(snapshot).toEqual({ version: 1, dims: { 'EW::I': { x: 90 }, 'EW::II': { x: -45 } } });
    hand('EW::I', 0);
    hand('EW::II', 0);

    // A room that holds one of the values refuses the recall before it writes any.
    manager.setWriteGate((_name: string, source: unknown, dimension: string | null) => !(source === 'snapshot' && dimension === 'EW::II'));
    expect(playRegistry().invokeSync('snapshot.recall', { snapshot })).toEqual({ ok: false, reason: 'notAllowed' });
    expect(manager.getDimensionValue('x', 'EW::I')).toBe(0);
    manager.setWriteGate(null);

    expect(playRegistry().invokeSync('snapshot.recall', { snapshot })).toEqual({ ok: true, written: 2, gliding: 0, refused: 0 });
    expect(playRegistry().invokeSync('snapshot.capture', {})).toEqual(snapshot);
    expect(() => playRegistry().invokeSync('snapshot.recall', { snapshot: { version: 0 } })).toThrow(errors.PrecheckError);
    expect(() => playRegistry().invokeSync('snapshot.recall', { snapshot, glideSec: -1 })).toThrow(errors.ValidationError);
  });

  it('names a voice by its id when it is bound by one, and leaves it out for the page\'s one voice', async () => {
    const { createEngineContext } = await load();
    const { ParameterManager } = await import('../../src/core/ParameterManager');
    const { playVoiceArgs } = await import('../../src/ui/react/engine/playCapabilities');
    createEngineContext({ parameterManager: new ParameterManager() });
    // Single-orbiter: the chrome binds the voice without an id, the registry calls it `primary`.
    expect(playVoiceArgs('primary')).toEqual({});
    createEngineContext({ parameterManager: new ParameterManager(), voiceId: 'stage-2' });
    expect(playVoiceArgs('stage-2')).toEqual({ voice: 'stage-2' });
  });

  it('knows the slot the voice stands at until it moves away, and where a glide is going', async () => {
    const { createEngineContext } = await load();
    const { ParameterManager } = await import('../../src/core/ParameterManager');
    const manager = new ParameterManager();
    manager.addMultidimensionalParameter('x', ['EW::I'], 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const ctx = createEngineContext({ parameterManager: manager as never, voiceId: 'standing' });
    const wait = () => new Promise((resolve) => setTimeout(resolve, 80));
    const hand = (value: number) => manager.setDimensionValue('x', 'EW::I', value, 'hand', 2, { updateIntent: 'commit' });
    hand(40);
    ctx.snapshots.save(3);
    expect(ctx.snapshots.standingSlot()).toBe(3);
    await wait();
    hand(-10);
    expect(ctx.snapshots.standingSlot()).toBe(-1);
    await wait();
    expect(ctx.snapshots.recallSlot(3)).toMatchObject({ ok: true, written: 1 });
    expect(ctx.snapshots.standingSlot()).toBe(3);
    await wait();
    hand(0);
    ctx.snapshots.slots.setGlideSec(0.1);
    ctx.snapshots.recallSlot(3);
    expect(ctx.snapshots.glide()).toMatchObject({ slot: 3, durationMs: 100 });
    expect(ctx.snapshots.standingSlot()).toBe(-1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(ctx.snapshots.glide()).toBeNull();
    expect(ctx.snapshots.standingSlot()).toBe(3);
    ctx.snapshots.slots.setGlideSec(0);
    // A value the slot does not hold moving does not leave it; one it holds does.
    manager.addMultidimensionalParameter('volume', ['EW::I'], 0, 0, 1, { isBidirectional: true, scope: 'DIMENSION' });
    manager.setDimensionValue('volume', 'EW::I', 0.5, 'hand', 2, { updateIntent: 'commit' });
    expect(ctx.snapshots.standingSlot()).toBe(3);
  });

  it('keeps the play state in a slot and recalls it from there', async () => {
    const { playRegistry, createEngineContext, errors } = await load();
    const { ParameterManager } = await import('../../src/core/ParameterManager');
    const manager = new ParameterManager();
    manager.addMultidimensionalParameter('x', ['EW::I'], 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const ctx = createEngineContext({ parameterManager: manager as never, voiceId: 'slots' });
    const hand = (value: number) => manager.setDimensionValue('x', 'EW::I', value, 'hand', 2, { updateIntent: 'commit' });
    hand(90);
    expect(() => playRegistry().invokeSync('snapshot.recall', { voice: 'slots', slot: 1 })).toThrow(errors.PrecheckError);
    ctx.snapshots.save(1);
    expect(ctx.snapshots.slots.list()[1]).toEqual({ snapshot: { version: 1, dims: { 'EW::I': { x: 90 } } }, name: null });
    expect(ctx.snapshots.current()).toBe(1);
    hand(0);
    expect(ctx.snapshots.current()).toBe(-1);
    expect(ctx.snapshots.recallSlot(1)).toMatchObject({ ok: true, written: 1 });
    expect(manager.getDimensionValue('x', 'EW::I')).toBe(90);
    // Where the voice already stands: a recall that writes nothing, and the slot is still the current one.
    expect(ctx.snapshots.recallSlot(1)).toMatchObject({ ok: true, written: 0 });
    expect(ctx.snapshots.current()).toBe(1);
    // Past the recall's simultaneous-write window, so the hand's move is its own.
    await new Promise((resolve) => setTimeout(resolve, 80));
    hand(0);
    manager.setWriteGate(() => false);
    expect(ctx.snapshots.recallSlot(1)).toEqual({ ok: false, reason: 'notAllowed' });
    manager.setWriteGate(null);
    expect(() => playRegistry().invokeSync('snapshot.save', { voice: 'slots', slot: 10 })).toThrow(errors.ValidationError);
    manager.setWriteGate(null);

    // A name for a slot that holds one; none for an empty one.
    playRegistry().invokeSync('snapshot.rename', { voice: 'slots', slot: 1, name: 'Drop' });
    expect(ctx.snapshots.slots.list()[1]?.name).toBe('Drop');
    expect(() => playRegistry().invokeSync('snapshot.rename', { voice: 'slots', slot: 7, name: 'x' })).toThrow(errors.PrecheckError);

    // A glide from a slot says which slot it travels to, until it ends.
    const heard: number[] = [];
    const unsubscribe = ctx.snapshots.subscribeRecall(() => heard.push(ctx.snapshots.glidingSlot()));
    await new Promise((resolve) => setTimeout(resolve, 80));
    hand(-90);
    ctx.snapshots.slots.setGlideSec(5);
    expect(ctx.snapshots.recallSlot(1)).toMatchObject({ ok: true, gliding: 1 });
    expect(ctx.snapshots.glidingSlot()).toBe(1);
    ctx.snapshots.stopGlide();
    expect(ctx.snapshots.glidingSlot()).toBe(-1);
    expect(heard[0]).toBe(1);
    expect(heard.at(-1)).toBe(-1);
    expect(ctx.snapshots.lastRecalled()).toBe(1);
    unsubscribe();
    ctx.snapshots.slots.setGlideSec(0);
  });

  it('refuses a sensor switch through param.set: a press also says whose phone drives it', async () => {
    const { playRegistry, createEngineContext } = await load();
    const manager = pm();
    createEngineContext({ parameterManager: manager as never });
    expect(() => playRegistry().invokeSync('param.set', { name: 'x-sensor-enable', value: 1 })).toThrow(/useSensorsSetEnabled/);
    expect(manager.setRawValue).not.toHaveBeenCalledWith('x-sensor-enable', expect.anything(), expect.anything(), expect.anything(), expect.anything());
  });

  it('MIDI learn starts inside the click, where the browser grants MIDI', async () => {
    const { createEngineContext } = await load();
    let started = false;
    const ctx = createEngineContext({ parameterManager: pm() as never, midiLearnToggle: async () => { started = true; } });
    const pending = ctx.midi.toggleLearnMode();
    expect(started).toBe(true); // before any await
    await pending;
  });

  it('a released voice leaves the realm: no longer listed, no longer callable', async () => {
    const { playRegistry, createEngineContext, voiceRegistry, errors } = await load();
    const { releaseEngineContext } = await import('../../src/ui/react/engine/createEngineContext');
    const tc = transportController();
    voiceRegistry.register('A', { id: 'A' });
    const ctx = createEngineContext({ parameterManager: pm() as never, voiceId: 'A', transportController: tc as never });
    expect(playRegistry().invokeSync('realm.voices', {})).toContain('A');
    releaseEngineContext(ctx);
    expect(playRegistry().invokeSync('realm.voices', {})).not.toContain('A');
    expect(() => playRegistry().invokeSync('transport.play', { voice: 'A' })).toThrow(errors.PrecheckError);
    expect(tc.play).not.toHaveBeenCalled();
  });

  it('reads where the axes are, for a voice interface or the assistant', async () => {
    const { playRegistry, createEngineContext } = await load();
    const manager = pm();
    manager.getDimensionValue.mockImplementation((axis: string) => ({ x: 0.1, y: 0.5, z: 0.9 } as Record<string, number>)[axis]);
    createEngineContext({ parameterManager: manager as never });
    expect(playRegistry().invokeSync('axis.values', {})).toEqual({ x: 0.1, y: 0.5, z: 0.9 });
    expect(playRegistry().invokeSync('sensors.state', {})).toMatchObject({ connected: false, axes: { x: null, y: null, z: null } });
    expect(playRegistry().invokeSync('sensors.pairing', {})).toBeNull();
  });

  it('flips a toggle as its parameter, and reads which are on', async () => {
    const { playRegistry, createEngineContext } = await load();
    const manager = pm();
    manager.getDimensionValue.mockImplementation((name: string) => ({ 'x-toggle': 1, 'y-toggle': 0 } as Record<string, number>)[name]);
    createEngineContext({ parameterManager: manager as never });
    playRegistry().invokeSync('toggle.set', { axis: 'z', on: true, dimension: 'EW::I' });
    expect(manager.setDimensionValue).toHaveBeenCalledWith('z-toggle', 'EW::I', 1, 'orchidea', 100, { updateIntent: 'commit' });
    expect(playRegistry().invokeSync('toggle.values', {})).toEqual({ x: true, y: false, z: false });
  });

  it('refuses what the browser allows only inside a click, when asked from elsewhere', async () => {
    const { playRegistry, createEngineContext, errors } = await load();
    createEngineContext({ parameterManager: pm() as never });
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    try {
      for (const name of ['view.fullscreen', 'view.share', 'midi.toggleLearn']) {
        let refusal: unknown = null;
        try { playRegistry().invokeSync(name, {}); } catch (error) { refusal = error; }
        expect(refusal, name).toBeInstanceOf(errors.PrecheckError);
        expect((refusal as { reason: string }).reason, name).toBe('needsGesture');
      }
    } finally {
      delete (navigator as { userActivation?: unknown }).userActivation;
    }
  });

  it('chooses an already paired device by its id while pairing', async () => {
    const { playRegistry, createEngineContext } = await load();
    const webRtc = { connectToSharedLocalSource: vi.fn(), requestDirectConnection: vi.fn(), notifyPairingClosed: vi.fn() };
    createEngineContext({ parameterManager: pm() as never, webRtcProvider: () => webRtc as never });
    expect(() => playRegistry().invokeSync('sensors.useDevice', { device: 'phone' })).toThrow(/notPairing/);
    const phone = { sourceId: 'phone', label: 'Phone' };
    document.dispatchEvent(new CustomEvent('orbiters:sensor-pairing', { detail: { open: true, view: 'choice', reconnect: false, pairingInfo: 'https://pair', sources: [phone] } }));
    expect(playRegistry().invokeSync('sensors.pairing', {})).toEqual({ view: 'choice', link: 'https://pair', devices: [{ id: 'phone', label: 'Phone' }] });
    playRegistry().invokeSync('sensors.useDevice', { device: 'phone' });
    expect(webRtc.connectToSharedLocalSource).toHaveBeenCalledWith(phone);
    // Pairing ends when a device connects…
    document.dispatchEvent(new CustomEvent('orbiters:connection-changed', { detail: { connected: true } }));
    expect(playRegistry().invokeSync('sensors.pairing', {})).toBeNull();
    // …and when the dialog is dismissed.
    document.dispatchEvent(new CustomEvent('orbiters:sensor-pairing', { detail: { open: true, view: 'qr', reconnect: false, pairingInfo: 'https://pair', sources: [] } }));
    playRegistry().invokeSync('sensors.closePairing', {});
    expect(playRegistry().invokeSync('sensors.pairing', {})).toBeNull();
    expect(() => playRegistry().invokeSync('sensors.pairNew', {})).toThrow(/notPairing/);
  });

  it('loading MIDI mappings plays by what was saved, when it fails too', async () => {
    const { playRegistry, createEngineContext } = await load();
    const midiSlices = await import('../../src/input/midi/replaceScopedMappings');
    const replace = vi.spyOn(midiSlices, 'replaceScopedMappings');
    const reloadPersistedMappings = vi.fn(async () => {});
    createEngineContext({ parameterManager: pm() as never, midiController: { reloadPersistedMappings } as never });
    const load1 = { scope: 'orbiter', sourceBindings: {}, targetEntityId: 'o1', targetParamIds: [] };
    replace.mockResolvedValueOnce(undefined as never);
    await playRegistry().invoke('midi.loadMappings', load1);
    replace.mockRejectedValueOnce(new Error('offline'));
    await expect(playRegistry().invoke('midi.loadMappings', load1)).rejects.toThrow('offline');
    expect(reloadPersistedMappings).toHaveBeenCalledTimes(2);
  });

  it('opens the record dialog for the voice', async () => {
    const { playRegistry, createEngineContext, voiceRegistry } = await load();
    const store = await import('../../src/ui/react/regions/captureDialogStore');
    voiceRegistry.register('A', { id: 'A' });
    createEngineContext({ parameterManager: pm() as never, voiceId: 'A' });
    playRegistry().invokeSync('capture.open', { voice: 'A' });
    expect(store.isCaptureDialogOpen()).toBe(true);
    expect(store.getCaptureDialogVoiceId()).toBe('A');
    store.closeCaptureDialog();
  });

  describe('notes', () => {
    /** A voice whose engine has a note port in dimensions I and II (III plays a track). */
    function notesVoice(voiceRegistry: { register(id: string, context: unknown): unknown }, id = 'N') {
      const port = () => ({ noteOn: vi.fn(), noteOff: vi.fn(), allNotesOff: vi.fn(), setExpression: vi.fn() });
      const ports: Record<string, ReturnType<typeof port>> = { 'EW::I': port(), 'EW::II': port() };
      voiceRegistry.register(id, {
        id,
        worldMode: { getActiveDimensionId: () => 'EW::II' },
        audioEngine: {
          noteTarget: (d: string) => ports[d] ?? null,
          noteTargets: () => Object.values(ports),
          headDimensions: () => ['EW::I', 'EW::II', 'EW::III'],
          noteClock: () => 10,
        },
      });
      return ports;
    }

    it('plays the focused dimension, ends a note after its duration, and releases one by id', async () => {
      const { playRegistry, createEngineContext, voiceRegistry } = await load();
      const ports = notesVoice(voiceRegistry);
      createEngineContext({ parameterManager: pm() as never });
      const held = playRegistry().invokeSync('note.play', { pitch: 60, velocity: 0.8 }) as { id: string; dimension: string; voice: string };
      expect(held.dimension).toBe('EW::II');
      // The sole voice answers by the key every other action takes, and takes it back.
      expect(held.voice).toBe('main');
      expect(playRegistry().invokeSync('note.play', { voice: 'main', pitch: 62, velocity: 0.5 })).toMatchObject({ voice: 'main' });
      expect(ports['EW::II'].noteOn).toHaveBeenCalledWith(expect.objectContaining({ id: held.id, pitch: 60, velocity: 0.8, source: 'capability' }));
      expect(playRegistry().invokeSync('note.release', { id: held.id })).toEqual({ released: true });
      expect(playRegistry().invokeSync('note.release', { id: held.id })).toEqual({ released: false });

      const short = playRegistry().invokeSync('note.play', { pitch: 64, velocity: 1, duration: 0.5, dimension: 'EW::I' }) as { id: string };
      expect(ports['EW::I'].noteOff).toHaveBeenCalledWith({ id: short.id, time: 10.5 });
      // Still sounding until then, so it can be ended sooner.
      expect(playRegistry().invokeSync('note.release', { id: short.id })).toEqual({ released: true });
    });

    it('refuses a dimension whose instrument plays no notes, with a reason', async () => {
      const { playRegistry, createEngineContext, voiceRegistry, errors } = await load();
      notesVoice(voiceRegistry);
      createEngineContext({ parameterManager: pm() as never });
      let refusal: unknown = null;
      try {
        playRegistry().invokeSync('note.play', { pitch: 60, velocity: 1, dimension: 'EW::III' });
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(errors.PrecheckError);
      expect((refusal as { reason: string }).reason).toBe('noNotesInstrument');
      expect(() => playRegistry().invokeSync('note.play', { pitch: 128, velocity: 1 })).toThrow(errors.ValidationError);
    });

    it('panics every note port', async () => {
      const { playRegistry, createEngineContext, voiceRegistry } = await load();
      const ports = notesVoice(voiceRegistry);
      createEngineContext({ parameterManager: pm() as never });
      playRegistry().invokeSync('notes.panic', {});
      Object.values(ports).forEach((p) => expect(p.allNotesOff).toHaveBeenCalledOnce());
    });
  });

  it('draws and clears automation, and arms REC, through the play actions, as the assistant would', async () => {
    const { playRegistry, createEngineContext, errors } = await load();
    const ctx = createEngineContext({ parameterManager: pm() as never });
    const lane = { keyframes: [{ t: 0, value: 0.25 }, { t: 2, value: 0.75 }] };
    expect(playRegistry().invokeSync('automation.setLane', { dimension: 'EW::I', control: 'axis:y', lane })).toBe(true);
    expect(ctx.modules.getAutomation('EW::I')['axis:y']?.keyframes).toEqual(lane.keyframes);
    expect(playRegistry().invokeSync('automation.state', { dimension: 'EW::I' })).toMatchObject({ lanes: { 'axis:y': { keyframes: lane.keyframes } }, recording: [] });
    // The UI's own edits are the same action.
    expect(ctx.modules.setAutomationLane('EW::I', 'axis:y', null)).toBe(true);
    expect(ctx.modules.getAutomation('EW::I')).toEqual({});
    expect(() => playRegistry().invokeSync('automation.setLane', { dimension: 'EW::I', control: 'gain', lane })).toThrow(errors.ValidationError);
    expect(playRegistry().invokeSync('rec.arm', { kind: 'notes', dimension: 'EW::I', on: true })).toBe(true);
    // A dimension's notes and envelopes arm together.
    expect(ctx.modules.rec()).toMatchObject({ on: false, arms: [{ kind: 'notes', dimensionId: 'EW::I' }, { kind: 'envelopes', dimensionId: 'EW::I' }] });
    expect(playRegistry().invokeSync('rec.set', { on: true })).toBe(true);
    expect(playRegistry().invokeSync('rec.state', {})).toMatchObject({ on: true });
    playRegistry().invokeSync('rec.set', { on: false });
    playRegistry().invokeSync('rec.arm', { kind: 'notes', dimension: 'EW::I', on: false });
    // REC with nothing armed arms the module shown.
    const letGo = ctx.modules.focusRec({ kind: 'envelopes', dimensionId: 'EW::I' });
    playRegistry().invokeSync('rec.set', { on: true });
    expect(ctx.modules.rec()).toMatchObject({ on: true, arms: [{ kind: 'notes', dimensionId: 'EW::I' }, { kind: 'envelopes', dimensionId: 'EW::I' }] });
    playRegistry().invokeSync('rec.set', { on: false });
    letGo();
    expect(ctx.modules.rec()).toMatchObject({ on: false, focus: null });
  });

  describe('undo / redo', () => {
    const LANE = { keyframes: [{ t: 0, value: 0.25 }, { t: 2, value: 0.75 }] } as AutomationLane;
    const lanes = (ctx: { modules: { getAutomation(d: string): Record<string, unknown> } }) => ctx.modules.getAutomation('EW::I');

    it('takes back an envelope delete, and makes it again', async () => {
      const { playRegistry, createEngineContext } = await load();
      const ctx = createEngineContext({ parameterManager: pm() as never });
      ctx.modules.setAutomationLane('EW::I', 'axis:y', LANE);
      ctx.modules.setAutomationLane('EW::I', 'axis:y', null);
      expect(lanes(ctx)).toEqual({});
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect((lanes(ctx)['axis:y'] as { keyframes: unknown }).keyframes).toEqual(LANE.keyframes);
      expect(playRegistry().invokeSync('history.redo', {})).toBe(true);
      expect(lanes(ctx)).toEqual({});
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect(lanes(ctx)).toEqual({});
      expect(playRegistry().invokeSync('history.state', {})).toEqual({ canUndo: false, canRedo: true });
    });

    it('a drag is one step: back to before its first preview', async () => {
      const { playRegistry, createEngineContext } = await load();
      const ctx = createEngineContext({ parameterManager: pm() as never });
      const at = (value: number) => ({ keyframes: [{ t: 0, value }] }) as AutomationLane;
      ctx.modules.setAutomationLane('EW::I', 'axis:x', at(0.1));
      [0.2, 0.3, 0.4].forEach((v) => ctx.modules.setAutomationLane('EW::I', 'axis:x', at(v), { held: true }));
      ctx.modules.setAutomationLane('EW::I', 'axis:x', at(0.5));
      playRegistry().invokeSync('history.undo', {});
      expect((lanes(ctx)['axis:x'] as { keyframes: Array<{ value: number }> }).keyframes[0].value).toBe(0.1);
    });

    it("writes the Star's Main mix into the running voice, one step per gesture", async () => {
      const { playRegistry, createEngineContext, errors } = await load();
      const ctx = createEngineContext({ parameterManager: pm() as never });
      const level = ctx.modules.getMixer().worldLevel;
      // A level dragged: previews, then the commit where it lets go.
      [-6, -9, -12].forEach((db) => ctx.modules.setMixerParam('worldLevel', db, { held: true }));
      expect(ctx.modules.getMixer().worldLevel).toBe(-12);
      ctx.modules.setMixerParam('worldLevel', -12);
      ctx.modules.setMixerParam('moonMute', 'on');
      expect(ctx.modules.getMixer().moonMute).toBe('on');
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect(ctx.modules.getMixer().moonMute).toBe('off');
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect(ctx.modules.getMixer().worldLevel).toBe(level);
      expect(playRegistry().invokeSync('history.state', {})).toEqual({ canUndo: false, canRedo: true });
      expect(playRegistry().invokeSync('history.redo', {})).toBe(true);
      expect(ctx.modules.getMixer().worldLevel).toBe(-12);
      // Not a mix value: refused before it runs.
      expect(() => playRegistry().invokeSync('mixer.set', { key: 'moonMute', value: 1 })).toThrow(errors.PrecheckError);
      expect(() => playRegistry().invokeSync('mixer.set', { key: 'worldLevel', value: 80 })).toThrow(errors.PrecheckError);
      expect(() => playRegistry().invokeSync('mixer.set', { key: 'pan', value: 0 })).toThrow();
    });

    it('sets Solos while it plays, a ⌘-press clearing the others, each press one step', async () => {
      const { playRegistry, createEngineContext } = await load();
      const engine = { setModuleChain: vi.fn(async () => true), setModuleParam: vi.fn() };
      const ctx = createEngineContext({ parameterManager: pm() as never, audioEngineProvider: () => engine } as never);
      await ctx.modules.setChain('moon:I', [{ slotId: 'ch', ...CHANNEL_SLOT, params: {} }]);
      const channelSolo = () => ctx.modules.getChains()['moon:I'][0].params?.solo;
      expect(playRegistry().invokeSync('mix.setSwitch', { kind: 'solo', body: 'moon', dimension: 'I', on: true })).toBe(true);
      expect(playRegistry().invokeSync('mix.setSwitch', { kind: 'solo', body: 'world', on: true })).toBe(true);
      expect(channelSolo()).toBe('on');
      // ⌘ on the Moon's Main mix Solo: the only one left on, in one step.
      expect(playRegistry().invokeSync('mix.setSwitch', { kind: 'solo', body: 'moon', on: true, only: true })).toBe(true);
      expect([channelSolo(), ctx.modules.getMixer().worldSolo, ctx.modules.getMixer().moonSolo]).toEqual(['off', 'off', 'on']);
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect([channelSolo(), ctx.modules.getMixer().worldSolo, ctx.modules.getMixer().moonSolo]).toEqual(['on', 'on', 'off']);
    });

    it('takes a clip edit back into the clip it changed, after another one is launched; stopped, the roll edits the first clip', async () => {
      const { playRegistry, createEngineContext } = await load();
      const engine = { setModuleChain: vi.fn(async () => true), setModulePattern: vi.fn(), setModuleParam: vi.fn(), setDimensionClip: vi.fn() };
      const ctx = createEngineContext({ parameterManager: pm() as never, audioEngineProvider: () => engine } as never);
      await ctx.modules.setChain('EW::I', [{ slotId: 'drums', moduleId: DRUM_SEQUENCER_ID, params: {} }]);
      const note = (pitch: number) => ({ notes: [{ id: `n${pitch}`, pitch, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 });
      ctx.modules.setClips('EW::I', { v: 1, clips: [note(60), note(70)], playing: 0 });
      expect(ctx.modules.editClip('EW::I', note(61))).toBe(true);
      // Clip 2 launched and made.
      ctx.modules.commitClips('EW::I', { ...ctx.modules.getClips('EW::I'), playing: 1, launched: { at: 8, start: 0 } });
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect(ctx.modules.getClips('EW::I').clips.map((c) => c?.notes[0].pitch)).toEqual([60, 70]);
      // Stopped: the roll shows and edits clip 1, and nothing is lost.
      ctx.modules.commitClips('EW::I', { ...ctx.modules.getClips('EW::I'), playing: null });
      expect(ctx.modules.getClip('EW::I')?.notes[0].pitch).toBe(60);
      expect(ctx.modules.editClip('EW::I', note(62))).toBe(true);
      expect(ctx.modules.getClips('EW::I').clips.map((c) => c?.notes[0].pitch)).toEqual([62, 70]);
    }, 30000);

    it('takes back a piano roll edit and a pattern edit; an edit that changed nothing is no step', async () => {
      const { playRegistry, createEngineContext, errors } = await load();
      const engine = { setModuleChain: vi.fn(async () => true), setModulePattern: vi.fn(), setModuleParam: vi.fn(), setDimensionClip: vi.fn() };
      const ctx = createEngineContext({ parameterManager: pm() as never, audioEngineProvider: () => engine } as never);
      await ctx.modules.setChain('EW::I', [{ slotId: 'drums', moduleId: DRUM_SEQUENCER_ID, params: {} }]);
      const clip = { notes: [{ pitch: 60, start: 0, length: 1, velocity: 0.8 }], loopStart: 0, loopLength: 4 } as Clip;
      expect(ctx.modules.editClip('EW::I', clip)).toBe(true);
      expect(ctx.modules.editClip('EW::I', ctx.modules.getClip('EW::I'))).toBe(true);
      // The last note deleted: an empty clip is an edit like any other.
      expect(ctx.modules.editClip('EW::I', { notes: [], loopStart: 0, loopLength: 4 })).toBe(true);
      expect(ctx.modules.getClip('EW::I')?.notes).toEqual([]);
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      expect(ctx.modules.getClip('EW::I')?.notes).toHaveLength(1);
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      // Back to the default clip: no notes, the default loop.
      expect(ctx.modules.getClip('EW::I')).toEqual({ notes: [], loopStart: 0, loopLength: 16 });
      expect(() => playRegistry().invokeSync('history.undo', {})).toThrow(errors.PrecheckError);

      const hit: DrumHit = [2, 3, 90, 100, 1, 0];
      const next: DrumPattern = { v: 1, beats: [{ ...DEFAULT_PATTERN.beats[0], hits: [...DEFAULT_PATTERN.beats[0].hits, hit] }] };
      expect(ctx.modules.editSlot('EW::I', 'drums', { pattern: next, values: { swing: 60 } })).toBe(true);
      expect((ctx.modules.getChains()['EW::I'][0].pattern as DrumPattern).beats[0].hits).toContainEqual(hit);
      expect(ctx.modules.getChains()['EW::I'][0].params?.swing).toBe(60);
      expect(playRegistry().invokeSync('history.undo', {})).toBe(true);
      const slot = ctx.modules.getChains()['EW::I'][0];
      expect(slot.pattern ?? null).toBeNull();
      expect(slot.params?.swing).not.toBe(60);
      // The module removed: its step is dropped, and the clip's before it is taken back.
      await ctx.modules.setChain('EW::I', []);
      expect(playRegistry().invokeSync('history.redo', {})).toBe(false);
      expect(playRegistry().invokeSync('history.state', {})).toEqual({ canUndo: false, canRedo: false });
    });

    it('takes back the loop range, the cue and the downbeat', async () => {
      const { playRegistry, createEngineContext } = await load();
      let loop: { start: number; end: number } | null = { start: 0, end: 4000 };
      let looping = true;
      let grid = 0.5;
      const engine = {
        getLoopRange: () => loop,
        setLoopRange: vi.fn((start: number, end: number) => { loop = { start, end }; looping = true; }),
        clearLoop: vi.fn(() => { loop = null; looping = false; }),
        hasLoopRange: () => loop != null,
        isLoopActive: () => looping,
        setLoopEnabled: vi.fn((on: boolean) => { looping = on; }),
        setStartPositionMs: vi.fn(),
        getGridMarkerTimeSec: () => grid,
        setGridMarkerTimeSec: vi.fn((sec: number) => { grid = sec; return true; }),
      };
      const ctx = createEngineContext({ parameterManager: pm() as never, audioEngineProvider: () => engine } as never);
      const undo = () => playRegistry().invokeSync('history.undo', {});

      // A loop armed off, then moved: the undo puts back the range, still off.
      ctx.waveformData.setLoopActive(false);
      ctx.waveformData.setLoopSec({ startSec: 2, endSec: 6 });
      expect(ctx.waveformData.getLoopRangeSec()).toEqual({ startSec: 2, endSec: 6 });
      undo();
      expect(ctx.waveformData.getLoopRangeSec()).toEqual({ startSec: 0, endSec: 4 });
      expect(ctx.waveformData.isLoopActive()).toBe(false);
      // Cleared, and back.
      ctx.waveformData.setLoopSec(null);
      undo();
      expect(ctx.waveformData.getLoopRangeSec()).toEqual({ startSec: 0, endSec: 4 });

      const cues: number[] = [];
      ctx.waveformData.subscribeCue((sec) => cues.push(sec));
      ctx.waveformData.setStartPositionSec(3);
      ctx.waveformData.setStartPositionSec(5);
      undo();
      expect(ctx.waveformData.getStartPositionSec()).toBe(3);
      expect(cues).toEqual([3, 5, 3]);
      expect(engine.setStartPositionMs).toHaveBeenLastCalledWith(3000);

      // The downbeat dragged (previews) then let go: one step, back to before the drag, saved again.
      ctx.waveformData.setGridMarkerSec(0.7);
      ctx.waveformData.setGridMarkerSec(0.9);
      ctx.deck.commitGridMarker(0.9);
      undo();
      expect(grid).toBe(0.5);
      expect(playRegistry().invokeSync('history.redo', {})).toBe(true);
      expect(grid).toBe(0.9);

      // The assistant's commit, with no drag before it, moves the marker too: one step.
      playRegistry().invokeSync('deck.setGridMarker', { sec: 1.5 }, { source: 'orchidea', mode: 'commit' });
      expect(grid).toBe(1.5);
      undo();
      expect(grid).toBe(0.9);

      // A loop dragged: its moves are previews, one step when it lands.
      ctx.waveformData.setLoopSec({ startSec: 1, endSec: 3 }, { held: true });
      ctx.waveformData.setLoopSec({ startSec: 1, endSec: 5 }, { held: true });
      ctx.waveformData.setLoopSec({ startSec: 1, endSec: 7 });
      undo();
      expect(ctx.waveformData.getLoopRangeSec()).toEqual({ startSec: 0, endSec: 4 });

      // No range yet, looping by default: a loop drawn and taken back leaves it looping.
      loop = null;
      looping = true;
      ctx.waveformData.setLoopSec({ startSec: 2, endSec: 4 });
      undo();
      expect(loop).toBeNull();
      expect(looping).toBe(true);
    });
  });
});
