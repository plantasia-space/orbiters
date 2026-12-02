// @vitest-environment jsdom
/**
 * Feedback always ends where the value stopped: a value the throttle held back is sent once the
 * window is over, so an encoder's light ring never stays on a stale position.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MidiFeedbackBridge, type BridgeMapping } from '../../src/input/midi/engine/feedback';
import { MIDI_FEEDBACK_THROTTLE_MS } from '../../src/config/Constants';
import { MidiConnectionManager } from '../../src/input/midi/MidiConnectionManager';

afterEach(() => {
  vi.useRealTimers();
});

describe('feedback', () => {
  it('sends the last held-back value when the throttle window ends', () => {
    vi.useFakeTimers();
    const mappings: BridgeMapping[] = [{ parameterId: 'cutoff', scopedKey: 'k', channel: 0, cc: 20, type: 'cc', encoding: 'offset', dimensionId: null, kind: null }];
    const send = vi.fn();
    const bridge = new MidiFeedbackBridge({
      parameterManager: { parameters: new Map([['cutoff', { min: 0, max: 1 }]]), subscribe: vi.fn(), unsubscribe: vi.fn() },
      mappingsFor: () => mappings,
      connectionManager: { send },
      shouldEmit: () => true,
    });
    bridge._handleParameterUpdate('cutoff', 0.1);
    bridge._handleParameterUpdate('cutoff', 0.2);
    bridge._handleParameterUpdate('cutoff', 0.5);
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIDI_FEEDBACK_THROTTLE_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].messages).toEqual([[0xb0, 20, 64]]);
  });
});

describe('two controls on one key', () => {
  it('each show their own value, throttled apart', () => {
    const mappings: BridgeMapping[] = [
      { parameterId: 'x', scopedKey: 'k', channel: 0, cc: 20, type: 'cc', dimensionId: null, kind: null },
      { parameterId: 'x', scopedKey: 'k', channel: 0, cc: 21, type: 'cc', dimensionId: null, kind: null },
    ];
    const send = vi.fn();
    const bridge = new MidiFeedbackBridge({
      parameterManager: { parameters: new Map([['x', { min: 0, max: 1 }]]), subscribe: vi.fn(), unsubscribe: vi.fn() },
      mappingsFor: () => mappings,
      connectionManager: { send },
      shouldEmit: () => true,
    });
    bridge._handleParameterUpdate('x', 1);
    expect(send.mock.calls.map(([payload]) => payload.messages)).toEqual([[[0xb0, 20, 127]], [[0xb0, 21, 127]]]);
  });
});

describe('an encoder ring', () => {
  it('shows the position MIDI just set, and only the dimension a value change is for', () => {
    const mappings: BridgeMapping[] = [{ parameterId: 'x', scopedKey: 'moon-key', channel: 0, cc: 5, type: 'cc', encoding: 'offset', dimensionId: 'moon:I', kind: null }];
    const send = vi.fn();
    const bridge = new MidiFeedbackBridge({
      parameterManager: { parameters: new Map([['x', { min: 0, max: 1 }]]), getActiveDimension: () => 'EW::I', subscribe: vi.fn(), unsubscribe: vi.fn() },
      mappingsFor: () => mappings,
      connectionManager: { send },
      shouldEmit: () => true,
    });
    // The World's X moving says nothing about the Moon's ring.
    bridge._handleParameterUpdate('x', 0.9);
    expect(send).not.toHaveBeenCalled();
    bridge.echo({ scopedKey: 'k', channel: 0, cc: 5, type: 'cc', encoding: 'offset' }, 0.5);
    expect(send.mock.calls[0][0].messages).toEqual([[0xb0, 5, 64]]);
  });
});

describe('MIDI routed back in', () => {
  it('drops a message this page just sent, once, and lets the next one through', () => {
    const manager = new MidiConnectionManager();
    manager.midiAccess = { outputs: new Map([['o', { id: 'o', send: vi.fn() }]]) } as unknown as MIDIAccess;
    const heard = vi.fn();
    manager.onMessage(heard);
    manager.send({ messages: [[0xb0, 5, 64]] });
    const input = { id: 'i', name: 'Loop' } as unknown as MIDIInput;
    manager._emitMessage(input, { data: [0xb0, 5, 64] } as unknown as MIDIMessageEvent);
    expect(heard).not.toHaveBeenCalled();
    manager._emitMessage(input, { data: [0xb0, 5, 64] } as unknown as MIDIMessageEvent);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
