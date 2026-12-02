/**
 * A framed Orbiter's side of the embed contract: the framing page drives the voice's transport,
 * hears ready, play state and why a load failed, and can never hand it a sign-in.
 */
import { describe, it, expect, vi } from 'vitest';
import { EMBED_IN, EMBED_OUT, EMBED_VERSION } from '../../src/embed/contract';
import { embedErrorCode, openOrbiterEmbed, type EmbedBootResult } from '../../src/embed/orbiterEmbed';

const audio = vi.hoisted(() => ({ context: { state: 'running' } as { state: string } | null }));
vi.mock('../../src/audio/audioContextBoot', () => ({ getAudioContext: () => audio.context }));
vi.mock('../../src/audio/nativeAudio', () => ({ unlockAudio: () => new Promise(() => {}) }));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  let listener: ((event: MessageEvent) => void) | null = null;
  const host = {
    addEventListener: vi.fn((_: string, fn: (event: MessageEvent) => void) => { listener = fn; }),
    removeEventListener: vi.fn(() => { listener = null; }),
  };
  const parent = { postMessage: vi.fn() };
  let playing = false;
  const transport = {
    play: vi.fn(async () => { playing = true; }),
    pause: vi.fn(async () => { playing = false; }),
    stop: vi.fn(async () => { playing = false; }),
    isPlaying: () => playing,
  };
  const eventBus = new EventTarget();
  let settle!: (result: EmbedBootResult) => void;
  const whenReady = new Promise<EmbedBootResult>((resolve) => { settle = resolve; });
  const close = openOrbiterEmbed({ transport, eventBus, whenReady, frameOptions: { parent, host: host as never } });
  const send = (data: unknown) => listener?.({ data, source: parent } as unknown as MessageEvent);
  const sent = () => parent.postMessage.mock.calls.map(([message]) => message);
  const transportState = (state: string) => eventBus.dispatchEvent(new CustomEvent('orbiters:transport-state-change', { detail: { state } }));
  return { close, send, sent, settle, transport, transportState, host };
}

describe('openOrbiterEmbed', () => {
  it('says ready once the voice is up, then drives its transport', async () => {
    const { send, sent, settle, transport, transportState } = setup();
    send({ type: EMBED_IN.PLAY });
    await flush();
    expect(transport.play).not.toHaveBeenCalled();

    settle({ ok: true });
    await flush();
    expect(sent()).toEqual([{ type: EMBED_OUT.READY, v: EMBED_VERSION, kind: 'orbiter', playing: false }]);

    send({ type: EMBED_IN.PLAY });
    await flush();
    expect(transport.play).toHaveBeenCalledTimes(1);
    transportState('playing');
    send({ type: EMBED_IN.PAUSE });
    send({ type: EMBED_IN.STOP });
    await flush();
    expect(transport.pause).toHaveBeenCalledTimes(1);
    expect(transport.stop).toHaveBeenCalledTimes(1);
    expect(sent()).toContainEqual({ type: EMBED_OUT.PLAY_STATE, v: EMBED_VERSION, playing: true });
  });

  it('ignores the old host messages: no sign-in, no session, no playback', async () => {
    const { send, sent, settle, transport } = setup();
    settle({ ok: true });
    await flush();
    const before = sent().length;
    for (const data of [
      { type: 'provide-auth', customToken: 'host-token' },
      { type: 'auth-token', token: 'host-token' },
      { type: 'authToken', token: 'host-token' },
      { type: 'HELLO', version: '1.0' },
      { type: 'HOST_OUTPUT', version: '1.0', payload: { command: 'load-session', data: { trackId: 't1' } } },
      { type: 'HOST_OUTPUT', version: '1.0', payload: { command: 'provide-auth', data: { customToken: 'host-token' } } },
    ]) send(data);
    await flush();
    expect(transport.play).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(before);
  });

  it('says audio-blocked when the browser will not start sound', async () => {
    audio.context = { state: 'suspended' };
    vi.useFakeTimers();
    try {
      const { send, sent, settle, transport } = setup();
      settle({ ok: true });
      await vi.runAllTimersAsync();
      send({ type: EMBED_IN.PLAY });
      await vi.runAllTimersAsync();
      expect(transport.play).not.toHaveBeenCalled();
      expect(sent()).toContainEqual({ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'audio-blocked' });
    } finally {
      vi.useRealTimers();
      audio.context = { state: 'running' };
    }
  });

  it('reports why the voice could not load, and stops listening when closed', async () => {
    const { close, sent, settle, host } = setup();
    settle({ ok: false, error: Object.assign(new Error('orbiter-not-found'), { unavailable: { reason: 'privacy' } }) });
    await flush();
    expect(sent()).toEqual([{ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'not-public' }]);
    close();
    expect(host.removeEventListener).toHaveBeenCalled();
  });
});

describe('a boot that is not the item, playable', () => {
  it.each([
    ['a stand-in for an item that failed', { ok: true, fallback: true, audioReady: true }],
    ['a voice that came up without sound', { ok: true, audioReady: false }],
  ])('is never ready: %s', async (_label, result) => {
    const { send, sent, settle, transport } = setup();
    settle(result);
    await flush();
    expect(sent()).toEqual([{ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'load-failed' }]);
    send({ type: EMBED_IN.PLAY });
    await flush();
    expect(transport.play).not.toHaveBeenCalled();
  });
});

describe('embedErrorCode', () => {
  it('tells not-found and private apart, and calls the rest a failed load', () => {
    expect(embedErrorCode(new Error('orbiter-not-found'))).toBe('not-found');
    expect(embedErrorCode(Object.assign(new Error('track-not-found'), { unavailable: { reason: 'privacy' } }))).toBe('not-public');
    expect(embedErrorCode(new Error('boom'))).toBe('load-failed');
    expect(embedErrorCode(undefined)).toBe('load-failed');
  });
});
