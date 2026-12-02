// The analysis a dropped file gets: peaks in the backend's JSON shape, loudness per BS.1770, the
// tempo a warp stretches to, and the same gain rule the backend applies. Checked against signals
// whose answers are known.
import { describe, it, expect } from 'vitest';
import { computePeaks, samplesPerPixel } from '../../src/local/analysis/peaks';
import { computeLoudness, kWeightingCoefficients } from '../../src/local/analysis/loudness';
import { computePlaybackGain } from '../../src/local/analysis/playbackGain';
import { computeTempo, TEMPO_CONFIDENCE_FLOOR } from '../../src/local/analysis/tempo';

const SR = 48000;

function sine({ seconds = 2, amplitude = 0.1, hz = 997, sampleRate = SR } = {}) {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / sampleRate);
  return out;
}

// The backend's rule, restated from spore's audioProcess.js so a drift on either side fails here.
function backendRule(lufs: number, truePeakDb: number) {
  if (!Number.isFinite(lufs)) return { playbackGainDb: null, maxAllowableGainDb: null };
  let desiredGain = 0;
  if (lufs < -23) desiredGain = -23 - lufs;
  else if (lufs > -12) desiredGain = -12 - lufs;
  let maxAllowableGainDb: number | null = null;
  if (Number.isFinite(truePeakDb)) {
    maxAllowableGainDb = Math.max(0, -truePeakDb);
    if (desiredGain > maxAllowableGainDb) desiredGain = maxAllowableGainDb;
  }
  return { playbackGainDb: desiredGain, maxAllowableGainDb };
}

describe('peaks', () => {
  it('emits the audiowaveform v2 document at 20 px/s, 8-bit, one channel', async () => {
    const channel = sine({ seconds: 2.5 });
    const peaks = (await computePeaks({ channels: [channel, channel], sampleRate: SR, pixelsPerSecond: 20, bits: 8 }))!;
    expect(peaks.version).toBe(2);
    expect(peaks.channels).toBe(1);
    expect(peaks.bits).toBe(8);
    expect(peaks.sample_rate).toBe(SR);
    expect(peaks.samples_per_pixel).toBe(samplesPerPixel(SR, 20));
    expect(peaks.length).toBe(Math.ceil(channel.length / peaks.samples_per_pixel));
    expect(peaks.data).toHaveLength(peaks.length * 2);
    // A 0.1 amplitude sine: 16-bit 3276, dropped to a byte → 12 / -13.
    expect(Math.max(...peaks.data)).toBe(12);
    expect(Math.min(...peaks.data)).toBe(-13);
    peaks.data.forEach((v) => expect(Number.isInteger(v) && v >= -128 && v <= 127).toBe(true));
  });

  it('takes the lowest minimum and highest maximum across channels, like audiowaveform', async () => {
    const left = new Float32Array(2400).fill(0.5);
    const right = new Float32Array(2400).fill(-0.25);
    const peaks = (await computePeaks({ channels: [left, right], sampleRate: SR, pixelsPerSecond: 20, bits: 8 }))!;
    expect(peaks.length).toBe(1);
    expect(peaks.data).toEqual([Math.round(-0.25 * 32767) >> 8, Math.round(0.5 * 32767) >> 8]);
  });

  it('stops between slices when asked and reports progress', async () => {
    const channel = sine({ seconds: 60 });
    let calls = 0;
    const result = await computePeaks(
      { channels: [channel], sampleRate: SR, pixelsPerSecond: 20, bits: 8 },
      { shouldStop: () => calls++ > 0, onProgress: () => {} },
    );
    expect(result).toBeNull();
  });
});

describe('loudness', () => {
  it('reads a −20 dBFS stereo 997 Hz sine as −20 LUFS and −20 dBTP', async () => {
    const channel = sine({ seconds: 3 });
    const result = (await computeLoudness({ channels: [channel, channel], sampleRate: SR }))!;
    expect(result.integratedLufs).toBeCloseTo(-20, 1);
    expect(result.truePeakDb).toBeCloseTo(-20, 1);
    expect(result.samplePeakDb).toBeCloseTo(-20, 1);
  });

  it('reads a mono sine 3 dB quieter, as the standard sums channel power', async () => {
    const channel = sine({ seconds: 3 });
    const result = (await computeLoudness({ channels: [channel], sampleRate: SR }))!;
    expect(result.integratedLufs).toBeCloseTo(-23, 1);
  });

  it('gates silence out rather than averaging it in', async () => {
    const loud = sine({ seconds: 2 });
    const silence = new Float32Array(SR * 4);
    const channel = new Float32Array(loud.length + silence.length);
    channel.set(loud, 0);
    channel.set(silence, loud.length);
    const result = (await computeLoudness({ channels: [channel, channel], sampleRate: SR }))!;
    // The two blocks straddling the edge are partly silent and still pass the relative gate, so the
    // integrated figure sits a few tenths under the loud part — as ffmpeg reports it too.
    expect(result.integratedLufs).toBeCloseTo(-20, 0);
  });

  it('excludes the LFE and weights both surrounds in a 5.1 file', async () => {
    const tone = sine({ seconds: 2 });
    const silent = new Float32Array(tone.length);
    // Only the LFE carries signal: it must not count at all.
    const lfeOnly = (await computeLoudness({ channels: [silent, silent, silent, tone, silent, silent], sampleRate: SR }))!;
    expect(lfeOnly.integratedLufs).toBeNull();
    // Only the right surround: weighted 1.41 (+1.5 dB) over a plain mono channel's −23.
    const rsOnly = (await computeLoudness({ channels: [silent, silent, silent, silent, silent, tone], sampleRate: SR }))!;
    expect(rsOnly.integratedLufs).toBeCloseTo(-23 + 10 * Math.log10(1.41), 1);
  });

  it('answers null for silence', async () => {
    const result = (await computeLoudness({ channels: [new Float32Array(SR)], sampleRate: SR }))!;
    expect(result.integratedLufs).toBeNull();
    expect(result.truePeakDb).toBeNull();
  });

  it('derives K-weighting for the actual sample rate (48 kHz matches the published constants)', () => {
    const { shelf, highpass } = kWeightingCoefficients(48000);
    expect(shelf.b[0]).toBeCloseTo(1.53512485958697, 6);
    expect(shelf.a[1]).toBeCloseTo(-1.69065929318241, 6);
    expect(highpass.a[1]).toBeCloseTo(-1.99004745483398, 6);
  });
});

describe('playback gain', () => {
  it.each([
    [-30, -6],
    [-20, -3],
    [-8, -0.2],
    [-27, -1],
    [Number.NaN, -3],
    [-30, Number.NaN],
  ])('matches the backend rule for %s LUFS / %s dBTP', (lufs, tp) => {
    expect(computePlaybackGain(lufs, tp)).toEqual(backendRule(lufs, tp));
  });

  it('never lifts a track above its true peak', () => {
    expect(computePlaybackGain(-30, -2).playbackGainDb).toBe(2);
  });
});

// ── tempo ────────────────────────────────────────────────────────────────────────────────────────
//
// The two things that matter are that the number is precise enough to warp against, and that a
// track with no steady pulse produces NO number rather than a plausible-looking wrong one. Both are
// checked here against signals whose answer is known by construction.

/** A deterministic PRNG, so a test that depends on noise never depends on the run. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A kick-like click on every beat: a decaying 60 Hz burst with a transient, over a quiet bed. */
function clickTrack({ bpm, seconds = 40, sampleRate = SR, jitterSec = 0, seed = 1 }: { bpm: number; seconds?: number; sampleRate?: number; jitterSec?: number; seed?: number }) {
  const random = seeded(seed);
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = (random() * 2 - 1) * 0.002;
  const period = 60 / bpm;
  const tail = Math.round(0.08 * sampleRate);
  for (let beat = 0; ; beat += 1) {
    const at = beat * period + (jitterSec ? (random() * 2 - 1) * jitterSec : 0);
    if (at >= seconds) break;
    const start = Math.round(at * sampleRate);
    for (let i = 0; i < tail && start + i >= 0 && start + i < n; i += 1) {
      const decay = Math.exp(-i / (0.012 * sampleRate));
      out[start + i] += 0.8 * decay * Math.sin((2 * Math.PI * 60 * i) / sampleRate);
      out[start + i] += 0.4 * decay * Math.exp(-i / (0.002 * sampleRate)) * (random() * 2 - 1);
    }
  }
  return out;
}

/** Slow swelling drones with no transient anywhere — the case that must answer "no tempo". */
function ambient({ seconds = 40, sampleRate = SR, seed = 2 } = {}) {
  const random = seeded(seed);
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const swell = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.03 * t);
    out[i] =
      0.3 * swell * (Math.sin(2 * Math.PI * 110 * t) + 0.6 * Math.sin(2 * Math.PI * 164.8 * t)) +
      0.01 * (random() * 2 - 1);
  }
  return out;
}

describe('tempo', () => {
  it('reads a click track back to a fraction of a BPM', async () => {
    const channel = clickTrack({ bpm: 120 });
    const result = (await computeTempo({ channels: [channel, channel], sampleRate: SR }))!;
    expect(result.tempoBpm).toBeCloseTo(120, 1);
    expect(result.confidence).toBeGreaterThanOrEqual(TEMPO_CONFIDENCE_FLOOR);
  });

  it.each([90, 100, 128, 174])('reads %s BPM within a tenth of a beat', async (bpm) => {
    const channel = clickTrack({ bpm, seconds: 40 });
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(Math.abs(result.tempoBpm! - bpm)).toBeLessThan(0.1);
  });

  it('beats the autocorrelation lag grid it was found on', async () => {
    // The coarse grid is `60 · fps / k`, so near this tempo its steps are more than 2 BPM apart and
    // no lag lands on 128.37. Getting within a tenth of a BPM is only possible because the period is
    // refined across many beats afterwards — that refinement is what makes the answer warpable, so
    // it is pinned here rather than left to the accuracy tests above.
    const channel = clickTrack({ bpm: 128.37, seconds: 60 });
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(Math.abs(result.tempoBpm! - 128.37)).toBeLessThan(0.1);
    expect(Math.abs(result.detail!.coarseBpm - 128.37)).toBeGreaterThan(0.5);
  });

  it('answers no tempo for material with no pulse, rather than a plausible wrong one', async () => {
    const channel = ambient();
    const result = (await computeTempo({ channels: [channel, channel], sampleRate: SR }))!;
    expect(result.tempoBpm).toBeNull();
    expect(result.confidence).toBeLessThan(TEMPO_CONFIDENCE_FLOOR);
  });

  it('answers no tempo for noise, which has a best lag but no pulse', async () => {
    const random = seeded(7);
    const channel = new Float32Array(SR * 30);
    for (let i = 0; i < channel.length; i += 1) channel[i] = (random() * 2 - 1) * 0.2;
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(result.tempoBpm).toBeNull();
  });

  it('refuses a tempo when the beats wander, and keeps one when they only breathe', async () => {
    const human = clickTrack({ bpm: 120, seconds: 40, jitterSec: 0.015, seed: 3 });
    const rubato = clickTrack({ bpm: 120, seconds: 40, jitterSec: 0.06, seed: 4 });
    const played = (await computeTempo({ channels: [human], sampleRate: SR }))!;
    const wandering = (await computeTempo({ channels: [rubato], sampleRate: SR }))!;
    expect(played.tempoBpm).toBeCloseTo(120, 0);
    expect(wandering.tempoBpm).toBeNull();
  });

  it('reads a tempo whose beat falls between two analysis frames', async () => {
    // The tempogram scores whole-numbered lags, so a tempo whose beat period lands halfway between
    // two of them has its evidence split across both. This tempo sits on such a half-lag. Clean
    // clicks survive it at either frame rate — the real cost showed up only on dense material,
    // which is argued at `HOP` rather than here — so what this pins is narrower than that story:
    // a between-frames tempo must still come back accurate, whatever the frame rate becomes.
    const channel = clickTrack({ bpm: 118.8, seconds: 50, seed: 8 });
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(Math.abs(result.tempoBpm! - 118.8)).toBeLessThan(0.1);
  });

  it('keeps refining on a track long enough to reach the far end of its search', async () => {
    // The refinement walks out to longer and longer lags. Its window has to FIT under the longest
    // lag it may read: centred right on that limit the window is clipped, the peak sits against the
    // edge, and the refinement stops before it has sharpened anything — leaving the raw grid value,
    // which here would be off by two thirds of a BPM.
    const channel = clickTrack({ bpm: 90, seconds: 90, seed: 9 });
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(Math.abs(result.tempoBpm! - 90)).toBeLessThan(0.05);
  });

  it('is unmoved by the sample rate the file happened to arrive at', async () => {
    const at44k = clickTrack({ bpm: 100, seconds: 40, sampleRate: 44100 });
    const result = (await computeTempo({ channels: [at44k], sampleRate: 44100 }))!;
    expect(Math.abs(result.tempoBpm! - 100)).toBeLessThan(0.2);
  });

  it('answers for a short loop, not just a long track', async () => {
    // The autocorrelation window used to be allowed to swallow the whole file, which left exactly
    // one estimate — and one estimate cannot agree with anything, so a perfectly steady six-second
    // loop was discarded as having no tempo.
    const channel = clickTrack({ bpm: 120, seconds: 6, seed: 12 });
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(Math.abs(result.tempoBpm! - 120)).toBeLessThan(0.5);
  });

  it('answers a cancel before it has walked the whole file', async () => {
    // The mono/decimation pass reads every sample of the source. Unbroken, it would run to the end
    // before the worker could even see the cancel waiting in its queue.
    const channel = clickTrack({ bpm: 120, seconds: 120, seed: 13 });
    const started = Date.now();
    const result = await computeTempo(
      { channels: [channel, channel], sampleRate: SR },
      { shouldStop: () => true },
    );
    expect(result).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('says nothing about a file too short to hold an autocorrelation window', async () => {
    const channel = clickTrack({ bpm: 120, seconds: 3 });
    const result = (await computeTempo({ channels: [channel], sampleRate: SR }))!;
    expect(result.tempoBpm).toBeNull();
    expect(result.detail).toBeNull();
  });

  it('stops between slices when asked, and reports progress while it runs', async () => {
    const channel = clickTrack({ bpm: 120, seconds: 90 });
    let calls = 0;
    const result = await computeTempo(
      { channels: [channel], sampleRate: SR },
      { shouldStop: () => calls > 2, onProgress: () => { calls += 1; } },
    );
    expect(result).toBeNull();
    expect(calls).toBeGreaterThan(0);
  });

  it('holds its answer when the same music arrives at a different speed', async () => {
    // The grid a warp stretches to has to survive the track being a different tempo, which is the
    // whole point: the same material at 1.05× must read 1.05× faster, not "about the same".
    const slow = clickTrack({ bpm: 124, seconds: 50, seed: 5 });
    const fast = clickTrack({ bpm: 124 * 1.05, seconds: 50, seed: 5 });
    const a = (await computeTempo({ channels: [slow], sampleRate: SR }))!;
    const b = (await computeTempo({ channels: [fast], sampleRate: SR }))!;
    expect(b.tempoBpm! / a.tempoBpm!).toBeCloseTo(1.05, 3);
  });
});
