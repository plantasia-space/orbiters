/**
 * The Audio player's track in the module embed: the Studio's time-stretch playback (Signalsmith),
 * with the three ports the player's unit reads, built as the voice builds them
 * (`AudioEngineAdapter._instrumentPorts`). Alone: there is no shared tempo to follow, so the
 * player's Speed is the rate, as in a voice playing on its own.
 *
 * The playback is built on the reader's first Play: its engine needs a running context, and a
 * context that isn't running would leave it on plain varispeed playback.
 */
import { StretchPlayerPlayback } from '../../audio/playback/stretchPlayer';
import { getAudioContext } from '../../audio/audioContextBoot';
import { audioNow, unlockAudio, LOOKAHEAD_SEC, type AudioPort } from '../../audio/nativeAudio';
import type { HostInstrumentPorts, TrackBackend, TransportSnapshot } from '../../audio/modules/instrumentHost';
import type { TrackReading } from '../../audio/modules/schema';

/** Playing alone: no tempo to follow, so nothing is proposed and nothing drifts. */
const ALONE: TransportSnapshot = Object.freeze({ following: false, followRatio: 1, tempo: null, driftTrim: 0 });

/** How many peaks the screen's wave is drawn from. */
const WAVE_POINTS = 400;

/** The part of the playback this reads and drives (StretchPlayerPlayback is plain JS). */
interface Playback {
  /** Booted without its time-stretch engine (the audio was not allowed to run yet). */
  readonly engineDeferred?: boolean;
  player: AudioNode | null;
  durationMs: number;
  init(options: { audioPort: AudioPort }): Promise<void>;
  loadBuffer(buffer: AudioBuffer, options?: { url?: string | null; identityKey?: string | null }): Promise<void>;
  setLoopRange(startMs: number, endMs: number, options?: { active?: boolean }): void;
  triggerPlay(options?: { force?: boolean }): Promise<void>;
  triggerStop(): Promise<void>;
  getBackend(): TrackBackend;
  getCurrentPositionMs(): number;
  setPlaybackRate(rate: number, options?: { immediate?: boolean }): void;
  isPlaybackReverse?(): boolean;
  setPlaybackReverse?(reverse: boolean): Promise<void>;
  setRateMode?(mode: 'stretch' | 'varispeed'): void;
  setPitchSemitones?(semitones: number): void;
  setCharacter?(character: { formantSemitones: number; formantCompensation: boolean; tonalityHz: number }): void;
  setGrainParams?(settings: unknown): void;
  dispose(): void;
}

export interface EmbedTrack {
  /** What the player's unit is built with. */
  readonly ports: HostInstrumentPorts;
  /** Builds the playback (first time) and hands it the decoded track, looping the whole of it. */
  load(buffer: AudioBuffer): Promise<void>;
  play(): Promise<void>;
  stop(): void;
  /** The track's peaks, 0 … 1, for the screen; null before a track is loaded. */
  wave(): readonly number[] | null;
  /** Where the track is now, for the screen; null before a track is loaded. */
  reading(): TrackReading | null;
  dispose(): void;
}

/** The track's peaks: the loudest sample of each of `points` equal parts, both channels. */
export function trackPeaks(buffer: AudioBuffer, points = WAVE_POINTS): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const size = Math.max(1, Math.floor(buffer.length / points));
  const peaks = Array.from({ length: points }, (_, point) => {
    let peak = 0;
    for (const data of channels) {
      for (let i = point * size, end = Math.min(buffer.length, i + size); i < end; i += 1) peak = Math.max(peak, Math.abs(data[i]));
    }
    return peak;
  });
  const top = Math.max(...peaks, 1e-6);
  return peaks.map((peak) => peak / top);
}

export function createEmbedTrack(context = getAudioContext()!): EmbedTrack {
  let playback: Playback | null = null;
  /** The playback being built (once), and the loads, one after another: two never race. */
  let building: Promise<Playback> | null = null;
  // The track last loaded, for a player built again on the engine (see play).
  let lastBuffer: AudioBuffer | null = null;
  let loads: Promise<void> = Promise.resolve();
  let disposed = false;
  /** Where the unit asked the track to go (its own output); kept for a playback built later. */
  let target: AudioNode | null = null;
  let peaks: number[] | null = null;
  let rate = 1;
  let reverse = false;
  const sourceListeners = new Set<() => void>();
  const raw = (): BaseAudioContext => context;
  const audioPort: AudioPort = { context, now: () => audioNow(context), start: () => unlockAudio(context), lookAhead: LOOKAHEAD_SEC };

  const plug = () => {
    const node = playback?.player;
    if (!node) return;
    try { node.disconnect(); } catch { /* not connected yet */ }
    if (target) node.connect(target);
  };

  const ports: HostInstrumentPorts = {
    audio: { context: raw() },
    transport: {
      snapshot: () => ALONE,
      subscribe: () => () => {},
      heldTempo: (bpm) => bpm,
      proposeTempo: (bpm) => bpm,
    },
    source: {
      backend: () => playback?.getBackend() ?? 'buffer',
      speedPinned: () => false,
      setRate: (next) => {
        rate = Math.max(0.01, next);
        playback?.setPlaybackRate(rate, { immediate: false });
      },
      setReverse: (next) => {
        reverse = next;
        if (playback && Boolean(playback.isPlaybackReverse?.()) !== next) void playback.setPlaybackReverse?.(next);
      },
      setSemitones: (semitones) => {
        // As in the voice: the unit computes the whole shift, so the engine stretches.
        playback?.setRateMode?.('stretch');
        playback?.setPitchSemitones?.(semitones);
      },
      setCharacter: (character) => playback?.setCharacter?.(character),
      setGrains: (settings) => playback?.setGrainParams?.(settings),
      route: (node) => {
        target = node;
        plug();
      },
      subscribe: (listener) => {
        sourceListeners.add(listener);
        return () => sourceListeners.delete(listener);
      },
    },
  };

  const source = {
    ports,
    load(buffer: AudioBuffer) {
      const run = async () => {
        lastBuffer = buffer;
        building ??= (async () => {
          const built = new StretchPlayerPlayback({ trackData: { trackId: 'module-embed' } }) as unknown as Playback;
          await built.init({ audioPort });
          // Let go while it was building: nothing will ever release it but this.
          if (disposed) {
            built.dispose();
            throw new Error('the track was let go');
          }
          playback = built;
          plug();
          return built;
        })();
        const current = await building;
        await current.loadBuffer(buffer, { identityKey: `module-embed:${buffer.length}:${buffer.duration}` });
        if (disposed) throw new Error('the track was let go');
        current.setLoopRange(0, current.durationMs, { active: true });
        peaks = trackPeaks(buffer);
        // The unit applies itself again on the new backend (its rate, pitch, character, direction).
        current.setPlaybackRate(rate, { immediate: true });
        if (reverse) await current.setPlaybackReverse?.(true);
        sourceListeners.forEach((listener) => listener());
      };
      const next = loads.then(run, run);
      loads = next.catch(() => {});
      return next;
    },
    async play() {
      // Built before the reader's first click, the player had no time-stretch engine: the Play is the
      // gesture, so once the audio runs it is built again on the engine with the track it holds.
      if (playback?.engineDeferred && lastBuffer) {
        await audioPort.start().catch(() => {});
        const deferred = playback;
        if (audioPort.context?.state === 'running' && deferred?.engineDeferred && playback === deferred) {
          // Taken first, so a second Play meanwhile finds no deferred sink to rebuild again.
          playback = null;
          building = null;
          // Its buffer sink plays reverse by flipping the one buffer in place: forward again for the
          // engine, which plays reverse as a negative rate (the load sets it again).
          if (deferred.isPlaybackReverse?.()) await deferred.setPlaybackReverse?.(false);
          deferred.dispose();
          await source.load(lastBuffer);
        }
      }
      await playback?.triggerPlay({ force: true });
    },
    stop() {
      void playback?.triggerStop();
    },
    wave: () => peaks,
    reading() {
      if (!playback || !peaks) return null;
      return {
        durationSec: playback.durationMs / 1000,
        playheadSec: playback.getCurrentPositionMs() / 1000,
        pointerSec: null,
        nowSec: raw().currentTime,
        grains: [],
      };
    },
    dispose() {
      disposed = true;
      sourceListeners.clear();
      playback?.dispose();
      playback = null;
    },
  };
  return source;
}
