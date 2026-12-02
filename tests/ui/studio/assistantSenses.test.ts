import { afterEach, describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import type { StudioEars } from '../../../src/ui/react/studio/assistant/assistantSenses';
import { createStereoLevelTap } from '../../../src/audio/levelTap';
import { orbiterLoad } from '../../../src/audio/modules/moduleLoad';
import { normalizeRack, type RackRecord } from '../../../src/rack/index';
import { moonFixtureRack } from '../../fixtures/moonFixtureRack';
import { docWithBodies } from '../../fixtures/withBodies';

const session = () => createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: normalizeRack(moonFixtureRack())! }, persist: vi.fn() });
type Session = ReturnType<typeof session>;
const orchidea = { source: 'orchidea' } as const;
const MOON_I = { body: 'moon', dimension: 'I' } as const;

/** Probes that always read `reading` (peaks, then RMS), counting what is opened and let go. */
function fakeEars(reading: number[], spectrum: number[] | null = null) {
  const opened: string[] = [];
  let disposed = 0;
  const tap = (name: string) => {
    opened.push(name);
    return {
      read: (into?: number[]) => {
        if (!into) return reading.slice(0, 2);
        reading.forEach((value, i) => { if (i < into.length) into[i] = value; });
        return into;
      },
      dispose: () => { disposed += 1; },
    };
  };
  const ears: StudioEars = {
    dimensionId: (body, dimension) => (body === 'world' ? `EW::${dimension}` : `${body}:${dimension}`),
    level: (dimensionId, slotId) => tap(`${dimensionId}/${slotId}`),
    dimensionLevel: (dimensionId) => tap(dimensionId),
    bodyLevel: (body) => tap(body),
    spectrum: (dimensionId, slotId) => {
      opened.push(`spectrum ${dimensionId}/${slotId}`);
      return { read: () => spectrum, dispose: () => { disposed += 1; } };
    },
    scene: { previewVoice: () => null, frames: () => null, drawing: () => null },
    lead: () => ({ audioTonality: null, audioTempo: null }),
  };
  return { ears, opened, disposed: () => disposed };
}

/** Run a reading to its end: it listens about a second on the clock. */
async function read(s: Session, name: string, args: Record<string, unknown> = {}) {
  vi.useFakeTimers();
  const pending = s.capabilities.invoke(name, args, orchidea);
  await vi.advanceTimersByTimeAsync(2000);
  return pending;
}

afterEach(() => vi.useRealTimers());

describe('what the Studio assistant reads of the running Orbiter', () => {
  it('reads the load as the meter does, naming the heaviest slots, and says when the visuals are not drawing', async () => {
    const s = session();
    const result = await s.capabilities.invoke('rack.load', {}, orchidea) as { load: number; line: number; step: string; heaviest: string[]; visuals: unknown };
    const meter = orbiterLoad(s.getDoc().rack as RackRecord);
    expect(result.load).toBe(Math.round(meter.total));
    expect(result.line).toBe(100);
    expect(result.step).toBe(meter.step);
    expect(result.heaviest.some((line) => line.includes('moon.I.sound.1'))).toBe(true);
    // Heaviest first.
    const weights = result.heaviest.map((line) => Number(line.split(': ').pop()));
    expect([...weights].sort((a, b) => b - a)).toEqual(weights);
    expect(result.visuals).toBe('not drawing now');
  });

  it('cannot listen before the Studio hands over the probes', async () => {
    const s = session();
    await expect(s.capabilities.invoke('listen.levels', {}, orchidea)).rejects.toThrow();
    await expect(s.capabilities.invoke('listen.spectrum', { ...MOON_I, slotId: 'moon.I.sound.1' }, orchidea)).rejects.toThrow();
  });

  it('hears a dimension and each of its slots in dB, and lets every probe go after', async () => {
    const s = session();
    const { ears, opened, disposed } = fakeEars([0.5, 0.25, 0.1, 0.1]);
    s.setEars(ears);
    const text = await read(s, 'listen.levels', MOON_I) as string;
    // The dimension, then each slot (its Channel among them).
    expect(opened.slice(0, 2)).toEqual(['moon:I', 'moon:I/moon.I.sound.1']);
    expect(opened.slice(2).every((name) => name.startsWith('moon:I/'))).toBe(true);
    expect(text).toContain('moon I: peak -6 dB, RMS -20 dB');
    expect(text).toContain('moon.I.sound.1 Filters');
    expect(text).not.toContain('CLIPPING');
    expect(disposed()).toBe(opened.length);
  });

  it('flags clipping, and says silent for nothing heard', async () => {
    const s = session();
    s.setEars(fakeEars([1.2, 0.9, 0.5, 0.5]).ears);
    expect(await read(s, 'listen.levels', { ...MOON_I, slotId: 'moon.I.sound.1' })).toMatch(/CLIPPING/);
    s.setEars(fakeEars([0, 0, 0, 0]).ears);
    expect(await read(s, 'listen.levels', { ...MOON_I, slotId: 'moon.I.sound.1' })).toMatch(/silent/);
  });

  it('with nothing named, hears every body and its dimensions that are on', async () => {
    const s = session();
    const { ears, opened } = fakeEars([0.5, 0.5, 0.2, 0.2]);
    s.setEars(ears);
    await read(s, 'listen.levels');
    expect(opened).toContain('world');
    expect(opened).toContain('moon');
    expect(opened).toContain('moon:I');
    // The Star's group tap is the whole bus: never read as the Star's own level.
    expect(opened).not.toContain('star');
  });

  it('refuses a slot it does not have, and a slot without its dimension', async () => {
    const s = session();
    s.setEars(fakeEars([0.5, 0.5, 0.2, 0.2]).ears);
    await expect(s.capabilities.invoke('listen.levels', { ...MOON_I, slotId: 'nope' }, orchidea)).rejects.toThrow();
    await expect(s.capabilities.invoke('listen.levels', { body: 'moon', slotId: 'moon.I.sound.1' }, orchidea)).rejects.toThrow();
  });

  it('reads a slot spectrum in octave bands and its brightness', async () => {
    const s = session();
    // Loud lows, quiet highs: a dark sound, its centre low.
    const { ears, disposed } = fakeEars([0, 0], [-10, -12, -20, -30, -40, -50, -60, -70, -80]);
    s.setEars(ears);
    const result = await read(s, 'listen.spectrum', { ...MOON_I, slotId: 'moon.I.sound.1' }) as { bands: string; brightnessHz: number };
    expect(result.bands.startsWith('63: -10, 125: -12')).toBe(true);
    expect(result.brightnessHz).toBeGreaterThan(63);
    expect(result.brightnessHz).toBeLessThan(250);
    expect(disposed()).toBe(1);
  });

  it('lets the probes go when the Studio hands them back, but never a newer hand-over', async () => {
    const s = session();
    const first = s.setEars(fakeEars([0.5, 0.5]).ears);
    const handBack = s.setEars(fakeEars([0.5, 0.5]).ears);
    first();
    await expect(read(s, 'listen.levels', MOON_I)).resolves.toBeTruthy();
    handBack();
    await expect(s.capabilities.invoke('listen.levels', MOON_I, orchidea)).rejects.toThrow();
  });
});

describe('the stereo level tap', () => {
  it('reads RMS after the peaks only when asked for four places', () => {
    const samples = new Float32Array(256).map((_, i) => (i % 2 ? 0.5 : -0.5));
    const analyser = () => ({ fftSize: 256, smoothingTimeConstant: 0, getFloatTimeDomainData: (into: Float32Array) => into.set(samples) });
    const context = {
      createChannelSplitter: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: analyser,
    };
    const tap = createStereoLevelTap(context as unknown as BaseAudioContext, { connect: vi.fn(), disconnect: vi.fn() } as unknown as AudioNode)!;
    expect(tap.read([0, 0])).toEqual([0.5, 0.5]);
    const four = tap.read([0, 0, 0, 0]);
    expect(four[0]).toBe(0.5);
    expect(four[2]).toBeCloseTo(0.5);
    expect(four[3]).toBeCloseTo(0.5);
  });
});
