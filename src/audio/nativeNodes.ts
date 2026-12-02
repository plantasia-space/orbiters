/**
 * The few nodes and param moves the app builds beyond plain gains, on whatever context they are
 * handed. Nothing here imports the boot module, so the bench (and anything else with its own
 * context) can use them without building the app's `AudioContext` as a side effect. The clock and
 * the unlock, which need the app's context, live in `nativeAudio.ts`.
 */

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Cancel what is scheduled on `param` from `at` on, and keep the param at the value it has at `at`,
 * so a ramp scheduled next starts from there.
 *
 * Firefox has no `cancelAndHoldAtTime`. There, `cancelScheduledValues(at)` would drop a ramp already
 * under way, and `param.value` is the value now, not at `at`. So the param is frozen NOW instead:
 * what plays now is held until `at`. A ramp in flight stops where it is (for at most the look-ahead)
 * rather than jumping.
 */
export function holdParamAt(param: AudioParam, at: number, now: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(at);
    return;
  }
  const from = Math.min(now, at);
  // Read before the cancel: once a ramp is cancelled, the value reads as where it started.
  const held = param.value;
  param.cancelScheduledValues(from);
  param.setValueAtTime(held, from);
  if (at > from) param.setValueAtTime(held, at);
}

/**
 * The output limiter: the settings of the `Tone.Limiter` it replaces, which was this same native
 * node underneath — a compressor at ratio 20, attack 3 ms, release 10 ms, and the compressor's
 * default soft knee of 30 dB (the Limiter never set one).
 */
export function createLimiter(context: BaseAudioContext, thresholdDb: number): DynamicsCompressorNode {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = thresholdDb;
  limiter.ratio.value = 20;
  limiter.knee.value = 30;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.01;
  return limiter;
}

export interface RmsMeter {
  /** Connect what to measure here. */
  readonly input: AudioNode;
  /** The smoothed RMS level, linear (1 = full scale). */
  read(): number;
  dispose(): void;
}

/**
 * The main output meter: RMS of the left channel over a 256-sample window, falling by `smoothing` per
 * read. That is what the Tone meter it replaces read (one channel, split off the stereo signal), so
 * the visuals driven by it move as before.
 */
export function createRmsMeter(context: BaseAudioContext, { smoothing = 0.8 } = {}): RmsMeter {
  const input = context.createChannelSplitter(2);
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0;
  input.connect(analyser, 0);
  const samples = new Float32Array(analyser.fftSize);
  let rms = 0;
  return {
    input,
    read() {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
      rms = Math.max(Math.sqrt(sum / samples.length), rms * smoothing);
      return rms;
    },
    dispose() {
      try { input.disconnect(); } catch { /* already gone */ }
      try { analyser.disconnect(); } catch { /* already gone */ }
    },
  };
}
