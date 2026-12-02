import { describe, it, expect, vi, afterEach } from 'vitest';

import { PlaybackListenerSet } from '../../../src/audio/playback/listenerSet';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PlaybackListenerSet', () => {
  it('notifies every listener with the payload', () => {
    const set = new PlaybackListenerSet('[Test] listener error');
    const seen: unknown[] = [];
    set.add((payload: unknown) => seen.push(payload));
    set.add((payload: unknown) => seen.push(payload));

    set.notify({ reason: 'ended' });

    expect(seen).toEqual([{ reason: 'ended' }, { reason: 'ended' }]);
  });

  it('defaults the payload to an empty object', () => {
    const set = new PlaybackListenerSet('[Test] listener error');
    const seen: unknown[] = [];
    set.add((payload: unknown) => seen.push(payload));

    set.notify();

    expect(seen).toEqual([{}]);
  });

  it('returns an unsubscribe that removes only that listener', () => {
    const set = new PlaybackListenerSet('[Test] listener error');
    const kept: string[] = [];
    const off = set.add(() => kept.push('dropped'));
    set.add(() => kept.push('kept'));

    off();
    set.notify();

    expect(kept).toEqual(['kept']);
  });

  it('ignores a non-function listener and still returns a callable unsubscribe', () => {
    const set = new PlaybackListenerSet('[Test] listener error');

    const off = set.add(null);

    expect(typeof off).toBe('function');
    expect(() => off()).not.toThrow();
  });

  it('keeps notifying after a listener throws, and logs it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const set = new PlaybackListenerSet('[Test] listener error');
    const reached: string[] = [];
    set.add(() => {
      throw new Error('boom');
    });
    set.add(() => reached.push('second'));

    set.notify();

    expect(reached).toEqual(['second']);
    expect(error).toHaveBeenCalledWith('[Test] listener error', expect.any(Error));
  });

  it('logs an async listener rejection instead of leaving it unhandled', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const set = new PlaybackListenerSet('[Test] listener error');
    set.add(async () => {
      throw new Error('late');
    });

    set.notify();
    await Promise.resolve();
    await Promise.resolve();

    expect(error).toHaveBeenCalledWith('[Test] listener error', expect.any(Error));
  });

  it('remove drops a listener and tolerates a missing one', () => {
    const set = new PlaybackListenerSet('[Test] listener error');
    const calls: string[] = [];
    const listener = () => calls.push('called');
    set.add(listener);

    set.remove(listener);
    expect(() => set.remove(null)).not.toThrow();
    set.notify();

    expect(calls).toEqual([]);
  });

  it('clear drops every listener', () => {
    const set = new PlaybackListenerSet('[Test] listener error');
    const calls: string[] = [];
    set.add(() => calls.push('a'));
    set.add(() => calls.push('b'));

    set.clear();
    set.notify();

    expect(calls).toEqual([]);
  });
});
