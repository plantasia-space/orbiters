/**
 * The play-only embed contract: only the framing page is heard, malformed messages are
 * dropped, and nothing private or repeated goes out.
 */
import { describe, it, expect, vi } from 'vitest';
import { EMBED_IN, EMBED_OUT, EMBED_VERSION, openEmbedFrame, parseEmbedCommand, type EmbedHandlers } from '../../src/embed/contract';

function setup(overrides: Partial<EmbedHandlers> = {}) {
  let listener: ((event: MessageEvent) => void) | null = null;
  const host = {
    addEventListener: vi.fn((_: string, fn: (event: MessageEvent) => void) => { listener = fn; }),
    removeEventListener: vi.fn(() => { listener = null; }),
  };
  const parent = { postMessage: vi.fn() };
  const handlers: EmbedHandlers = { kind: 'orbiter', isPlaying: () => false, play: vi.fn(), pause: vi.fn(), stop: vi.fn(), setVolume: vi.fn(), ...overrides };
  const frame = openEmbedFrame(handlers, { parent, host: host as never });
  const send = (data: unknown, source: unknown = parent) => listener?.({ data, source } as MessageEvent);
  const sent = () => parent.postMessage.mock.calls.map(([message]) => message);
  return { frame, handlers, parent, host, send, sent };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('parseEmbedCommand', () => {
  it('reads the five commands', () => {
    expect(parseEmbedCommand({ type: EMBED_IN.PLAY })).toEqual({ type: EMBED_IN.PLAY });
    expect(parseEmbedCommand({ type: EMBED_IN.HELLO, v: 1 })).toEqual({ type: EMBED_IN.HELLO, v: 1 });
    expect(parseEmbedCommand({ type: EMBED_IN.VOLUME, volume: 0.5 })).toEqual({ type: EMBED_IN.VOLUME, volume: 0.5 });
  });

  it('clamps volume and drops a volume that is not a number', () => {
    expect(parseEmbedCommand({ type: EMBED_IN.VOLUME, volume: 4 })).toEqual({ type: EMBED_IN.VOLUME, volume: 1 });
    expect(parseEmbedCommand({ type: EMBED_IN.VOLUME, volume: -1 })).toEqual({ type: EMBED_IN.VOLUME, volume: 0 });
    expect(parseEmbedCommand({ type: EMBED_IN.VOLUME, volume: '1' })).toBeNull();
    expect(parseEmbedCommand({ type: EMBED_IN.VOLUME, volume: Number.NaN })).toBeNull();
  });

  it('drops the old host contract and anything unknown', () => {
    for (const data of [null, 'play', { type: 'HELLO' }, { type: 'provide-auth', token: 't' }, { type: 'HOST_OUTPUT' }, { type: 'studio:init' }]) {
      expect(parseEmbedCommand(data)).toBeNull();
    }
  });
});

describe('openEmbedFrame', () => {
  it('ignores commands from any window but the framing page', async () => {
    const { send, handlers } = setup();
    send({ type: EMBED_IN.PLAY }, {});
    send({ type: EMBED_IN.PLAY }, null);
    await flush();
    expect(handlers.play).not.toHaveBeenCalled();
    send({ type: EMBED_IN.PLAY });
    await flush();
    expect(handlers.play).toHaveBeenCalledTimes(1);
  });

  it('passes the clamped volume through', async () => {
    const { send, handlers } = setup();
    send({ type: EMBED_IN.VOLUME, volume: 2 });
    await flush();
    expect(handlers.setVolume).toHaveBeenCalledWith(1);
  });

  it('answers hello with ready only once ready', () => {
    const { frame, send, sent } = setup();
    send({ type: EMBED_IN.HELLO, v: 1 });
    expect(sent()).toEqual([]);
    frame.ready();
    send({ type: EMBED_IN.HELLO, v: 1 });
    expect(sent()).toEqual([
      { type: EMBED_OUT.READY, v: EMBED_VERSION, kind: 'orbiter', playing: false },
      { type: EMBED_OUT.READY, v: EMBED_VERSION, kind: 'orbiter', playing: false },
    ]);
  });

  it('refuses a hello for another version', () => {
    const { send, sent } = setup();
    send({ type: EMBED_IN.HELLO, v: 2 });
    expect(sent()).toEqual([{ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'unsupported-version' }]);
  });

  it('turns a failing command into load-failed, with no message or stack', async () => {
    const { send, sent } = setup({ play: () => Promise.reject(new Error('secret detail')) });
    send({ type: EMBED_IN.PLAY });
    await flush();
    expect(sent()).toEqual([{ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'load-failed' }]);
  });

  it('drops repeated play states and heights', () => {
    const { frame, sent } = setup();
    frame.playState(true);
    frame.playState(true);
    frame.playState(false);
    frame.height(100.2);
    frame.height(101);
    frame.height(Number.NaN);
    expect(sent()).toEqual([
      { type: EMBED_OUT.PLAY_STATE, v: EMBED_VERSION, playing: true },
      { type: EMBED_OUT.PLAY_STATE, v: EMBED_VERSION, playing: false },
      { type: EMBED_OUT.HEIGHT, v: EMBED_VERSION, height: 101 },
    ]);
  });

  it('posts to any origin, since everything it sends is public', () => {
    const { frame, parent } = setup();
    frame.error('not-found');
    expect(parent.postMessage).toHaveBeenCalledWith(expect.anything(), '*');
  });

  it('stops listening on dispose', () => {
    const { frame, host } = setup();
    frame.dispose();
    expect(host.removeEventListener).toHaveBeenCalled();
  });

  it('is a no-op when not framed', () => {
    const frame = openEmbedFrame({ kind: 'world', isPlaying: () => false }, { parent: null });
    expect(() => { frame.ready(); frame.playState(true); frame.dispose(); }).not.toThrow();
  });
});
