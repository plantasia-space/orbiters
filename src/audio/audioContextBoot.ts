/**
 * Builds the ONE audio context the app runs on, with the requested `latencyHint` applied at
 * construction.
 *
 * Chrome (and every other engine) reads `latencyHint` only in the `AudioContext` constructor — it
 * sizes the device callback once and never re-reads the value. So the hint has exactly one moment to
 * land: here, before anything builds a node.
 *
 * It is the browser's own `AudioContext`, with no wrapper around it: every node in the app — the
 * FAUST worklets, the Signalsmith engine, the gains and taps — is built on this one and connects to
 * every other directly. The clock that reads it is `audioNow()` in `nativeAudio.ts`.
 */
import { resolveAudioPerformancePreset } from '../config/audioPerformance';
import { noteAudioContextBaseLatencyMs } from '../config/audioOffset';

export interface AudioContextInfo {
  /** The hint the context was built with ('default' when the browser refused the one asked for). */
  latencyHint: string;
  /** Who chose the BUFFER: the url, the website's cookie, or nobody (`preset`: the quality preset's own hint stands). */
  source: 'url' | 'cookie' | 'preset';
  sampleRate: number | null;
  /** One device callback, as the browser reports it. */
  baseLatencyMs: number | null;
  /** `baseLatencyMs` expressed in frames. */
  callbackFrames: number | null;
}

type AudioContextClass = new (options?: AudioContextOptions) => AudioContext;

let installedInfo: AudioContextInfo | null = null;
let installedContext: AudioContext | null = null;
/** Built once, or tried once: a browser that cannot build a context is not asked again every frame. */
let attempted = false;

/**
 * Frames per device callback, derived from the context's own reported latency. Chrome reports
 * `baseLatency` as one device buffer, so reading it back is the cheap way to confirm the hint changed
 * the callback size without a tracing session.
 */
function estimateCallbackFrames(context: { baseLatency?: number; sampleRate?: number }): number | null {
  const baseLatency = Number(context.baseLatency);
  const sampleRate = Number(context.sampleRate);
  if (!Number.isFinite(baseLatency) || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  return Math.round(baseLatency * sampleRate);
}

/**
 * The hint this session should run on, from `?audioBuffer=`, the website's cookie, or the quality
 * preset that won.
 */
function resolveRequestedHint(): { latencyHint: string; source: AudioContextInfo['source'] } {
  try {
    const resolution = resolveAudioPerformancePreset(window.location?.search ?? '');
    return {
      latencyHint: resolution?.preset?.audioContextLatencyHint || 'interactive',
      // The BUFFER's provenance, not the quality preset's. They are resolved independently, and
      // when someone is chasing "why is my buffer not what I chose" the answer is whether the URL
      // or the cookie answered — `preset` meaning neither did, so the quality preset's own hint
      // stands.
      source: resolution?.bufferSource ?? 'preset',
    };
  } catch (error) {
    console.warn('[audio] could not resolve the audio performance preset; keeping the default buffer', error);
    return { latencyHint: 'interactive', source: 'preset' };
  }
}

/** The browser's AudioContext constructor (Safari before 14.1 only had the prefixed one). */
function resolveAudioContextClass(): AudioContextClass | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as { AudioContext?: AudioContextClass; webkitAudioContext?: AudioContextClass };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/** Build the app's context with the requested buffer size. Idempotent. */
export function installAudioContext(): AudioContextInfo | null {
  if (attempted) return installedInfo;
  const AudioContextClass = resolveAudioContextClass();
  if (!AudioContextClass) return null;
  attempted = true;

  const { latencyHint, source } = resolveRequestedHint();
  let context: AudioContext;
  let builtWith = latencyHint;
  try {
    context = new AudioContextClass({ latencyHint: latencyHint as AudioContextLatencyCategory });
  } catch (error) {
    // A hint the browser refuses must not cost the app its sound: play on the default buffer.
    console.warn(`[audio] could not build the audio context with a "${latencyHint}" buffer; using the default`, error);
    try {
      context = new AudioContextClass();
      builtWith = 'default';
    } catch (fallbackError) {
      console.error('[audio] could not build an audio context', fallbackError);
      return null;
    }
  }

  const baseLatency = Number(context.baseLatency);
  installedInfo = {
    latencyHint: builtWith,
    source,
    sampleRate: Number(context.sampleRate) || null,
    baseLatencyMs: Number.isFinite(baseLatency) ? baseLatency * 1000 : null,
    callbackFrames: estimateCallbackFrames(context),
  };
  installedContext = context;

  // Hand the manual audio offset both halves: the MEASURED callback length, and WHICH buffer was
  // asked for. It needs the second to tell a buffer change apart from someone plugging in
  // different headphones. Pushed from here because the offset module must not import this one —
  // importing it installs a context.
  noteAudioContextBaseLatencyMs(installedInfo.baseLatencyMs, installedInfo.latencyHint);
  return installedInfo;
}

/** The app's `AudioContext` if one is built already, without building it: for readers that only watch. */
export function peekAudioContext(): AudioContext | null {
  return installedContext;
}

/** The app's one `AudioContext`, built on first use. Null only where the browser has none (tests). */
export function getAudioContext(): AudioContext | null {
  if (!attempted) installAudioContext();
  return installedContext;
}

/** How long after the audio clock's now a sound is heard: the context's output and base latencies. */
export function outputLatencySec(): number {
  const raw = getAudioContext();
  const sec = (Number(raw?.outputLatency) || 0) + (Number(raw?.baseLatency) || 0);
  return sec > 0 && sec < 1 ? sec : 0;
}

/**
 * What the context was actually built with, or null if the install never ran. This is the
 * inspection seam — no `window.*` handle, per the no-globals decision. To read the realised buffer
 * size at the dev console:
 *
 *   (await import('/src/audio/audioContextBoot.ts')).getInstalledAudioContextInfo()
 */
export function getInstalledAudioContextInfo(): AudioContextInfo | null {
  return installedInfo ? { ...installedInfo } : null;
}

// Side effect on import: the context exists (suspended until a gesture) before the app builds any
// node, so every caller of `getAudioContext()` gets the same one with the hint already applied.
installAudioContext();
