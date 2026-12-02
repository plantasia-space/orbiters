// @vitest-environment node
/**
 * (decision 0001) — slice A1. The `MultiOrbiterAudioHost` composition owner: one shared master
 * bus → one limiter → speakers, the node N orbiter voices mix into. The context is faked (no real
 * Web Audio) — we assert the GRAPH the host builds (sum → limit → terminal) and clean teardown.
 */
import { describe, it, expect, beforeEach } from 'vitest';

import { fakeAudioContext } from './fakeAudioContext';
import { MultiOrbiterAudioHost } from '../../src/audio/MultiOrbiterAudioHost';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

describe('MultiOrbiterAudioHost — shared master bus (A1)', () => {
  let host: Loose;
  let context: Loose;
  beforeEach(() => {
    context = fakeAudioContext();
    host = new MultiOrbiterAudioHost({ context });
  });

  it('builds sum-bus → limiter(-1 dB) → the context destination', () => {
    expect(host.masterBus.tag).toBe('Gain');
    expect(host.masterBus.gain.value).toBe(1); // unity — voices already trim their own output
    expect(host.masterLimiter.tag).toBe('DynamicsCompressor');
    expect(host.masterLimiter.threshold.value).toBe(-1); // same ceiling a single orbiter uses
    expect(host.masterLimiter.ratio.value).toBe(20);
    // bus → limiter → destination
    expect(host.masterBus.out).toContain(host.masterLimiter);
    expect(host.masterLimiter.out).toContain(context.destination);
  });

  it('exposes the sum bus as the voice input node', () => {
    expect(host.getInputNode()).toBe(host.masterBus);
  });

  it('does NOT hold its own voice registry — the roster lives on the realm voiceRegistry singleton', () => {
    // A host-owned registry was reverted in A2: host.dispose() clearing it would wipe sibling +
    // single-orbiter voices. The composition owner registers voices on the realm singleton instead.
    expect(host.voices).toBeUndefined();
  });

  it('feeds an injected destination instead of the speakers when given one', () => {
    const sink: Loose = { tag: 'capture' };
    const h = new MultiOrbiterAudioHost({ destination: sink, context });
    expect((h.masterLimiter as Loose).out).toContain(sink);
    expect((h.masterLimiter as Loose).out).not.toContain(context.destination);
  });

  it('forces the master nodes to stereo', () => {
    expect(host.masterBus).toMatchObject({ channelCount: 2, channelCountMode: 'explicit' });
    expect(host.masterLimiter).toMatchObject({ channelCount: 2, channelCountMode: 'explicit' });
  });

  it('dispose() disconnects the master chain and nulls it', () => {
    const bus = host.masterBus;
    const limiter = host.masterLimiter;
    host.dispose();
    expect(bus.disconnected).toBe(true);
    expect(limiter.disconnected).toBe(true);
    expect(host.masterBus).toBeNull();
    expect(host.masterLimiter).toBeNull();
    expect(() => host.dispose()).not.toThrow(); // idempotent
  });
});
