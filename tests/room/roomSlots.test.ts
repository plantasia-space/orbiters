// @vitest-environment jsdom
/**
 * Module edits in a room, through the room client and each voice's real engine context: one peer's
 * edit goes out as one slot message, the relay hands it to the other, and the other's engine context
 * runs it fitted by the module's model. A tab has one room client, so the peers here take turns: a
 * client's frames are kept, it leaves, and the next peer hears them from the relay.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoomClient } from '../../src/room/roomClient';
import { RoomStore } from '../../src/room/roomStore';
import { roomLeases } from '../../src/room/roomLeases';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext, releaseEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { createPatternLauncher } from '../../src/audio/modules/midi-effects/stepSequencer/v1/patternLauncher';
import { STEP_SEQUENCER_ID, normalizeStepPatterns, patternKey, type StepPatterns } from '../../src/rack/stepPatterns';
import { DRUM_SEQUENCER_ID, normalizeDrumPattern } from '../../src/rack/drumPattern';
import { DEFAULT_PATTERN } from '../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { applyBeats, drumPatch, partsOf, wireSize } from '../../src/room/slotEdits';
import { EDITS_BUDGET } from '../../src/room/roomSlots';
import { playRegistry, runPlay } from '../../src/ui/react/engine/playCapabilities';
import { createClipLauncher, pickClip } from '../../src/audio/notes/clipLauncher';
import { madeLaunch, withClipAt, withoutPlace, type NoteClipSet } from '../../src/rack/clipSet';
import type { ClipNote, DrumHit, DrumPattern, NoteClip } from '../../src/rack/types';
import type { EngineModuleSlot } from '../../src/ui/react/engine/engineTypes';

type RoomClientOptions = ConstructorParameters<typeof RoomClient>[0];

type Frame = { type: string; address?: string; args?: unknown[]; intent?: string; state?: Record<string, unknown>; [key: string]: unknown };

const DIM = 'EW::I';
const SLOTS: EngineModuleSlot[] = [
  { slotId: 'seq', moduleId: STEP_SEQUENCER_ID, params: { length: 16 } },
  { slotId: 'drums', moduleId: DRUM_SEQUENCER_ID, params: {} },
];

const clients: RoomClient[] = [];
const contexts: ReturnType<typeof createEngineContext>[] = [];
afterEach(() => {
  clients.splice(0).forEach((c) => c.dispose());
  contexts.splice(0).forEach((c) => releaseEngineContext(c));
  roomLeases.reset();
});

/** A peer: its own runtime voice on deck 0, its engine context running the chain, its room client. */
async function peer(clientId: string, voiceId: string, { holders = [clientId] }: { holders?: string[] } = {}) {
  const pm = new ParameterManager();
  for (const axis of ['x', 'y', 'z']) pm.addMultidimensionalParameter(axis, [DIM], 0, -180, 180);
  const engine = {
    setModuleChain: vi.fn(async () => true),
    setModuleParam: vi.fn(() => true),
    setModulePattern: vi.fn(() => true),
    setModuleAsset: vi.fn(() => true),
    setModuleBypass: vi.fn(() => true),
    setDimensionClip: vi.fn(),
    swapDimensionClip: vi.fn((..._args: unknown[]) => true),
    cancelDimensionClipSwap: vi.fn(),
    launchModuleParams: vi.fn((..._args: unknown[]) => true),
    getMusicalTime: vi.fn((): { beats: number; beatsPerSec: number; running: boolean } | null => null),
  };
  const ctx = { id: voiceId, parameterManager: pm, deck: { setSyncEnabled: vi.fn() }, audioEngine: engine };
  const sent: Frame[] = [];
  let receive: (m: Frame) => void = () => {};
  const adapter = { connect: vi.fn(), sendRaw: (m: Frame) => sent.push(m), onRawMessage: (cb: typeof receive) => { receive = cb; return () => {}; } };
  const registry = { all: () => [ctx], get: (id: string) => (id === voiceId ? ctx : null), onVoicesChange: () => () => {}, onAudioEngineAssigned: () => () => {} };
  const client = new RoomClient({ adapter: adapter as unknown as RoomClientOptions['adapter'], registry: registry as unknown as RoomClientOptions['registry'], store: new RoomStore(), roomId: 'room', voiceOrder: [voiceId], clientId });
  clients.push(client);
  receive({ type: 'sync:registered' });
  receive({ type: 'room:joined', roomId: 'room', phase: 'gathering', role: 'player', grants: {}, peers: [] });
  receive({ type: 'room:started', grants: { 0: Object.fromEntries(holders.map((id) => [id, {}])) } });
  const context = createEngineContext({
    parameterManager: pm,
    voiceId,
    audioEngineProvider: () => engine,
    dimensionProvider: { getAvailableDimensions: () => [{ id: DIM, label: 'I' }], getActiveDimensionId: () => DIM, setActiveDimension: () => undefined },
  } as unknown as Parameters<typeof createEngineContext>[0]);
  contexts.push(context);
  await context.modules.setChain(DIM, SLOTS.map((slot) => ({ ...slot, params: { ...slot.params } })));
  context.modules.setClips(DIM, null);
  const modules = context.modules;
  const slot = (slotId: string) => modules.getChains()[DIM].find((s) => s.slotId === slotId)!;
  return { client, modules, engine, pm, sent, receive, slot, leave: () => client.dispose() };
}

let rt = 1000;
/** The relay: a peer's slot and clip frames, as another peer hears them. */
function relay(frames: Frame[], from: string, to: (m: Frame) => void) {
  frames.filter((m) => m.type === 'player:param').forEach((m) => to({ ...m, from: { clientId: from }, rt: (rt += 10) }));
}
const laneFrames = (frames: Frame[]) => frames.filter((m) => m.type === 'player:param' && String(m.address).includes('/automation/'));
const LANE = { keyframes: [{ t: 0, value: 0.2 }, { t: 2, value: 0.9, curve: 1 }], shape: 'line' as const, linked: true };
const slotFrames = (frames: Frame[]) => frames.filter((m) => m.type === 'player:param' && String(m.address).includes('/slot/'));

describe('module edits in a room', () => {
  it('a tap on one peer reaches the other', async () => {
    const a = await peer('a', 'va');
    expect(a.modules.editSlot(DIM, 'seq', { values: { [patternKey('on', 0)]: 1 } })).toBe(true);
    expect(slotFrames(a.sent)).toEqual([expect.objectContaining({
      address: `/voice/0/slot/${DIM}/seq`, args: [{ values: { on01: 1 } }], intent: 'commit',
    })]);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    relay(a.sent, 'a', b.receive);
    expect(b.slot('seq').params?.on01).toBe(1);
    expect(b.engine.setModuleParam).toHaveBeenCalledWith(DIM, 'seq', 'on01', 1);
  });

  it("a non-holder's write is refused and never sent", async () => {
    const b = await peer('b', 'vb', { holders: ['a'] });
    expect(b.modules.editSlot(DIM, 'seq', { values: { on01: 1 } })).toBe(false);
    expect(b.modules.editClip(DIM, { notes: [], loopStart: 0, loopLength: 8 })).toBe(false);
    expect(b.slot('seq').params?.on01).toBeUndefined();
    // Still the default clip: no notes, the default loop.
    expect(b.modules.getClip(DIM)?.loopLength).toBe(16);
    expect(b.sent.filter((m) => m.type === 'player:param')).toEqual([]);
  });

  it('a value out of range from the wire is fitted by the module; an unknown one is dropped', async () => {
    const b = await peer('b', 'vb', { holders: ['a'] });
    b.receive({ type: 'player:param', address: `/voice/0/slot/${DIM}/seq`, args: [{ values: { length: 0, on01: 7, vel01: 63.6, bogus: 5 } }], from: { clientId: 'a' }, rt: (rt += 10) });
    const params = b.slot('seq').params!;
    // A length of 0 would trap the audio program: it lands at the manifest's least.
    expect(params.length).toBe(1);
    expect(params.on01).toBe(1);
    expect(params.vel01).toBe(64);
    expect(params).not.toHaveProperty('bogus');
  });

  it('a burst of 198 values is one message', async () => {
    const a = await peer('a', 'va');
    // A whole pattern as Store or a paste writes it: every step's six fields and the lanes' shape.
    const burst = {
      ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['on', 'note', 'oct', 'len', 'vel', 'chance']
        .map((field) => [patternKey(field as 'on', i), field === 'on' ? 1 : field === 'oct' ? 4 : 50])).flat()),
      start: 1, length: 16, rate: 3, gate: 50, swing: 50, direction: 'forward',
    };
    expect(Object.keys(burst)).toHaveLength(198);
    a.modules.editSlot(DIM, 'seq', { values: burst });
    expect(slotFrames(a.sent)).toHaveLength(1);
    expect(wireSize(slotFrames(a.sent)[0].args)).toBeLessThan(4096);
  });

  it('a pattern switch tapped on one peer waits for the same beat on both', async () => {
    const set: StepPatterns = { v: 1, patterns: [{ values: { on01: 1 } }, { values: { on02: 1 } }, { values: { on03: 1 } }] };
    const launchOn = (p: Awaited<ReturnType<typeof peer>>) => {
      const launcher = createPatternLauncher({
        chains: () => p.modules.getChains(),
        launch: (d, s, values, atBeat, done) => p.modules.launchParams(d, s, values, atBeat, done),
        write: (d, s, patterns, params) => { p.modules.setPattern(d, s, patterns); p.modules.setParams(d, s, params as Record<string, number>); },
      });
      p.modules.subscribe(() => launcher.sync());
      return launcher;
    };
    const a = await peer('a', 'va');
    launchOn(a);
    a.modules.editSlot(DIM, 'seq', { pattern: set });
    a.modules.editSlot(DIM, 'seq', { values: { patternNext: 3, patternAt: 32 } });
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    launchOn(b);
    relay(a.sent, 'a', b.receive);
    const launched = (p: typeof a) => p.engine.launchModuleParams.mock.calls.filter((call) => call[2]);
    expect(launched(a)).toHaveLength(1);
    expect(launched(b)).toHaveLength(1);
    // The same values, on the same beat: each peer's own launcher makes the switch.
    expect(launched(b)[0].slice(0, 4)).toEqual(launched(a)[0].slice(0, 4));
    expect(launched(b)[0][3]).toBe(32);
    // The set itself travelled whole.
    expect(b.slot('seq').pattern).toEqual(normalizeStepPatterns(a.slot('seq').pattern));
  });

  it('a drum edit travels as the hits that changed, and a mute with its anchor', async () => {
    const a = await peer('a', 'va');
    const hit: DrumHit = [2, 3, 90, 100, 1, 0];
    const next: DrumPattern = { v: 1, beats: [{ ...DEFAULT_PATTERN.beats[0], hits: [...DEFAULT_PATTERN.beats[0].hits, hit] }] };
    a.modules.editSlot(DIM, 'drums', { pattern: next });
    a.modules.editSlot(DIM, 'drums', { values: { muteAt: 48, mute03: 'on' } });
    const [beats, mute] = slotFrames(a.sent).map((m) => m.args![0] as Record<string, unknown>);
    expect(beats).toEqual({ beats: [{ beat: 0, set: [hit] }] });
    expect(Object.keys(mute.values as object)).toEqual(['muteAt', 'mute03']);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    relay(a.sent, 'a', b.receive);
    expect(b.slot('drums').pattern).toEqual(normalizeDrumPattern(a.slot('drums').pattern));
    expect(b.slot('drums').params).toMatchObject({ muteAt: 48, mute03: 'on' });
  });

  it("a knob held takes a lease: another hand's write to it is refused", async () => {
    vi.useFakeTimers();
    try {
      const b = await peer('b', 'vb', { holders: ['a', 'b'] });
      b.receive({ type: 'player:param', address: `/voice/0/slot/${DIM}/seq`, args: [{ values: { length: 8 } }], intent: 'live', from: { clientId: 'a' }, rt: (rt += 10) });
      vi.advanceTimersByTime(60);
      expect(b.slot('seq').params?.length).toBe(8);
      expect(b.modules.editSlot(DIM, 'seq', { values: { length: 12 } }, { held: true })).toBe(false);
      // A tap on another value of the same slot is free: the last one wins.
      expect(b.modules.editSlot(DIM, 'seq', { values: { on05: 1 } })).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('a knob held is thinned to 30 a second, and its last value always lands', async () => {
    vi.useFakeTimers();
    try {
      const a = await peer('a', 'va');
      for (let v = 1; v <= 10; v += 1) a.modules.editSlot(DIM, 'seq', { values: { length: v } }, { held: true });
      expect(slotFrames(a.sent)).toHaveLength(1);
      vi.advanceTimersByTime(40);
      const frames = slotFrames(a.sent);
      expect(frames).toHaveLength(2);
      expect(frames[1].args).toEqual([{ values: { length: 10 } }]);
      expect(frames.every((m) => m.intent === 'live')).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('a late joiner gets the patterns, beats, values and clip changed in the room', async () => {
    const a = await peer('a', 'va');
    const set: StepPatterns = { v: 1, patterns: [{ values: { on01: 1 } }, { name: 'Two', values: { on09: 1 } }] };
    const drums: DrumPattern = { v: 1, beats: [DEFAULT_PATTERN.beats[0], { bars: 2, hits: [[5, 20, 100, 100, 1, 0]] }] };
    const clip = { notes: [{ id: 'n0', pitch: 60, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 };
    a.modules.editSlot(DIM, 'seq', { pattern: set, values: { on01: 1, rate: 3 } });
    a.modules.editSlot(DIM, 'drums', { pattern: drums, values: { swing: 60 } });
    a.modules.editClip(DIM, clip);
    a.client.publishOwnStates();
    const state = a.sent.findLast((m) => m.type === 'player:state')!.state!;
    // Only what changed: the step sequencer's length was the Orbiter's.
    expect((state.edits as Record<string, { slots: Record<string, { values?: object }> }>)[DIM].slots.seq.values).toEqual({ on01: 1, rate: 3 });
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: state } });
    expect(b.slot('seq').pattern).toEqual(normalizeStepPatterns(a.slot('seq').pattern));
    expect(b.slot('seq').params).toMatchObject({ on01: 1, rate: 3, length: 16 });
    expect(b.slot('drums').pattern).toEqual(normalizeDrumPattern(a.slot('drums').pattern));
    expect(b.slot('drums').params?.swing).toBe(60);
    expect(b.modules.getClip(DIM)).toEqual(a.modules.getClip(DIM));
  });

  it("a repair snapshot takes back a peer's value the room no longer has", async () => {
    const b = await peer('b', 'vb', { holders: ['a'] });
    b.receive({ type: 'player:param', address: `/voice/0/slot/${DIM}/seq`, args: [{ values: { rate: 5 } }], from: { clientId: 'a' }, rt: (rt += 10) });
    expect(b.slot('seq').params?.rate).toBe(5);
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: { parameters: { activeDimensionId: DIM, dims: {} }, edits: { [DIM]: { slots: {} } } } } });
    expect(b.slot('seq').params?.rate).not.toBe(5);
  });
});

describe('automation lanes in a room', () => {
  it('a lane drawn on one peer reaches the other whole, its drag thinned and its release always sent', async () => {
    const a = await peer('a', 'va');
    expect(a.modules.setAutomationLane(DIM, 'axis:x', LANE, { held: true })).toBe(true);
    // A second step of the same drag, inside 1/30 s: it waits for the release.
    expect(a.modules.setAutomationLane(DIM, 'axis:x', { ...LANE, keyframes: [{ t: 0, value: 0.3 }] }, { held: true })).toBe(true);
    expect(a.modules.setAutomationLane(DIM, 'axis:x', LANE)).toBe(true);
    expect(laneFrames(a.sent).map((m) => [m.address, m.intent])).toEqual([
      [`/voice/0/automation/${DIM}/axis:x`, 'live'],
      [`/voice/0/automation/${DIM}/axis:x`, 'commit'],
    ]);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    relay(a.sent, 'a', b.receive);
    expect(b.modules.getAutomation(DIM)['axis:x']).toEqual(LANE);
  });

  it("a non-holder can neither draw a lane nor turn REC on", async () => {
    const b = await peer('b', 'vb', { holders: ['a'] });
    expect(b.modules.setAutomationLane(DIM, 'axis:x', LANE)).toBe(false);
    b.modules.armRec({ kind: 'envelopes', dimensionId: DIM }, true);
    expect(b.modules.setRec(true)).toBe(false);
    expect(b.modules.getAutomation(DIM)).toEqual({});
    expect(b.modules.rec().on).toBe(false);
    expect(laneFrames(b.sent)).toEqual([]);
  });

  it('a lane from the wire is fitted; an address no lane drives is dropped; null clears', async () => {
    const b = await peer('b', 'vb', { holders: ['a'] });
    const send = (address: string, lane: unknown) => b.receive({ type: 'player:param', address: `/voice/0/automation/${DIM}/${address}`, args: [lane], from: { clientId: 'a' }, rt: (rt += 10) });
    send('axis:z', { keyframes: [{ t: 1, value: 4, curve: 9 }, { t: -1, value: 0.5 }, { t: 'x', value: 0 }], shape: 'wobble', lengthBeats: 1e9 });
    send('param:gain', LANE);
    expect(b.modules.getAutomation(DIM)).toEqual({ 'axis:z': { keyframes: [{ t: 1, value: 1, curve: 2 }], shape: 'line', linked: true, lengthBeats: 1024 } });
    send('axis:z', null);
    expect(b.modules.getAutomation(DIM)).toEqual({});
  });

  it('a recorded take of two axes goes out once, a lane each, when REC goes off', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    try {
      const a = await peer('a', 'va');
      let beats = 0;
      a.engine.getMusicalTime.mockImplementation(() => ({ beats, beatsPerSec: 2, running: true }));
      a.modules.armRec({ kind: 'envelopes', dimensionId: DIM }, true);
      expect(a.modules.setRec(true)).toBe(true);
      for (let i = 0; i < 8; i += 1) {
        a.pm.setDimensionValue('x', DIM, -180 + i * 40, 'test', 100);
        a.pm.setDimensionValue('y', DIM, 180 - i * 30, 'test', 100);
        vi.advanceTimersToNextFrame();
        beats += 0.25;
      }
      expect(a.modules.getAutomation(DIM)['axis:x']?.keyframes.length).toBeGreaterThan(1);
      // Nothing of the take travelled while it ran.
      expect(laneFrames(a.sent)).toEqual([]);
      a.modules.setRec(false);
      const frames = laneFrames(a.sent);
      expect(frames.map((m) => m.address).sort()).toEqual([`/voice/0/automation/${DIM}/axis:x`, `/voice/0/automation/${DIM}/axis:y`]);
      expect(frames.find((m) => String(m.address).endsWith('axis:y'))).toEqual(expect.objectContaining({ intent: 'commit', args: [a.modules.getAutomation(DIM)['axis:y']] }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('lanes past what a snapshot carries are left out of it, marked, and sent as lane messages to a joiner who asks', async () => {
    const a = await peer('a', 'va');
    const full = (phase: number) => ({ keyframes: Array.from({ length: 2048 }, (_, i) => ({ t: i / 32, value: Math.round(((Math.sin(i / 7 + phase) + 1) / 2) * 10000) / 10000 })), shape: 'line' as const, linked: true });
    a.modules.setAutomationLane(DIM, 'axis:x', full(0));
    a.modules.setAutomationLane(DIM, 'axis:y', full(1));
    a.client.publishOwnStates();
    const state = a.sent.findLast((m) => m.type === 'player:state')!.state!;
    const edits = state.edits as Record<string, { automation?: Record<string, unknown>; automationPartial?: true }>;
    expect(wireSize(edits)).toBeLessThanOrEqual(EDITS_BUDGET);
    expect(edits[DIM].automationPartial).toBe(true);
    const sentBefore = laneFrames(a.sent).length;
    a.receive({ type: 'player:state-request', roomId: 'room', clientId: 'a' });
    const parts = laneFrames(a.sent).slice(sentBefore);
    expect(parts.map((m) => String(m.address).split('/').pop()).sort()).toEqual(['axis:x', 'axis:y']);
    parts.forEach((m) => expect(wireSize(m.args)).toBeLessThanOrEqual(EDITS_BUDGET));
  });

  it('a late joiner gets the lanes, and a repair snapshot takes back a lane the room no longer has', async () => {
    const a = await peer('a', 'va');
    a.modules.setAutomationLane(DIM, 'toggle:0:y', { keyframes: [{ t: 0, value: 1 }], shape: 'step', linked: false, lengthBeats: 4 });
    a.client.publishOwnStates();
    const state = a.sent.findLast((m) => m.type === 'player:state')!.state!;
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    b.receive({ type: 'player:param', address: `/voice/0/automation/${DIM}/axis:x`, args: [LANE], from: { clientId: 'a' }, rt: (rt += 10) });
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: state } });
    expect(b.modules.getAutomation(DIM)).toEqual(a.modules.getAutomation(DIM));
  });
});

describe('a Drum Sequencer at its largest', () => {
  it('goes in parts that each fit a message and make the same beats', () => {
    const full: DrumPattern = {
      v: 1,
      beats: Array.from({ length: 4 }, () => ({
        bars: 8 as const,
        hits: Array.from({ length: 4096 }, (_, i): DrumHit => [Math.floor(i / 128), i % 128, 100, 100, 1, 0]),
      })),
    };
    const patch = drumPatch(DEFAULT_PATTERN, full);
    expect(wireSize(patch)).toBeGreaterThan(128 * 1024);
    const parts = partsOf(patch, EDITS_BUDGET);
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((part) => expect(wireSize({ beats: part })).toBeLessThanOrEqual(EDITS_BUDGET + 256));
    const rebuilt = parts.reduce((pattern, part) => applyBeats(pattern, part), DEFAULT_PATTERN);
    expect(rebuilt).toEqual(applyBeats(DEFAULT_PATTERN, patch));
  });
});

describe('undo in a room', () => {
  const undo = (voice: string) => runPlay('history.undo', { voice });
  const redo = (voice: string) => runPlay('history.redo', { voice });

  it('takes a recorded take back as one step, and the lanes it puts back travel', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    try {
      const a = await peer('a', 'va');
      let beats = 0;
      a.engine.getMusicalTime.mockImplementation(() => ({ beats, beatsPerSec: 2, running: true }));
      a.modules.armRec({ kind: 'envelopes', dimensionId: DIM }, true);
      a.modules.setRec(true);
      for (let i = 0; i < 8; i += 1) {
        a.pm.setDimensionValue('x', DIM, -180 + i * 40, 'test', 100);
        a.pm.setDimensionValue('y', DIM, 180 - i * 30, 'test', 100);
        vi.advanceTimersToNextFrame();
        beats += 0.25;
      }
      a.modules.setRec(false);
      const take = a.modules.getAutomation(DIM);
      expect(Object.keys(take).sort()).toEqual(['axis:x', 'axis:y']);
      a.sent.length = 0;

      expect(undo('va')).toBe(true);
      expect(a.modules.getAutomation(DIM)).toEqual({});
      expect(laneFrames(a.sent).map((m) => [String(m.address).split('/').pop(), m.args])).toEqual(expect.arrayContaining([['axis:x', [null]], ['axis:y', [null]]]));
      expect(runPlay('history.state', { voice: 'va' })).toEqual({ canUndo: false, canRedo: true });

      expect(redo('va')).toBe(true);
      expect(a.modules.getAutomation(DIM)).toEqual(take);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an undo refused in a room changes nothing: the player no longer holds the Orbiter', async () => {
    const a = await peer('a', 'va');
    a.modules.setAutomationLane(DIM, 'axis:x', LANE);
    a.modules.setAutomationLane(DIM, 'axis:x', null);
    a.receive({ type: 'room:handover', grants: { 0: { b: {} } } });
    a.sent.length = 0;

    let refusal: unknown;
    try {
      playRegistry().invokeSync('history.undo', { voice: 'va' }, { source: 'orchidea', mode: 'commit' });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as { reason?: string }).reason).toBe('notAllowed');
    expect(undo('va')).toBeUndefined();
    expect(a.modules.getAutomation(DIM)).toEqual({});
    expect(laneFrames(a.sent)).toEqual([]);
    expect(runPlay('history.state', { voice: 'va' })).toEqual({ canUndo: true, canRedo: false });
  });

  it("never takes back another player's edit", async () => {
    const a = await peer('a', 'va', { holders: ['a', 'b'] });
    a.modules.setAutomationLane(DIM, 'axis:x', LANE);
    // Another player's lane arrives meanwhile.
    a.receive({ type: 'player:param', address: `/voice/0/automation/${DIM}/axis:y`, args: [LANE], from: { clientId: 'b' }, rt: (rt += 10) });
    expect(undo('va')).toBe(true);
    expect(a.modules.getAutomation(DIM)).toEqual({ 'axis:y': LANE });
  });

  it("drops a step whose lane another player changed since, and takes back the one before it", async () => {
    const a = await peer('a', 'va', { holders: ['a', 'b'] });
    const OTHER = { ...LANE, keyframes: [{ t: 1, value: 0.5 }] };
    a.modules.setAutomationLane(DIM, 'axis:y', LANE);
    a.modules.setAutomationLane(DIM, 'axis:x', LANE);
    a.receive({ type: 'player:param', address: `/voice/0/automation/${DIM}/axis:x`, args: [OTHER], from: { clientId: 'b' }, rt: (rt += 10) });
    expect(undo('va')).toBe(false);
    expect(a.modules.getAutomation(DIM)['axis:x']).toEqual(OTHER);
    expect(undo('va')).toBe(true);
    expect(a.modules.getAutomation(DIM)).toEqual({ 'axis:x': OTHER });
  });
});

describe('clips in a room', () => {
  type Peer = Awaited<ReturnType<typeof peer>>;
  const note = (i: number, pitch = 60): ClipNote => ({ id: `n${i}`, pitch, start: i / 4, length: 0.25, velocity: 100 });
  const clipOf = (count: number, name?: string): NoteClip => ({ notes: Array.from({ length: count }, (_, i) => note(i, 36 + (i % 60))), loopStart: 0, loopLength: Math.max(4, Math.ceil(count / 16) * 4), ...(name ? { name } : {}) });
  const clipFrames = (frames: Frame[]) => frames.filter((m) => m.type === 'player:param' && String(m.address).includes('/clip/'));
  const CLOCK = { running: true, beats: 29, bar: { n: 4, d: 1 }, launchGridBars: 1 };
  /** The launcher every voice runs (as `ClipLaunches` does), the swaps it asks for kept with their `done`. */
  function launcherOn(p: Peer) {
    const swaps: { clip: unknown; at: number; done: (inForce?: boolean, fromBeat?: number) => void }[] = [];
    p.engine.swapDimensionClip.mockImplementation((...args: unknown[]) => {
      swaps.push({ clip: args[1], at: args[2] as number, done: args[3] as () => void });
      return true;
    });
    const launcher = createClipLauncher<NoteClip>({
      sets: () => ({ [DIM]: p.modules.getClips(DIM) }),
      player: { swap: (d, clip, at, done) => p.modules.launchClip(d, clip, at, done), cancel: (d) => p.modules.cancelClipLaunch(d) },
      write: (d, set) => p.modules.commitClips(d, set),
    });
    launcher.sync();
    p.modules.subscribe(() => launcher.sync());
    return swaps;
  }
  /** Peer a holding two clips (place 2 named), the first playing. */
  async function holder() {
    const a = await peer('a', 'va');
    let set: NoteClipSet = a.modules.getClips(DIM);
    set = withClipAt(set, 0, clipOf(4));
    set = withClipAt(set, 2, clipOf(8, 'Verse'));
    expect(a.modules.editClips(DIM, set)).toBe(true);
    return a;
  }
  const snapshotOf = (a: Peer) => {
    a.client.publishOwnStates();
    return a.sent.findLast((m) => m.type === 'player:state')!.state!;
  };

  it('a clip travels by place: a peer gets the place, its name and its notes', async () => {
    const a = await holder();
    // The place playing goes last (after any launch): a peer's playing clip never empties on the way.
    expect(clipFrames(a.sent).map((m) => m.address)).toEqual([`/voice/0/clip/${DIM}/2`, `/voice/0/clip/${DIM}/0`]);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    relay(a.sent, 'a', b.receive);
    expect(b.modules.getClips(DIM).clips).toEqual(a.modules.getClips(DIM).clips);
    expect(b.modules.getClips(DIM).clips[2]?.name).toBe('Verse');
  });

  it("a non-holder's launch is refused and never sent", async () => {
    const b = await peer('b', 'vb', { holders: ['a'] });
    const set = b.modules.getClips(DIM);
    expect(b.modules.editClips(DIM, pickClip(set, null, CLOCK))).toBe(false);
    expect(b.modules.editClips(DIM, withClipAt(set, 3, clipOf(2)))).toBe(false);
    expect(clipFrames(b.sent)).toEqual([]);
    expect(b.modules.getClips(DIM)).toBe(set);
  });

  it('a launch tapped on one peer is made on the same beat by every peer; the switch itself never travels', async () => {
    const a = await holder();
    const swapsA = launcherOn(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 2, CLOCK));
    expect(swapsA.map((s) => s.at)).toEqual([32]);
    const launches = clipFrames(a.sent).filter((m) => String(m.address).endsWith('/launch'));
    expect(launches).toEqual([expect.objectContaining({ address: `/voice/0/clip/${DIM}/launch`, args: [{ playing: 0, next: 2, at: 32 }] })]);
    // In force on a: written there, sent nowhere.
    const before = a.sent.length;
    swapsA[0].done();
    expect(a.modules.getClips(DIM)).toMatchObject({ playing: 2, launched: { at: 32, start: 0 } });
    expect(clipFrames(a.sent.slice(before))).toEqual([]);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    const swapsB = launcherOn(b);
    relay(a.sent, 'a', b.receive);
    expect(swapsB.map((s) => [s.clip, s.at])).toEqual([[a.modules.getClips(DIM).clips[2], 32]]);
    swapsB[0].done();
    expect(b.modules.getClips(DIM)).toMatchObject({ playing: 2, launched: { at: 32, start: 0 } });
  });

  it('joining before a launch: the clips and the playing one', async () => {
    const a = await holder();
    const state = snapshotOf(a);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: state } });
    expect(b.modules.getClips(DIM).clips).toEqual(a.modules.getClips(DIM).clips);
    expect(b.modules.getClips(DIM).playing).toBe(0);
  });

  it('joining during a launch: the joiner waits for the same beat', async () => {
    const a = await holder();
    launcherOn(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 2, CLOCK));
    const state = snapshotOf(a);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    const swapsB = launcherOn(b);
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: state } });
    expect(b.modules.getClips(DIM)).toMatchObject({ playing: 0, next: 2, at: 32 });
    expect(swapsB.map((s) => s.at)).toEqual([32]);
  });

  it('joining after a launch: the joiner plays the launched clip on the same phase', async () => {
    const a = await holder();
    const swapsA = launcherOn(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 2, CLOCK));
    swapsA[0].done();
    const state = snapshotOf(a);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    const swapsB = launcherOn(b);
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: state } });
    expect(b.modules.getClips(DIM)).toEqual(a.modules.getClips(DIM));
    expect(swapsB).toEqual([]);
    expect(b.engine.setDimensionClip).toHaveBeenLastCalledWith(DIM, a.modules.getClips(DIM).clips[2], { at: 32, start: 0 });
  });

  it('a snapshot older than a launch a peer made already does not make it again', async () => {
    const a = await holder();
    launcherOn(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 2, CLOCK));
    const waitingState = snapshotOf(a);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    const swapsB = launcherOn(b);
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: waitingState } });
    swapsB[0].done();
    const made = b.modules.getClips(DIM);
    expect(made).toMatchObject({ playing: 2, launched: { at: 32 } });
    // The holder's refresh, taken while the launch waited, comes in late.
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: waitingState } });
    expect(swapsB).toHaveLength(1);
    expect(b.modules.getClips(DIM)).toEqual(made);
  });

  it('a clip past one message goes in parts and is made whole on the other peer', async () => {
    const a = await peer('a', 'va');
    const big = clipOf(4096, 'Long');
    a.modules.editClips(DIM, withClipAt(a.modules.getClips(DIM), 3, big));
    const frames = clipFrames(a.sent);
    expect(frames.length).toBeGreaterThan(1);
    frames.forEach((m) => expect(wireSize(m.args)).toBeLessThanOrEqual(EDITS_BUDGET));
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    // Every part but the last: nothing yet.
    relay(frames.slice(0, -1), 'a', b.receive);
    expect(b.modules.getClips(DIM).clips[3]).toBeUndefined();
    relay(frames.slice(-1), 'a', b.receive);
    expect(b.modules.getClips(DIM).clips[3]).toEqual(a.modules.getClips(DIM).clips[3]);
    expect(b.modules.getClips(DIM).clips[3]?.notes).toHaveLength(4096);
  });

  it('past the budget a snapshot keeps the playing and waiting clips; the rest come as clip messages to a joiner who asks', async () => {
    const a = await peer('a', 'va');
    launcherOn(a);
    let set = a.modules.getClips(DIM);
    set = withClipAt(set, 0, clipOf(16, 'Plays'));
    set = withClipAt(set, 1, clipOf(2000));
    set = withClipAt(set, 2, clipOf(2000));
    set = withClipAt(set, 5, clipOf(8, 'Waits'));
    a.modules.editClips(DIM, set);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 5, CLOCK));
    const state = snapshotOf(a);
    const edits = state.edits as Record<string, { clips?: Record<string, unknown>; clipsPartial?: true }>;
    expect(wireSize(edits)).toBeLessThanOrEqual(EDITS_BUDGET);
    expect(edits[DIM].clipsPartial).toBe(true);
    expect(Object.keys(edits[DIM].clips ?? {}).sort()).toEqual(['0', '5']);
    const sentBefore = a.sent.length;
    a.receive({ type: 'player:state-request', roomId: 'room', clientId: 'a' });
    const parts = clipFrames(a.sent.slice(sentBefore));
    parts.forEach((m) => expect(wireSize(m.args)).toBeLessThanOrEqual(EDITS_BUDGET));
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: state } });
    // It asked the holder for the rest.
    expect(b.sent.some((m) => m.type === 'player:state-request' && m.clientId === 'a')).toBe(true);
    expect(b.modules.getClips(DIM).clips[0]?.name).toBe('Plays');
    expect(b.modules.getClips(DIM)).toMatchObject({ next: 5, at: 32 });
    relay(parts, 'a', b.receive);
    expect(b.modules.getClips(DIM).clips).toEqual(a.modules.getClips(DIM).clips);
  });

  it('a launch in force is not handed to the engine again when the launcher writes it', async () => {
    const a = await holder();
    const swaps = launcherOn(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 2, CLOCK));
    const handed = a.engine.setDimensionClip.mock.calls.length;
    swaps[0].done(true, 32);
    expect(a.modules.getClips(DIM)).toMatchObject({ playing: 2, launched: { at: 32 } });
    expect(a.engine.setDimensionClip.mock.calls.length).toBe(handed);
  });

  it('a stale snapshot neither waits again for a stop made, nor takes back a later launch', async () => {
    const a = await holder();
    launcherOn(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), null, CLOCK));
    const stopWaiting = snapshotOf(a);
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), null, CLOCK));
    a.modules.editClips(DIM, pickClip(a.modules.getClips(DIM), 2, CLOCK));
    const twoWaiting = snapshotOf(a);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    const swaps = launcherOn(b);
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: stopWaiting } });
    swaps[0].done();
    expect(b.modules.getClips(DIM).playing).toBeNull();
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: stopWaiting } });
    expect(swaps).toHaveLength(1);
    // Then a launch heard live and made, and the older snapshot after it.
    b.receive({ type: 'player:param', address: `/voice/0/clip/${DIM}/launch`, args: [{ playing: null, next: 2, at: 64 }], from: { clientId: 'a' }, rt: (rt += 10) });
    swaps[1].done();
    const made = b.modules.getClips(DIM);
    expect(made).toMatchObject({ playing: 2, launched: { at: 64 } });
    b.receive({ type: 'player:states', roomId: 'room', playerStates: { 0: twoWaiting } });
    expect(swaps).toHaveLength(2);
    expect(b.modules.getClips(DIM)).toEqual(made);
  });

  it('a scene row removed takes its place out of each lane, the rest moving up, and travels by place', async () => {
    const a = await peer('a', 'va');
    let set = a.modules.getClips(DIM);
    set = withClipAt(set, 0, clipOf(4, 'A'));
    set = withClipAt(set, 1, clipOf(4, 'B'));
    set = withClipAt(set, 2, clipOf(4, 'C'));
    a.modules.editClips(DIM, { ...set, playing: 2 });
    // The row that plays stays.
    expect(withoutPlace(a.modules.getClips(DIM), 2)).toBe(a.modules.getClips(DIM));
    const before = a.sent.length;
    a.modules.editClips(DIM, withoutPlace(a.modules.getClips(DIM), 1));
    expect(a.modules.getClips(DIM).clips.map((clip) => clip?.name)).toEqual(['A', 'C']);
    expect(a.modules.getClips(DIM).playing).toBe(1);
    a.leave();
    const b = await peer('b', 'vb', { holders: ['a'] });
    relay(a.sent, 'a', b.receive);
    expect(b.modules.getClips(DIM).clips.map((clip) => clip?.name)).toEqual(['A', 'C']);
    expect(clipFrames(a.sent.slice(before)).length).toBeGreaterThan(0);
  });

  it('the clip picked to edit is the one the roll edits, never launched, never sent as a launch', async () => {
    const a = await holder();
    a.modules.openClip(DIM, 2);
    expect(a.modules.getOpenClip(DIM)).toBe(2);
    expect((a.modules.getClip(DIM) as NoteClip | null)?.name).toBe('Verse');
    const before = a.sent.length;
    a.modules.editClip(DIM, { notes: [note(0, 72)], loopStart: 0, loopLength: 4 });
    expect(a.modules.getClips(DIM).clips[2]).toMatchObject({ name: 'Verse', notes: [expect.objectContaining({ pitch: 72 })] });
    expect(a.modules.getClips(DIM).playing).toBe(0);
    expect(clipFrames(a.sent.slice(before)).map((m) => m.address)).toEqual([`/voice/0/clip/${DIM}/2`]);
    // A place emptied is picked no more: the roll goes back to the playing clip.
    a.modules.editClips(DIM, withClipAt(a.modules.getClips(DIM), 2, null));
    expect(a.modules.getOpenClip(DIM)).toBeNull();
    expect(a.modules.getClip(DIM)).toEqual(a.modules.getClips(DIM).clips[0]);
  });

  it('a launch made on a transport-loop wrap is kept as made, not as asked', () => {
    const set = madeLaunch({ v: 1, clips: [clipOf(4), clipOf(4)], playing: 0, next: 1, at: 32 } as NoteClipSet, 16);
    expect(set).toMatchObject({ playing: 1, launched: { at: 16, start: 0 } });
  });
});
