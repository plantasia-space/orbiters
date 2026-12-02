// @vitest-environment node
/**
 * A dimension's chain handed again with the same instrument slot keeps its running unit, and the
 * slot's stored values and power still reach it (an undo, a document swap, a remote edit).
 */
import { describe, it, expect, vi } from 'vitest';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// A stand-in reaching into the adapter's own fields.
type Adapter = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** An adapter with only the grain seams a constructor would set up. */
function grainAdapter(): Adapter {
  const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
  adapter._grainRelay = { listeners: new Set(), playback: null, off: null };
  adapter._grainVisual = null;
  adapter._grainVisualObservers = new Set();
  return adapter;
}

function adapterWithKeptUnit(values: Record<string, unknown>) {
  const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
  const unit = { restore: vi.fn(), setBypass: vi.fn(), dispose: vi.fn() };
  const instrument = {
    dimensionId: 'EW::I', slotId: 'player', moduleId: 'ps.trackPlayer', values,
    host: { requirement: () => 'none' }, unit,
  };
  adapter._dimensionOrder = ['EW::I'];
  adapter._instruments = new Map([['EW::I', instrument]]);
  adapter._instrumentRequirement = 'none';
  return { adapter, unit, instrument };
}

describe('a kept instrument unit', () => {
  it('gets the slot values as a restore, and its power', () => {
    const { adapter, unit, instrument } = adapterWithKeptUnit({ speed: 150 });
    adapter._syncInstrument('EW::I', { slotId: 'player', moduleId: 'ps.trackPlayer', params: { speed: 100 }, bypass: 1 });
    expect(unit.restore).toHaveBeenCalledWith({ speed: 100 });
    expect(instrument.values).toEqual({ speed: 100 });
    expect(unit.setBypass).toHaveBeenLastCalledWith(1);
    expect(unit.dispose).not.toHaveBeenCalled();
  });

  it('restores nothing when the values are the ones it runs', () => {
    const { adapter, unit } = adapterWithKeptUnit({ speed: 150 });
    adapter._syncInstrument('EW::I', { slotId: 'player', moduleId: 'ps.trackPlayer', params: { speed: 150 } });
    expect(unit.restore).not.toHaveBeenCalled();
    expect(unit.setBypass).toHaveBeenLastCalledWith(0);
  });
});

describe('a value written to a running instrument', () => {
  it('looks at the playback policy again only when what the instrument needs flips', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    const unit = { setParam: vi.fn() };
    const instrument = {
      slotId: 'player', values: { speed: 100 }, requirement: 'none',
      host: { requirement: (values: Record<string, unknown>) => ((values.speed as number) < 0 ? 'buffered' : 'none') }, unit,
    };
    adapter._instruments = new Map([['EW::I', instrument]]);
    adapter._channels = new Map();
    const update = vi.spyOn(adapter, '_updateInstrumentRequirement').mockImplementation(() => undefined);
    for (const speed of [110, 120, 130]) adapter.setModuleParam('EW::I', 'player', 'speed', speed);
    expect(update).not.toHaveBeenCalled();
    adapter.setModuleParam('EW::I', 'player', 'speed', -20);
    expect(update).toHaveBeenCalledTimes(1);
    expect(instrument.values).toEqual({ speed: -20 });
  });
});

describe('disposing the engine', () => {
  it('disposes its instruments first, while the graph is whole, and one that throws keeps none of the others', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    const order: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    adapter._instruments = new Map([
      ['EW::I', { unit: { dispose: () => { order.push('I'); throw new Error('half torn'); } } }],
      ['EW::II', { unit: { dispose: () => order.push('II') } }],
    ]);
    adapter.playback = { dispose: () => order.push('playback') };
    adapter.transport = {};
    adapter.deck = { setPositionSource: () => undefined };
    for (const key of ['_dimensionChains', '_moduleInserts', '_dimensionInserts']) adapter[key] = new Map();
    for (const key of ['_transportListeners', '_sourceListeners', '_playbackStateListeners']) adapter[key] = new Set();
    try { adapter.dispose(); } catch (_) { /* later teardown needs fields this stand-in lacks */ }
    expect(order.slice(0, 3)).toEqual(['I', 'II', 'playback']);
    expect(adapter._instruments.size).toBe(0);
    warn.mockRestore();
  });
});

describe('the transport as instruments hear it', () => {
  it('is one reading: the panel context and the on-grid check agree with it', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    adapter.deck = { following: true, followRatio: 1.25, tempo: 150 };
    adapter._driftTrim = 0.002;
    expect(adapter._transportSnapshot()).toEqual({ following: true, followRatio: 1.25, tempo: 150, driftTrim: 0.002 });
    // No sink yet: the track plays nothing late.
    expect(adapter.getInstrumentContext()).toEqual({ following: true, tempo: 150, trackLatencyMs: 0 });
    adapter.playback = { getPlaybackRate: () => 1.25 * 1.002, getLatencyMs: () => 60 };
    expect(adapter._instrumentOnGrid()).toBe(true);
    // The time stretch: a touch to speed or pitch is heard as late as it plays it.
    expect(adapter.getInstrumentContext().trackLatencyMs).toBe(60);
    adapter.deck = { following: true, followRatio: Number.NaN, tempo: -1 };
    expect(adapter._transportSnapshot()).toMatchObject({ followRatio: 1, tempo: null });
  });
});

describe('the source port', () => {
  it('hands a unit\'s grains to the playback, and no playback without grains minds', () => {
    const adapter = grainAdapter();
    adapter._transportListeners = new Set();
    adapter._sourceListeners = new Set();
    const setGrainParams = vi.fn();
    adapter.playback = { setGrainParams };
    const { source } = adapter._instrumentPorts({});
    source.setGrains({ mix: 0.5 });
    source.setGrains(null);
    expect(setGrainParams.mock.calls).toEqual([[{ mix: 0.5 }], [null]]);
    adapter.playback = {};
    expect(() => source.setGrains({ mix: 1 })).not.toThrow();
  });
});

describe('the track probe', () => {
  it('reports the track, and only the grains still sounding, while the slot runs an instrument', () => {
    const adapter = grainAdapter();
    let listener: ((event: Record<string, unknown>) => void) | null = null;
    adapter.playback = { addGrainListener: (l: typeof listener) => { listener = l; return () => { listener = null; }; } };
    adapter._instruments = new Map([['EW::I', { slotId: 'granular', unit: {} }]]);
    adapter.getDurationMs = () => 192000;
    adapter.getCurrentPositionMs = () => 87800;
    adapter._audioClockSec = () => 10;
    const tap = adapter.createModuleTrackTap('EW::I', 'granular');
    expect(tap.read()).toMatchObject({ durationSec: 192, playheadSec: 87.8, pointerSec: null, grains: [] });
    listener!({ time: 9, durationSec: 0.12, positionSec: 50, pan: 0, pitch: 1, reversed: false, pointerSec: 50 });
    listener!({ time: 9.95, durationSec: 0.12, positionSec: 96, pan: 0.4, pitch: 1, reversed: true, pointerSec: 96 });
    const reading = tap.read()!;
    expect(reading.grains).toEqual([{ positionSec: 96, durationSec: 0.12, pan: 0.4, pitch: 1, reversed: true, bornSec: 9.95 }]);
    expect(reading.pointerSec).toBe(96);
    expect(adapter.createModuleTrackTap('EW::I', 'other').read()).toBeNull();
    tap.dispose();
    expect(listener).toBeNull();
  });
});

describe('the grain probe', () => {
  it('hands each grain born since the last read once, with the audio clock, while the slot runs an instrument', () => {
    const adapter = grainAdapter();
    let listener: ((event: Record<string, unknown>) => void) | null = null;
    adapter.playback = { addGrainListener: (l: typeof listener) => { listener = l; return () => { listener = null; }; } };
    adapter._instruments = new Map([['EW::I', { slotId: 'granular', unit: {} }]]);
    adapter._audioClockSec = () => 10;
    const tap = adapter.createModuleGrainTap('EW::I', 'granular');
    expect(tap.read()).toEqual({ nowSec: 10, grains: [] });
    const born = { time: 10.02, durationSec: 0.12, positionNorm: 0.5, pan: 0.4, pitch: 1, reversed: false };
    listener!(born);
    expect(tap.read()!.grains).toEqual([born]);
    // Read once: the next frame starts empty.
    expect(tap.read()!.grains).toEqual([]);
    expect(adapter.createModuleGrainTap('EW::I', 'other').read()).toBeNull();
    tap.dispose();
    expect(listener).toBeNull();
  });
});

describe('the track probe on a playback still building its engine', () => {
  it('listens once the engine can take a listener', () => {
    const adapter = grainAdapter();
    let ready = false;
    const add = vi.fn(() => (ready ? () => undefined : null));
    adapter.playback = { addGrainListener: add };
    adapter._instruments = new Map([['EW::I', { slotId: 'granular', unit: {} }]]);
    adapter.getDurationMs = () => 1000;
    adapter.getCurrentPositionMs = () => 0;
    adapter._audioClockSec = () => 0;
    const tap = adapter.createModuleTrackTap('EW::I', 'granular');
    tap.read();
    ready = true;
    tap.read();
    tap.read();
    expect(add).toHaveBeenCalledTimes(2);
  });
});

describe('the grain visuals\' seam', () => {
  it('offers a running instrument\'s grains while it runs, and takes them back', () => {
    const adapter = grainAdapter();
    let relayed: ((event: Record<string, unknown>, now: number) => void) | null = null;
    adapter.playback = { setGrainParams: vi.fn(), addGrainListener: (l: typeof relayed) => { relayed = l; return () => { relayed = null; }; } };
    const seen: unknown[] = [];
    const unobserve = adapter.observeGrains((source: unknown) => seen.push(source));
    expect(seen).toEqual([null]);
    const { source } = adapter._instrumentPorts({});
    source.setGrains({ mix: 0.5, spraySec: 0.04 });
    source.setGrains({ mix: 0.7, spraySec: 0.1 });
    // One source for as long as grains run: a change of settings is no new source.
    expect(seen).toHaveLength(2);
    const visual = seen[1] as { peekParams(): unknown; addGrainListener(l: unknown): () => void };
    expect(visual.peekParams()).toEqual({ positionSpray: 0.1 });
    const heard = vi.fn();
    const off = visual.addGrainListener(heard);
    relayed!({ positionSec: 1 }, 2);
    expect(heard).toHaveBeenCalledWith({ positionSec: 1 }, 2);
    off();
    expect(relayed).toBeNull();
    source.setGrains(null);
    expect(seen.slice(-1)).toEqual([null]);
    unobserve();
  });
});

describe('a rack with no track instrument', () => {
  function studioVoice() {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    adapter._noTrack = null;
    adapter._trackWaitsForChain = true;
    adapter.playback = { isLoaded: false, isPlaying: () => false };
    adapter._loadHeldTrack = vi.fn(async () => {});
    return adapter;
  }

  it('is silent and never downloads the track', () => {
    const adapter = studioVoice();
    adapter._followTrack(true);
    expect(adapter._playsNoTrack()).toBe(true);
    expect(adapter._loadHeldTrack).not.toHaveBeenCalled();
  });

  it('loads the track once an audio player arrives', () => {
    const adapter = studioVoice();
    adapter._followTrack(true);
    adapter._followTrack(false);
    expect(adapter._playsNoTrack()).toBe(false);
    expect(adapter._loadHeldTrack).toHaveBeenCalledTimes(1);
  });
});

describe('a session with no track (an Orbiter opened on its own)', () => {
  function tracklessVoice() {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    adapter._trackless = true;
    adapter._noTrack = null;
    adapter._trackWaitsForChain = true;
    adapter.playback = { isLoaded: false, isPlaying: () => false, load: vi.fn(async () => {}) };
    adapter.transport = { isRunning: true, stop: vi.fn(async () => {}) };
    adapter._loadHeldTrack = vi.fn(async () => {});
    return adapter;
  }

  it('plays no track before any chain arrives', () => {
    expect(tracklessVoice()._playsNoTrack()).toBe(true);
  });

  it('loads nothing and keeps its transport when an audio player arrives', () => {
    const adapter = tracklessVoice();
    adapter._followTrack(false);
    expect(adapter._playsNoTrack()).toBe(true);
    expect(adapter._loadHeldTrack).not.toHaveBeenCalled();
    expect(adapter.transport.stop).not.toHaveBeenCalled();
  });

  it('preloads nothing', async () => {
    const adapter = tracklessVoice();
    await adapter.preload();
    expect(adapter.playback.load).not.toHaveBeenCalled();
  });
});

describe('a voice built on a rack that plays no track', () => {
  it('plays none from the start, before any chain is handed', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    adapter._trackless = false;
    // What the constructor sets from its track plan (`trackPlan`: playsNoTrack).
    adapter._noTrack = true;
    expect(adapter._playsNoTrack()).toBe(true);
  });
});

describe('a track held back until a chain plays it', () => {
  it('loads (with its saved loop) when the chain asks, though the boot did not', async () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    adapter._trackless = false;
    adapter._holdsTrack = true;
    adapter._trackLoad = null;
    adapter.playback = { isLoaded: false, load: vi.fn(async () => {}) };
    adapter.restoreSavedLoop = vi.fn();

    await adapter.preload();
    expect(adapter.playback.load).not.toHaveBeenCalled();

    await adapter._loadHeldTrack();
    expect(adapter.playback.load).toHaveBeenCalledTimes(1);
    expect(adapter.restoreSavedLoop).toHaveBeenCalledTimes(1);
  });
});
