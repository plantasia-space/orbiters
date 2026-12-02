/**
 * @file playback/player.ts
 * @description The buffered track source: loads and decodes the audio, plays it through a
 *              `BufferPlayer`, and keeps track of the playback position.
 */
import i18next from 'i18next';
import { decodeAudio } from 'entangled-worlds-orbiters-shared/audio';
import { resolveTrackDurationMs } from './trackDuration';
import { writeNetworkSpeedSample } from './networkHint';
import { fetchPrebufferAudioSource, losslessFallbackSource, resolvePlaybackAudioSource, tagAudioFailure } from './audioAssetSource';
import { normalizeLoopRange } from './loopRange';
import { BufferPlayer } from './bufferPlayer';
import { PlaybackListenerSet } from './listenerSet';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

export class PlayerPlayback {
  declare _abandonedSourceKey: Loose;
  declare _currentAssetSourceKey: Loose;
  declare _currentAssetUrl: Loose;
  declare decodeStrategy: string;
  declare assetFormatPreference: string;
  declare performanceProfile: Loose;
  declare loopCrossfadeMs: number;
  declare _pendingStopPromise: Loose;
  declare _pendingStopTime: Loose;
  declare _ignoreNextStopEvent: boolean;
  declare _stopListeners: PlaybackListenerSet;
  declare _scheduledStartTime: Loose;
  declare _contextStarted: boolean;
  declare isReversed: boolean;
  declare _speedControlLocked: boolean;
  declare playbackRate: number;
  declare customLookAhead: Loose;
  declare lengthProfile: string;
  declare playStartTimestamp: number;
  declare loopEnabled: boolean;
  declare loopRange: Loose;
  declare basePositionMs: number;
  declare currentOffsetMs: number;
  declare durationMs: number;
  declare _isPlaying: boolean;
  declare isLoaded: boolean;
  declare player: Loose;
  declare audioPort: Loose;
  declare userManager: Loose;
  declare onLoadProgress: Loose;
  declare trackData: Loose;
  constructor({ trackData, userManager, performanceProfile, onLoadProgress }: { trackData?: Loose; userManager?: Loose; performanceProfile?: Loose; onLoadProgress?: Loose } = {}) {
    this.trackData = trackData;
    // Per-voice download-progress sink. Falls back to the legacy global overlay hook
    // (window.updateLoadingProgress) so direct constructions keep the single-orbiter behavior.
    this.onLoadProgress = typeof onLoadProgress === 'function' ? onLoadProgress : null;
    this.userManager = userManager;

    this.audioPort = null;
    this.player = null;
    this.isLoaded = false;
    this._isPlaying = false;

    this.durationMs = resolveTrackDurationMs(trackData);
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this.loopRange = null;
    this.loopEnabled = false;
    this.playStartTimestamp = 0;
    this.lengthProfile = 'unknown';
    this.customLookAhead = null;
    this.playbackRate = 1;
    this._speedControlLocked = false;
    this.isReversed = false;
    this._contextStarted = false;
    this._scheduledStartTime = null;
    this._stopListeners = new PlaybackListenerSet('[PlayerPlayback] stop listener error');
    this._ignoreNextStopEvent = false;
    this._pendingStopTime = null;
    this._pendingStopPromise = null;
    this.loopCrossfadeMs = 6;
    this.performanceProfile = null;
    this.assetFormatPreference = 'mp3';
    this.decodeStrategy = 'prebuffer';
    this._currentAssetUrl = null;
    this._currentAssetSourceKey = null;
    this._abandonedSourceKey = null;

    this.setPerformanceProfile(performanceProfile);
  }

  setPerformanceProfile(profile: Loose = null) {
    if (!profile || typeof profile !== 'object') {
      this.performanceProfile = null;
      this.assetFormatPreference = 'mp3';
      return;
    }
    const nextProfile = { ...profile };
    this.performanceProfile = nextProfile;
    const assetFormat = String(nextProfile.assetFormat || '').toLowerCase();
    this.assetFormatPreference = assetFormat === 'pcm' ? 'pcm' : 'mp3';

    if (this.isLoaded) {
      const preferredSource = this._resolvePreferredAssetUrl();
      if (
        (preferredSource?.url || preferredSource?.bytes) &&
        preferredSource.identityKey !== this._currentAssetSourceKey &&
        preferredSource.identityKey !== this._abandonedSourceKey
      ) {
        this.isLoaded = false;
        this._currentAssetUrl = null;
        this._currentAssetSourceKey = null;
        this.durationMs = resolveTrackDurationMs(this.trackData);
        this.currentOffsetMs = 0;
        this.basePositionMs = 0;
      }
    }
  }

  getDecodeStrategy() {
    return this.decodeStrategy;
  }

  _resolvePreferredAssetUrl() {
    return resolvePlaybackAudioSource(this.trackData, {
      assetFormatPreference: this.assetFormatPreference,
    });
  }

  async init({ audioPort }: Loose) {
    this.audioPort = audioPort;
    if (!this.audioPort?.context) {
      throw new Error('[PlayerPlayback] an audio context is required.');
    }

    this.player = new BufferPlayer(this.audioPort.context, { fadeIn: 0.01, fadeOut: 0.1 });
    this.player.onstop = () => {
      this._handlePlayerStop();
    };

    this._applyPlaybackProperties();
    this._applyLoopCrossfade();
  }

  async load() {
    if (!this.player) throw new Error('[PlayerPlayback] Player not initialised.');

    if (this.isLoaded) return;

    let audioSource = this._resolvePreferredAssetUrl();
    if (!audioSource?.url && !audioSource?.bytes) {
      throw new Error('[PlayerPlayback] No audio file URL provided.');
    }

    // Fetch audio with progress tracking (per-voice reporter, or the legacy global overlay hook)
    const updateLoadingProgress =
      this.onLoadProgress ?? (typeof window !== 'undefined' ? window.updateLoadingProgress : null);

    const fetchOptions = {
      onProgress: (loaded: Loose, total: Loose, speed: Loose) => {
        if (updateLoadingProgress) {
          const loadedMB = (loaded / (1024 * 1024)).toFixed(2);
          const totalMB = total > 0 ? (total / (1024 * 1024)).toFixed(2) : '?';
          const speedMBps = speed > 0 ? (speed / (1024 * 1024)).toFixed(2) : '0';

          // Format as 3 lines: title (translated), size, speed
          const loadingText = i18next.t('loading.audio', 'Loading Audio');
          const progressText = `${loadingText}\n${loadedMB} / ${totalMB} MB\n${speedMBps} MB/s`;
          updateLoadingProgress(progressText);
        }
      },
    };
    let loaded: Awaited<ReturnType<PlayerPlayback['_fetchAndDecode']>>;
    try {
      loaded = await this._fetchAndDecode(audioSource, fetchOptions);
    } catch (error) {
      // A refused, failed or undecodable WAV plays as the MP3 instead of failing the track.
      const retry = losslessFallbackSource(this.trackData, audioSource, error);
      // A player disposed meanwhile has nothing to retry on: the original failure stands.
      if (!retry || !this.player) throw error;
      // The WAV this track gave up on: a later profile change that still asks for it must not
      // restart the track to fetch it again.
      this._abandonedSourceKey = audioSource.identityKey;
      audioSource = retry;
      loaded = await this._fetchAndDecode(audioSource, fetchOptions);
    }
    const { audioBuffer, resolvedUrl, loadedBytes, elapsedSeconds } = loaded;

    await this.loadBuffer(audioBuffer, { url: resolvedUrl, identityKey: audioSource.identityKey });

    if (Number.isFinite(loadedBytes) && loadedBytes > 0 && Number.isFinite(elapsedSeconds) && elapsedSeconds > 0) {
      const mbps = (loadedBytes * 8) / (elapsedSeconds * 1_000_000);
      writeNetworkSpeedSample(mbps);
    }
  }

  async _fetchAndDecode(audioSource: Loose, fetchOptions: Loose) {
    let download: Awaited<ReturnType<typeof fetchPrebufferAudioSource>> | null =
      await fetchPrebufferAudioSource(audioSource, fetchOptions);
    const arrayBuffer = download?.arrayBuffer;
    // Everything still needed from the download, read BEFORE the decode so the response wrapper
    // can be released: decoding allocates the full PCM (and the engine sink then holds its own
    // copy), so holding the compressed bytes across it stacks two peaks that never had to overlap.
    const resolvedUrl = download?.resolvedUrl || audioSource.url;
    const loadedBytes = Number(download?.loadedBytes);
    const elapsedSeconds = Number(download?.elapsedSeconds);
    download = null;

    try {
      const audioBuffer = await decodeAudio(this.audioPort.context, arrayBuffer);
      return { audioBuffer, resolvedUrl, loadedBytes, elapsedSeconds };
    } catch (error) {
      // Tag WHERE the audio pipeline gave out (same plain-property style as the fetch layer's
      // `error.status`). A shared session has no streaming path to fall back to, so this has to
      // travel up as a real failure rather than being swallowed into a silent degrade.
      throw tagAudioFailure(error, 'decode');
    }
  }

  /**
   * Play an AudioBuffer already decoded (what `load()` does once its download is decoded): a page
   * that decodes its own audio (the module embed's built-in loop, a reader's file) hands it here.
   */
  async loadBuffer(audioBuffer: Loose, { url = null, identityKey = null }: { url?: string | null; identityKey?: Loose } = {}) {
    // Hand the decoded buffer to the playback node (subclasses may route it elsewhere).
    await this._adoptDecodedBuffer(audioBuffer);
    this.isLoaded = true;
    this._currentAssetUrl = url;
    this._currentAssetSourceKey = identityKey || url;
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this.isReversed = false;
    this.playbackRate = Number.isFinite(this.playbackRate) ? this.playbackRate : 1;
    this._normalizeStoredLoopRange();
    this._applyLengthProfile();
    this._applyPlaybackProperties();
    this._applyLoopCrossfade();
  }

  /** Adopt a freshly decoded AudioBuffer as the playback source and resolve the
   *  real duration from it. Seam for engine variants that feed a different node. */
  async _adoptDecodedBuffer(audioBuffer: Loose) {
    this.player.buffer = audioBuffer;
    const decodedDurationMs = Number(this.player.duration || 0) * 1000;
    if (Number.isFinite(decodedDurationMs) && decodedDurationMs > 0) {
      this.durationMs = decodedDurationMs;
    } else {
      this.durationMs = resolveTrackDurationMs(this.trackData);
    }
  }

  async triggerPlay(options: Loose = {}) {
    if (!this.player) return;

    if (!this.isLoaded) {
      await this.load();
    }

    if (this._isPlaying && !options.force) {
      return;
    }

    await this._waitForPendingStop();
    await this._ensureContextStarted();
    this._normalizeStoredLoopRange();

    const loopStart = this.loopRange ? this.loopRange.start / 1000 : null;
    const loopEnd = this.loopRange ? this.loopRange.end / 1000 : null;
    if (this.loopEnabled && this.loopRange && this.loopRange.end > this.loopRange.start) {
      this.player.loop = true;
      this.player.loopStart = loopStart;
      this.player.loopEnd = loopEnd;
    } else {
      this.player.loop = false;
    }

    const offsetMs = Math.max(0, Math.min(this.currentOffsetMs, this.durationMs));
    const offsetSeconds = offsetMs / 1000;
    const lookAhead = this._computeLookAhead();
    const now = this.audioPort.now();
    const earliestStartTime = Number.isFinite(options?.earliestStartTime)
      ? options.earliestStartTime
      : null;
    let startTime = now + lookAhead;
    if (Number.isFinite(this._pendingStopTime) && startTime < this._pendingStopTime) {
      startTime = this._pendingStopTime;
    }
    if (earliestStartTime !== null && startTime < earliestStartTime) {
      startTime = earliestStartTime;
    }
    this._applyPlaybackProperties();
    this.player.start(startTime, offsetSeconds);
    this._isPlaying = true;
    this.basePositionMs = offsetMs;
    this.currentOffsetMs = offsetMs;
    this.playStartTimestamp = startTime;
    this._scheduledStartTime = startTime;
  }

  async resumeAfterInterruption() {
    if (!this.player || !this._isPlaying) {
      return false;
    }
    try {
      await this._ensureContextStarted();
      this._applyPlaybackProperties();
      return true;
    } catch (error) {
      console.warn('[PlayerPlayback] Failed to resume after interruption.', error);
      return false;
    }
  }

  _applyLoopCrossfade() {
    if (!this.player) {
      return;
    }
    const fadeSeconds = Math.max(0.002, (this.loopCrossfadeMs ?? 0) / 1000);
    this.player.fadeIn = fadeSeconds;
    this.player.fadeOut = fadeSeconds;
  }

  async pause() {
    if (!this.player || !this._isPlaying) return;
    const now = this.audioPort.now();
    this.currentOffsetMs = this.getCurrentPositionMs();
    const stopTime = now + this._computeReleaseTime();
    this._isPlaying = false;
    this._scheduledStartTime = null;
    this._ignoreNextStopEvent = true;
    this.player.stop(stopTime);
    this._registerPendingStop(stopTime);
    this.basePositionMs = this.currentOffsetMs;
    this.playStartTimestamp = now;
    await this._awaitStopAtTime(stopTime);
  }

  async triggerStop() {
    if (!this.player) return;
    const now = this.audioPort.now();
    const stopTime = now + this._computeReleaseTime();
    this._isPlaying = false;
    this._scheduledStartTime = null;
    this._ignoreNextStopEvent = true;
    this.player.stop(stopTime);
    this._registerPendingStop(stopTime);
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this.playStartTimestamp = now;
    await this._awaitStopAtTime(stopTime);
  }

  async setPosition(ms: number) {
    const clamped = Math.max(0, Math.min(ms, this.durationMs || ms));
    this.currentOffsetMs = clamped;

    if (this._isPlaying) {
      const now = this.audioPort.now();
      const stopTime = now + this._computeReleaseTime(true);
      this._ignoreNextStopEvent = true;
      this.player.stop(stopTime);
      this._registerPendingStop(stopTime);
      this._isPlaying = false;
      this._scheduledStartTime = null;
      this.basePositionMs = clamped;
      this.playStartTimestamp = now;
      await this.triggerPlay({ earliestStartTime: stopTime });
    } else {
      this.basePositionMs = clamped;
      this.playStartTimestamp = this.audioPort.now();
    }
  }

  _getLoopDurationLimitMs() {
    const bufferDurationMs = Number(this.player?.buffer?.duration || 0) * 1000;
    if (Number.isFinite(bufferDurationMs) && bufferDurationMs > 0) {
      return bufferDurationMs;
    }
    return Number.isFinite(this.durationMs) && this.durationMs > 0 ? this.durationMs : null;
  }

  _normalizeLoopRange(startMs: Loose, endMs: Loose) {
    return normalizeLoopRange(startMs, endMs, {
      durationMs: this._getLoopDurationLimitMs(),
      endEpsilonMs: 0.001, // Keep the source's loopEnd inside the decoded buffer.
    });
  }

  _applyLoopSettingsToPlayer() {
    if (!this.player) return;

    this.player.loop = Boolean(this.loopEnabled && this.loopRange);
    if (this.player.loop && this.loopRange) {
      this.player.loopStart = this.loopRange.start / 1000;
      this.player.loopEnd = Math.max(
        this.loopRange.end / 1000,
        this.player.loopStart + 0.01,
      );
      this._applyLoopCrossfade();
    }
  }

  _normalizeStoredLoopRange() {
    if (!this.loopRange) return;

    const normalized = this._normalizeLoopRange(this.loopRange.start, this.loopRange.end);
    if (!normalized) {
      this.loopRange = null;
      this.loopEnabled = false;
      this._applyLoopSettingsToPlayer();
      return;
    }

    this.loopRange = normalized;
    this._applyLoopSettingsToPlayer();
  }

  setLoopRange(startMs: Loose, endMs: Loose, { active = true }: { active?: boolean } = {}) {
    const normalized = this._normalizeLoopRange(startMs, endMs);
    if (!normalized) {
      this.loopRange = null;
      this.loopEnabled = false;
      this._applyLoopSettingsToPlayer();
      return;
    }

    this.loopRange = normalized;
    this.loopEnabled = Boolean(active);
    this._applyLoopSettingsToPlayer();
  }

  setLoopEnabled(enabled: boolean) {
    this.loopEnabled = Boolean(enabled) && Boolean(this.loopRange);
    this._normalizeStoredLoopRange();
  }

  clearLoop() {
    this.loopRange = null;
    this.loopEnabled = false;
    if (this.player) {
      this.player.loop = false;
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

  _handlePlayerStop() {
    if (this._ignoreNextStopEvent) {
      this._ignoreNextStopEvent = false;
      return;
    }
    if (!this._isPlaying) {
      return;
    }
    this._isPlaying = false;
    this._scheduledStartTime = null;
    const now = this.audioPort?.now?.() ?? 0;
    const targetPosition = this.loopEnabled && this.loopRange ? this.loopRange.start : 0;
    const maxDuration = Number.isFinite(this.durationMs) ? this.durationMs : targetPosition;
    const clampedPosition = Number.isFinite(targetPosition)
      ? Math.max(0, Math.min(maxDuration, targetPosition))
      : 0;
    this.currentOffsetMs = clampedPosition;
    this.basePositionMs = clampedPosition;
    this.playStartTimestamp = now;
    if (this.loopEnabled && this.loopRange) {
      this.triggerPlay({ force: true }).catch((error) => {
        console.warn('[PlayerPlayback] Failed to restart loop after natural stop.', error);
        this._notifyStopListeners({ reason: 'ended' });
      });
      return;
    }
    this._notifyStopListeners({ reason: 'ended' });
  }

  async _ensureContextStarted() {
    if (this._contextStarted) return;
    await this.audioPort.start();
    this._contextStarted = true;
  }

  _computeLookAhead() {
    if (Number.isFinite(this.customLookAhead)) {
      return Math.max(0, this.customLookAhead);
    }
    const lookAhead = Number(this.audioPort?.lookAhead);
    const baseLookAhead = Number.isFinite(lookAhead) ? Math.max(0, lookAhead) : 0.05;
    return baseLookAhead;
  }

  /** The rate (a number on the buffer player, applied to the sources playing) and the direction. */
  _applyPlaybackProperties(options?: Loose): void;
  _applyPlaybackProperties() {
    if (!this.player) return;
    this.player.playbackRate = Math.max(0.01, Number(this.playbackRate) || 1);
    this.player.reverse = Boolean(this.isReversed);
  }

  _computeReleaseTime(tight = false) {
    if (!this.player) return 0.02;
    const fadeOut = Number(this.player.fadeOut);
    if (Number.isFinite(fadeOut)) {
      const maxRelease = tight ? 0.035 : 0.15;
      return Math.min(Math.max(0.005, fadeOut), maxRelease);
    }
    return tight ? 0.015 : 0.05;
  }

  _awaitStopAtTime(stopTime: Loose) {
    if (!Number.isFinite(stopTime) || !this.audioPort) {
      return Promise.resolve();
    }
    const now = this.audioPort.now();
    const waitMs = Math.max(0, (stopTime - now) * 1000);
    if (waitMs <= 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      setTimeout(resolve, waitMs + 5);
    });
  }

  _registerPendingStop(stopTime: Loose) {
    if (!Number.isFinite(stopTime) || !this.audioPort) {
      this._pendingStopTime = null;
      this._pendingStopPromise = null;
      return Promise.resolve();
    }
    this._pendingStopTime = stopTime;
    const pending = this._awaitStopAtTime(stopTime).finally(() => {
      if (this._pendingStopPromise === pending) {
        this._pendingStopPromise = null;
        this._pendingStopTime = null;
      }
    });
    this._pendingStopPromise = pending;
    return pending;
  }

  async _waitForPendingStop() {
    if (!this._pendingStopPromise) {
      return;
    }
    try {
      await this._pendingStopPromise;
    } catch (_) {}
  }

  /**
   * Mirror of the streaming sink's speed lock so the `?forceSpeedLock=1` debug override
   * behaves the same when a track resolves to prebuffer. Blocks knob and transport-warp rate
   * writes that route through `setPlaybackRate`. (Effect automation that writes the rate
   * directly is a desktop-debug edge only — the mobile lock always runs on the streaming
   * engine, so it is fully covered there.)
   */
  setSpeedControlLocked(locked: Loose) {
    const next = Boolean(locked);
    if (this._speedControlLocked === next) return;
    this._speedControlLocked = next;
    if (next && this.playbackRate !== 1) {
      this.playbackRate = 1;
      this._applyPlaybackProperties();
    }
  }

  setPlaybackRate(rate: Loose, options?: Loose): void;
  setPlaybackRate(rate: Loose) {
    if (this._speedControlLocked) return;
    const numeric = Number(rate);
    const target = Number.isFinite(numeric) ? Math.max(0.01, numeric) : 1;
    if (!this.player) {
      this.playbackRate = target;
      return;
    }

    const now = this.audioPort.now();
    if (this._isPlaying) {
      const position = this.getCurrentPositionMs();
      this.basePositionMs = position;
      this.currentOffsetMs = position;
      this.playStartTimestamp = now;
    }

    this.playbackRate = target;
    this._applyPlaybackProperties();
  }

  getPlaybackRate() {
    return this.playbackRate;
  }

  /** Buffer-source playback is inherently varispeed (pitch follows speed).
   *  The stretch-engine sink overrides these; callers use the return value to
   *  fall back to tape mappings when the engine isn't available. */
  setRateMode(mode?: Loose): boolean;
  setRateMode() {
    return false;
  }

  getRateMode() {
    return 'varispeed';
  }

  setPitchSemitones(semitones?: Loose): boolean | number;
  setPitchSemitones() {
    return false;
  }

  /** Formant and tonality are the time-stretch engine's; a buffer source has neither. */
  setCharacter() {
    return false;
  }

  /** What actually plays the track: a plain buffer source (tape only). */
  getBackend() {
    return 'buffer';
  }

  getPitchSemitones() {
    return 0;
  }

  async setPlaybackReverse(reverse: Loose, { retrigger = false }: { retrigger?: boolean } = {}) {
    const desired = Boolean(reverse);
    if (!this.player) {
      this.isReversed = desired;
      return;
    }

    if (this.isReversed === desired && !retrigger) {
      this.player.reverse = desired;
      return;
    }

    this.isReversed = desired;
    this.player.reverse = desired;

    if (this._isPlaying && retrigger) {
      const now = this.audioPort.now();
      const stopTime = now + this._computeReleaseTime(true);
      const position = this.getCurrentPositionMs();
      const mirrored = Math.max(0, (this.durationMs || 0) - position);
      this.currentOffsetMs = desired ? mirrored : position;
      this.basePositionMs = this.currentOffsetMs;
      this.playStartTimestamp = now;
      this._ignoreNextStopEvent = true;
      this.player.stop(stopTime);
      this._registerPendingStop(stopTime);
      this._isPlaying = false;
      this._scheduledStartTime = null;
      await this.triggerPlay({ earliestStartTime: stopTime });
    }
  }

  isPlaybackReverse() {
    return Boolean(this.isReversed);
  }

  _selectLengthProfile(durationMs: Loose) {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return 'unknown';
    if (durationMs <= 10000) return 'short';
    if (durationMs <= 180000) return 'medium';
    return 'long';
  }

  _applyLengthProfile() {
    if (!this.player) return;
    const profile = this._selectLengthProfile(this.durationMs);
    this.lengthProfile = profile;

    switch (profile) {
      case 'short':
        this.player.fadeIn = 0.003;
        this.player.fadeOut = 0.03;
        this.customLookAhead = 0.012;
        break;
      case 'medium':
        this.player.fadeIn = 0.005;
        this.player.fadeOut = 0.065;
        this.customLookAhead = 0.028;
        break;
      case 'long':
        this.player.fadeIn = 0.008;
        this.player.fadeOut = 0.12;
        this.customLookAhead = 0.05;
        break;
      default:
        this.player.fadeIn = 0.01;
        this.player.fadeOut = 0.1;
        this.customLookAhead = null;
        break;
    }
    // Fades and look-ahead are per-player and safe to vary by track length. The device
    // buffer is not: it belongs to the one shared context, is fixed at construction, and
    // is decided once at boot. A per-track re-hint used to live here and did nothing.
  }

  getCurrentPositionMs() {
    if (!this.player) {
      return this.currentOffsetMs;
    }
    if (!this._isPlaying) {
      return this.currentOffsetMs;
    }
    const now = this.audioPort.now();
    if (this._scheduledStartTime && now < this._scheduledStartTime) {
      return this.basePositionMs;
    }

    const effectiveRate = Number(this.playbackRate ?? 1);
    const elapsed = (now - this.playStartTimestamp) * 1000 * Math.max(0, effectiveRate);
    let position = this.isReversed
      ? this.basePositionMs - elapsed
      : this.basePositionMs + elapsed;
    const duration = this.durationMs || 0;

    if (this.loopEnabled && this.loopRange) {
      const loopLength = this.loopRange.end - this.loopRange.start;
      if (loopLength > 0) {
        const { start } = this.loopRange;
        const end = this.loopRange.end;
        if (!this.isReversed) {
          if (position >= start) {
            const distance = position - start;
            const remainder = distance % loopLength;
            if (distance >= loopLength) {
              this.basePositionMs = start + remainder;
              this.playStartTimestamp = now - (remainder / 1000) / Math.max(0.0001, effectiveRate);
            }
            position = start + remainder;
          }
        } else {
          if (position <= end) {
            const distance = end - position;
            const remainder = distance % loopLength;
            if (distance >= loopLength) {
              this.basePositionMs = end - remainder;
              this.playStartTimestamp = now - (remainder / 1000) / Math.max(0.0001, effectiveRate);
            }
            position = end - remainder;
          }
        }
      }
    }

    if (duration > 0) {
      if (this.isReversed) {
        position = Math.max(0, Math.min(duration, position));
      } else {
        position = Math.min(Math.max(0, position), duration);
      }
    }

    this.currentOffsetMs = position;
    return position;
  }

  getDurationMs() {
    return this.durationMs;
  }

  isLooping() {
    return Boolean(this.loopEnabled && this.loopRange);
  }

  hasLoopRange() {
    return Boolean(this.loopRange);
  }

  getLoopRange() {
    if (!this.loopRange) return null;
    const { start, end } = this.loopRange;
    return {
      start,
      end
    };
  }

  isPlaying() {
    return this._isPlaying;
  }

  dispose() {
    if (this.player) {
      try {
        this._ignoreNextStopEvent = true;
        const stopNow = this.audioPort?.now?.() ?? 0;
        this.player.stop(stopNow);
      } catch (_) {}
      this.player.dispose();
    }
    this.player = null;
    this.isLoaded = false;
    this._isPlaying = false;
    this.durationMs = 0;
    this.currentOffsetMs = 0;
    this.basePositionMs = 0;
    this.loopRange = null;
    this.loopEnabled = false;
    this.playStartTimestamp = 0;
    this.lengthProfile = 'unknown';
    this.customLookAhead = null;
    this.playbackRate = 1;
    this.isReversed = false;
    this._scheduledStartTime = null;
    this._contextStarted = false;
    this._stopListeners.clear();
    this._ignoreNextStopEvent = false;
    this._pendingStopTime = null;
    this._pendingStopPromise = null;
    this._currentAssetUrl = null;
    this._currentAssetSourceKey = null;
  }
}
