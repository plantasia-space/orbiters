import { describe, expect, it, vi } from 'vitest';
import { ValueRelayDispatcher } from '../../src/input/midi/engine/actions';

describe('ValueRelayDispatcher', () => {
  it('passes every value on, as it is (a pad: velocity on, 0 off; repeats too)', () => {
    const relay = new ValueRelayDispatcher();
    const onValue = vi.fn();
    relay.register('pm-drums.pad.1', onValue);
    [90, 0, 90, 90, 200, -3].forEach((v) => relay.handle('pm-drums.pad.1', v));
    expect(onValue.mock.calls.map(([v]) => v)).toEqual([90, 0, 90, 90, 127, 0]);
  });

  it('does nothing for an id with no action, and forgets one unregistered', () => {
    const relay = new ValueRelayDispatcher();
    const onValue = vi.fn();
    expect(relay.handle('x', 1)).toBe(false);
    relay.register('x', onValue);
    relay.unregister('x');
    expect(relay.has('x')).toBe(false);
    expect(relay.handle('x', 1)).toBe(false);
    expect(onValue).not.toHaveBeenCalled();
  });
});
