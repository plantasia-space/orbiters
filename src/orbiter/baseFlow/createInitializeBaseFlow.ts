import { createLoadProgress } from '../../boot/loadProgress';
import { AudioEngineAdapter } from '../../audio/AudioEngineAdapter';
import { setupInteractions } from '../../ui/Interaction';
import { initSync } from '../../sync/init';
import { initExternalSyncControl } from '../../sync/externalControl';
import { voiceRegistry } from '../../voice/VoiceRegistry';
import { initializeRootParams, hydrateRootAxesFromTrack } from './rootParams';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const VOICE_REMOVED = new Error('voice removed while booting');

export function createInitializeBaseFlow({
  voiceId,
  orbiterModeController,
  // Asked once per card load, not captured once per voice. The renderer a world binds its textures
  // to is created and destroyed live by `WorldSceneController` (the no-3D toggle releases it; a realm
  // hands its voices the compositor's and swaps it), so a value taken at boot is wrong for every load
  // after the first — and `null` for good on a voice that booted without one.
  getRenderer,
  scene,
  dataManager,
  parameterManager,
  setLfoWorld,
  getAudioEngine,
  setAudioEngine,
  getAudioEngineDisposeBound,
  setAudioEngineDisposeBound,
  // Aborted when this voice is disposed: what it hangs on the page comes off with it, or the page
  // would hold the voice (its engine, its world) until it closes.
  voiceSignal = undefined,
  // De-singletonization: this voice's PanelManager instance (no longer a singleton).
  panelManager = null,
  // De-singletonization: this voice's TransportControl instance (no longer a singleton).
  transportControl = null,
  // This voice's event bus, injected into the AudioEngineAdapter so its count-in
  // snapshot mirrors onto the per-voice bus the React Transport subscribes to. Window for single-orbiter.
  eventBus = (typeof window !== 'undefined' ? window : null),
  // This voice's load-progress reporter. Null → a global-mirroring default (legacy
  // single-orbiter overlay); a multi voice injects its own so boots don't thrash the global state.
  loadProgress = null,
}: Loose) {
  const reportLoadProgress = loadProgress ?? createLoadProgress();
  // This voice's page-level wiring (keyboard deps, buffering listener): one at a time, let go with it.
  let releaseInteractions: Loose = null;
  voiceSignal?.addEventListener('abort', () => releaseInteractions?.(), { once: true });
  return async function initializeBaseFlow({
    worldModeKey,
    worldModeArgs = {},
    trackData,
    entangledWorld = null,
    audioEngineOptions = null,
    reuseAudioEngine = false,
  }: Loose) {
    const modeArgs = {
      renderer: getRenderer?.() ?? null,
      scene,
      ...worldModeArgs,
    };

    const modeResult = await orbiterModeController.setMode(worldModeKey, modeArgs);
    // A voice removed while its boot waits goes no further: nothing below may land on the page, the
    // registry or a sibling tile after its dispose has run.
    if (voiceSignal?.aborted) return { worldLoaded: false, engineReady: false };

    if (trackData && !reuseAudioEngine) {
      hydrateRootAxesFromTrack(parameterManager, trackData);
      initializeRootParams(parameterManager, trackData);
    }

    if (!reuseAudioEngine) {
      // The per-dimension parameters (the axes, the switches) for every mode: edit mode owns them.
      orbiterModeController?.modes?.edit?.registerParameters?.();
    }

    const resolvedWorld =
      entangledWorld ?? trackData?.entangledWorld ?? modeArgs?.trackData?.entangledWorld ?? null;
    setLfoWorld(resolvedWorld);

    let audioEngine = getAudioEngine();
    let audioEngineDisposeBound = getAudioEngineDisposeBound();
    let engineReady = false;
    const performanceProfile =
      audioEngineOptions?.performanceProfile || worldModeArgs?.audioProfile || null;

    if (reuseAudioEngine && audioEngine) {
      if (performanceProfile && typeof audioEngine.setPerformanceProfile === 'function') {
        audioEngine.setPerformanceProfile(performanceProfile);
      }
      // Reuse means "the world changed, the audio didn't" — it is NOT evidence the audio ever
      // came up. An engine whose init threw is still held here, so ask the engine itself rather
      // than inferring readiness from the fact that an object exists.
      engineReady = audioEngine.audioReady === true;
    } else {
      if (audioEngine && typeof audioEngine.dispose === 'function') {
        try {
          audioEngine.dispose();
        } catch (disposeError) {
          console.warn('[AudioEngine] Previous engine dispose failed:', disposeError);
        }
      }

      const engineConfigOptions =
        audioEngineOptions || { trackData: null, userManager: null };
      if (performanceProfile) {
        engineConfigOptions.performanceProfile = performanceProfile;
      }
      // Bind the adapter to this voice's event bus (count-in mirror) unless the caller
      // already supplied one. Single-orbiter → window default → byte-identical.
      if (engineConfigOptions.eventBus == null) {
        engineConfigOptions.eventBus = eventBus;
      }
      // Audio download counters report through this voice's channel, not the global overlay.
      if (engineConfigOptions.loadProgress == null) {
        engineConfigOptions.loadProgress = reportLoadProgress;
      }
      audioEngine = new AudioEngineAdapter(engineConfigOptions);

      if (!audioEngineDisposeBound && typeof window !== 'undefined') {
        // On `pagehide`, not `beforeunload`: a page asked to stay keeps its sound.
        window.addEventListener(
          'pagehide',
          (event) => {
            if (event.persisted) return;
            const currentEngine = getAudioEngine?.() || audioEngine;
            if (currentEngine && typeof currentEngine.dispose === 'function') {
              currentEngine.dispose();
            }
          },
          { signal: voiceSignal },
        );
        audioEngineDisposeBound = true;
      }

      try {
        await audioEngine.initialize();
        if (voiceSignal?.aborted) throw VOICE_REMOVED;
        // The adapter knows whether its track loads now (none, or held back: see its plan).
        await audioEngine.preload?.();
        if (voiceSignal?.aborted) throw VOICE_REMOVED;
        engineReady = true;
        // Latched on the instance so a later world-only reuse can read the truth back.
        audioEngine.audioReady = true;

        // Two-phase: the voice was registered at boot with its sync fields; fill in the
        // audio engine now that its async init has completed, so registry readers resolve it.
        // Write to THIS voice (voiceId), not getActive() — a secondary voice booting while
        // the primary is focused must not land its engine on the primary. Single-orbiter: voiceId =
        // PRIMARY = the only/active voice, so this is identical (defensive fallback to the active id).
        // The registry's assignment method is also the observation seam: engine-lifetime
        // consumers (the room client) fire off it, not off register time (the engine can even
        // be created DURING the init above, while persisted effects config is applied).
        const targetId = voiceId && voiceRegistry.has(voiceId) ? voiceId : voiceRegistry.activeId;
        if (targetId) {
          voiceRegistry.assignAudioEngine(targetId, audioEngine);
        }
        initSync(audioEngine, trackData, parameterManager);
        initExternalSyncControl({ parameterManager, audioEngine });
      } catch (engineError) {
        // Removed mid-boot: the voice's dispose already ran and never saw this engine, so it goes here.
        if (voiceSignal?.aborted) {
          try {
            audioEngine.dispose?.();
          } catch (_) {}
          return { worldLoaded: false, engineReady: false };
        }
        const level = audioEngine?.loadsTrackAtBoot?.() === false ? 'info' : 'error';
        console[level](`[AudioEngine][${worldModeKey}] Initialization failed:`, engineError);
        // The audio could not be held in memory here. Report it so the tile says so instead of
        // sitting on a progress bar that will never finish. Gated on the tag: every other engine
        // failure keeps its existing quiet degrade, so nothing changes for a solo listener.
        if ((engineError as { audioFailure?: unknown } | null)?.audioFailure) {
          reportLoadProgress.fail(engineError);
        }
      }
    }

    reportLoadProgress.setStep('trackLoaded', true);
    reportLoadProgress.setStep('orbiterLoaded', engineReady || audioEngine?.loadsTrackAtBoot?.() === false || reuseAudioEngine);
    // World visuals were built by the mode activation above (textured or plain sphere) — the
    // step tracks that, not the presence of a GLB URL (worlds are never loaded as GLB).
    reportLoadProgress.setStep('modelLoaded', modeResult !== false);

    if (!reuseAudioEngine || !getAudioEngine()) {
      releaseInteractions?.();
      releaseInteractions = setupInteractions(dataManager, audioEngine, parameterManager, orbiterModeController, panelManager, transportControl);
      // The React PlaybackPanel renders its own waveform chrome — no legacy toolbar drawer.
    }

    if (!reuseAudioEngine || !getAudioEngine()) {
      setAudioEngine(audioEngine);
      setAudioEngineDisposeBound(audioEngineDisposeBound);
    }

    return {
      worldLoaded: modeResult !== false,
      engineReady,
    };
  };
}
