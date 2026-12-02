
/**
 * @file audio/levelTap.ts
 * @description The one analyser tap in the app. A read-only probe hung off any
 *              audio node that reports the level of what passes through it, so
 *              level-driven UI (the gain rail's meter) never has to build its own
 *              analyser.
 *
 *              It reads the PEAK — the largest sample in the window — because a
 *              level meter must show a transient that would clip. The reading is
 *              raw per window: the meter reading it owns its own ballistics.
 *
 *              `createStereoLevelTap` reads left and right apart (a meter between
 *              modules); `createSpectrumTap` reads the same kind of probe as a spectrum.
 *
 *              Meter failures must never break the audio graph: construction
 *              returns null when the tap can't be wired, and `read()` never
 *              throws.
 */

/**
 * @param context - The audio context that owns `sourceNode`.
 * @param sourceNode - Node carrying the signal to measure.
 * @returns Null when the tap can't be
 *          created — callers treat a missing tap as level 0.
 */
export function createLevelTap(context: BaseAudioContext, sourceNode: AudioNode | null): { read(): number; dispose(): void; } | null {
  if (!context || typeof context.createAnalyser !== 'function' || !sourceNode) return null;

  let analyser: AnalyserNode;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0;
    sourceNode.connect(analyser);
  } catch (_) {
    return null;
  }

  const samples = new Float32Array(analyser.fftSize);

  return {
    /** Level of the last analyser window, linear (0..1 for an unclipped signal, above 1 when hot). */
    read() {
      try {
        analyser.getFloatTimeDomainData(samples);
      } catch (_) {
        return 0;
      }
      let level = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const magnitude = Math.abs(samples[i]);
        if (magnitude > level) level = magnitude;
      }
      return level;
    },
    dispose() {
      try {
        sourceNode.disconnect(analyser);
      } catch (_) {}
    },
  };
}

/**
 * Peak level per channel, left then right, linear and unheld (the meter reading it owns its own
 * ballistics). A mono signal reads the same on both.
 *
 * @returns Null when the tap can't be
 *          created. `read(into)` fills and returns `into` (a reader on the frame clock reuses one
 *          array); without it, a new array. An `into` of four also gets each side's RMS, after the peaks.
 */
export function createStereoLevelTap(context: BaseAudioContext, sourceNode: AudioNode | null): { read(into?: number[]): number[]; dispose(): void; } | null {
  if (!context || typeof context.createChannelSplitter !== 'function' || !sourceNode) return null;
  let splitter: ChannelSplitterNode;
  try {
    splitter = context.createChannelSplitter(2);
    sourceNode.connect(splitter);
  } catch (_) {
    return null;
  }
  const sides = [0, 1].map((channel) => {
    try {
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0;
      splitter.connect(analyser, channel);
      return { analyser, samples: new Float32Array(analyser.fftSize) };
    } catch (_) {
      return null;
    }
  });
  // One side's window into `into`: its peak at `channel`, and its RMS two places on when `into` has room.
  const readSide = (side: (typeof sides)[number], into: number[], channel: number) => {
    let peak = 0;
    let squares = 0;
    let read = false;
    if (side) {
      try {
        side.analyser.getFloatTimeDomainData(side.samples);
        read = true;
      } catch (_) {}
    }
    if (read) {
      for (let i = 0; i < side!.samples.length; i += 1) {
        const sample = side!.samples[i];
        const magnitude = Math.abs(sample);
        if (magnitude > peak) peak = magnitude;
        squares += sample * sample;
      }
    }
    into[channel] = peak;
    if (into.length >= 4) into[channel + 2] = read ? Math.sqrt(squares / side!.samples.length) : 0;
  };
  return {
    read(into = [0, 0]) {
      readSide(sides[0], into, 0);
      readSide(sides[1], into, 1);
      return into;
    },
    dispose() {
      try {
        sourceNode.disconnect(splitter);
      } catch (_) {}
      try {
        splitter.disconnect();
      } catch (_) {}
    },
  };
}

/**
 * The same probe read as a spectrum: the level, in dBFS, at each of `frequencies` (Hz), for a
 * screen that draws what a module outputs (an EQ's response over its own output). Each frequency
 * reads the loudest FFT bin between it and its neighbours, so a log-spaced grid misses nothing
 * between its points. Read on a slow timer (a few times a second), never per frame.
 *
 * @param frequencies - Ascending, in Hz.
 * @returns Null when the tap can't be created;
 *          `read()` returns null when the analyser can't be read.
 */
export function createSpectrumTap(context: BaseAudioContext, sourceNode: AudioNode | null, frequencies: readonly number[]): { read(): number[] | null; dispose(): void; } | null {
  if (!context || typeof context.createAnalyser !== 'function' || !sourceNode || !frequencies?.length) return null;

  let analyser: AnalyserNode;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.8;
    sourceNode.connect(analyser);
  } catch (_) {
    return null;
  }

  const bins = new Float32Array(analyser.frequencyBinCount);
  const hzPerBin = context.sampleRate / analyser.fftSize;
  const last = bins.length - 1;
  // Each point's span of bins: from halfway to the previous point to halfway to the next.
  const spans = frequencies.map((f, i) => {
    const lo = i > 0 ? Math.sqrt(frequencies[i - 1] * f) : f;
    const hi = i < frequencies.length - 1 ? Math.sqrt(f * frequencies[i + 1]) : f;
    const a = Math.min(last, Math.max(1, Math.floor(lo / hzPerBin)));
    return [a, Math.min(last, Math.max(a, Math.ceil(hi / hzPerBin)))];
  });

  return {
    read() {
      try {
        analyser.getFloatFrequencyData(bins);
      } catch (_) {
        return null;
      }
      return spans.map(([a, b]) => {
        let level = -Infinity;
        for (let i = a; i <= b; i += 1) if (bins[i] > level) level = bins[i];
        return Number.isFinite(level) ? level : -200;
      });
    },
    dispose() {
      try {
        sourceNode.disconnect(analyser);
      } catch (_) {}
    },
  };
}

export default createLevelTap;
