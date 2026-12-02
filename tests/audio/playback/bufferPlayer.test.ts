// @vitest-environment node
/**
 * The buffered track source: what `PlayerPlayback` counts on — one `onstop` per source that ends,
 * fades at start and stop and at the natural end, loop and rate reaching what plays, reverse in place.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { BufferPlayer } from '../../../src/audio/playback/bufferPlayer';

type Event = [string, ...number[]];

function fakeParam(value = 1) {
  const events: Event[] = [];
  return {
    value,
    events,
    setValueAtTime(v: number, t: number) { events.push(['set', v, t]); },
    linearRampToValueAtTime(v: number, t: number) { events.push(['ramp', v, t]); },
    cancelScheduledValues(t: number) { events.push(['cancel', t]); },
    cancelAndHoldAtTime(t: number) { events.push(['hold', t]); },
  };
}

type FakeParam = ReturnType<typeof fakeParam>;
type FakeGain = { gain: FakeParam; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
type FakeSource = {
  buffer: unknown; loop: boolean; loopStart: number; loopEnd: number; playbackRate: FakeParam;
  onended: null | (() => void); started: null | [number, number]; stoppedAt: null | number;
  connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>;
  start(t: number, offset: number): void; stop(t?: number): void; end(): void;
};

function fakeContext() {
  const sources: FakeSource[] = [];
  const gains: FakeGain[] = [];
  const context = { currentTime: 10, sources, gains, createGain: () => makeGain(), createBufferSource: () => makeSource() };
  function makeGain(): FakeGain {
    const gain = { gain: fakeParam(1), connect: vi.fn((d: unknown) => d), disconnect: vi.fn() };
    gains.push(gain);
    return gain;
  }
  function makeSource(): FakeSource {
    const source: FakeSource = {
      buffer: null as unknown,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      playbackRate: fakeParam(1),
      onended: null as null | (() => void),
      started: null as null | [number, number],
      stoppedAt: null as null | number,
      connect: vi.fn((d: unknown) => d),
      disconnect: vi.fn(),
      start(t: number, offset: number) { source.started = [t, offset]; },
      stop(t = 0) { source.stoppedAt = t; },
      /** The test plays the audio thread: the source ran out or reached its stop. */
      end() { source.onended?.(); },
    };
    sources.push(source);
    return source;
  }
  return context;
}

function fakeBuffer(seconds = 4, channels = 2, rate = 10) {
  const data = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: seconds * rate }, (_, i) => c * 100 + i));
  return { duration: seconds, numberOfChannels: channels, length: seconds * rate, sampleRate: rate, getChannelData: (c: number) => data[c] };
}

function setup({ fadeIn = 0.01, fadeOut = 0.1 } = {}) {
  const context = fakeContext();
  const player = new BufferPlayer(context as unknown as BaseAudioContext, { fadeIn, fadeOut });
  const buffer = fakeBuffer();
  player.buffer = buffer as unknown as AudioBuffer;
  const onstop = vi.fn();
  player.onstop = onstop;
  // The output gain is the first gain made; every start adds its own fade.
  const fadeOf = (index: number) => context.gains[index + 1].gain;
  return { context, player, buffer, onstop, fadeOf };
}

afterEach(() => { vi.useRealTimers(); });

describe('BufferPlayer', () => {
  it('starts a source at the time and offset asked, fading in from there', () => {
    const { context, player, fadeOf } = setup();
    player.start(10.1, 1.5);
    expect(context.sources[0].started).toEqual([10.1, 1.5]);
    expect(fadeOf(0).events.slice(0, 2)).toEqual([['set', 0, 10.1], ['ramp', 1, 10.1 + 0.01]]);
  });

  it('runs onstop once for every source that ends, stopped or run out', () => {
    const { context, player, onstop } = setup();
    player.start(10, 0);
    player.stop(11);
    player.start(11.2, 0);
    context.sources[0].end();
    context.sources[0].end();
    expect(onstop).toHaveBeenCalledTimes(1);
    context.sources[1].end();
    expect(onstop).toHaveBeenCalledTimes(2);
  });

  it('fades out from the stop time and ends the source a fade later', () => {
    const { context, player, fadeOf } = setup();
    player.start(10, 0);
    player.stop(10.5);
    expect(fadeOf(0).events.slice(-2)).toEqual([['hold', 10.5], ['ramp', 0, 10.5 + 0.1]]);
    expect(context.sources[0].stoppedAt).toBeCloseTo(10.6, 9);
  });

  it('fades out over the last fadeOut when it will run off the end', () => {
    const { player, fadeOf } = setup();
    player.playbackRate = 2;
    player.start(10, 1);
    // 3 s of buffer left at double speed: it ends at 11.5, the fade starts 0.1 s before.
    const events = fadeOf(0).events;
    expect(events[2][0]).toBe('set');
    expect(events[2][2]).toBeCloseTo(11.4, 9);
    expect(events[3][0]).toBe('ramp');
    expect(events[3][1]).toBe(0);
    expect(events[3][2]).toBeCloseTo(11.5, 9);
  });

  it('drops the end fade when a loop or a new rate moves the end', () => {
    const { player, fadeOf } = setup();
    player.start(10, 0);
    player.loop = true;
    // 4 s of buffer: the end fade begins at 13.9. Dropping it cancels from there; the gain stays up.
    expect(fadeOf(0).events.at(-1)?.[0]).toBe('cancel');
    expect(fadeOf(0).events.at(-1)?.[1]).toBeCloseTo(13.9, 9);

    const loopStart = setup();
    loopStart.player.loop = true;
    loopStart.player.start(10, 0);
    expect(loopStart.fadeOf(0).events).toHaveLength(2); // the fade-in only
  });

  it('lets an end fade already under way finish, and brings it back up if the source now loops', () => {
    const { context, player, fadeOf } = setup();
    player.start(10, 0);
    context.currentTime = 13.95;
    const before = fadeOf(0).events.length;
    player.playbackRate = 2;
    expect(fadeOf(0).events).toHaveLength(before); // no snap back to full gain

    player.loop = true;
    const [hold, ramp] = fadeOf(0).events.slice(before);
    expect(hold).toEqual(['hold', 13.95]);
    expect(ramp.slice(0, 2)).toEqual(['ramp', 1]);
    expect(ramp[2]).toBeCloseTo(13.96, 9);
  });

  it('keeps the end fade when the rate is set again unchanged', () => {
    const { context, player, fadeOf } = setup();
    player.start(10, 0);
    const before = fadeOf(0).events.length;
    player.playbackRate = 1;
    expect(fadeOf(0).events).toHaveLength(before);
    expect(context.sources[0].playbackRate.events).toHaveLength(0);
  });

  it('is silent before its start, so a stop that lands first makes no sound', () => {
    const { player, fadeOf } = setup();
    player.start(10.128, 0);
    expect(fadeOf(0).value).toBe(0);
    const noFadeIn = setup({ fadeIn: 0 });
    noFadeIn.player.start(10.1, 0);
    expect(noFadeIn.fadeOf(0).value).toBe(0);
    expect(noFadeIn.fadeOf(0).events.slice(0, 2)).toEqual([['set', 0, 10.1], ['set', 1, 10.1]]);
  });

  it('holds the value playing now when the browser has no cancelAndHold (Firefox)', () => {
    const { context, player, fadeOf } = setup();
    player.start(10, 0);
    const gain = fadeOf(0) as Omit<ReturnType<typeof fakeParam>, 'cancelAndHoldAtTime'> & { cancelAndHoldAtTime?: unknown };
    delete gain.cancelAndHoldAtTime;
    // A cancel puts the value back where the ramp began: the hold must read it before cancelling.
    let value = 0.5;
    Object.defineProperty(gain, 'value', { get: () => value, configurable: true });
    const cancel = gain.cancelScheduledValues;
    gain.cancelScheduledValues = (t: number) => { value = 0; cancel(t); };
    context.currentTime = 10.005;
    const before = gain.events.length;
    player.stop(10.1);
    expect(gain.events.slice(before)).toEqual([
      ['cancel', 10.005], ['set', 0.5, 10.005], ['set', 0.5, 10.1], ['ramp', 0, 10.2],
    ]);
  });

  it('sends loop points and rate to the sources playing', () => {
    const { context, player } = setup();
    player.start(10, 0);
    player.loop = true;
    player.loopStart = 1;
    player.loopEnd = 3;
    player.playbackRate = 0.5;
    const [source] = context.sources;
    expect([source.loop, source.loopStart, source.loopEnd]).toEqual([true, 1, 3]);
    expect(source.playbackRate.events.at(-1)?.[1]).toBe(0.5);
  });

  it('wraps an offset past the loop end back into the loop', () => {
    const { context, player } = setup();
    player.loop = true;
    player.loopStart = 1;
    player.loopEnd = 3;
    player.start(10, 3.5);
    expect(context.sources[0].started?.[1]).toBeCloseTo(1.5, 9);
  });

  it('still ends a start with nothing left to play, so the end-of-track handling runs', () => {
    vi.useFakeTimers();
    const { context, player, onstop } = setup();
    player.start(10.1, 4);
    expect(context.sources).toHaveLength(0);
    expect(onstop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(onstop).toHaveBeenCalledTimes(1);
  });

  it('drops the end of a start past the end when stopped, restarted or disposed', () => {
    vi.useFakeTimers();
    for (const cancel of ['stop', 'start', 'dispose'] as const) {
      const { player, onstop } = setup();
      player.start(10.1, 4);
      if (cancel === 'stop') player.stop();
      else if (cancel === 'start') player.start(10, 0);
      else player.dispose();
      vi.advanceTimersByTime(150);
      expect(onstop, cancel).not.toHaveBeenCalled();
    }
  });

  it('reverses the buffer in place, and back', () => {
    const { player, buffer } = setup();
    player.reverse = true;
    expect(buffer.getChannelData(0)[0]).toBe(39);
    expect(buffer.getChannelData(1)[0]).toBe(139);
    player.reverse = true;
    expect(buffer.getChannelData(0)[0]).toBe(39);
    player.reverse = false;
    expect(buffer.getChannelData(0)[0]).toBe(0);
  });

  it('takes a new buffer as forward', () => {
    const { player } = setup();
    player.reverse = true;
    const next = fakeBuffer();
    player.buffer = next as unknown as AudioBuffer;
    expect(player.reverse).toBe(false);
    player.reverse = true;
    expect(next.getChannelData(0)[0]).toBe(39);
  });

  it('goes quiet on dispose: no onstop after it', () => {
    const { context, player, onstop } = setup();
    player.start(10, 0);
    player.dispose();
    context.sources[0].end();
    expect(onstop).not.toHaveBeenCalled();
  });
});
