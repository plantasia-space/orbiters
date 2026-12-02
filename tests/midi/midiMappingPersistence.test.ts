// @vitest-environment jsdom
/**
 * MidiMappingPersistence — the bridge between the ScopedMidiMap store and where mappings are kept.
 * Pins the scope grouping of `loadMany` (orbiter slices ride the single-orbiter hot path; collection
 * slices are scoped single fetches) and the EPOCH GUARD: an answer that raced a local learn is
 * discarded instead of clobbering the just-learned binding (the long-standing fetch-vs-learn
 * correctness gap this design closed).
 *
 * Reads now go through `midiSliceSource`, which answers in outcome terms rather than by throwing —
 * so "the server could not be reached" is a fact these can assert on, not an exception.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ScopedMidiMap } from '../../src/input/midi/ScopedMidiMap';
import { MidiMappingPersistence } from '../../src/input/midi/engine/slices';
import { readMidiMappings, saveMidiMapping, clearMidiMappingRemote } from '../../src/api/midiLearnService';
import { resetConfigurationMirror, READ_OUTCOME } from '../../src/config/configurationMirror';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

vi.mock('../../src/api/midiLearnService', () => ({
  readMidiMappings: vi.fn(),
  saveMidiMapping: vi.fn().mockResolvedValue({}),
  clearMidiMappingRemote: vi.fn().mockResolvedValue({}),
  MIDI_SCOPE_PREFERENCE_PARAM_ID: 'collection-midi-scope',
}));

/** What the service returns for a successful read. */
const answered = (midiLearn: Loose) => ({ outcome: READ_OUTCOME.NETWORK, value: { midiLearn }, message: null });
/** What it returns when there is no server to ask. */
const unreachable = () => ({ outcome: READ_OUTCOME.UNAVAILABLE, value: null, message: 'offline' });

beforeEach(() => {
  vi.clearAllMocks();
  // The pack remembers what this page resolved, and a page is one module graph — so without this
  // the second test in a file is answered from the first test's read.
  resetConfigurationMirror();
});

function makePersistence(store: Loose) {
  return new MidiMappingPersistence({
    scopedMidiMap: store,
    resolveScope: () => ({ scope: 'orbiter', entityId: 'orb-A' }),
    resolveParameterId: () => 'x.knob',
    resolveDeviceInfo: () => ({ deviceId: 'dev-1' }),
  });
}

describe('MidiMappingPersistence.loadMany — scope grouping', () => {
  it('one orbiter slice uses the scoped orbiter fetch (hot path)', async () => {
    vi.mocked(readMidiMappings).mockResolvedValue(answered({ orbiters: { 'orb-A': { 'x.knob': { cc: 21, channel: 1 } } } }));
    const store = new ScopedMidiMap();
    await makePersistence(store).loadMany(['orbiter:orb-A']);
    expect(readMidiMappings).toHaveBeenCalledWith('orb-A');
    expect(store.bindingsFor('orbiter:orb-A').get('x.knob')).toEqual({ channel: 0, cc: 21 });
  });

  it('several orbiter slices share ONE full-tree fetch; a collection slice fetches scoped', async () => {
    vi.mocked(readMidiMappings).mockImplementation(async (ref) => {
      if (ref && typeof ref === 'object') {
        return answered({ collections: { 'col-1': { 'drawer-toggle': { cc: 40, channel: 1 } } } });
      }
      return answered({
        orbiters: {
          'orb-A': { 'x.knob': { cc: 21, channel: 1 } },
          'orb-B': { 'x.knob': { cc: 30, channel: 1 } },
        },
      });
    });
    const store = new ScopedMidiMap();
    await makePersistence(store).loadMany(['orbiter:orb-A', 'orbiter:orb-B', 'collection:col-1']);

    // One undefined-arg (full tree) call for the two orbiters + one scoped collection call.
    expect(readMidiMappings).toHaveBeenCalledTimes(2);
    expect(readMidiMappings).toHaveBeenCalledWith(undefined);
    expect(readMidiMappings).toHaveBeenCalledWith({ scope: 'collection', entityId: 'col-1' });
    expect(store.bindingsFor('orbiter:orb-B').get('x.knob')!.cc).toBe(30);
    expect(store.bindingsFor('collection:col-1').get('drawer-toggle')!.cc).toBe(40);
  });

  it('asks once for a slice this page has already resolved', async () => {
    vi.mocked(readMidiMappings).mockResolvedValue(answered({ collections: { 'col-1': { 'stage-next': { cc: 41, channel: 1 } } } }));
    const store = new ScopedMidiMap();
    const persistence = makePersistence(store);
    await persistence.loadMany(['collection:col-1']);
    await persistence.loadMany(['collection:col-1']);
    expect(readMidiMappings).toHaveBeenCalledTimes(1);
  });
});

describe('MidiMappingPersistence.loadMany — partial failure isolation', () => {
  it('an unreachable collection-scope read never blocks orbiter hydration', async () => {
    vi.mocked(readMidiMappings).mockImplementation(async (ref) =>
      (ref && typeof ref === 'object'
        ? unreachable()
        : answered({ orbiters: { 'orb-A': { 'x.knob': { cc: 21, channel: 1 } } } })),
    );
    const store = new ScopedMidiMap();
    await makePersistence(store).loadMany(['orbiter:orb-A', 'collection:col-1']);

    // The orbiter slice hydrated; the collection slice stayed not-loaded for a later retry.
    expect(store.bindingsFor('orbiter:orb-A').get('x.knob')!.cc).toBe(21);
    expect(store.hasLoaded('orbiter:orb-A')).toBe(true);
    expect(store.hasLoaded('collection:col-1')).toBe(false);
  });

  it('a TOTAL failure with nothing stored still rethrows (preserves the caller auth/log handling)', async () => {
    vi.mocked(readMidiMappings).mockResolvedValue({
      outcome: READ_OUTCOME.UNAUTHORIZED,
      value: null,
      message: null,
    });
    const store = new ScopedMidiMap();
    await expect(makePersistence(store).loadMany(['orbiter:orb-A'])).rejects.toThrow(/Authentication required/);
  });
});

describe('MidiMappingPersistence.loadMany — whose mappings these are', () => {
  it('does not apply slices that were resolved for the person who has left', async () => {
    const store = new ScopedMidiMap();
    let resolveFetch: Loose;
    vi.mocked(readMidiMappings).mockReturnValue(new Promise((resolve) => { resolveFetch = resolve; }));

    const load = makePersistence(store).loadMany(['orbiter:orb-A']);
    // The host swaps accounts while the load is out. Applied, these are the previous account's
    // bindings going into the runtime the arriving one is looking at.
    resetConfigurationMirror();
    resolveFetch!(answered({ orbiters: { 'orb-A': { 'x.knob': { cc: 21, channel: 1 } } } }));
    await load;

    expect(store.bindingsFor('orbiter:orb-A').size).toBe(0);
    expect(store.hasLoaded('orbiter:orb-A')).toBe(false);
  });
});

describe('MidiMappingPersistence — a write that outlived the person who made it', () => {
  /** One learn gesture, with the bits the persistence bridge reads off it. */
  const learn = (persistence: Loose) => persistence.saveBinding({
    element: document.createElement('div'),
    identifier: 'w1',
    context: null,
    midiPayload: { event: {}, channel: 0, cc: 21 },
  });

  it('does not put a late save back into the arriving persons runtime', async () => {
    const store = new ScopedMidiMap();
    // The host swaps accounts while the PUT is out. Everywhere the save would be WRITTEN DOWN
    // refuses it — the mirror row, the page memo — and what was left standing was this
    // continuation, which put A's CC route straight back into the runtime the identity edge had
    // just cleared for B.
    vi.mocked(saveMidiMapping).mockImplementation(async () => {
      resetConfigurationMirror();
      return {};
    });

    await learn(makePersistence(store));

    expect(store.bindingsFor('orbiter:orb-A').size).toBe(0);
  });

  it('and a late unmap does not delete a binding the arriving person has just loaded', async () => {
    const store = new ScopedMidiMap();
    vi.mocked(clearMidiMappingRemote).mockImplementation(async () => {
      resetConfigurationMirror();
      // The arriving person's own slice, landing from the reload the identity edge starts.
      store.loadSlice('orbiter:orb-A', { 'x.knob': { cc: 77, channel: 1 } });
      return {};
    });

    await makePersistence(store).clearBinding({ identifier: 'w1', parameterKey: 'x.knob', element: null });

    expect(store.bindingsFor('orbiter:orb-A').get('x.knob')).toEqual({ channel: 0, cc: 77 });
  });
});

describe('MidiMappingPersistence.loadMany — epoch guard (fetch-vs-learn race)', () => {
  it('discards a response for a slice that was written locally while the fetch was in flight', async () => {
    const store = new ScopedMidiMap();
    let resolveFetch: Loose;
    vi.mocked(readMidiMappings).mockReturnValue(new Promise((resolve) => { resolveFetch = resolve; }));

    const load = makePersistence(store).loadMany(['collection:col-1']);
    // The learn lands mid-flight (gesture-time write advances the epoch)…
    store.setBinding('collection:col-1', 'stage-focus-1', { channel: 0, cc: 99 });
    // …then the (pre-learn) response arrives without that binding.
    resolveFetch!(answered({ collections: { 'col-1': {} } }));
    await load;

    expect(store.bindingsFor('collection:col-1').get('stage-focus-1')).toEqual({ channel: 0, cc: 99 });
    expect(store.hasLoaded('collection:col-1')).toBe(false); // stale response must not count as loaded
  });

  it('applies normally when nothing raced the fetch', async () => {
    const store = new ScopedMidiMap();
    vi.mocked(readMidiMappings).mockResolvedValue(answered({ collections: { 'col-1': { 'stage-next': { cc: 41, channel: 1 } } } }));
    await makePersistence(store).loadMany(['collection:col-1']);
    expect(store.bindingsFor('collection:col-1').get('stage-next')).toEqual({ channel: 0, cc: 41 });
    expect(store.hasLoaded('collection:col-1')).toBe(true);
  });
});
