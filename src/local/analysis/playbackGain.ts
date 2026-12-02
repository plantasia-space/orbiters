/**
 * @file src/local/analysis/playbackGain.ts
 * @description The backend's `playbackGainDb` rule, verbatim (spore `audioProcess.js`,
 * `computePlaybackGain`): nudge into the −23…−12 LUFS window, never above what the true peak allows.
 *
 * Copied rather than shared because the two run on different sides of the network and the rule
 * is eleven lines; the parity test pins them to each other.
 */
export function computePlaybackGain(
  lufs: number | null | undefined,
  truePeakDb: number | null | undefined,
): { playbackGainDb: number | null; maxAllowableGainDb: number | null } {
  if (typeof lufs !== 'number' || !Number.isFinite(lufs)) return { playbackGainDb: null, maxAllowableGainDb: null };
  const targetLow = -23;
  const targetHigh = -12;
  let desiredGain = 0;
  if (lufs < targetLow) {
    desiredGain = targetLow - lufs;
  } else if (lufs > targetHigh) {
    desiredGain = targetHigh - lufs;
  }
  let maxAllowableGainDb: number | null = null;
  if (typeof truePeakDb === 'number' && Number.isFinite(truePeakDb)) {
    maxAllowableGainDb = Math.max(0, -truePeakDb);
    if (desiredGain > maxAllowableGainDb) {
      desiredGain = maxAllowableGainDb;
    }
  }
  return {
    playbackGainDb: Number.isFinite(desiredGain) ? desiredGain : null,
    maxAllowableGainDb,
  };
}
