import { resolveTrackDurationSec } from './trackDuration';
import { isMobileDevice } from '../../config/Constants';
import {
  estimatePrebufferSeconds,
  readNetworkSpeedHint,
  resolveCompressedTrackBytes,
} from './networkHint';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/**
 * Adaptive policy defaults for playback strategy resolution.
 * These values are intentionally centralized so they can be tuned without
 * touching policy flow logic.
 */
export const ADAPTIVE_POLICY_DEFAULTS = Object.freeze({
  // Duration thresholds for strategy selection.
  mobilePrebufferMaxDurationSec: 300, // 5 minutes
  desktopPrebufferMaxDurationSec: 600, // 10 minutes
  // Separate predicted-wait ceilings allow tighter mobile tuning.
  mobileMaxPredictedPrebufferWaitSec: 25,
  desktopMaxPredictedPrebufferWaitSec: 25,
  prebufferPredictionSafetyFactor: 1.2,
});

/**
 * Resolves per-device prebuffer threshold used by adaptive playback policy.
 *
 * Override path for calibration/testing:
 * - Mobile: `?adaptiveMobilePrebufferMaxSec=<seconds>`
 * - Desktop: `?adaptiveDesktopPrebufferMaxSec=<seconds>`
 *
 * Notes:
 * - This is a playback-policy threshold only.
 * - We clamp to sane bounds to avoid accidental extreme values.
 *
 * @returns threshold in seconds
 */
function resolvePrebufferThresholdSec({ mobile = false }: { mobile?: boolean; } = {}): number {
  const fallback = mobile
    ? ADAPTIVE_POLICY_DEFAULTS.mobilePrebufferMaxDurationSec
    : ADAPTIVE_POLICY_DEFAULTS.desktopPrebufferMaxDurationSec;
  const paramName = mobile ? 'adaptiveMobilePrebufferMaxSec' : 'adaptiveDesktopPrebufferMaxSec';
  try {
    if (typeof window === 'undefined') return fallback;
    const value = Number(new URLSearchParams(window.location?.search ?? '').get(paramName));
    if (!Number.isFinite(value) || value <= 0) return fallback;
    return Math.max(60, Math.min(60 * 60, Math.round(value)));
  } catch (_) {
    return fallback;
  }
}

/**
 * Resolves per-device predicted prebuffer wait threshold.
 *
 * Override path for calibration/testing:
 * - Mobile: `?adaptiveMobileMaxWaitSec=<seconds>`
 * - Desktop: `?adaptiveDesktopMaxWaitSec=<seconds>`
 *
 * @returns threshold in seconds
 */
function resolveMaxPredictedPrebufferWaitSec({ mobile = false }: { mobile?: boolean; } = {}): number {
  const fallback = mobile
    ? ADAPTIVE_POLICY_DEFAULTS.mobileMaxPredictedPrebufferWaitSec
    : ADAPTIVE_POLICY_DEFAULTS.desktopMaxPredictedPrebufferWaitSec;
  const paramName = mobile ? 'adaptiveMobileMaxWaitSec' : 'adaptiveDesktopMaxWaitSec';
  try {
    if (typeof window === 'undefined') return fallback;
    const value = Number(new URLSearchParams(window.location?.search ?? '').get(paramName));
    if (!Number.isFinite(value) || value <= 0) return fallback;
    return Math.max(2, Math.min(120, Number(value.toFixed(2))));
  } catch (_) {
    return fallback;
  }
}

function resolveIsMobile() {
  try {
    return Boolean(isMobileDevice());
  } catch (_) {
    return false;
  }
}

function urlParam(name: string) {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location?.search ?? '').get(name);
  } catch (_) {
    return null;
  }
}

/** `?stretchEngine=1` forces the stretch engine onto every voice (also forces
 *  buffered assets, so streamed tracks can be tested on it too). */
export function isStretchEngineRequested() {
  return urlParam('stretchEngine') === '1';
}

/** `?stretchEngine=0` rollout escape hatch: buffered voices fall back to the
 *  classic buffer-source sink and stretch-requiring modules degrade to their
 *  tape mappings. */
export function isStretchEngineDisabled() {
  return urlParam('stretchEngine') === '0';
}

/** `?forceSpeedLock=1` engages the speed lock unconditionally — lets the whole
 *  lock UI path be exercised off-mobile. */
function isSpeedLockForced() {
  return urlParam('forceSpeedLock') === '1';
}

/**
 * Centralized playback strategy resolver for Adaptive mode — the ONE owner of
 * the whole playback-policy decision. Returns the final `sink` the voice runs
 * on ('stretch' | 'prebuffer' | 'stream') and `shouldLockSpeed`, not just the
 * auto buffered-vs-stream verdict, so callers apply the decision rather than
 * finishing it: URL flags, the sticky user unlock (`forceBuffered`), the
 * shared-session rule (`multiplayer`), locally stored bytes (`offlineAvailable`),
 * the head instrument's requirement, and the mobile speed-lock rule all resolve HERE.
 * Pure (no side effects), so callers may also probe hypotheticals — e.g. the
 * buffered reload asks "which sink WOULD a forced-buffered resolve pick?".
 */
export function resolvePlaybackStrategy({
  profile = null,
  trackData = null,
  // Sticky user override ("Unlock speed" / "Load full track"): buffered mode
  // was explicitly requested, later re-resolves must not revert it.
  forceBuffered = false,
  // A shared session: every participant must run the SAME path, so the adaptive
  // stream/buffered split is off the table here. Passed in from the boot decision
  // (never sampled from live room state) so it stays fixed for the voice's life.
  multiplayer = false,
  // These bytes are already stored locally (a downloaded collection). Buffered is
  // not a preference here but the only path that works: streaming reads through a
  // media element issuing range requests, and a whole-response cache entry cannot
  // answer a 206 without something slicing the body — which is precisely what does
  // not exist until the service worker lands. Kept as its own input rather than
  // folded into `forceBuffered`: that one records a person's explicit choice, this
  // records a fact about where the bytes are, and a diagnostic that cannot tell
  // them apart cannot explain either.
  offlineAvailable = false,
  // The bytes are a file on this machine (the local audio library). Same reasoning as
  // `offlineAvailable`, one step further: there is no URL at all, so a media element has nothing
  // to stream from. Its own input for the same reason — the diagnostic must say which fact forced
  // the sink.
  localBytes = false,
  // What the head instrument's values need ('none' | 'buffered'): an audio player off its neutral
  // values (a pitch, reverse, a formant…) wants the decoded track.
  instrumentRequirement = 'none',
}: { profile?: Loose; trackData?: Loose; forceBuffered?: boolean; multiplayer?: boolean; offlineAvailable?: boolean; localBytes?: boolean; instrumentRequirement?: string } = {}) {
  const requested = 'adaptive';
  const autoModeEnabled = true;
  const mobile = resolveIsMobile();
  const durationSec = resolveTrackDurationSec(trackData);
  const prebufferThresholdSec = resolvePrebufferThresholdSec({ mobile });
  const hasKnownDuration = Number.isFinite(durationSec) && durationSec! > 0;
  const baseUsePrebuffer = hasKnownDuration && durationSec! <= prebufferThresholdSec;
  const assetFormat = profile?.assetFormat || 'mp3';
  const compressedBytes = resolveCompressedTrackBytes(trackData, assetFormat);
  const networkHint = readNetworkSpeedHint();
  const predictedPrebufferSec = estimatePrebufferSeconds(
    compressedBytes,
    networkHint?.mbps,
    ADAPTIVE_POLICY_DEFAULTS.prebufferPredictionSafetyFactor,
  );
  const maxPredictedPrebufferWaitSec = resolveMaxPredictedPrebufferWaitSec({ mobile });
  const predictedTooSlow = Number.isFinite(predictedPrebufferSec) &&
    predictedPrebufferSec! > maxPredictedPrebufferWaitSec;
  // An instrument that consumes the decoded track (grains, true reverse, a pitch) wants the
  // buffered path — but only when the track can actually be downloaded + decoded here. A hopeless
  // full-prebuffer attempt (hour-long track on a phone, crawling network) is worse than a streamed
  // voice with the instrument's controls visibly locked: the requirement never overrides
  // feasibility, it just records that they are blocked until an explicit unlock (the
  // buffered-reload flow) or a friendlier device.
  const requiresBuffered = instrumentRequirement === 'buffered';
  const bufferedFeasible = baseUsePrebuffer && !predictedTooSlow;
  const usePrebuffer = bufferedFeasible;

  // ——— The final decision ———
  // Buffered playback runs on the stretch engine (the default player);
  // 'prebuffer' (classic buffer-source sink) survives only behind the
  // ?stretchEngine=0 escape hatch — engine-init failure degrades inside the
  // stretch sink itself, not here. The =1 flag forces the engine even onto
  // stream-resolved tracks (it implies buffered assets).
  // A shared session always buffers, whatever the device or the track length.
  // Streaming can't hold a tempo lock and forces per-track transitions between the
  // two sinks mid-session — both of which drift participants apart. Determinism
  // beats memory economy here; a device that can't buffer is told so (the load
  // fails and reports) rather than quietly running a different path from its peers.
  const stretchDisabled = isStretchEngineDisabled();
  const wantsBuffered = forceBuffered || usePrebuffer || multiplayer || offlineAvailable || localBytes;
  const sink = !stretchDisabled && (wantsBuffered || isStretchEngineRequested())
    ? 'stretch'
    : (wantsBuffered ? 'prebuffer' : 'stream');
  // An instrument requirement that won't actually be met on the decided sink:
  // computed against the SINK (not raw feasibility) so the force flag and the
  // sticky unlock clear the block exactly when they change the outcome.
  const requirementBlocked = requiresBuffered && sink === 'stream';
  // The mobile speed lock exists because a streaming media element can't
  // change rate reliably there; buffered/engine sinks are never locked.
  const speedLockForced = isSpeedLockForced();
  const shouldLockSpeed = speedLockForced || (sink === 'stream' && mobile);
  const speedLockReason = shouldLockSpeed
    ? (speedLockForced ? 'force-speed-lock-param' : 'mobile-stream')
    : null;
  // NOTE: an EXPLICIT user unlock (the buffered-reload flow) is deliberately
  // NOT gated here — the user always gets the attempt, whatever the device or
  // duration; a failed load reverts to streaming and reports.

  return {
    // The AUTO policy verdict before overrides — diagnostics only. Consumers
    // act on `sink`.
    strategy: usePrebuffer ? 'prebuffer' : 'stream',
    sink,
    shouldLockSpeed,
    speedLockReason,
    autoModeEnabled,
    requested,
    requiresBuffered,
    bufferedFeasible,
    requirementBlocked,
    safety: null,
    multiplayer,
    mobile,
    durationSec: hasKnownDuration ? durationSec : null,
    networkHintMbps: networkHint?.mbps ?? null,
    compressedBytes: compressedBytes ?? null,
    predictedPrebufferSec: Number.isFinite(predictedPrebufferSec)
      ? Number(predictedPrebufferSec!.toFixed(2))
      : null,
    maxPredictedPrebufferWaitSec,
    prebufferThresholdSec,
    longForm: hasKnownDuration ? durationSec! >= prebufferThresholdSec : null,
    longFormThresholdSec: prebufferThresholdSec,
    offlineAvailable,
    localBytes,
    reason: localBytes
      ? 'local-bytes-forced-buffered'
      : offlineAvailable && !usePrebuffer
      ? 'offline-bytes-forced-buffered'
      : multiplayer && !usePrebuffer
      ? 'multiplayer-forced-buffered'
      : requirementBlocked
      ? 'engine-requirement-blocked-stream'
      : requiresBuffered && usePrebuffer
      ? 'instrument-requires-prebuffer'
      : predictedTooSlow
      ? (mobile ? 'mobile-predicted-slow-stream' : 'desktop-predicted-slow-stream')
      : usePrebuffer
      ? (mobile ? 'mobile-duration-prebuffer' : 'desktop-duration-prebuffer')
      : (hasKnownDuration
        ? (mobile ? 'mobile-duration-stream' : 'desktop-duration-stream')
        : (mobile ? 'mobile-unknown-duration-stream' : 'desktop-unknown-duration-stream')),
  };
}

export default resolvePlaybackStrategy;
