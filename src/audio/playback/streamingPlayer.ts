/**
 * @file playback/streamingPlayer.ts
 * @description HTMLMediaElement-backed streaming playback controller.
 */

import { isGatedMediaUrl, resolveMediaLink } from '../../api/mediaGate';
import { getRoomGrantHeaders } from '../../room/roomGrant';
import { isMobileDevice } from '../../config/Constants';
import { resolveTrackDurationMs } from './trackDuration';
import { writeNetworkSpeedSample } from './networkHint';
import { losslessFallbackSource, registerStableAudioProxyFailure, resolvePlaybackAudioSource } from './audioAssetSource';
import { normalizeLoopRange } from './loopRange';
import { PlaybackListenerSet } from './listenerSet';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;
// The bundler replaces `process.env.NODE_ENV` at build time; the browser program has no Node types.
declare const process: { env: { NODE_ENV?: string } };

const INITIAL_BUFFER_DESKTOP_MS = 2500;
const INITIAL_BUFFER_MOBILE_MS = 5000;
const RUNTIME_BUFFER_BASE_MS = 2500;
const MIN_BUFFER_TIMEOUT_MS = 15000;
const DEFAULT_RATE_THROTTLE_MS = 45;
const MIN_RATE_THROTTLE_MS = 24;
const MAX_RATE_THROTTLE_MS = 90;

// What an HTMLMediaElement will actually accept as a playback rate. Outside this band the
// assignment THROWS (Chrome raises NotSupportedError below 1/16 or above 16) rather than clamping.
// The effect modules express "stopped" as a rate approaching zero — a speed-and-reverse knob has a
// true stop where its rate crosses 0 — and this sink simply cannot play that: it holds at the
// slowest rate the element supports. Reverse is refused the same way (see setPlaybackReverse); a
// streaming sink says what it cannot do rather than throwing.
const MIN_MEDIA_PLAYBACK_RATE = 0.0625;
const MAX_MEDIA_PLAYBACK_RATE = 16;

/** The nearest rate this sink can actually play. Non-finite input falls back to normal speed. */
function clampToMediaPlaybackRate(rate: Loose) {
  const numeric = Number(rate);
  if (!Number.isFinite(numeric)) return 1;
  return Math.min(MAX_MEDIA_PLAYBACK_RATE, Math.max(MIN_MEDIA_PLAYBACK_RATE, numeric));
}

export class StreamingPlayer {
  declare _rateControlConfig: { throttleMs: number; deadband: number; maxSlewPerSecond: number; };
  declare _rateLastAppliedAtMs: number;
  declare _ratePendingTarget: Loose;
  declare _rateControlTimer: Loose;
  declare _loopCheckAnimationFrame: Loose;
  declare _loopCheckInterval: Loose;
  declare _boundHandlers: Loose;
  declare _bufferedAheadMs: number;
  declare _isBuffering: boolean;
  declare _bufferingListeners: PlaybackListenerSet;
  declare _stopListeners: PlaybackListenerSet;
  declare _contextStarted: boolean;
  declare _currentAssetSourceKey: Loose;
  declare _currentAssetUrl: Loose;
  declare assetFormatPreference: string;
  declare decodeStrategy: string;
  declare _rateRefusalReported: boolean;
  declare isReversed: boolean;
  declare _speedControlLocked: boolean;
  declare playbackRate: number;
  declare loopEnabled: boolean;
  declare loopRange: Loose;
  declare basePositionMs: number;
  declare currentOffsetMs: number;
  declare durationMs: number;
  declare _isPlaying: boolean;
  declare isLoaded: boolean;
  declare explicitInputNode: Loose;
  declare mediaElementSource: Loose;
  declare audio: Loose;
  declare audioPort: Loose;
  declare performanceProfile: Loose;
  declare userManager: Loose;
  declare trackData: Loose;
  constructor({ trackData, userManager, performanceProfile }: { trackData?: Loose; userManager?: Loose; performanceProfile?: Loose } = {}) {
    this.trackData = trackData;
    this.userManager = userManager;
    this.performanceProfile = performanceProfile || null;

    this.audioPort = null;
    this.audio = null;
    this.mediaElementSource = null;
    this.explicitInputNode = null;

    this.isLoaded = false;
    this._isPlaying = false;
    this.durationMs = resolveTrackDurationMs(trackData);
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this.loopRange = null;
    this.loopEnabled = false;
    this.playbackRate = 1;
    this._speedControlLocked = false;
    this.isReversed = false;
    // Latches while the media element is refusing rates, so the refusal is reported once per run.
    this._rateRefusalReported = false;
    this.decodeStrategy = 'stream';
    this.assetFormatPreference = 'mp3';
    this._currentAssetUrl = null;
    this._currentAssetSourceKey = null;
    this._contextStarted = false;
    this._stopListeners = new PlaybackListenerSet('[StreamingPlayer] stop listener error');
    this._bufferingListeners = new PlaybackListenerSet('[StreamingPlayer] buffering listener error');
    this._isBuffering = false;
    this._bufferedAheadMs = 0;
    this._boundHandlers = null;
    this._loopCheckInterval = null;
    this._loopCheckAnimationFrame = null;
    this._rateControlTimer = null;
    this._ratePendingTarget = null;
    this._rateLastAppliedAtMs = 0;
    this._rateControlConfig = this._resolveRateControlConfig(performanceProfile);

    this.setPerformanceProfile(performanceProfile);
  }

  setPerformanceProfile(profile: Loose = null) {
    this.performanceProfile = profile && typeof profile === 'object' ? { ...profile } : null;
    const assetFormat = String(this.performanceProfile?.assetFormat || '').toLowerCase();
    this.assetFormatPreference = assetFormat === 'pcm' ? 'pcm' : 'mp3';
    this._rateControlConfig = this._resolveRateControlConfig(this.performanceProfile);
  }

  _resolveRateControlConfig(profile: Loose = null) {
    const key = String(profile?.key || '').toUpperCase();
    const feedbackThrottleMs = Number(profile?.feedbackThrottleMs);
    const modSmoothingMs = Number(profile?.effectQuality?.modSmoothingMs);
    const mergedThrottle = Number.isFinite(modSmoothingMs) && modSmoothingMs > 0
      ? modSmoothingMs
      : feedbackThrottleMs;
    const throttleMs = Math.max(
      MIN_RATE_THROTTLE_MS,
      Math.min(
        MAX_RATE_THROTTLE_MS,
        Number.isFinite(mergedThrottle) && mergedThrottle > 0 ? mergedThrottle : DEFAULT_RATE_THROTTLE_MS,
      ),
    );

    // Lower deadband + higher slew for high-quality presets to keep responsiveness.
    if (key === 'HIGH') {
      return { throttleMs, deadband: 0.008, maxSlewPerSecond: 10.0 };
    }
    if (key === 'LOW') {
      return { throttleMs, deadband: 0.016, maxSlewPerSecond: 6.0 };
    }
    return { throttleMs, deadband: 0.012, maxSlewPerSecond: 8.0 };
  }

  _applyPlaybackProperties() {
    if (!this.audio) return;
    // Same clamp as setPlaybackRate, so "the rate we report is the rate we play" holds by
    // construction on every path into the element rather than because only one writer happens to
    // clamp today.
    const rate = clampToMediaPlaybackRate(this.playbackRate);
    this.playbackRate = rate;
    this._applyAudioPlaybackRate(rate);
  }

  _nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  _getAppliedPlaybackRate() {
    const applied = Number(this.audio?.playbackRate);
    if (Number.isFinite(applied) && applied > 0) return applied;
    const fallback = Number(this.playbackRate);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 1;
  }

  _applyAudioPlaybackRate(rate: Loose) {
    if (!this.audio) return;
    const supported = clampToMediaPlaybackRate(rate);
    try {
      this.audio.playbackRate = supported;
    } catch (error) {
      // Browsers disagree on the exact bounds, so the clamp above is a best guess rather than a
      // guarantee. A rejected rate must not propagate: this is reached while an effect slot applies
      // its initial value, and a throw there aborted the whole slot — the effect then silently never
      // configured, reported only as "[EffectsRack] Failed to apply initial value".
      //
      // Reported ONCE per run of refusals. An LFO or an effect driving speed calls this many times a
      // second, so on a browser whose real bounds are narrower than assumed, logging every refusal
      // would flood the console and do string work on a hot path — the opposite of the point.
      if (!this._rateRefusalReported) {
        this._rateRefusalReported = true;
        console.warn('[StreamingPlayer] Media element refused a playback rate', { rate, supported, error });
      }
      return;
    }
    this._rateRefusalReported = false;
    this._rateLastAppliedAtMs = this._nowMs();
  }

  _clearRateControlTimer() {
    if (this._rateControlTimer) {
      clearTimeout(this._rateControlTimer);
      this._rateControlTimer = null;
    }
  }

  _scheduleRateControlFlush(delayMs = 0) {
    this._clearRateControlTimer();
    const delay = Math.max(0, Number(delayMs) || 0);
    this._rateControlTimer = setTimeout(() => {
      this._rateControlTimer = null;
      this._flushPendingPlaybackRate({ force: false });
    }, delay);
  }

  _flushPendingPlaybackRate({ force = false }: { force?: boolean } = {}) {
    if (!this.audio) return;
    if (!Number.isFinite(this._ratePendingTarget)) return;

    const target = clampToMediaPlaybackRate(this._ratePendingTarget);
    const config = this._rateControlConfig || this._resolveRateControlConfig(this.performanceProfile);
    const current = this._getAppliedPlaybackRate();
    const nowMs = this._nowMs();
    const elapsedMs = Math.max(0, nowMs - (this._rateLastAppliedAtMs || 0));
    const throttleMs = Math.max(MIN_RATE_THROTTLE_MS, Number(config?.throttleMs) || DEFAULT_RATE_THROTTLE_MS);
    const deadband = Math.max(0, Number(config?.deadband) || 0);
    const maxSlewPerSecond = Math.max(0.25, Number(config?.maxSlewPerSecond) || 8.0);

    let next = target;
    const delta = target - current;
    const absDelta = Math.abs(delta);

    if (!force) {
      if (absDelta <= deadband) {
        this._ratePendingTarget = null;
        return;
      }

      const effectiveElapsedSec = Math.max(elapsedMs, throttleMs) / 1000;
      const maxDelta = maxSlewPerSecond * effectiveElapsedSec;
      if (absDelta > maxDelta) {
        next = current + Math.sign(delta) * maxDelta;
      }
    }

    this._applyAudioPlaybackRate(next);

    if (!force && Math.abs(target - next) > deadband) {
      this._scheduleRateControlFlush(throttleMs);
      return;
    }

    this._ratePendingTarget = null;
  }

  _applyPitchPreservationPolicy() {
    if (!this.audio) return;
    const preservePitch = false;
    try {
      if ('preservesPitch' in this.audio) {
        this.audio.preservesPitch = preservePitch;
      }
      if ('webkitPreservesPitch' in this.audio) {
        this.audio.webkitPreservesPitch = preservePitch;
      }
      if ('mozPreservesPitch' in this.audio) {
        this.audio.mozPreservesPitch = preservePitch;
      }
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        console.warn('[StreamingPlayer] Failed to set pitch preservation policy:', error);
      }
    }
  }

  /** What actually plays the track: a media element (tape only, no pitch or character). */
  getBackend() {
    return 'stream';
  }

  getDecodeStrategy() {
    return this.decodeStrategy;
  }

  _resolvePreferredAssetUrl() {
    return resolvePlaybackAudioSource(this.trackData, {
      assetFormatPreference: this.assetFormatPreference,
    });
  }

  _connectToCurrentInput() {
    if (!this.mediaElementSource) return;
    try {
      this.mediaElementSource.disconnect();
    } catch (_) {}

    const inputNode = this.explicitInputNode;
    if (inputNode) {
      try {
        this.mediaElementSource.connect(inputNode);
        return;
      } catch (error) {
        console.warn('[StreamingPlayer] Failed to connect media source to rack input.', error);
      }
    }

    // No input yet (or it refused the edge): straight to the speakers, so the track is still heard.
    const fallbackDestination = this.audioPort?.context?.destination ?? null;
    if (fallbackDestination) {
      try {
        this.mediaElementSource.connect(fallbackDestination);
      } catch (error) {
        console.warn('[StreamingPlayer] Failed to connect media source fallback destination.', error);
      }
    }
  }

  _attachAudioHandlers() {
    if (!this.audio || this._boundHandlers) return;
    this._boundHandlers = {
      ended: () => {
        if (this.loopEnabled && this.loopRange) {
          this.audio.currentTime = this.loopRange.start / 1000;
          this.currentOffsetMs = this.loopRange.start;
          this.basePositionMs = this.loopRange.start;
          this.audio.play().then(() => {
            this._isPlaying = true;
            this._startLoopChecker();
          }).catch((error: Loose) => {
            this._isPlaying = false;
            this._stopLoopChecker();
            console.warn('[StreamingPlayer] Failed to restart loop after ended event.', error);
            this._notifyStopListeners({ reason: 'ended' });
          });
          return;
        }
        this._isPlaying = false;
        this._stopLoopChecker();
        this._emitBufferingState(false, { reason: 'ended' });
        this.currentOffsetMs = this.loopRange?.start ?? 0;
        this.basePositionMs = this.currentOffsetMs;
        this._notifyStopListeners({ reason: 'ended' });
      },
      pause: () => {
        this._isPlaying = false;
        this._stopLoopChecker();
        this._emitBufferingState(false, { reason: 'pause' });
        this.currentOffsetMs = this.getCurrentPositionMs();
        this.basePositionMs = this.currentOffsetMs;
      },
      timeupdate: () => {
        this.currentOffsetMs = this.getCurrentPositionMs();
        this._refreshBufferedAhead();
        this._enforceLoopRange();
      },
      progress: () => {
        this._refreshBufferedAhead();
      },
      waiting: () => {
        this._emitBufferingState(true, { reason: 'waiting' });
      },
      stalled: () => {
        this._emitBufferingState(true, { reason: 'stalled' });
      },
      canplay: () => {
        this._refreshBufferedAhead();
        this._emitBufferingState(false, { reason: 'canplay' });
      },
      canplaythrough: () => {
        this._refreshBufferedAhead();
        this._emitBufferingState(false, { reason: 'canplaythrough' });
      },
      playing: () => {
        this._refreshBufferedAhead();
        this._emitBufferingState(false, { reason: 'playing' });
      },
      seeked: () => {
        this._refreshBufferedAhead();
        const ready = this.audio?.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
        this._emitBufferingState(!ready, { reason: 'seeked' });
      },
    };
    this.audio.addEventListener('ended', this._boundHandlers.ended);
    this.audio.addEventListener('pause', this._boundHandlers.pause);
    this.audio.addEventListener('timeupdate', this._boundHandlers.timeupdate);
    this.audio.addEventListener('progress', this._boundHandlers.progress);
    this.audio.addEventListener('waiting', this._boundHandlers.waiting);
    this.audio.addEventListener('stalled', this._boundHandlers.stalled);
    this.audio.addEventListener('canplay', this._boundHandlers.canplay);
    this.audio.addEventListener('canplaythrough', this._boundHandlers.canplaythrough);
    this.audio.addEventListener('playing', this._boundHandlers.playing);
    this.audio.addEventListener('seeked', this._boundHandlers.seeked);
  }

  _detachAudioHandlers() {
    if (!this.audio || !this._boundHandlers) return;
    this.audio.removeEventListener('ended', this._boundHandlers.ended);
    this.audio.removeEventListener('pause', this._boundHandlers.pause);
    this.audio.removeEventListener('timeupdate', this._boundHandlers.timeupdate);
    this.audio.removeEventListener('progress', this._boundHandlers.progress);
    this.audio.removeEventListener('waiting', this._boundHandlers.waiting);
    this.audio.removeEventListener('stalled', this._boundHandlers.stalled);
    this.audio.removeEventListener('canplay', this._boundHandlers.canplay);
    this.audio.removeEventListener('canplaythrough', this._boundHandlers.canplaythrough);
    this.audio.removeEventListener('playing', this._boundHandlers.playing);
    this.audio.removeEventListener('seeked', this._boundHandlers.seeked);
    this._boundHandlers = null;
  }

  _refreshBufferedAhead() {
    this._bufferedAheadMs = this._computeBufferedAheadMs();
    return this._bufferedAheadMs;
  }

  _resolveRateAwareThresholdMs(baseThresholdMs: Loose) {
    const base = Math.max(250, Number(baseThresholdMs) || 0);
    const rate = Math.max(1, this._getAppliedPlaybackRate());
    return Math.round(base * rate);
  }

  _resolveInitialBufferThresholdMs() {
    const base = isMobileDevice() ? INITIAL_BUFFER_MOBILE_MS : INITIAL_BUFFER_DESKTOP_MS;
    return this._resolveRateAwareThresholdMs(base);
  }

  _resolveRuntimeBufferThresholdMs() {
    return this._resolveRateAwareThresholdMs(RUNTIME_BUFFER_BASE_MS);
  }

  _computeBufferedAheadMs() {
    if (!this.audio || !this.audio.buffered) {
      return 0;
    }
    const current = Number(this.audio.currentTime) || 0;
    const ranges = this.audio.buffered;
    for (let i = 0; i < ranges.length; i += 1) {
      const start = Number(ranges.start(i));
      const end = Number(ranges.end(i));
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        continue;
      }
      if (current >= start && current <= end) {
        return Math.max(0, (end - current) * 1000);
      }
    }
    return 0;
  }

  _emitBufferingState(isBuffering: Loose, { reason = 'runtime' }: { reason?: string } = {}) {
    const next = Boolean(isBuffering);
    const bufferedAheadMs = this._refreshBufferedAhead();
    const changed = this._isBuffering !== next;
    this._isBuffering = next;
    if (!changed && !next) {
      return;
    }
    const payload = {
      isBuffering: next,
      bufferedAheadMs,
      readyState: Number(this.audio?.readyState) || 0,
      reason,
      timestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
    this._bufferingListeners.notify(payload);
  }

  async init({ audioPort }: Loose) {
    this.audioPort = audioPort;
    if (!this.audioPort?.context) {
      throw new Error('[StreamingPlayer] an audio context is required.');
    }


    if (!this.audio) {
      this.audio = new Audio();
      this.audio.crossOrigin = 'anonymous';
      this.audio.preload = 'auto';
      this._applyPitchPreservationPolicy();
    }

    if (!this.mediaElementSource) {
      this.mediaElementSource = this.audioPort.context.createMediaElementSource(this.audio);
    }

    this._connectToCurrentInput();

    this._attachAudioHandlers();
    this._applyPlaybackProperties();
  }

  async _ensureContextStarted() {
    if (this._contextStarted) return;
    await this.audioPort.start();
    this._contextStarted = true;
  }

  async _waitForCanPlay(timeoutMs = 12000) {
    if (!this.audio) return;
    if (this.audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      let timeoutId: Loose = null;
      const cleanup = () => {
        if (!this.audio) return;
        this.audio.removeEventListener('canplay', onReady);
        this.audio.removeEventListener('error', onError);
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
      };
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('[StreamingPlayer] Failed to buffer audio stream.'));
      };
      this.audio.addEventListener('canplay', onReady, { once: true });
      this.audio.addEventListener('error', onError, { once: true });
      timeoutId = setTimeout(() => {
        cleanup();
        if (this.audio && this.audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
          resolve();
        } else {
          reject(new Error('[StreamingPlayer] canplay timeout.'));
        }
      }, Math.max(1000, timeoutMs));
    });
  }

  async _waitForMinBuffer({ thresholdMs = null, reason = 'min-buffer' }: { thresholdMs?: Loose; reason?: string } = {}) {
    if (!this.audio) return;
    const threshold = Number.isFinite(Number(thresholdMs))
      ? Math.max(250, Number(thresholdMs))
      : this._resolveInitialBufferThresholdMs();
    const buffered = this._computeBufferedAheadMs();
    if (buffered >= threshold) return;

    this._emitBufferingState(true, { reason });

    await new Promise<void>((resolve) => {
      let timeoutId: Loose = null;
      let intervalId: Loose = null;

      const check = () => {
        if (!this.audio || this._computeBufferedAheadMs() >= threshold) {
          cleanup();
          resolve();
        }
      };

      const cleanup = () => {
        if (timeoutId) { clearTimeout(timeoutId); timeoutId = null; }
        if (intervalId) { clearInterval(intervalId); intervalId = null; }
        if (this.audio) {
          this.audio.removeEventListener('progress', check);
          this.audio.removeEventListener('canplaythrough', check);
        }
      };

      this.audio.addEventListener('progress', check);
      this.audio.addEventListener('canplaythrough', check);
      // Fallback poll for browsers that fire progress events infrequently
      intervalId = setInterval(check, 250);
      timeoutId = setTimeout(() => { cleanup(); resolve(); }, MIN_BUFFER_TIMEOUT_MS);
    });
  }

  _captureNetworkHintFromConnectionApi() {
    try {
      if (typeof navigator === 'undefined') return false;
      const connection = (navigator as Loose).connection || (navigator as Loose).mozConnection || (navigator as Loose).webkitConnection;
      const downlinkMbps = Number(connection?.downlink);
      if (!Number.isFinite(downlinkMbps) || downlinkMbps <= 0) return false;
      return Boolean(writeNetworkSpeedSample(downlinkMbps));
    } catch (_) {
      return false;
    }
  }

  _captureNetworkHintFromResourceTiming(audioURL: Loose, loadStartedAtMs: Loose = null) {
    try {
      if (typeof performance === 'undefined' || typeof performance.getEntriesByName !== 'function') {
        return false;
      }
      const entries = performance.getEntriesByName(audioURL);
      if (!Array.isArray(entries) || entries.length === 0) {
        return false;
      }
      const startFloor = Number.isFinite(loadStartedAtMs) ? Number(loadStartedAtMs) - 5 : null;
      const entry = [...entries]
        .reverse()
        .find((candidate) => {
          if (!candidate || candidate.entryType !== 'resource') return false;
          if (startFloor === null) return true;
          const startedAt = Number(candidate.startTime);
          return Number.isFinite(startedAt) && startedAt >= startFloor;
        });
      if (!entry) {
        return false;
      }
      const bytes = Number((entry as PerformanceResourceTiming).transferSize) || Number((entry as PerformanceResourceTiming).encodedBodySize) || Number((entry as PerformanceResourceTiming).decodedBodySize);
      const durationSec = Number(entry.duration) / 1000;
      if (!Number.isFinite(bytes) || bytes <= 0 || !Number.isFinite(durationSec) || durationSec <= 0) {
        return false;
      }
      const mbps = (bytes * 8) / (durationSec * 1_000_000);
      return Boolean(writeNetworkSpeedSample(mbps));
    } catch (_) {
      return false;
    }
  }

  async load() {
    if (!this.audio) {
      throw new Error('[StreamingPlayer] Player not initialised.');
    }
    if (this.isLoaded) return;

    const audioSource = this._resolvePreferredAssetUrl();
    if (!audioSource?.url) {
      throw new Error('[StreamingPlayer] No audio file URL provided.');
    }
    try {
      await this._loadFromSource(audioSource);
    } catch (error) {
      // A refused WAV plays as the MP3 instead of failing the track. An <audio> element never
      // shows the status, so any failed WAV load gets one MP3 retry, for this track only (the
      // server already tells a plan without the WAV that there is none). A player disposed
      // meanwhile has nothing to retry on: the original failure stands.
      const retry = losslessFallbackSource(this.trackData, audioSource, error);
      if (!retry || !this.audio) throw error;
      await this._loadFromSource(retry);
    }
  }

  async _loadFromSource(audioSource: Loose) {

    const candidateUrls = [...new Set([audioSource.url, audioSource.fallbackUrl].filter(Boolean))];
    let lastError: Loose = null;

    for (const candidateUrl of candidateUrls) {
      const loadStartedAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      // The stable proxy and every media-gate address authorize per request and answer with a
      // link to the file: the link is asked with the login and the element reads it without one
      // (a credentialed element cannot follow the redirect to storage); the browser then keeps the
      // file under that stable link.
      const isStableCandidate = candidateUrl === audioSource.stableUrl || isGatedMediaUrl(candidateUrl);
      let link: string | null = null;
      if (isStableCandidate) {
        try {
          link = await resolveMediaLink(candidateUrl, { headers: getRoomGrantHeaders() });
        } catch (error) {
          registerStableAudioProxyFailure(audioSource, error);
          lastError = error;
          continue;
        }
        if (!this.audio) throw new Error('[StreamingPlayer] Player disposed while loading.');
      }
      // No link: an API not yet answering with links sends the file itself.
      const desiredCrossOrigin = isStableCandidate && !link ? 'use-credentials' : 'anonymous';

      if (
        candidateUrl !== this._currentAssetUrl ||
        audioSource.identityKey !== this._currentAssetSourceKey ||
        this.audio.crossOrigin !== desiredCrossOrigin
      ) {
        const src = link || candidateUrl;
        this.audio.crossOrigin = desiredCrossOrigin;
        this.audio.src = src;
        this._currentAssetUrl = candidateUrl;
        this._currentAssetSourceKey = audioSource.identityKey || candidateUrl;
        this.audio.load();
      }

      this._emitBufferingState(true, { reason: 'load-start' });

      try {
        await this._waitForCanPlay();
        await this._waitForMinBuffer({ reason: 'min-buffer-initial' });
        this._emitBufferingState(false, { reason: 'load-ready' });

        const mediaDurationSec = Number(this.audio.duration);
        if (Number.isFinite(mediaDurationSec) && mediaDurationSec > 0) {
          this.durationMs = mediaDurationSec * 1000;
        } else {
          this.durationMs = resolveTrackDurationMs(this.trackData);
        }

        this.currentOffsetMs = 0;
        this.basePositionMs = 0;
        this.isLoaded = true;
        this._normalizeStoredLoopRange();
        this._applyPlaybackProperties();
        const sampledFromResource = this._captureNetworkHintFromResourceTiming(candidateUrl, loadStartedAtMs);
        if (!sampledFromResource) {
          this._captureNetworkHintFromConnectionApi();
        }
        return;
      } catch (error) {
        if (isStableCandidate) {
          registerStableAudioProxyFailure(audioSource, error);
        }
        lastError = error;
        this._emitBufferingState(false, { reason: 'load-failed' });
      }
    }

    throw lastError || new Error('[StreamingPlayer] Failed to load audio source.');
  }

  async triggerPlay() {
    if (!this.audio) return;
    if (!this.isLoaded) {
      await this.load();
    }
    await this._ensureContextStarted();
    this._applyPlaybackProperties();
    this._normalizeStoredLoopRange();

    if (Number.isFinite(this.currentOffsetMs) && this.currentOffsetMs >= 0) {
      const targetTime = this.currentOffsetMs / 1000;
      if (Math.abs((this.audio.currentTime || 0) - targetTime) > 0.02) {
        this.audio.currentTime = targetTime;
      }
    }

    await this.audio.play();
    this._isPlaying = true;
    this.basePositionMs = this.currentOffsetMs;

    // Start high-frequency loop checker for precise looping
    if (this.loopEnabled && this.loopRange) {
      this._startLoopChecker();
    }
  }

  async resumeAfterInterruption() {
    if (!this.audio) return false;
    await this._ensureContextStarted();
    this._applyPlaybackProperties();

    if (!this._isPlaying && !this.audio.paused) {
      this._isPlaying = true;
    }

    if (!this._isPlaying) {
      return false;
    }

    if (!this.audio.paused) {
      this._refreshBufferedAhead();
      return true;
    }

    try {
      await this.audio.play();
      this._isPlaying = true;
      this._refreshBufferedAhead();
      if (this.loopEnabled && this.loopRange) {
        this._startLoopChecker();
      }
      return true;
    } catch (error) {
      console.warn('[StreamingPlayer] Failed to resume after interruption.', error);
      return false;
    }
  }

  async pause() {
    if (!this.audio) return;
    this.currentOffsetMs = this.getCurrentPositionMs();
    this.basePositionMs = this.currentOffsetMs;
    this.audio.pause();
    this._isPlaying = false;
    this._stopLoopChecker();
  }

  async triggerStop() {
    if (!this.audio) return;
    this._stopLoopChecker();
    this.audio.pause();
    this._emitBufferingState(false, { reason: 'stop' });
    this.audio.currentTime = 0;
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this._isPlaying = false;
    this._notifyStopListeners({ reason: 'stop' });
  }

  async setPosition(ms: number) {
    if (!this.audio) return;
    const max = this.durationMs || Number(this.audio.duration || 0) * 1000 || ms;
    const clamped = Math.max(0, Math.min(Number(ms) || 0, max));
    this.currentOffsetMs = clamped;
    this.basePositionMs = clamped;
    this.audio.currentTime = clamped / 1000;
  }

  _getLoopDurationLimitMs() {
    const mediaDurationMs = Number(this.audio?.duration || 0) * 1000;
    if (Number.isFinite(mediaDurationMs) && mediaDurationMs > 0) {
      return mediaDurationMs;
    }
    return Number.isFinite(this.durationMs) && this.durationMs > 0 ? this.durationMs : null;
  }

  _normalizeLoopRange(startMs: Loose, endMs: Loose) {
    return normalizeLoopRange(startMs, endMs, {
      durationMs: this._getLoopDurationLimitMs(),
    });
  }

  _normalizeStoredLoopRange() {
    if (!this.loopRange) return;

    const normalized = this._normalizeLoopRange(this.loopRange.start, this.loopRange.end);
    if (!normalized) {
      this.loopRange = null;
      this.loopEnabled = false;
      this._stopLoopChecker();
      return;
    }

    this.loopRange = normalized;
    if (this._isPlaying && this.loopEnabled) {
      this._startLoopChecker();
    }
  }

  setLoopRange(startMs: Loose, endMs: Loose, { active = true }: { active?: boolean } = {}) {
    const normalized = this._normalizeLoopRange(startMs, endMs);
    if (!normalized) {
      this.loopRange = null;
      this.loopEnabled = false;
      this._stopLoopChecker();
      return;
    }

    this.loopRange = normalized;
    this.loopEnabled = Boolean(active);

    // Restart loop checker if currently playing
    if (this._isPlaying && this.loopEnabled) {
      this._startLoopChecker();
    } else {
      this._stopLoopChecker();
    }
  }

  setLoopEnabled(enabled: boolean) {
    this.loopEnabled = Boolean(enabled) && Boolean(this.loopRange);
    if (this._isPlaying && this.loopEnabled) {
      this._startLoopChecker();
      return;
    }
    this._stopLoopChecker();
  }

  clearLoop() {
    this.loopRange = null;
    this.loopEnabled = false;
    this._stopLoopChecker();
  }

  _enforceLoopRange() {
    if (!this.audio || !this.loopEnabled || !this.loopRange || !this._isPlaying) return;
    if (this.isReversed) {
      return;
    }
    const timeMs = (this.audio.currentTime || 0) * 1000;
    // Use a small threshold (50ms) to catch the loop point more reliably
    if (timeMs >= this.loopRange.end - 50) {
      this.audio.currentTime = this.loopRange.start / 1000;
      this.currentOffsetMs = this.loopRange.start;
      this.basePositionMs = this.loopRange.start;
    }
  }

  _startLoopChecker() {
    this._stopLoopChecker();
    if (!this.loopEnabled || !this.loopRange || this.isReversed) {
      return;
    }

    // Use requestAnimationFrame for more frequent loop checks (60fps vs timeupdate's ~4fps)
    // This provides much more precise loop points for streaming playback
    const checkLoop = () => {
      if (!this._isPlaying || !this.loopEnabled || !this.loopRange) {
        this._stopLoopChecker();
        return;
      }
      this._enforceLoopRange();
      this._loopCheckAnimationFrame = requestAnimationFrame(checkLoop);
    };

    this._loopCheckAnimationFrame = requestAnimationFrame(checkLoop);
  }

  _stopLoopChecker() {
    if (this._loopCheckInterval) {
      clearInterval(this._loopCheckInterval);
      this._loopCheckInterval = null;
    }
    if (this._loopCheckAnimationFrame) {
      cancelAnimationFrame(this._loopCheckAnimationFrame);
      this._loopCheckAnimationFrame = null;
    }
  }

  addStopListener(listener: Loose) {
    return this._stopListeners.add(listener);
  }

  removeStopListener(listener: Loose) {
    this._stopListeners.remove(listener);
  }

  _notifyStopListeners(payload: Loose = {}) {
    this._stopListeners.notify(payload);
  }

  /**
   * The mobile speed lock. When engaged, EVERY playback-rate write is ignored — the
   * knob (via the adapter), the transport/sync warp (via `_syncWrapPlaybackRate`), and the effect
   * automation bridge (which routes through `setPlaybackRate` via the synthetic rate param) — so
   * audio stays pinned to its native speed instead of time-stretching an HTMLMediaElement, which
   * is unstable on mobile. This sink is the single gate every rate-change path passes through.
   */
  setSpeedControlLocked(locked: Loose) {
    const next = Boolean(locked);
    if (this._speedControlLocked === next) return;
    this._speedControlLocked = next;
    if (next && this.playbackRate !== 1) {
      // Undo any rate already applied before the lock engaged; play at native speed.
      this.playbackRate = 1;
      this._ratePendingTarget = null;
      this._clearRateControlTimer();
      this._applyAudioPlaybackRate(1);
    }
  }

  setPlaybackRate(rate: Loose, { immediate = false }: { immediate?: boolean } = {}) {
    if (this._speedControlLocked) return;
    // Clamp at the door, so the rate this sink REPORTS is the rate it is actually playing. Storing
    // an unplayable 0.01 here while the element ran at its own minimum made getPlaybackRate()
    // describe a speed no audio was at, and the position maths read the same lie.
    const target = clampToMediaPlaybackRate(rate);
    this.playbackRate = target;
    if (!this.audio) return;

    const mobile = isMobileDevice();
    if (!mobile || immediate) {
      this._ratePendingTarget = null;
      this._clearRateControlTimer();
      this._applyAudioPlaybackRate(target);
    } else {
      this._ratePendingTarget = target;
      const config = this._rateControlConfig || this._resolveRateControlConfig(this.performanceProfile);
      const throttleMs = Math.max(MIN_RATE_THROTTLE_MS, Number(config?.throttleMs) || DEFAULT_RATE_THROTTLE_MS);
      const elapsedMs = this._nowMs() - (this._rateLastAppliedAtMs || 0);
      if (elapsedMs >= throttleMs) {
        this._flushPendingPlaybackRate({ force: false });
      } else {
        this._scheduleRateControlFlush(throttleMs - elapsedMs);
      }
    }

    // When rate increases, consume buffer faster. Surface buffering state early
    // so UI can reflect catch-up before a hard stall event.
    if (this._isPlaying) {
      const bufferedAheadMs = this._refreshBufferedAhead();
      const threshold = this._resolveRuntimeBufferThresholdMs();
      if (bufferedAheadMs < threshold) {
        this._emitBufferingState(true, { reason: 'rate-buffer-thin' });
      }
    }
  }

  getPlaybackRate() {
    return this.playbackRate;
  }

  async setPlaybackReverse(reverse: Loose) {
    this.isReversed = Boolean(reverse);
    if (this.isReversed) {
      console.warn('[StreamingPlayer] Reverse playback is not supported in streaming mode.');
    }
    this._applyPlaybackProperties();
  }

  isPlaybackReverse() {
    return Boolean(this.isReversed);
  }

  getCurrentPositionMs() {
    if (!this.audio) return this.currentOffsetMs;
    const position = (this.audio.currentTime || 0) * 1000;
    this.currentOffsetMs = position;
    return position;
  }

  getDurationMs() {
    return this.durationMs;
  }

  addBufferingListener(listener: Loose) {
    return this._bufferingListeners.add(listener);
  }

  removeBufferingListener(listener: Loose) {
    this._bufferingListeners.remove(listener);
  }

  getBufferingState() {
    return {
      isBuffering: Boolean(this._isBuffering),
      bufferedAheadMs: this._refreshBufferedAhead(),
      readyState: Number(this.audio?.readyState) || 0,
    };
  }

  isLooping() {
    return Boolean(this.loopEnabled && this.loopRange);
  }

  hasLoopRange() {
    return Boolean(this.loopRange);
  }

  getLoopRange() {
    if (!this.loopRange) return null;
    return { ...this.loopRange };
  }

  isPlaying() {
    return this._isPlaying;
  }

  setInputNode(inputNode: Loose) {
    this.explicitInputNode = inputNode || null;
    this._connectToCurrentInput();
  }

  dispose() {
    this._clearRateControlTimer();
    this._stopLoopChecker();
    this._detachAudioHandlers();
    try {
      this.audio?.pause?.();
    } catch (_) {}
    if (this.audio) {
      try {
        this.audio.src = '';
        this.audio.load();
      } catch (_) {}
    }
    try {
      this.mediaElementSource?.disconnect?.();
    } catch (_) {}
    this.mediaElementSource = null;
    this.explicitInputNode = null;
    this.audio = null;
    this.isLoaded = false;
    this._isPlaying = false;
    this.durationMs = 0;
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this.loopRange = null;
    this.loopEnabled = false;
    this.playbackRate = 1;
    this.isReversed = false;
    this._currentAssetUrl = null;
    this._currentAssetSourceKey = null;
    this._contextStarted = false;
    this._stopListeners.clear();
    this._bufferingListeners.clear();
    this._isBuffering = false;
    this._bufferedAheadMs = 0;
  }
}

export default StreamingPlayer;
