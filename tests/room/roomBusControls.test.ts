// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { RoomClient } from '../../src/room/roomClient';
import { RoomStore } from '../../src/room/roomStore';
import { ParameterManager } from '../../src/core/ParameterManager';
import { BUS_DIMENSION_IDS } from '../../src/audio/mainBus';
import { TOGGLE_PARAMS } from '../../src/audio/modules/toggleDriver';
import { roomLeases } from '../../src/room/roomLeases';

type RoomClientOptions = ConstructorParameters<typeof RoomClient>[0];

type Frame = { type: string; address?: string; state?: { parameters: { dims: Record<string, Record<string, number>> } }; [key: string]: unknown };
const clients: RoomClient[] = [];
afterEach(() => { clients.splice(0).forEach(c => c.dispose()); roomLeases.reset(); });
function boot(owner = 'me') {
  const pm = new ParameterManager();
  for (const name of ['x', 'y', 'z', ...TOGGLE_PARAMS]) {
    pm.addMultidimensionalParameter(name, ['EW::I', 'EW::II', ...BUS_DIMENSION_IDS], 0,
      TOGGLE_PARAMS.includes(name) ? 0 : -180, TOGGLE_PARAMS.includes(name) ? 1 : 180);
  }
  const ctx = { id: 'voice', parameterManager: pm, deck: { setSyncEnabled: vi.fn() } };
  const sent: Frame[] = [];
  let receive: (m: Frame) => void = () => {};
  const adapter = { connect: vi.fn(), sendRaw: (m: Frame) => sent.push(m), onRawMessage: (cb: typeof receive) => { receive = cb; return () => {}; } };
  const registry = { all: () => [ctx], get: () => ctx, onVoicesChange: () => () => {}, onAudioEngineAssigned: () => () => {} };
  const client = new RoomClient({ adapter: adapter as unknown as RoomClientOptions['adapter'], registry: registry as unknown as RoomClientOptions['registry'], store: new RoomStore(), roomId: 'room', voiceOrder: ['voice'], clientId: 'me' });
  clients.push(client);
  receive({ type: 'sync:registered' });
  receive({ type: 'room:joined', roomId: 'room', phase: 'gathering', role: 'player', grants: {}, peers: [] });
  receive({ type: 'room:started', grants: { 0: { [owner]: {} } } });
  return { pm, sent, receive, client };
}
it('publishes every bus axis and toggle without switching the World dimension', () => {
  const { pm, sent, client } = boot();
  for (const dim of BUS_DIMENSION_IDS) for (const name of ['x', 'y', 'z', ...TOGGLE_PARAMS]) {
    pm.setDimensionValue(name, dim, 1, {}, 0, { updateIntent: 'commit' });
    expect(sent.some(m => m.address === `/voice/0/param/${name}/${dim}`)).toBe(true);
  }
  expect((pm.getParameter('x') as { activeDimensionId?: string }).activeDimensionId).toBe('EW::I');
  client.dispose();
  sent.length = 0;
  pm.setDimensionValue('x', 'moon:I', 90, {}, 0, { updateIntent: 'commit' });
  expect(sent).toHaveLength(0);
});
it('gates bus edits on grants and applies peer values without echo or derived Star writes', () => {
  const { pm, sent, receive } = boot('peer');
  pm.setDimensionValue('x', 'moon:I', 90, {}, 0);
  expect(pm.getDimensionValue('x', 'moon:I')).toBe(0);
  const driver = { onParameterChanged: () => pm.setDimensionValue('y', 'moon:I', 45, 'star-axis', 14) };
  pm.subscribe(driver, 'x', Infinity, 'star:I');
  const before = sent.length;
  receive({ type: 'player:param', roomId: 'room', address: '/voice/0/param/x/star:I', args: [0.75], from: { clientId: 'peer' }, seq: 1, t: Date.now() });
  expect(pm.getDimensionValue('x', 'star:I')).toBe(90);
  expect(pm.getDimensionValue('y', 'moon:I')).toBe(0);
  expect(sent.slice(before).filter(m => m.type === 'player:param')).toHaveLength(0);
});
it('carries and restores bus positions and toggles in late-join snapshots', () => {
  const { sent } = boot();
  const snapshot = sent.findLast(m => m.type === 'player:state');
  expect(snapshot!.state!.parameters.dims['moon:I']).toHaveProperty('x-toggle', 0);
  expect(snapshot!.state!.parameters.dims['star:III']).toHaveProperty('z', 0.5);
  const { pm, receive } = boot('peer');
  receive({ type: 'player:states', roomId: 'room', playerStates: { 0: { parameters: { activeDimensionId: 'EW::II', dims: { 'moon:I': { x: 0.75, 'x-toggle': 1 }, 'star:III': { z: 0.25 } } } } } });
  expect(pm.getDimensionValue('x', 'moon:I')).toBe(90);
  expect(pm.getDimensionValue('x-toggle', 'moon:I')).toBe(1);
  expect(pm.getDimensionValue('z', 'star:III')).toBe(-90);
  expect((pm.getParameter('x') as { activeDimensionId?: string }).activeDimensionId).toBe('EW::II');
});

it('keeps a peer bus lease separate from World and other bus dimensions', () => {
  vi.useFakeTimers();
  try {
    const { pm, receive } = boot();
    receive({ type: 'room:started', grants: { 0: { me: {}, peer: {} } } });
    receive({ type: 'player:param', roomId: 'room', address: '/voice/0/param/x/moon:I', args: [0.75], intent: 'live', from: { clientId: 'peer' }, seq: 1, rt: 1000 });
    vi.advanceTimersByTime(60);
    pm.setDimensionValue('x', 'moon:I', -90, {}, 0);
    expect(pm.getDimensionValue('x', 'moon:I')).toBe(90);
    pm.setDimensionValue('x', 'moon:II', -90, {}, 0);
    pm.setDimensionValue('x', 'EW::I', -90, {}, 0);
    expect(pm.getDimensionValue('x', 'moon:II')).toBe(-90);
    expect(pm.getDimensionValue('x', 'EW::I')).toBe(-90);
  } finally { vi.useRealTimers(); }
});
it('publishes a locally derived Moon axis beside its initiating Star move', () => {
  const { pm, sent } = boot();
  pm.subscribe({ onParameterChanged: (_name: string, value: number) => {
    if (value !== 0) pm.setDimensionValue('y', 'moon:I', value, 'star-axis', 14, { updateIntent: 'live' });
  } }, 'x', Infinity, 'star:I');
  pm.setDimensionValue('x', 'star:I', 90, {}, 0, { updateIntent: 'commit' });
  expect(sent.filter(m => m.type === 'player:param').map(m => m.address)).toEqual([
    '/voice/0/param/x/star:I', '/voice/0/param/y/moon:I',
  ]);
});
