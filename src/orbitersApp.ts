/**
 * @file src/orbitersApp.ts
 * @description The Orbiters runtime, built by `createOrbitersApp()` (called from Main.ts, the
 * composition root). Constructs the scene/world/audio/parameter singletons, wires session
 * bootstrap + lifecycle handlers, and returns `{ start, parameterManager }`. Scene setup, parameter
 * management, interactions, and rendering are all assembled here.
 * @version 2.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾 
 * @license MIT
 * @date 2024-12-07
 * @memberof CoreModule 
 */
/**
 * @namespace CoreModule
 * @description The **CoreModule** serves as the backbone of the application, organizing and executing foundational logic. 
 * It provides a centralized system for managing interactions, parameter transformations, and application state, 
 * ensuring seamless operation and integration of various components.
 */

/**
 * @namespace InputInterface
 * @description Provides documentation for sensors, MIDI controllers, touch, and other user input mechanisms. 
 * This namespace focuses on capturing, processing, and responding to user interactions efficiently and intuitively.
 */

/**
 * @namespace 2DGUI
 * @description Handles all 2D graphical user interface elements, including sliders, buttons, knobs, and parameter displays. 
 * This namespace integrates WebAudioControls for creating custom, reusable components to control audio parameters seamlessly. 
 * Its focus is on interactive and visually appealing controls optimized for 2D environments.
 */

/**
 * @namespace 3DGUI
 * @description Manages 3D graphical user interface components, including interactive elements within 3D scenes. 
 * It integrates seamlessly with Three.js to provide immersive user interactions.
 */

/**
 * @namespace AudioEngine
 * @description Encapsulates the core logic for audio processing, synthesis, and playback. 
 * This namespace manages the Web Audio API, the orbiters, and audio parameters to create a dynamic sound environment.
 */
// -----------------------------
// Import Statements
// -----------------------------

// Import scene setup and space elements
import { hydrateControlTooltips } from './ui/controlTooltips';
import './ui/uiCoreShim';

import {
    ensureOscilloscopeOverlay,
    updateOscilloscopePerformanceProfile,
    configureCameraAutomation,
    drawRing,
    isRingEnabled,
    destroyOscilloscopeOverlay,
} from './world/Scene';
import { getCameraFocus, resolveCameraAxes, setCameraFocus } from './world/cameraFocus';
import { RingOscilloscope } from './world/Ring';
import { createLookRuntime } from './visual/lookRuntime';
import {
  bindPerformanceModeVisibilitySync,
  hydratePerformanceModeFromUserSettings,
  initPerformanceMode,
  isPerformanceModeEnabled,
  subscribePerformanceMode,
} from './config/performanceMode';
import { hydrateMidiControlSettings } from './input/midi/midiControlSettings';
import { mountLightOut } from './light/lightOutGate';
import { createSceneProfileController } from './world/sceneProfileController';
import { applySpaceBackground, setSkyLight } from './world/SceneSpace';
import { createPerformanceBackdrop } from './world/performanceBackdrop';

import { WorldSceneController } from './world/WorldSceneController';
import { WorldManagerExtended } from './world/WorldManagerExtended';
import { OrbiterModeController } from './orbiter/OrbiterModeController';
import {
    getWorldInteractionModeFromUrl,
    getDirectPayloadFromURL,
    deriveDescriptorFromHydratedPayload,
    getSessionIdFromUrl,
    getFpsOverlayEnabledFromUrl,
} from './utils/urlParams';
import {
    resolveGraphicsPreset,
    normalizeGraphicsPresetKey,
    getGraphicsPresetByKey,
    setActiveGraphicsPreset,
} from './config/performance';
import {
    resolveAudioPerformancePreset,
    normalizeAudioPerformanceKey,
    getAudioPerformancePresetByKey,
    persistAudioPerformanceKey,
    getAudioPerformanceThrottleMs,
} from './config/audioPerformance';
import { buildEditModeFallback } from './defaults/editModeFallback';
import { unlockAudio } from './audio/nativeAudio';

// Data manager for handling application data
import { DataManager } from './api/dataManager/index';

// Internationalization

// Constants for configuration and defaults
import {
    Constants,
    AXIS_ROTATION_CONSTRAINTS,
    setPerformanceThrottleMs,
} from './config/Constants';
import { getPlatformDefaults } from './api/clientConfig';

// The page's session record
import { getOrbiterSession, updateOrbiterSession } from './session/orbiterSession';
// The embed contract, for an Orbiter framed by another page
import { openOrbiterEmbed } from './embed/orbiterEmbed';



// Interaction and UI setup
import { bindViewportHandlers, sendWorldSize } from './ui/viewport';
import { applyBrandVars } from './api/orbiterThemes';
import { activateMarkedControlTooltips } from './ui/controlTooltips';
import { PLAY_AUDIO_SOURCE, STUDIO_PREVIEW_SOURCE, createSessionManager } from './session/sessionController';
import { createPlaybackSessionLoader } from './session/playbackSessionLoader';
import { createInitializeBaseFlow } from './orbiter/baseFlow/createInitializeBaseFlow';
import { registerToggleParams } from './orbiter/baseFlow/rootParams';
import { sessionDescriptorSignature, sanitizeId } from './session/sessionDescriptor';




// Parameter manager for managing adjustable parameters
import { ParameterManager } from './core/ParameterManager';
import { PanelManager } from './core/PanelManager';
import { CameraController } from './input/CameraController';
import { voiceRegistry, PRIMARY_VOICE_ID } from './voice/VoiceRegistry';
import { Deck } from './voice/Deck';
import { getSharedClockState } from './sync/init';
import { TransportControl } from './ui/TransportControl';

// Notifications handler
import { createOrbitersUsageEventsClient } from './platform-events/orbitersUsageEvents';
import { initTrackLoopPersistence } from './sync/trackSettingsCommit';
import { TEMPO_MIN_BPM, TEMPO_MAX_BPM } from './sync/tempoRange';
import { initCapture } from './export/capture';
import { isCaptureWindow, bootCaptureWindow, isRenderHeldForCapture } from './export/captureWindow';


import { LfoBank } from './input/lfoBank';
import { MIDIControllerInstance } from './input/midi/MIDIController';
import { hideLoadingScreen, showBootMessage } from './boot/loadingScreen';
import { getT } from './i18n/index';
import notifications from './core/AppNotifications';
import { createLoadProgress } from './boot/loadProgress';

// Auth sync between shared session cookie and Firebase
import { ensureFirebaseAuthFromSession, isIdentityEstablished } from './auth/sessionAuth';
import { expectAudioCacheReconcile, reconcileAudioCacheOwner } from './audio/playback/audioCacheStore';
import { expectOwnerReconcile, reconcileOfflineLibraryOwner } from './offline/offlineLibraryStore';
import { refreshOfflineSnapshot } from './offline/offlineLibrary';
// The editor demo, as the boot declared it (from the URL, once): it opens the fixed default Orbiter
// whatever else the URL names, and a host cannot swap another one in.
import { isDemoReadOnly } from './offline/offlineMode';
import { createSceneRuntime } from './visual/scene/runtime';
import { createVoiceRack } from './voice/voiceRack';
import { createBodySceneCanvas } from './visual/scene/bodyCanvas';
import { createFramePass } from './visual/scene/framePass';
import { createRingHandle } from './visual/scene/ringHandle';
import { createLensHandle, lensSwing } from './visual/scene/lensHandle';
import { worldDimensionOf } from './rack/constants';
import { resolveSceneCost } from './visual/scene/cost';
import { askForNewerPrograms } from './audio/modules/engines/faust/releasedPrograms';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

// ...existing code...

/**
 * Construct the Orbiters runtime: builds every singleton, wires the session interceptors and
 * lifecycle handlers, and returns `{ start, parameterManager, voiceId, suspend, resume, dispose }`.
 * Call once, after i18n is ready (the composition root awaits `initI18n()` before constructing the
 * app). `start()` kicks the DOM-ready boot: initial session fetch → React mount → render ring.
 *
 * All options default to today's single-orbiter behavior (so `createOrbitersApp()` with
 * no args is byte-identical). The multi-orbiter composition owner (createMultiOrbiterApp) passes them
 * for the PRIMARY (full) voice:
 * @param [opts.voiceId] the realm-registry key + the engine-registration target voice
 *   (defaults to PRIMARY_VOICE_ID — the single always-active voice).
 * @param [opts.outputNode] a shared master bus (host.getInputNode()) the adapter mixes into,
 *   skipping its own limiter (default null → own limiter → the speakers).
 * @param [opts.transport] a shared transport for the adapter (default null → own
 *   TransportController over its own shared-package Transport — per-voice transport is independent).
 * @param [opts.installLifecycle] install this instance's page-lifecycle handlers (default
 *   true; the multi-orbiter shell passes false and owns ONE shared handler set, driving the returned
 *   suspend/resume/dispose).
 * @param [opts.sessionDescriptor]
 *   the entity this voice should boot (default null → resolve from the URL / host bridge as today).
 *   The multi-orbiter shell passes the PRIMARY voice's roster entry so the multi boot honors
 *   roster[0] instead of the URL fallback.
 */
/** The source of a session re-read a realm host asks for after patching its playback session. */
const HOST_SESSION_RELOAD_SOURCE = 'playback-session:host';

/** How one voice is built: the single-orbiter page takes the defaults; the multi-orbiter shell sets the realm parts. */
export interface OrbitersAppOptions {
    voiceId?: string;
    outputNode?: Loose;
    transport?: Loose;
    installLifecycle?: boolean;
    sessionDescriptor?: {
        trackId?: string | null; trackVersion?: Loose; orbiterId?: string | null; orbiterVersion?: Loose;
        entangledWorldId?: string | null; entangledWorldVersion?: Loose;
        /** A playback session to play (a draft a host previews): it wins over the ids above. */
        sessionId?: string | null;
    } | null;
    canvasEl?: HTMLCanvasElement | null;
    sharedRenderer?: Loose;
    mountChrome?: boolean;
    uiContainer?: HTMLElement | null;
    isPrimary?: boolean;
    eventBus?: EventTarget | null;
    sharedRealm?: boolean;
}

export function createOrbitersApp({
    voiceId = PRIMARY_VOICE_ID,
    outputNode = null,
    transport = null,
    installLifecycle = true,
    sessionDescriptor = null,
    canvasEl = null,
    // In the multi-orbiter realm the ViewportCompositor owns ONE renderer; a scene voice
    // passes it here and its WorldSceneController borrows it (one WebGL context → textures upload for
    // every voice) instead of creating its own. No `sharedRenderer` → single-orbiter is byte-identical.
    sharedRenderer = null,
    mountChrome = true,
    // The DOM cell to mount this voice's React UI into (a grid tile). Null →
    // single-orbiter, mounts to document.body and fills the viewport (byte-identical).
    uiContainer = null,
    // In a multi grid exactly one voice owns the realm-global UI side effects
    // (the `data-ui-react` body attr + `.dark` class). Single-orbiter always owns them.
    isPrimary = false,
    // The voice's session event bus. Single-orbiter defaults to `window` (byte-identical);
    // a multi-orbiter voice passes its OWN EventTarget so session→world signals don't cross-talk between
    // voices (otherwise only one of N planets loads its world texture).
    eventBus = (typeof window !== 'undefined' ? window : null),
    // True when this voice lives in the shared multi-orbiter realm. Drives two policies
    // explicitly (rather than inferring them from bus identity): the voice neither touches the ONE
    // global boot overlay (per-tile overlays own feedback) nor prunes the realm-shared release
    // caches (one voice's load must not evict its siblings' releases). Single-orbiter: false.
    sharedRealm = false,
}: OrbitersAppOptions = {}) {
const IS_IFRAME = typeof window !== 'undefined' && window.self !== window.top;

// Precompute URL parameters & initial mode
const INITIAL_URL_PARAMS = new URLSearchParams(window.location.search);
// Fixed-size capture window: the same orbiter with the full interface, sized to the chosen
// aspect. Window snapping + auto-record (once the orbiter is loaded) is wired in handleDomReady.
const IS_CAPTURE_WINDOW = isCaptureWindow();
const INITIAL_WORLD_MODE = getWorldInteractionModeFromUrl(INITIAL_URL_PARAMS);
// Framed by another page to be played (the embed contract): the lone play voice only.
const FRAMED_PLAY = IS_IFRAME && !sharedRealm && INITIAL_WORLD_MODE !== 'edit';
const INITIAL_GRAPHICS_RESOLUTION = resolveGraphicsPreset(INITIAL_URL_PARAMS);
const INITIAL_GRAPHICS_PRESET_KEY = INITIAL_GRAPHICS_RESOLUTION.key;
const INITIAL_GRAPHICS_PROFILE = INITIAL_GRAPHICS_RESOLUTION.preset;
const INITIAL_GRAPHICS_PREFERENCE = INITIAL_GRAPHICS_PROFILE.label;
const INITIAL_AUDIO_RESOLUTION = resolveAudioPerformancePreset(INITIAL_URL_PARAMS);
const INITIAL_AUDIO_PRESET_KEY = INITIAL_AUDIO_RESOLUTION.key;
const INITIAL_AUDIO_PROFILE = INITIAL_AUDIO_RESOLUTION.preset;
// A realm voice given a playback session (a draft its host previews): the session is the item.
const PLAYS_HOST_SESSION = Boolean(sanitizeId(sessionDescriptor?.sessionId ?? null));
// A realm voice names its session in its descriptor; the standalone app reads it from the URL.
const INITIAL_SESSION_ID = sanitizeId(sessionDescriptor?.sessionId ?? null) ?? getSessionIdFromUrl(INITIAL_URL_PARAMS);
// The voice is opened on an Orbiter with no audio named (its card on the site, a link to it): it
// plays its creator's audio or the default one (assembler.js `orbiterAudioId`), and the listener can
// pick another while it runs. Play only: the Studio opens an Orbiter with the track it edits against.
const opensOrbiterFromLink =
    INITIAL_WORLD_MODE !== 'edit' &&
    !INITIAL_SESSION_ID &&
    !isDemoReadOnly() &&
    !(sessionDescriptor?.trackId || INITIAL_URL_PARAMS.get('trackId')) &&
    Boolean(sessionDescriptor?.orbiterId || INITIAL_URL_PARAMS.get('orbiterId') || INITIAL_URL_PARAMS.get('engineId'));
const INITIAL_FPS_OVERLAY_ENABLED = getFpsOverlayEnabledFromUrl(INITIAL_URL_PARAMS);
// Resolved synchronously from the url (or this device's stored preference) so the FIRST frame is
// already the right look — a boot that draws the full world and switches a moment later would pay
// the whole cost the mode exists to avoid, including the sky file's fetch.
const PREFERS_PERFORMANCE_MODE = initPerformanceMode(INITIAL_URL_PARAMS);
// The Studio too: it edits instruments and effects, where the planet is not needed but the audio
// headroom is. An author who wants to watch the planet turns the mode off.
const INITIAL_PERFORMANCE_MODE = PREFERS_PERFORMANCE_MODE;
const usageEvents = createOrbitersUsageEventsClient({
    mode: INITIAL_WORLD_MODE,
    getEngine: () => audioEngine || voiceRegistry.getActive()?.audioEngine || null,
});
usageEvents.start();
// Remember this user's loop (on/off + region) per track — one listener on the shared loop event, so
// every surface that can move a loop persists without having to know about persistence. See
// `initTrackLoopPersistence`. Lives as long as this voice, like the usage-events client above: both
// listen on the page, so a voice removed from a collection takes them off in its dispose, or the
// page would keep the whole voice alive (and hear its events) for the rest of the session.
const stopTrackLoopPersistence = initTrackLoopPersistence(voiceId);
// Aborted in dispose: page listeners this voice adds with its `signal` come off with it.
const voiceLifetime = new AbortController();

let activeGraphicsProfileKey = INITIAL_GRAPHICS_PRESET_KEY;
let activeGraphicsProfile = INITIAL_GRAPHICS_PROFILE;
let activeAudioProfileKey = INITIAL_AUDIO_PRESET_KEY;
let activeAudioProfile = INITIAL_AUDIO_PROFILE;

// Retrieve the canvas element for 3D rendering. A per-voice canvas (multi-orbiter scene voice)
// may be injected; the single-orbiter default stays the fixed #canvas3D.
//
// With the 3D off a realm builds no compositor, so a voice joining one is handed NO canvas — there
// is none to lend. Inside this app the fallback below still finds the page's own `#canvas3D`, but an
// EMBEDDING host has no such element, so the fallback found nothing and the voice threw before it
// could show anything at all. What is missing there is an element, not a drawing surface: a realm
// voice never renders through its own canvas — the compositor owns the one renderer, and turning the
// 3D back on hands this voice THAT renderer, never this element. So an unattached canvas is the
// honest answer, and only for a realm voice: a lone orbiter really does need a real one, and must
// still say so.
const canvas3D =
    canvasEl
    || document.getElementById('canvas3D')
    || (sharedRealm ? document.createElement('canvas') : null);

// Shared scene controller integrates renderer, camera, controls
const worldController = new WorldSceneController(canvas3D as HTMLCanvasElement | null, {
    performanceProfile: INITIAL_GRAPHICS_PROFILE,
    sceneProfile: INITIAL_PERFORMANCE_MODE ? 'off' : 'full',
    showFpsOverlay: INITIAL_FPS_OVERLAY_ENABLED,
    sharedRenderer,
    // Told rather than inferred from `sharedRenderer`. A realm voice that BOOTS with the 3D off is
    // handed no renderer at all, so a voice that guessed from that would decide it was a lone orbiter
    // and go on to build a renderer of its own on the realm's behalf.
    realmVoice: sharedRealm,
    // This voice's ONE camera-input surface = its cell in a shared realm (`uiContainer`), or the
    // app's fullscreen canvas single-orbiter. Always set (never the shared canvas), so the CameraController
    // binds exactly one element it owns.
    inputElement: uiContainer ?? canvas3D,
});
// `camera` is never read here; the underscore keeps the property read as it was.
const { scene, camera: _camera, renderer } = worldController;

// The ParameterManager is constructed up-front (no singleton) so camera automation,
// edit mode, MIDI, and the LFO bank all receive the SAME per-voice instance via DI. Param
// REGISTRATION (x/y/z, sync-bpm, ...) still happens below — subscribers (camera automation) bind
// to the live manager before the params exist, exactly as the prior singleton timing did.
const parameterManager = new ParameterManager();
// The voice's LFO bank follows its parameters from their first value (it subscribes before they are
// registered) and mirrors what readers show onto this voice's event bus.
const lfoBank = new LfoBank(parameterManager, { eventBus, voiceId });
// Its modules read the bank in the audio: each engine this voice is given hears it from then on.
const offLfoAudio = voiceRegistry.onAudioEngineAssigned((voice) => {
    if (voice?.id === voiceId) lfoBank.setAudio(voice.audioEngine ?? null);
});
// The MIDI controller is a module-level singleton built at import (before any voice); inject the
// voice's manager now and let it create its feedback bridge.
if (MIDIControllerInstance) {
    MIDIControllerInstance.setParameterManager(parameterManager);
}

// Gate this voice's camera orbit on ITS OWN playback state, resolved off the registry each frame (the
// audio engine attaches after its async init). In the multi-stage collection view all voices share one
// realm, so reading the realm-global playback made every camera animate when any one voice played;
// scoping to this voice keeps play/Space animating only the focused (playing) orbiter. Single-orbiter
// registers one always-active voice, so this reads the same state the global would have (equivalent).
configureCameraAutomation(
    worldController,
    parameterManager,
    () => voiceRegistry.get(voiceId)?.audioEngine?.getPlaybackState() ?? 'stopped',
    // What this voice's camera orbits — the world, its first moon or its star system; a body this world
    // does not have puts the choice back to the body the camera was on.
    () => getCameraFocus(voiceId),
    ((body: Loose) => setCameraFocus(voiceId, body ?? 'world')) as Loose,
    (() => resolveCameraAxes(parameterManager, voiceId)) as Loose,
);

// Construct THIS voice's oscilloscope up-front (no module singleton) and keep the
// reference in this module's closure. It is attached to the VoiceContext at registration below, and
// every boot-time oscilloscope call (perf profile, overlay attach) passes this same instance. Built
// here — before the perf-profile / overlay-attach calls and before the render callback that reads it
// — so there is no swallowed ReferenceError / black screen from touching it before construction.
const oscilloscope = new RingOscilloscope();
updateOscilloscopePerformanceProfile(oscilloscope, INITIAL_GRAPHICS_PROFILE);
// The module screens' frame rate follows the tier (config/performance.ts `pictureFrame`).
setActiveGraphicsPreset(INITIAL_GRAPHICS_PRESET_KEY);

if (typeof window !== 'undefined') {
    (window as Loose).__orbitersGraphicsProfile = {
        key: activeGraphicsProfileKey,
        config: activeGraphicsProfile,
    };
    (window as Loose).__orbitersAudioProfile = {
        key: activeAudioProfileKey,
        config: activeAudioProfile,
    };
}
syncFeedbackThrottleToAudioProfile(activeAudioProfileKey);
// `from` matters: a key the account's cookie supplied must not be copied into this device's own
// remembered choice — see `persistAudioPerformanceKey`.
persistAudioPerformanceKey(activeAudioProfileKey, { from: INITIAL_AUDIO_RESOLUTION.source });

// Ensure the oscilloscope overlay exists and is attached
ensureOscilloscopeOverlay(oscilloscope, scene);

// Placeholder: instantiate extended manager (world content integration forthcoming)
// `getRenderer` rather than the destructured `renderer` above: that const is the value at BOOT, and
// the controller replaces its renderer on every no-3D toggle and every realm compositor swap. See
// WorldManagerExtended for what a stale one costs.
const worldManager = new WorldManagerExtended(scene, {
    renderer,
    getRenderer: () => worldController.renderer,
});
// Edit-mode emitter — getters resolve the controller + engine lazily (both declared below),
// so this needs no function hoisting and stays a plain const.
// The DOM element this voice's orbiter theme (--color1/2/3, font) is scoped to. For a
// multi tile that's its grid cell, so each tile shows its own world's colors; single-orbiter passes
// null: the look runtime then writes on documentElement (a page-wide theme).
const designThemeRoot = uiContainer || null;
// The voice's one Ring as its visual modules and its look share it (a Ring module draws it while its
// World dimension is on show).
// Switched on, the Ring's overlay is made again where the 3D gave it up (performance mode takes it
// down with the Ring off, and brings back only a Ring that was on then).
const ringHandle = createRingHandle({
    setEnabled: (on) => {
        oscilloscope.setEnabled(on);
        if (on && !is3dOff()) ensureOscilloscopeOverlay(oscilloscope, scene);
    },
    setCustomColor: (color) => oscilloscope.setCustomColor(color),
    setAmplitudeMultiplier: (value) => oscilloscope.setAmplitudeMultiplier(value),
    setRadiusMultiplier: (value) => oscilloscope.setRadiusMultiplier(value),
    setTiltDeg: (value) => oscilloscope.setTiltDeg(value),
});
// What this voice shows of its Orbiter's look (its colours and faces): the record arrives with each
// load; play follows the World's dimension switches, the Studio drives it while open.
const lookRuntime = createLookRuntime({ themeRoot: designThemeRoot, ring: ringHandle, voiceId });
const showLookOf = (orbiter: Loose) => lookRuntime.setRecord(orbiter?.rack ?? null, { loaded: true });
// De-singletonization: this voice OWNS its PanelManager (not a module singleton),
// so opening a panel in one tile doesn't move the others. It broadcasts panel changes on this voice's
// eventBus (window for single-orbiter → byte-identical) and scopes its chrome to the voice's root.
const panelManager = new PanelManager({
    eventBus,
    root: uiContainer ?? (typeof document !== 'undefined' ? document : null),
    voiceId,
});
// De-singletonization: this voice OWNS its TransportControl (not a singleton),
// so play/pause in one tile drives only that tile's orbiter. It dispatches transport-state-change on
// this voice's eventBus (window for single-orbiter → byte-identical).
const transportControl = new TransportControl(<Loose>{
    eventBus,
    root: uiContainer ?? (typeof document !== 'undefined' ? document : null),
});
// The scene profile's owner is created further down — it needs the oscilloscope and the monitor
// hydration, which do not exist yet. Until it does, the value resolved at boot IS the answer; after
// that every reader asks the owner, so nothing else has to know how the preference is stored.
let sceneProfileOwner: Loose = null;
const is3dOff = () => (sceneProfileOwner ? sceneProfileOwner.is3dOff : INITIAL_PERFORMANCE_MODE);

const orbiterModeController = new OrbiterModeController({
    worldManager,
    scene,
    defaultMode: INITIAL_WORLD_MODE,
    parameterManager,
    // Stamp this voice's dimension-changed events (single-orbiter null → byte-identical).
    voiceId,
    is3dOff,
    // Play mode's host star ticks on this voice's loop and pulses with its main output (the master
    // meter after the limiter — the same reading the oscilloscope ring draws).
    frames: worldController,
    getMainLevel: () => audioEngine?.getAmplitude?.() ?? 0,
    onModeChanged: (_mode: Loose) => {}
});

// Instantiate the DataManager for handling track data. Constructed BEFORE bindViewportHandlers
// because that runs an initial resize synchronously, which calls getTrackId() → dataManager (the
// active trackId now lives on the DataManager instance, not a Constants global).
// Does this voice own the ONE global boot overlay? Only the single-orbiter app (whose
// event bus IS window) does. A multi/collection voice gets its own EventTarget, reports progress
// on it (per-tile overlays subscribe there), and must never touch the global overlay — previously
// N voices thrashed the one 4-step counter and the FIRST voice to finish removed the overlay while
// its siblings were still loading behind a black screen.
const ownsGlobalLoadingScreen = !sharedRealm;
const loadProgress = createLoadProgress({ voiceId, eventBus, mirrorGlobal: ownsGlobalLoadingScreen });

// Observable per-voice boot completion — settles `{ok}` when this voice's bootstrap
// finishes (or falls back). The multi shell awaits it (with a deadline) so ONE stuck voice can no
// longer hang the whole realm invisibly; single-orbiter never awaits it.
let resolveWhenReady: Loose;
const whenReady = new Promise<{ ok: boolean; audioReady?: boolean; fallback?: boolean; error?: unknown }>((resolve) => { resolveWhenReady = resolve; });
function settleReady(result: Loose) {
    if (resolveWhenReady) {
        resolveWhenReady(result);
        resolveWhenReady = null;
    }
}

// The descriptor goes in so this voice's release pin (`trackVersion`) survives all the way to
// the release fetch — the shared realm's one page URL cannot carry a per-voice version.
const dataManager = new DataManager({
    eventBus,
    loadProgress,
    sharedRealmCache: sharedRealm,
    sessionDescriptor,
});

// This voice's DECK — the one owner of its sync/warp flags, tempo, meter, grid, and beat clock. The
// coordinator fans each master/status change to it; its shared-clock source reads the realm clock live
// (a function so the beat is never cached). Seeded from trackData by the audio adapter. `collection`
// comes from the CONSTRUCTION PATH (sharedRealm), never the live registry size — sibling voices
// register asynchronously, so size at construction lies. A solo deck mirrors the master and keeps the
// historical follow rule (only while the sync session is enabled), byte-identical.
const deck = new Deck({ voiceId, collection: sharedRealm });
deck.setSharedClockSource(() => getSharedClockState());

// Register this orbiter as the single voice in the realm registry — the realm-global
// replacement for the old `window.__orbitersWorldController/WorldMode` + `window.dataManagerInstance`
// slots that the last-booted orbiter used to clobber. Single boot = one always-active voice, so
// every reader resolves it via `voiceRegistry.getActive()`. The audio engine and the LFO bank are
// filled onto this same record below, once they exist (two-phase: sync fields now, async ones later).
// The VOICE owns its camera-input controller — created here at boot (world + params + the voice's
// input surface all exist) and disposed with the voice, not spun up/torn down on every jamming-panel
// enter/exit. Panel state is now just a drive filter (see PanelManager). It focuses this voice on
// pointerdown, so no realm-level hit-test is needed.
const cameraController = new CameraController(worldController, parameterManager, voiceId);

// The voice's visual modules: each dimension's visual rack, mounted on this voice's scene and ticked on
// its one clock, at the cost the graphics preset and performance mode allow. The voice's modules hand
// it the racks; a module shows only while this voice plays, unless its slot shows while stopped.
// The voice's one frame pass (the grit group's): in the world's post-pass slot only while an effect holds it.
const framePass = createFramePass({ install: (pass) => worldController.setPostPass(pass) });
// The voice's one camera lens (the Lens module's): its swing is gentler on the low preset.
const lensHandle = createLensHandle(worldController.camera, () => lensSwing(resolveSceneCost(activeGraphicsProfileKey, false).quality));
const sceneCanvases = Object.fromEntries((['world', 'moon', 'star'] as const).map((body) => [body, createBodySceneCanvas({
    body,
    scene,
    attach: (group) => worldController.attachOverlay(group),
    detach: (group) => worldController.detachOverlay(group),
    framePass,
    ring: ringHandle,
    lens: lensHandle,
})]));
const sceneRuntime = createSceneRuntime({
    frames: worldController,
    canvases: sceneCanvases as Loose,
    cost: () => resolveSceneCost(activeGraphicsProfileKey, isPerformanceModeEnabled()),
    playing: () => voiceRegistry.get(voiceId)?.audioEngine?.getPlaybackState?.() === 'playing',
    // A World dimension's rack draws its Ring only while that dimension is on show; a Moon's or the
    // Star's modules always show.
    showing: (dimensionId) => {
        const world = worldDimensionOf(dimensionId);
        return world ? lookRuntime.showsWorld(world) : true;
    },
    // One body group's level, read from whichever engine the voice runs now (a rebuilt one re-taps).
    input: (source) => {
        let engine: Loose = null;
        let tap: Loose = null;
        return {
            read() {
                const current = voiceRegistry.get(voiceId)?.audioEngine ?? null;
                if (current !== engine) {
                    tap?.dispose();
                    engine = current;
                    tap = current?.createInputTap?.(source) ?? null;
                }
                return tap?.read() ?? null;
            },
            dispose() {
                tap?.dispose();
                tap = null;
                engine = null;
            },
        };
    },
});

// What the voice runs of its Orbiter's rack: its chains, what its axes drive, how its dimensions are
// wired. Kept for the voice's life; the boot hands play the released rack, the Studio its draft, and
// the interface (mounted again with every session) only reads and edits it.
let playCapabilities: typeof import('./ui/react/engine/playCapabilities') | null = null;
const loadPlayCapabilities = () => import('./ui/react/engine/playCapabilities').then((play) => (playCapabilities = play));
const voiceRack = createVoiceRack({
    // As its interface knows it: a multi tile by its id, the lone voice by none.
    voiceId: uiContainer ? voiceId : null,
    registryId: voiceId,
    parameterManager,
    engine: () => {
        const engine = voiceRegistry.get(voiceId)?.audioEngine;
        return typeof engine?.setModuleChain === 'function' ? engine : null;
    },
    scenes: () => sceneRuntime,
    dimensions: () => orbiterModeController.modes?.edit ?? null,
    transport: {
        getState: () => transportControl.getState() as Loose,
        isPlaying: () => transportControl.isPlaying(),
        loopActive: () => Boolean(voiceRegistry.get(voiceId)?.audioEngine?.isLoopActive?.()),
    },
    // A toggle flipping the transport, or a REC take writing, goes through the play capabilities, which
    // know a multi tile by its id and the lone voice by none (as its interface does). Loaded with the
    // interface, so asked for when first used rather than in the boot's first load; once loaded, run at
    // once, so a take's writes land in order and each reads the last.
    act: (name, args: Loose = {}, mode) => {
        const run = (play: typeof import('./ui/react/engine/playCapabilities')) => play.runPlay(name, uiContainer ? { voice: voiceId, ...args } : args, mode);
        if (playCapabilities) {
            run(playCapabilities);
            return;
        }
        loadPlayCapabilities()
            .then(run)
            .catch((error) => console.warn('[voiceRack] a play action could not run', error));
    },
    readyAct: () => { if (!playCapabilities) void loadPlayCapabilities().catch(() => {}); },
    onEngineChange: (listener) => voiceRegistry.onAudioEngineAssigned((voice) => {
        if (voice?.id === voiceId) listener();
    }),
    lfoBank,
});

// Reloads a host asks for after patching the session, run one at a time after the boot settles, so
// an older read never lands after a newer one. Asks that queue up merge into one read.
let queuedReload: string[] | null | undefined;
let reloadRun: Promise<void> | null = null;
function reloadPlaybackSession(changed: string[] | null = null) {
    if (!PLAYS_HOST_SESSION || !INITIAL_SESSION_ID) return Promise.resolve();
    queuedReload =
        queuedReload === undefined
            ? changed
            : queuedReload && changed
              ? Array.from(new Set([...queuedReload, ...changed]))
              : null;
    reloadRun ??= (async () => {
        await whenReady;
        while (queuedReload !== undefined && !instanceDisposed) {
            const next = queuedReload;
            queuedReload = undefined;
            await playbackLoader.loadBySessionId(INITIAL_SESSION_ID, {
                source: HOST_SESSION_RELOAD_SOURCE,
                changed: next,
                rawBase: lastResolvedSession?.raw ?? null,
            });
        }
        reloadRun = null;
    })();
    return reloadRun;
}

voiceRegistry.register(voiceId, <Loose>{
    id: voiceId,
    rack: voiceRack,
    parameterManager,
    lfoBank,
    worldController,
    sceneRuntime,
    // This voice's camera-input controller. Read by PanelManager to gate drive on panel change.
    cameraController,
    worldMode: orbiterModeController,
    dataManager,
    // The voice's resolved trackId (the loaded track wins; the boot descriptor / URL are the pre-load
    // fallback). Read by the capture flow when the engine is embedded in a host page, to target this
    // voice's track in the standalone app.
    getTrackId: () =>
        dataManager.activeConfigRequest?.trackId ??
        sessionDescriptor?.trackId ??
        INITIAL_URL_PARAMS.get('trackId') ??
        null,
    transportControl,
    // Rendering hand-off for capture. Recording opens a second orbiter window, and two live render
    // loops is exactly the cost recording can least afford — so the capture flow walks this registry
    // (the same walk it already does to pause transports) and parks every voice's visuals for the
    // duration. Per voice, so a collection or feed realm hands over every stage, not just the one
    // whose RECORD was pressed.
    suspendVisuals: suspendVisualResources,
    resumeVisuals: resumeVisualResources,
    // This voice's own PanelManager (panel state is per-voice, de-singletonized).
    panelManager,
    // This voice's event channel — the SAME EventTarget the PanelManager dispatches on
    // and the React engine context subscribes to (window for single-orbiter). Registering it here is
    // what lets `resolveEngineContext` find it via `getVoice().eventBus` so dispatch + subscribe match.
    eventBus: eventBus as EventTarget,
    // A host that patched this voice's playback session (another world, another Orbiter) asks it to
    // read the session again; only the parts named in `changed` are reloaded, so nothing restarts.
    reloadPlaybackSession,
    deck,
    // The voice owns its ring oscilloscope (constructed above, attached to this
    // voice's scene). The render loop and active-voice consumers resolve it off the registry.
    oscilloscope,
    // What the voice shows of its Orbiter's look; the Studio drives it while open.
    look: lookRuntime,
    get opensOrbiter() {
        return opensOrbiterFromLink;
    },
    // The World the voice was opened with (none named: null); an audio picked later keeps it.
    openedWorldId: sessionDescriptor?.entangledWorldId || INITIAL_URL_PARAMS.get('entangledWorldId') || INITIAL_URL_PARAMS.get('worldId') || null,
    // The voice's DOM root — `document` for single-orbiter (so scoped lookups are
    // byte-identical), a per-voice subtree in multi-orbiter.
    rootEl: typeof document !== 'undefined' ? document : null,
    // The element this voice's orbiter theme (`--color1/2/3`) is written to (its grid cell in
    // multi-orbiter; null in single-orbiter where the theme lands on documentElement directly). The
    // multi shell reads it on focus change to mirror the FOCUSED tile's accent onto documentElement so
    // body-portalled menus (More / Monitor) theme correctly.
    themeRoot: designThemeRoot,
});

// The window-following bits of the fullscreen single-orbiter shell: the nav viewport state and the
// world-size message to the host. Renderer size and camera aspect are NOT here — `worldController`
// owns those and fits them to the canvas box (which edit mode's sheet makes smaller than the window).
// This belongs ONLY to a voice that OWNS its renderer; a shared-renderer voice is sized/framed
// per-cell by the ViewportCompositor, and its host must not be told a fullscreen world size.
// (Gated on the CONSTRUCTION PATH, not `mountChrome` — multi tiles now mount chrome but must not
// reframe. Not on `!sharedRenderer` either: a realm tile booting with the 3D off is handed no
// renderer, and would then mistake itself for the standalone app.)
if (!sharedRealm) {
    // Null with the 3D off; viewport.ts reads it optionally.
    bindViewportHandlers({
        renderer,
        getTrackId: () => dataManager.activeConfigRequest?.trackId ?? null,
    });
}

const sessionManager = createSessionManager({
    dataManager,
    updateOrbiterSession,
    eventBus,
});

const playbackLoader = createPlaybackSessionLoader({
    dataManager,
    sessionManager,
    eventTarget: eventBus,
});

if (eventBus) {
    eventBus.addEventListener('orbiters:session-load', interceptPlaybackSessionLoad, { capture: true, signal: voiceLifetime.signal });
    eventBus.addEventListener('orbiters:session-update', interceptPlaybackSessionUpdate, { capture: true, signal: voiceLifetime.signal });
}

function syncFeedbackThrottleToAudioProfile(profileKey: Loose) {
    const throttleMs = getAudioPerformanceThrottleMs(profileKey);
    setPerformanceThrottleMs(throttleMs);
}

function getLastSessionResolution() {
    if (sessionManager && typeof sessionManager.getLastResolution === 'function') {
        return sessionManager.getLastResolution();
    }
    return null;
}

function refreshDimensionScopedUi() {
    const resolution = getLastSessionResolution();
    if (!resolution || resolution.ok === false) {
        return;
    }

    const entangledWorld = resolution.entangledWorld ?? resolution.track?.entangledWorld ?? null;
    lfoBank.setWorld(entangledWorld);
}

// Every voice refreshes on its own switches. A switch is stamped with the voice it acts on (none in
// a single Orbiter); another tile's switch is not this voice's business.
function onDimensionChanged(event: Loose) {
    const switched = event?.detail?.voiceId;
    if (switched != null && switched !== voiceId) return;
    refreshDimensionScopedUi();
}
if (typeof document !== 'undefined') {
    document.addEventListener('orbiters:dimension-changed', onDimensionChanged, { passive: true });
}

// Instantiate the Audio Engine for managing playback
let audioEngine: Loose;
let orbiterWarningShown = false;
let lastSessionSignature: Loose = null;
let pendingSessionLoad: Loose = null;
let lastResolvedSession: Loose = null;
let usageEventsPlaybackUnsubscribe: Loose = null;

// Register the adjustable parameters for user 1 (the manager itself is constructed up-front,
// near the camera-automation wiring above — per-voice DI).
const {
    min: ROOT_AXIS_MIN = 0,
    max: ROOT_AXIS_MAX = 1,
    equilibrium: ROOT_AXIS_EQ = 0,
} = AXIS_ROTATION_CONSTRAINTS || {};

['x', 'y', 'z'].forEach((axis) => {
    parameterManager.addParameter(
        axis,
        ROOT_AXIS_EQ,
        ROOT_AXIS_MIN,
        ROOT_AXIS_MAX,
        true,
        'linear',
        (value) => value,
        (value) => value
    );
});
registerToggleParams(parameterManager);

function syncUsageEventsPlaybackListener() {
    if (typeof usageEventsPlaybackUnsubscribe === 'function') {
        usageEventsPlaybackUnsubscribe();
        usageEventsPlaybackUnsubscribe = null;
    }

    if (!audioEngine || typeof audioEngine.addPlaybackStateListener !== 'function') {
        return;
    }

    usageEventsPlaybackUnsubscribe = audioEngine.addPlaybackStateListener((payload: Loose = {}) => {
        usageEvents.handlePlaybackStateChange(payload);
    });
}

// The TRANSPORT tempo's range comes from `sync/tempoRange.ts` — the same range the deck clamps to,
// so this readout can never pin at a floor while the deck runs past it. The old 20–300 was a UI
// range with nothing behind it; what really limits a deck is its sink's playback rate, which is
// per track. `sync-track-bpm` below is a different quantity — a track's ANALYZED tempo — and keeps
// its own musical 20–300.
parameterManager.addParameter(
    'sync-bpm',
    120,
    TEMPO_MIN_BPM,
    TEMPO_MAX_BPM,
    true,
    'linear',
    (value) => value,
    (value) => value
);

parameterManager.addParameter(
    'sync-track-bpm',
    120,
    20,
    300,
    true,
    'linear',
    (value) => value,
    (value) => value
);

let audioEngineDisposeBound = false;
let visualResourcesSuspended = false;
let lifecycleHandlersInstalled = false;
let instanceDisposed = false;
// This voice's performance-mode subscriptions. The preference module's listener set is module level,
// so these MUST be released on teardown or a removed tile keeps its whole voice graph alive.
let unsubscribePerformanceMode: Loose = null;
let unbindPerformanceModeVisibility: Loose = null;
// The React-UI shell handle for this instance, so full teardown unmounts its root. Without this a voice
// removed in place (a collection stage cleared / replaced without changing the stage count) would leave
// its UI root rendering against a disposed engine over the now-empty cell.
let reactUIHandle: Loose = null;

function suspendVisualResources() {
    if (visualResourcesSuspended || instanceDisposed) {
        return;
    }
    try {
        worldController.setRenderActive?.(false);
    } catch (_) {}
    try {
        destroyOscilloscopeOverlay(oscilloscope);
    } catch (_) {}
    visualResourcesSuspended = true;
}

function resumeVisualResources() {
    // A live capture window owns the realm's rendering: while it is open this voice stays dark even
    // if its tab is re-shown or restored from bfcache. The capture flow lifts the hold itself.
    if (!visualResourcesSuspended || instanceDisposed || isRenderHeldForCapture()) {
        return;
    }
    // Nothing starts a render loop in a page nobody is looking at. Closing the capture window while
    // the source tab sits in the background would otherwise resume every voice behind the user —
    // the very cost this is here to avoid. The visibilitychange/pageshow handlers call this again
    // when the page actually comes forward, so the resume is deferred, not lost.
    if (document.visibilityState === 'hidden') {
        return;
    }
    try {
        ensureOscilloscopeOverlay(oscilloscope, scene);
    } catch (_) {}
    try {
        worldController.setRenderActive?.(true);
    } catch (_) {}
    visualResourcesSuspended = false;
}

function disposeOrbiterInstance({ reason = 'unknown' }: { reason?: string } = {}) {
    if (instanceDisposed) return;
    instanceDisposed = true;
    lookRuntime.dispose();
    // The page-level listeners, first: each one holds this whole voice.
    if (typeof document !== 'undefined') {
        document.removeEventListener('orbiters:dimension-changed', onDimensionChanged);
    }
    stopTrackLoopPersistence();
    voiceLifetime.abort();
    MIDIControllerInstance?.releaseParameterManager(parameterManager);
    if (typeof usageEventsPlaybackUnsubscribe === 'function') {
        usageEventsPlaybackUnsubscribe();
        usageEventsPlaybackUnsubscribe = null;
    }
    // Its usage session ends with it: what it counted is sent (as a beacon: this also runs while
    // the page unloads), and it stops hearing the page. A tile removed is the user's doing.
    try {
        usageEvents.endSession(reason === 'shell' ? 'user' : 'visibility');
        void usageEvents.flush({ useBeacon: true });
    } catch (_) {}
    usageEvents.dispose();

    // Settle this voice NOW: its in-flight bootstrap bails on `instanceDisposed`, so it will never
    // reach `settleReady` itself, and dispose has already cleared the deadline timer. The realm's boot
    // worker holds a slot on `settled` — without this, removing a voice mid-boot wedges the queue.
    settleReady({ ok: false, disposed: true });

    // Stop render loop and release visual GPU resources first.
    suspendVisualResources();

    offLfoAudio();
    lfoBank.dispose();

    // Dispose the voice's camera-input controller before its world (it removes a render callback
    // from the world + its pointer listeners from the input surface).
    try {
        cameraController?.dispose?.();
    } catch (error) {
        console.warn('[Main] Failed to dispose camera controller', { reason, error });
    }

    try {
        unsubscribePerformanceMode?.();
    } catch (_) {}
    unsubscribePerformanceMode = null;
    // The scene effects, before the world they draw on.
    try {
        sceneRuntime.dispose();
    } catch (error) {
        console.warn('[Main] Failed to dispose scene effects', { reason, error });
    }
    // Its own step: a scene effect that fails to let go must not leave the pass's texture behind.
    try {
        framePass.dispose();
        Object.values(sceneCanvases).forEach((canvas) => canvas.dispose());
    } catch (error) {
        console.warn('[Main] Failed to dispose the scene canvases', { reason, error });
    }
    try {
        unbindPerformanceModeVisibility?.();
    } catch (_) {}
    unbindPerformanceModeVisibility = null;
    // The black leaves with the voice. The container does not — it was lent by the realm and
    // outlives every host and every voice in it.
    try {
        performanceBackdrop?.dispose?.();
    } catch (_) {}
    // The sky, before the renderer that holds it. `worldController.dispose` never walks the scene, so
    // nothing else releases it — and in a realm the renderer it was uploaded to belongs to the
    // compositor and outlives this voice, so what is not given back here is leaked for the session,
    // once per tile removed. This also settles a sky file still in flight: it lands on a disabled
    // scene and is not put up.
    try {
        applySpaceBackground(scene, { enabled: false });
    } catch (error) {
        console.warn('[Main] Failed to release the scene background', { reason, error });
    }

    // The host star, for the same reason as the sky: its GPU resources live on the renderer.
    try {
        orbiterModeController.disposeStars();
    } catch (error) {
        console.warn('[Main] Failed to dispose the host star', { reason, error });
    }

    try {
        worldController.dispose?.();
    } catch (error) {
        console.warn('[Main] Failed to dispose world controller', { reason, error });
    }

    try {
        audioEngine?.dispose?.();
    } catch (error) {
        console.warn('[Main] Failed to dispose audio engine', { reason, error });
    }
    audioEngine = null;
    voiceRack.dispose();

    // Unmount this instance's React-UI root (see reactUIHandle). Removing a voice in place otherwise
    // leaves a live root over the cell; on a real page unload it's harmless but still the correct teardown.
    try {
        reactUIHandle?.unmount?.();
    } catch (error) {
        console.warn('[Main] Failed to unmount React UI shell', { reason, error });
    }
    reactUIHandle = null;
}

function installInstanceLifecycleHandlers() {
    if (lifecycleHandlersInstalled || typeof window === 'undefined' || typeof document === 'undefined') {
        return;
    }
    lifecycleHandlersInstalled = true;

    const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
            suspendVisualResources();
        } else {
            resumeVisualResources();
            // Resume AudioContext if the browser suspended it while the tab was in the background.
            // Safe to call repeatedly: a no-op when the context is already running.
            unlockAudio().catch(() => {});
            void audioEngine?.resumeAfterInterruption?.();
        }
    };

    // Torn down when the page is really going (not into the back/forward cache), never on
    // `beforeunload`: that one can be cancelled ("stay on this page"), and a page that stays must
    // still work. The Studio asks there when an edit is not saved yet.
    const onPageHide = (event: Loose) => {
        suspendVisualResources();
        if (event?.persisted) {
            return;
        }
        disposeOrbiterInstance({ reason: 'pagehide' });
    };

    const onUnload = () => {
        disposeOrbiterInstance({ reason: 'unload' });
    };

    const onPageShow = (event: Loose) => {
        if (event?.persisted) {
            resumeVisualResources();
        }
        unlockAudio().catch(() => {});
        void audioEngine?.resumeAfterInterruption?.();
    };

    const { signal } = voiceLifetime;
    document.addEventListener('visibilitychange', onVisibilityChange, { passive: true, signal });
    window.addEventListener('pagehide', onPageHide, { passive: true, signal });
    window.addEventListener('pageshow', onPageShow, { passive: true, signal });
    window.addEventListener('unload', onUnload, { once: true, signal });
}

// The multi-orbiter shell owns ONE shared set of lifecycle handlers and drives the
// returned suspend/resume/dispose; a per-voice install would double-register (and the {once:true}
// beforeunload would dispose only one voice). Single-orbiter keeps installing its own.
if (installLifecycle) {
    installInstanceLifecycleHandlers();
}

// -----------------------------
// Application Initialization Function
// -----------------------------

/**
 * Initializes the application.
 * Fetches track data, sets up the scene, and configures interactions.
 * @async
 * @function initializeApp
 * @throws Will log an error if initialization fails.
 * @memberof CoreModule
 */
async function initializeApp() {
    try {
        const fallbackTrackId = getPlatformDefaults().trackId;

        try {
            const viewer = await ensureFirebaseAuthFromSession();
            // Whether that answer means anything. A null viewer is "nobody is signed in" when the
            // server said so, and "we could not ask" when there was no server to ask — and only
            // the first is a reason to empty somebody's downloads. See `isIdentityEstablished`.
            const identityEstablished = isIdentityEstablished(viewer);
            // Standalone has no logout to listen for — root's session cookie is httpOnly and
            // there is no channel across the origins — so boot is where a changed identity gets
            // noticed, BEFORE anything this viewer plays is written under the previous owner.
            // Skipped in the embed, which never signs in: a framed Orbiter plays as anyone would,
            // so it has no owner to tell apart.
            if (!IS_IFRAME) {
                // NOT awaited. The rule is "reconcile before anything reads or writes those bytes",
                // not "before the app starts" — and awaiting it put an IndexedDB open on the path to
                // the first orbiter appearing, so a slow one delayed every load. The gate now lives
                // on the bucket itself (`expectAudioCacheReconcile`), which is the door every read
                // and write goes through.
                expectAudioCacheReconcile();
                void reconcileAudioCacheOwner(viewer?.uid ?? null, { identityEstablished }).catch(() => {});
                // The downloaded library is per uid for the same reason the bucket is, and is
                // reconciled separately rather than as a consequence: either store can fail to open
                // on its own, and a library that survived because the ledger did not would hand the
                // next person a list of someone else's collections.
                //
                // NOT awaited. Nothing on screen before the first frame can read the library — the
                // download surface arrives with the collection drawer, long after this — and the
                // reconcile is the store's own first open, which is the one call that can take a
                // while. Awaiting it put an IndexedDB open on the critical path to the app existing
                // at all. The snapshot behind it only feeds a playback hint, and a voice booted
                // before it lands streams instead of buffering, which is the old behaviour.
                // Declared synchronously, so any library read that happens while the reconcile is
                // still in flight waits for it rather than briefly showing the previous owner's
                // collections. The reconcile itself stays off the critical path.
                expectOwnerReconcile();
                void reconcileOfflineLibraryOwner(viewer?.uid ?? null, { identityEstablished })
                    .then(() => refreshOfflineSnapshot())
                    .catch(() => {});
            }
        } catch (authError) {
            console.warn('[APP] Firebase session sync skipped:', (authError as Error | null)?.message || authError);
        }

        const initialTrackId = isDemoReadOnly()
            ? fallbackTrackId
            : sessionDescriptor?.trackId || INITIAL_URL_PARAMS.get('trackId') || (opensOrbiterFromLink ? null : fallbackTrackId);
        await requestInitialSession({ fallbackTrackId: initialTrackId });
    } catch (error) {
        console.error('[APP] Error during application initialization:', error);
        await handleSessionError({ detail: { error } });
    }
}
  
// -----------------------------
// DOMContentLoaded Event Listener
// -----------------------------

/**
 * Executes when the DOM is fully loaded.
 * Initializes the application and starts the animation loop.
 * @memberof CoreModule 
 */
let domReadyHandled = false;
function handleDomReady() {
    if (domReadyHandled) {
        return;
    }
    domReadyHandled = true;

    // Global brand primitives + entity accents, applied once at :root (theme-independent).
    void applyBrandVars();

    initializeApp().then(() => {
        worldController.addRenderCallback(() => {
            // Performance mode bypasses the orbit graph at the ROOT of the per-frame path, before the
            // voice walk and before `getAmplitude()`. Stopping at the draw call would still leave the
            // analyser read running every frame for a picture nobody is going to see — and reading the
            // amplitude is the expensive half, not the line.
            if (isPerformanceModeEnabled()) {
                return;
            }
            // Draw each voice's own oscilloscope from its own audio engine's
            // amplitude. Single-orbiter = one voice, so this is the exact same per-frame draw call as
            // before (its oscilloscope, its audioEngine). Every guard is preserved per-voice: the
            // ring-enabled check, the finite-amplitude coercion, and the one-shot orbiterWarningShown.
            // Index loop over the registry's cached list — no per-frame allocation in this 60fps path.
            const voices = voiceRegistry.all();
            for (let i = 0; i < voices.length; i++) {
                const voice = voices[i];
                const voiceOscilloscope = voice.oscilloscope;
                if (!isRingEnabled(voiceOscilloscope)) {
                    continue;
                }

                let currentAmp = 0;
                const voiceAudioEngine = voice.audioEngine;
                if (voiceAudioEngine) {
                    if (typeof voiceAudioEngine.getAmplitude === 'function') {
                        const amplitude = voiceAudioEngine.getAmplitude();
                        currentAmp = Number.isFinite(amplitude) ? amplitude : 0;
                    } else if (!orbiterWarningShown) {
                        orbiterWarningShown = true;
                    }
                } else if (!orbiterWarningShown) {
                    orbiterWarningShown = true;
                }

                drawRing(voiceOscilloscope, currentAmp);
            }
        });
    });

    activateMarkedControlTooltips();
    sendWorldSize(renderer, dataManager.activeConfigRequest?.trackId ?? null);
    initCapture();
    // Only the STANDALONE single-orbiter app arms its own capture window here. A shared-realm voice
    // (multi / collection tile) must not — every tile runs this boot, so N tiles would each lock the
    // window and race to auto-record. The realm arms capture ONCE at the shell level
    // (`createMultiOrbiterApp`). The test is the construction path: a realm tile booting with the 3D
    // off is handed no renderer, so `!sharedRenderer` would let every tile through here.
    if (IS_CAPTURE_WINDOW && !sharedRealm) {
        bootCaptureWindow();
    }
}

// Kick the boot once the DOM is ready. Called by the composition root after construction.
function start() {
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                handleDomReady();
            }, { once: true });
        } else {
            handleDomReady();
        }
    }
}



// What this voice leaves where its planet was, with the 3D off: black. The container is this
// voice's own box — its cell in a realm, the canvas frame single-orbiter — never the shared realm
// canvas, which belongs to every voice at once. Constructed for every voice, mounted only in the mode.
const performanceBackdrop = createPerformanceBackdrop({
    container: uiContainer ?? canvas3D?.parentElement ?? null,
});

// One owner for "this voice has 3D / does not". It subscribes to the preference, so every orbiter in
// the window switches from a single toggle, and a background tab catches up on focus.
const sceneProfileController = createSceneProfileController({
    worldController,
    scene,
    oscilloscope,
    getGraphicsProfile: () => activeGraphicsProfile,
    // The world's CONTENTS. The seam sequences these against the renderer's own lifecycle — see its
    // file comment for why the order cannot be swapped. The Studio sheds and reloads only its world:
    // the edit mode itself stays active.
    shedWorld: async () => {
        if (orbiterModeController.activeModeKey === 'edit') {
            await orbiterModeController.activeMode?.shedWorld?.();
            return;
        }
        if (orbiterModeController.activeModeKey !== 'play') return;
        await orbiterModeController.activeMode?.deactivate?.(orbiterModeController.lastContext ?? {});
    },
    rebuildWorld: async () => {
        const editing = orbiterModeController.activeModeKey === 'edit';
        if (!editing && orbiterModeController.activeModeKey !== 'play') return;
        // In a realm the renderer arrives from the compositor, which the realm rebuilds first. If it
        // somehow has not, say so rather than building a world into nothing — the moons would bind
        // their textures to a context that does not exist and fail somewhere much less obvious.
        if (!worldController.renderer) {
            console.warn('[orbitersApp] 3D rebuild skipped — no renderer yet');
            return;
        }
        // (The world manager used to be re-bound to the new renderer here. It now reads the
        // controller's renderer live on every build, so there is nothing to tell it — and this was
        // only ever a fix for THIS path, which is why a realm voice, that rebuilds by another route,
        // still went to the loaders holding the renderer it was constructed with.)
        // `setMode` with the mode already active is the existing refresh path — the world comes back
        // from its own config, and the manager disposes the outgoing one on the way.
        if (editing) await orbiterModeController.activeMode?.refresh?.(orbiterModeController.lastContext ?? {});
        else await orbiterModeController.setMode('play');
    },
    // The black and the planet share the centre, so the seam that owns the switch owns which of
    // them is up.
    setBackdropVisible: (visible) => performanceBackdrop.setEnabled(visible),
});
sceneProfileOwner = sceneProfileController;
// The first apply is what puts the voice into its boot state — including the background, which is
// the real sky with 3D and black (no sky file fetched) without it. Setting the background here as
// well as at boot would be two writers of the same thing.
void sceneProfileController.apply(INITIAL_PERFORMANCE_MODE);
// Held so this voice's teardown releases them. The preference module's listener set is MODULE level
// and outlives any one voice: a tile removed from a collection or room would otherwise leave its
// callback in there holding the whole voice graph — scene, controller, oscilloscope, mode controller
// — and the next toggle would run against a disposed voice.
unsubscribePerformanceMode = subscribePerformanceMode((enabled) => {
    if (instanceDisposed) return;
    // The seam owns both halves of the switch — shedding the world and giving up the renderer on the
    // way in, building the renderer and the world back on the way out. A rebuild kicked off from here
    // as well would be a second writer racing the first.
    // Scene effects go before the seam sheds the world, and come back after it is built again.
    if (enabled) sceneRuntime.recost();
    sceneProfileController
        .apply(enabled)
        .then(() => {
            if (!instanceDisposed && !enabled) sceneRuntime.recost();
        })
        .catch((error) => console.warn('[orbitersApp] performance-mode switch failed', error));
});
unbindPerformanceModeVisibility = bindPerformanceModeVisibilitySync();
// The account-level preference lands after boot and only matters when nothing local already said.
// The account preference lands after boot and only matters when nothing local already said. If it
// disagrees, the subscriber above switches the scene then — the same live path a toggle uses.
void hydratePerformanceModeFromUserSettings();
void hydrateControlTooltips();
// Same shape for the MIDI control preferences (takeover mode, autofocus): this device's values are
// already in force from module load, and the account corrects them if it disagrees.
void hydrateMidiControlSettings();
// The studio light follows the orbiter being played: desktop app only, and only for somebody who
// switched it on. Anywhere else this returns at once and loads nothing.
void mountLightOut();

const initializeBaseFlow = createInitializeBaseFlow({
    voiceId,
    loadProgress,
    orbiterModeController,
    // Same reason as the world manager above: the boot-time renderer is not the one that will draw
    // this card. Every card load re-enters this flow, so it must ask again each time.
    getRenderer: () => worldController.renderer,
    scene,
    dataManager,
    parameterManager,
    setLfoWorld: (world: Loose) => lfoBank.setWorld(world),
    getAudioEngine: () => audioEngine,
    setAudioEngine: (engine: Loose) => {
        audioEngine = engine;
    },
    getAudioEngineDisposeBound: () => audioEngineDisposeBound,
    setAudioEngineDisposeBound: (value: Loose) => {
        audioEngineDisposeBound = value;
    },
    voiceSignal: voiceLifetime.signal,
    panelManager,
    transportControl,
    // The per-voice event bus (window for single-orbiter) the AudioEngineAdapter mirrors
    // its count-in onto, matching the bus the React Transport surface subscribes to.
    eventBus,
});

function buildBootstrapSessionDescriptor({ fallbackTrackId }: Loose) {
    // An Orbiter opened on its own takes nothing from the session store: what the store last
    // resolved (another voice's track, or none yet) is not this voice's, and would stand in for it.
    const snapshot = isDemoReadOnly() || opensOrbiterFromLink ? null : getOrbiterSession();
    const requested = { ...(snapshot?.requested || {}) };
    const resolved = snapshot?.resolved ? { ...snapshot.resolved } : null;

    // A multi-orbiter primary boots its roster entry (sessionDescriptor); single-orbiter
    // (sessionDescriptor null) resolves from the URL exactly as before. The demo takes nothing from
    // either: it is the default track and its Orbiter.
    const urlParams = isDemoReadOnly() ? new URLSearchParams() : INITIAL_URL_PARAMS;
    const urlTrackId = sessionDescriptor?.trackId || urlParams.get('trackId');
    const urlOrbiterId =
        sessionDescriptor?.orbiterId
        || urlParams.get('orbiterId')
        || urlParams.get('engineId');
    const urlWorldId =
        sessionDescriptor?.entangledWorldId
        || urlParams.get('entangledWorldId')
        || urlParams.get('worldId');

    if (urlTrackId) {
        requested.trackId = urlTrackId;
    }
    if (urlOrbiterId) {
        requested.orbiterId = urlOrbiterId;
    }
    if (urlWorldId) {
        requested.entangledWorldId = urlWorldId;
    }
    // The pin rides the descriptor for a realm voice, the URL for the standalone app. A voice
    // that names `trackVersion` at all is authoritative — including an explicit null, which is
    // how a card says "back to the live release" and must clear an inherited pin.
    const voicePinsVersion =
        sessionDescriptor != null && Object.hasOwn(sessionDescriptor, 'trackVersion');
    const trackVersion = voicePinsVersion
        ? sessionDescriptor.trackVersion
        : urlParams.get('trackVersion');
    if (trackVersion != null && trackVersion !== '') {
        requested.trackVersion = trackVersion;
    } else if (voicePinsVersion) {
        // Explicitly unpinned by the voice: drop any pin carried in the session snapshot.
        delete requested.trackVersion;
    }
    // Otherwise leave `requested.trackVersion` as the snapshot had it — a standalone boot with
    // no pin of its own must not erase a version the existing session already resolved.

    // An Orbiter named with no track is opened on its own in play: it asks for no track, and the
    // assembler gives it its creator's audio or the default one (assembler.js `orbiterAudioId`). The
    // Studio keeps the track it opens with.
    const alone = opensOrbiterFromLink;
    const baseTrackId = urlTrackId || (alone ? null : fallbackTrackId);
    requested.trackId = baseTrackId;
    if (alone) delete requested.trackVersion;
    if (!urlOrbiterId) {
        requested.orbiterId = null;
    }
    if (!urlWorldId) {
        requested.entangledWorldId = null;
    }
    if (resolved && baseTrackId && resolved.trackId !== baseTrackId) {
        resolved.trackId = baseTrackId;
        resolved.orbiterId = urlOrbiterId || null;
        resolved.entangledWorldId = urlWorldId || null;
    }

    return {
        requested,
        resolved,
        source: snapshot?.source || 'app-init',
    };
}

async function bootstrapFromResolution(detail: Loose) {
    // A voice removed mid-boot must not build anything: its session resolve is still in flight and
    // resolves onto a disposed instance (world + audio engine + UI would all leak into a dead cell).
    if (instanceDisposed) return;
    if (!detail || !detail.resolution || detail.resolution.ok === false) {
        const error = detail?.resolution?.error || detail?.error || new Error('Invalid session resolution payload');
        throw error;
    }

    const previousResolution = lastResolvedSession;

    const { resolution, descriptor } = detail;
    const changedHints = new Set(
        Array.isArray(detail.changed)
            ? detail.changed
                  .map((entry: Loose) =>
                      (typeof entry === 'string' ? entry.trim() : String(entry ?? '')).trim(),
                  )
                  .filter(Boolean)
            : [],
    );
    let combined: Loose = {
        track: resolution.track ?? null,
        orbiter: resolution.orbiter ?? null,
        entangledWorld: resolution.entangledWorld ?? null,
        trackUserSettings:
            resolution.trackUserSettings
            ?? resolution.combined?.trackUserSettings
            ?? null,
        // No provenance is seeded: `attachTrackUserSettings` below is the only thing that has read
        // the personal layer, so it is the only thing that may say where it came from. The snapshot
        // cached in between says nothing, and the save guard reads that as "not read yet".
    };

    // The world-into-track nesting now happens inside the assembler
    // (`nestEntangledWorldIntoTrack` at the combined-build), so `resolution.track`
    // already carries `track.entangledWorld` on every path — Main.ts no longer re-patches.

    // An Orbiter on its own resolves with no track, and none is named for it here either.
    const trackId = combined.track
        ? combined.track.trackId ||
          descriptor?.trackId ||
          getPlatformDefaults().trackId
        : null;

    if (trackId) {
        Constants.setTrackData(trackId, combined);
    }

    combined = await dataManager.attachTrackUserSettings(combined, trackId);
    if (instanceDisposed) return;

    if (trackId) {
        Constants.setTrackData(trackId, combined);
    }

    const worldModeKey = INITIAL_WORLD_MODE;
    const graphicsPreference = descriptor?.graphicsPreference || INITIAL_GRAPHICS_PREFERENCE;
    const graphicsProfileKey =
        normalizeGraphicsPresetKey(graphicsPreference) || INITIAL_GRAPHICS_PRESET_KEY;
    const graphicsProfile =
        graphicsProfileKey === INITIAL_GRAPHICS_PRESET_KEY
            ? INITIAL_GRAPHICS_PROFILE
            : getGraphicsPresetByKey(graphicsProfileKey);

    const descriptorAudioProfileKey = normalizeAudioPerformanceKey(descriptor?.audioProfile);
    const descriptorNamedAudioProfile = Boolean(descriptorAudioProfileKey);
    const audioProfileKey = descriptorAudioProfileKey || activeAudioProfileKey;
    const audioProfile =
        audioProfileKey === activeAudioProfileKey
            ? activeAudioProfile
            : getAudioPerformancePresetByKey(audioProfileKey);

    const graphicsChanged = graphicsProfileKey !== activeGraphicsProfileKey;
    if (graphicsChanged) {
        worldController.updatePerformanceProfile(graphicsProfile);
        updateOscilloscopePerformanceProfile(oscilloscope, graphicsProfile);
        setSkyLight(scene, graphicsProfileKey === 'LOW');
    }
    activeGraphicsProfileKey = graphicsProfileKey;
    activeGraphicsProfile = graphicsProfile;
    setActiveGraphicsPreset(graphicsProfileKey);
    if (graphicsChanged) sceneRuntime.recost();
    if (typeof window !== 'undefined') {
        (window as Loose).__orbitersGraphicsProfile = {
            key: activeGraphicsProfileKey,
            config: activeGraphicsProfile,
        };
        (window as Loose).__orbitersAudioProfile = {
            key: audioProfileKey,
            config: audioProfile,
        };
    }

    activeAudioProfileKey = audioProfileKey;
    activeAudioProfile = audioProfile;
    syncFeedbackThrottleToAudioProfile(audioProfileKey);
    // Say where this key came from, exactly as the boot call does. Without it the account's cookie
    // value gets written into this device's remembered choice here instead — this runs on every
    // track resolution, so the boot guard would be undone moments after it did its job. A key the
    // DESCRIPTOR named is a genuine per-card instruction and is the device's to remember.
    persistAudioPerformanceKey(audioProfileKey, {
        from: descriptorNamedAudioProfile ? 'descriptor' : INITIAL_AUDIO_RESOLUTION.source,
    });

    const worldModeArgs = {
        trackData: combined,
        graphicsPreference,
        graphicsProfile,
        audioProfile,
    };

	    const audioEngineOptions = {
	        trackData: combined,
	        userManager: parameterManager,
	        performanceProfile: audioProfile,
	        // Null in single-orbiter (adapter owns its limiter → Destination); the shared
	        // master bus + shared transport when this voice is part of a multi-orbiter view.
	        outputNode,
	        transport,
	        // This voice's deck — the adapter seeds it from trackData and reads tempo/sync from it.
	        deck,
        // The release's compiled note heads, for play: the Studio edits a draft, which has none.
        releasedPrograms: worldModeKey === 'edit' ? null : combined.orbiter?.metadata?.programs ?? null,
        // The rack the voice will run, for its track plan: the released one in play; the Studio hands
        // its draft once the voice is built.
        rack: worldModeKey === 'edit' ? 'later' : combined.orbiter?.rack ?? null,
    };

    // A release whose compiled note heads are for an older runtime: they compile here this time, and
    // the platform is asked to build them for this one.
    if (worldModeKey !== 'edit') {
        askForNewerPrograms({ orbiterId: combined.orbiter?.orbiterId, version: combined.orbiter?.version, programs: combined.orbiter?.metadata?.programs });
    }

    const previousTrackId =
        previousResolution?.track?.trackId ??
        previousResolution?.request?.trackId ??
        null;
    const previousTrackVersion =
        previousResolution?.track?.version ??
        previousResolution?.request?.trackVersion ??
        null;
    const previousOrbiterId =
        previousResolution?.orbiter?.orbiterId ??
        previousResolution?.request?.orbiterId ??
        null;
    const previousOrbiterVersion =
        previousResolution?.orbiter?.version ??
        previousResolution?.request?.orbiterVersion ??
        null;
    const previousWorldId =
        previousResolution?.entangledWorld?.worldId ??
        previousResolution?.request?.entangledWorldId ??
        null;
    const previousWorldVersion =
        previousResolution?.entangledWorld?.version ??
        previousResolution?.request?.entangledWorldVersion ??
        null;

    const nextTrackId = combined.track?.trackId ?? descriptor?.trackId ?? null;
    const nextTrackVersion = combined.track?.version ?? descriptor?.trackVersion ?? null;
    const nextOrbiterId = combined.orbiter?.orbiterId ?? descriptor?.orbiterId ?? null;
    const nextOrbiterVersion = combined.orbiter?.version ?? descriptor?.orbiterVersion ?? null;
    const nextWorldId = combined.entangledWorld?.worldId ?? descriptor?.entangledWorldId ?? null;
    const nextWorldVersion =
        combined.entangledWorld?.version ?? descriptor?.entangledWorldVersion ?? null;

    const trackChanged =
        !previousResolution ||
        // The host replaced the audio of the same draft (same id and version, new file).
        changedHints.has('trackSession') ||
        changedHints.has('trackRelease') ||
        previousTrackId !== nextTrackId ||
        (previousTrackVersion ?? null) !== (nextTrackVersion ?? null);

    const orbiterChanged =
        trackChanged ||
        changedHints.has('orbiterRelease') ||
        changedHints.has('orbiterSession') ||
        previousOrbiterId !== nextOrbiterId ||
        (previousOrbiterVersion ?? null) !== (nextOrbiterVersion ?? null);

    const worldHintChanged =
        changedHints.has('entangledWorldRelease') ||
        changedHints.has('entangledWorldSession') ||
        changedHints.has('entangledWorld') ||
        changedHints.has('entangledWorldId') ||
        changedHints.has('world') ||
        changedHints.has('worldId');

    const worldChanged =
        worldHintChanged ||
        previousWorldId !== nextWorldId ||
        (previousWorldVersion ?? null) !== (nextWorldVersion ?? null);

    const reuseAudioEngine =
        Boolean(audioEngine) && !trackChanged && !orbiterChanged && worldChanged;

    // The same session again (a re-request that changed no track, Orbiter or world): what runs is
    // already it. Rebuilding would throw away the engine, the scene and every chain for nothing.
    if (audioEngine && !trackChanged && !orbiterChanged && !worldChanged) {
        lastResolvedSession = resolution;
        return;
    }

    // Another Orbiter starts clean before its engine is built: a new engine is never handed the last
    // Orbiter's chains. (Play only: the Studio hands its draft itself.)
    if (worldModeKey !== 'edit') voiceRack.expect(nextOrbiterId, nextOrbiterVersion);

    const baseFlowResult = await initializeBaseFlow({
        worldModeKey,
        worldModeArgs,
        trackData: combined,
        entangledWorld: combined.entangledWorld,
        audioEngineOptions,
        reuseAudioEngine,
    });

    if (instanceDisposed) return;

    // The Orbiter's look: its record's, or the one it showed when it was saved before racks.
    showLookOf(combined.orbiter);

    syncUsageEventsPlaybackListener();

    lastResolvedSession = resolution;

    // Play runs the Orbiter's released rack (the Studio hands its draft itself), and the voice is
    // ready once those chains run. An Orbiter saved before racks has none and runs nothing.
    if (worldModeKey !== 'edit') {
        voiceRack.play(combined.orbiter?.rack ?? null, nextOrbiterId, nextOrbiterVersion);
        await voiceRack.settled();
        if (instanceDisposed) return;
    }

    loadProgress.setStep('uiReady', true);
    if (ownsGlobalLoadingScreen) {
        hideLoadingScreen();
    }

    // React UI shell — the only UI. Mounted here, after the engine + root params
    // (incl. premix-deck-i) are ready.
    await ensureReactUIMounted();
    // `audioReady` travels with BOTH the progress event and the readiness promise because a caller
    // may need to know the voice came up WITH sound — a shared session must not report a silent
    // deck as ready to its peers. The promise settles once per voice, so a later in-place swap on
    // that voice reads the per-cycle progress event instead.
    loadProgress.done({ audioReady: baseFlowResult?.engineReady !== false });
    settleReady({ ok: true, audioReady: baseFlowResult?.engineReady !== false });
}

async function handleSessionReady(event: Loose) {
    // The session resolve that raised this is not cancellable, so it can land after the voice was
    // removed from its stage. A disposed instance does nothing.
    if (instanceDisposed) return;
    const detail = event?.detail || {};
    // Voice isolation is BUS privacy, not a descriptor filter: each multi voice owns a private
    // `eventBus` (an EventTarget of its own), so another voice's session events never reach this
    // handler; single-orbiter listens on `window` but is the only voice there. A construction-time
    // trackId filter here would wrongly drop a legitimate in-place track swap (the studio can load a
    // different track onto a live voice), so no such guard exists — `sessionDescriptor` only seeds
    // the boot and getTrackId.
    usageEvents.handleSessionReady(detail);
    const signature = detail.descriptor ? sessionDescriptorSignature(detail.descriptor) : null;

    if (signature && signature === lastSessionSignature && detail.cached) {
        return;
    }

    const run = async () => {
        await bootstrapFromResolution(detail);
        if (signature) {
            lastSessionSignature = signature;
        }
    };

    if (pendingSessionLoad) {
        pendingSessionLoad = pendingSessionLoad.then(run, run);
    } else {
        pendingSessionLoad = run();
    }

    try {
        await pendingSessionLoad;
    } catch (error) {
        console.error('[APP] Failed to bootstrap session:', error);
        // A resolved session whose bootstrap throws (e.g. the world GLB 404s after
        // retries) must settle this voice NOW — otherwise the tile spins for the full boot
        // deadline and holds a realm boot slot for nothing.
        loadProgress.fail(error);
        settleReady({ ok: false, error });
    } finally {
        pendingSessionLoad = null;
    }
}

async function handleSessionError(event: Loose) {
    // Same in-flight-resolve race as handleSessionReady, and worse: this path bootstraps the edit-mode
    // FALLBACK (a stub orbiter with its own theme), so a dead voice would paint a second, differently
    // coloured interface into a stage the user already cleared.
    if (instanceDisposed) return;
    const detail = event?.detail || {};
    usageEvents.handleSessionFailed(detail);
    const descriptor = detail.descriptor || {};
    const error = detail.error || detail;
    console.error('[APP] Session resolution failed:', error, descriptor);
    // An audio picked for a running Orbiter that cannot be read: the Orbiter keeps playing as it
    // was (the loader has said the audio is unavailable). What was asked and resolved is forgotten,
    // so the same pick can be tried again and is read afresh.
    // A host's reload of its session that failed (a network blip): what plays keeps playing.
    if (detail.source === HOST_SESSION_RELOAD_SOURCE && lastResolvedSession) {
        sessionManager.resetSignature();
        return;
    }
    if (detail.source === PLAY_AUDIO_SOURCE && lastResolvedSession) {
        sessionManager.resetSignature();
        // A missing audio has been said by the loader; any other failure is said here.
        if (String(error?.message || '') !== 'track-not-found') {
            notifications.showToast(getT()('entity.unavailable.track.forbidden'), 'warning');
        }
        return;
    }
    // The Orbiter that was opened on its own cannot be read (private, archived, gone): no other
    // Orbiter stands in under its name. The voice says so and ends there. A framed one too, whatever
    // it was asked for: the framing page is told why, and the default audio never plays in its place.
    if ((opensOrbiterFromLink || FRAMED_PLAY || PLAYS_HOST_SESSION) && !lastResolvedSession) {
        loadProgress.fail(error);
        // Not available (private, archived, gone) is one thing; a read that failed is another.
        const unavailable = String(error?.message || '') === 'orbiter-not-found';
        if (ownsGlobalLoadingScreen) {
            showBootMessage(getT()(unavailable ? 'entity.unavailable.orbiter.forbidden' : 'entity.unavailable.orbiter.loadFailed'));
        }
        settleReady({ ok: false, error });
        return;
    }
    // Surface the failure on this voice's channel (multi tile shows an error state).
    // If the fallback bootstrap below completes, the progress steps complete too and the tile
    // overlay clears itself — the error state is only terminal when recovery also fails.
    loadProgress.fail(error);

    lastSessionSignature = null;
    pendingSessionLoad = null;
    sessionManager.resetSignature();
    lastResolvedSession = null;
    if (typeof usageEventsPlaybackUnsubscribe === 'function') {
        usageEventsPlaybackUnsubscribe();
        usageEventsPlaybackUnsubscribe = null;
    }

    const fallbackTrackId =
        descriptor.trackId ||
        getPlatformDefaults().trackId;

    const fallback: Loose = buildEditModeFallback({ trackId: fallbackTrackId });

    if (INITIAL_WORLD_MODE !== 'edit') voiceRack.expect(fallback.combined?.orbiter?.orbiterId ?? null, fallback.combined?.orbiter?.version ?? null);
    const fallbackFlowResult = await initializeBaseFlow({
        worldModeKey: INITIAL_WORLD_MODE,
        worldModeArgs: {
            trackData: fallback.combined,
            graphicsPreference: INITIAL_GRAPHICS_PREFERENCE,
        },
        trackData: fallback.combined,
        entangledWorld: fallback.combined?.entangledWorld ?? null,
	        audioEngineOptions: {
	            trackData: fallback.combined ?? null,
	            userManager: parameterManager,
	            outputNode,
	            transport,
	            // This voice's deck — the adapter seeds it from trackData and reads tempo/sync from it.
	            deck,
	            // The Studio hands its rack once the voice is built; play's stand-in plays its track.
	            rack: INITIAL_WORLD_MODE === 'edit' ? 'later' : null,
	        },
    });

    if (instanceDisposed) return;

    showLookOf(fallback.combined?.orbiter);
    // The stand-in runs its own rack (in play; the Studio hands its draft), nothing of the last Orbiter.
    if (INITIAL_WORLD_MODE !== 'edit') {
        voiceRack.play(fallback.combined?.orbiter?.rack ?? null, fallback.combined?.orbiter?.orbiterId ?? null, fallback.combined?.orbiter?.version ?? null);
        await voiceRack.settled();
        if (instanceDisposed) return;
    }

    loadProgress.setStep('uiReady', true);
    if (ownsGlobalLoadingScreen) {
        hideLoadingScreen();
    }

    // Same React-UI shell mount for the edit-mode fallback bootstrap path.
    await ensureReactUIMounted();
    loadProgress.done({ audioReady: fallbackFlowResult?.engineReady !== false });
    settleReady({ ok: true, fallback: true, audioReady: fallbackFlowResult?.engineReady !== false });
}

/**
 * Mount the React UI shell once the engine is ready. React is the only UI, so this
 * always mounts; the dynamic import is just a code-split boundary. Idempotent —
 * `mountOrbitersUI` re-mounts cleanly on re-bootstrap. A mount failure is logged
 * loudly (there is no legacy UI to fall back to).
 */
async function ensureReactUIMounted() {
    // A voice with mountChrome:false renders its 3D scene only (no UI).
    if (!mountChrome || instanceDisposed) return;
    try {
        const { mountOrbitersUI } = await import('./ui/react/mountOrbitersUI');
        // The instance can be disposed across this import. `uiContainer` is a grid cell that OUTLIVES
        // the voice (the slot layout owns it, so the compositor leaves it in place), and dispose has
        // already run its one unmount — so a root mounted now would never be torn down.
        if (instanceDisposed) return;
        // Single-orbiter mounts to <body> with no voiceId (byte-identical). A multi tile
        // passes its cell + voiceId so the UI fills that tile and reads ITS OWN voice's engine; the
        // primary tile owns the realm-global UI side effects. Keep the handle so dispose unmounts it.
        reactUIHandle = mountOrbitersUI({
            parameterManager: parameterManager as Loose,
            container: uiContainer ?? undefined,
            voiceId: uiContainer ? voiceId : undefined,
            isPrimary,
        });
    } catch (error) {
        console.error('[APP] Failed to mount React UI shell:', error);
    }
}

function buildSnapshotFromBridgeDetail(detail: Loose = {}) {
    const payload = detail.payload && typeof detail.payload === 'object' ? detail.payload : {};
    const session = detail.session && typeof detail.session === 'object' ? detail.session : {};
    const hydrated = session.hydratedBlobs && typeof session.hydratedBlobs === 'object'
        ? session.hydratedBlobs
        : {};
    const changedRaw = detail.changed || payload.changed || session.changed || [];
    const changed = Array.isArray(changedRaw)
        ? changedRaw
              .map((entry) => (typeof entry === 'string' ? entry.trim() : String(entry ?? '')).trim())
              .filter(Boolean)
        : [];

    const sessionId = sanitizeId(
        payload.sessionId ??
            session.sessionId ??
            session.requested?.sessionId ??
            session.resolved?.sessionId ??
            null,
    );

    return {
        sessionId,
        trackRelease: payload.trackRelease ?? payload.trackSession ?? hydrated.trackSession ?? null,
        orbiterRelease: payload.orbiterRelease ?? payload.orbiterSession ?? hydrated.orbiterSession ?? null,
        entangledWorldRelease:
            payload.entangledWorldRelease ??
            payload.entangledWorldSession ??
            hydrated.entangledWorldSession ??
            null,
        status: payload.status ?? session.status ?? null,
        warnings: payload.warnings ?? session.warnings ?? [],
        changed,
    };
}

function interceptPlaybackSessionLoad(event: Loose) {
    if (!playbackLoader) {
        return;
    }
    const detail = event.detail || {};
    const snapshot: Loose = buildSnapshotFromBridgeDetail(detail);
    const source = detail.payload?.source || detail.session?.source || 'host-load';
    // A studio swap is an explicit live-descriptor load — never a session-id playback load. Return
    // before the sessionId check so a session id left behind by an earlier playback load can't
    // hijack the swap into `loadBySessionId` (the id is a module-global shared across voices).
    if (source === 'studio-swap' || source === PLAY_AUDIO_SOURCE) {
        return;
    }
    const hasEmbeddedSnapshot =
        snapshot.trackRelease || snapshot.orbiterRelease || snapshot.entangledWorldRelease;
    const sessionId =
        snapshot.sessionId ||
        lastResolvedSession?.raw?.sessionId ||
        // The module-wide id is the standalone app's; in a realm it may be another voice's session.
        (sharedRealm ? INITIAL_SESSION_ID : (Constants as Loose).SESSION_ID) ||
        null;
    const rawBase = lastResolvedSession?.raw ?? null;

    // Only intercept for Playback Loader if we have a Session ID (Historical/Playback Mode).
    // If we have blobs but no Session ID, it's likely a Live/Edit load, which sessionController handles.
    if (sessionId) {
        event.stopImmediatePropagation();
        void playbackLoader.loadBySessionId(sessionId, {
            source,
            changed: snapshot.changed,
            rawBase,
        });
        return;
    }

    // Fallback: If it's a pure snapshot (no ID) but explicitly marked as playback source, we might want to intercept.
    // But for 'host-load', we let it fall through to sessionController.
    if (hasEmbeddedSnapshot && source === 'playback-session') {
        event.stopImmediatePropagation();
        void playbackLoader.loadFromSnapshot(snapshot, {
            source,
            sessionId: null,
            changed: snapshot.changed,
            rawBase,
        });
        return;
    }

    // Otherwise, let the event propagate to sessionController

}

function interceptPlaybackSessionUpdate(event: Loose) {
    if (!playbackLoader) {
        return;
    }
    const detail = event.detail || {};
    const snapshot: Loose = buildSnapshotFromBridgeDetail(detail);
    const source = detail.payload?.source || detail.session?.source || 'host-update';
    const sessionId =
        snapshot.sessionId ||
        lastResolvedSession?.raw?.sessionId ||
        // The module-wide id is the standalone app's; in a realm it may be another voice's session.
        (sharedRealm ? INITIAL_SESSION_ID : (Constants as Loose).SESSION_ID) ||
        null;
    const rawBase = lastResolvedSession?.raw ?? null;
    const mergeBase = rawBase
        ? {
              ...rawBase,
              track: lastResolvedSession?.track ?? rawBase.track ?? null,
              orbiter: lastResolvedSession?.orbiter ?? rawBase.orbiter ?? null,
              entangledWorld: lastResolvedSession?.entangledWorld ?? rawBase.entangledWorld ?? null,
          }
        : {
              track: lastResolvedSession?.track ?? null,
              orbiter: lastResolvedSession?.orbiter ?? null,
              entangledWorld: lastResolvedSession?.entangledWorld ?? null,
          };

    // Fill missing blobs from the last resolved snapshot so we can apply partial updates
    const mergedSnapshot: Loose = {
        ...snapshot,
        trackRelease:
            snapshot.trackRelease ??
            snapshot.trackSession ??
            mergeBase?.trackRelease ??
            mergeBase?.trackSession ??
            null,
        orbiterRelease:
            snapshot.orbiterRelease ??
            snapshot.orbiterSession ??
            mergeBase?.orbiterRelease ??
            mergeBase?.orbiterSession ??
            null,
        entangledWorldRelease:
            snapshot.entangledWorldRelease ??
            snapshot.entangledWorldSession ??
            mergeBase?.entangledWorldRelease ??
            mergeBase?.entangledWorldSession ??
            null,
    };

    const hasEmbeddedSnapshot =
        mergedSnapshot.trackRelease ||
        mergedSnapshot.orbiterRelease ||
        mergedSnapshot.entangledWorldRelease;
    // Never read; kept so the conversion to TypeScript changed types only.
    void hasEmbeddedSnapshot;

    const hasTrack = mergedSnapshot.trackRelease || mergedSnapshot.trackSession || null;

    if (hasTrack) {
        event.stopImmediatePropagation();
        void playbackLoader.loadFromSnapshot(mergedSnapshot, {
            source,
            sessionId,
            changed: snapshot.changed,
            rawBase: mergeBase,
        });
        return;
    }

    if (sessionId) {
        event.stopImmediatePropagation();
        const hydratedBlobs = {
            trackSession: snapshot.trackRelease ?? snapshot.trackSession ?? null,
            orbiterSession: snapshot.orbiterRelease ?? snapshot.orbiterSession ?? null,
            entangledWorldSession: snapshot.entangledWorldRelease ?? snapshot.entangledWorldSession ?? null,
        };
        void playbackLoader.loadBySessionId(sessionId, {
            source,
            changed: snapshot.changed,
            rawBase: mergeBase,
            hydratedBlobs,
        });
    } else {
        console.warn('[Main] session-update ignored: missing sessionId and no embedded snapshot');
    }
}

async function requestInitialSession({ fallbackTrackId }: Loose) {
    const bootstrap: Loose = buildBootstrapSessionDescriptor({ fallbackTrackId });
    bootstrap.trackId = bootstrap.requested?.trackId ?? null;
    bootstrap.trackVersion = bootstrap.requested?.trackVersion ?? null;
    bootstrap.orbiterId = bootstrap.requested?.orbiterId ?? null;
    bootstrap.orbiterVersion = bootstrap.requested?.orbiterVersion ?? null;
    bootstrap.entangledWorldId = bootstrap.requested?.entangledWorldId ?? null;
    bootstrap.entangledWorldVersion = bootstrap.requested?.entangledWorldVersion ?? null;

    // The demo takes no session from outside — not a payload or a playback session on the URL, and
    // not one a host sends later: it stays on the default track and its Orbiter.
    const directPayload = isDemoReadOnly() ? null : getDirectPayloadFromURL(INITIAL_URL_PARAMS);
    const directDescriptor = directPayload
        ? deriveDescriptorFromHydratedPayload(directPayload)
        : null;

    const initialSignatureSeed =
        (directDescriptor && directDescriptor.trackId) ? directDescriptor : (bootstrap.requested || {});

    sessionManager.setInitialSignature(initialSignatureSeed, INITIAL_SESSION_ID ?? null);
    // The demo still plays the audio and world its Studio picks (a read; it saves nothing).
    sessionManager.installSessionListeners({
        ...(isDemoReadOnly() ? { sources: [STUDIO_PREVIEW_SOURCE] } : {}),
        signal: voiceLifetime.signal,
    });
    if (eventBus) {
        eventBus.addEventListener('orbiters:session-ready', handleSessionReady, { passive: true, signal: voiceLifetime.signal });
        eventBus.addEventListener('orbiters:session-error', handleSessionError, { signal: voiceLifetime.signal });
    }

    if (INITIAL_SESSION_ID && !isDemoReadOnly()) {
        const playbackResult = await playbackLoader.loadBySessionId(INITIAL_SESSION_ID, {
            source: 'playback-session:url',
        });
        if (playbackResult.ok) {
            return;
        }
        // Framed, or a realm voice given a session, the session that was asked for is the item: it
        // failed, and the host has been told (the voice settled on the session error). Nothing plays
        // in its place.
        if (FRAMED_PLAY || PLAYS_HOST_SESSION) return;
    }

    if (directPayload) {
        const snapshot = {
            sessionId: null,
            trackRelease: directPayload.trackSession,
            orbiterRelease: directPayload.orbiterSession,
            entangledWorldRelease: directPayload.entangledWorldSession,
        };
        const directResult = await playbackLoader.loadFromSnapshot(snapshot, {
            source: 'hydrated-url',
        });
        if (directResult.ok) {
            return;
        }
    }

    await sessionManager.processSessionRequest(bootstrap, 'app-init');
}

// The multi-orbiter shell drives these (single-orbiter ignores them — its own
// installed lifecycle handlers call the same closures). suspend/resume mirror the visibilitychange
// branch; dispose tears down this voice's own resources (adapter + visuals).
function suspend() {
    suspendVisualResources();
}
function resume() {
    resumeVisualResources();
    unlockAudio().catch(() => {});
    void audioEngine?.resumeAfterInterruption?.();
}
// `reason`: 'shell' when the user takes the voice away; the shell passes the page event when the page
// is closing, so a page close is not counted as the user stopping.
function dispose(opts?: Loose) {
    dataManager.dispose();
    disposeOrbiterInstance({ reason: opts?.reason ?? 'shell' });
}

// Framed by another page to be played: speak the embed contract with it.
if (FRAMED_PLAY && eventBus) {
    voiceLifetime.signal.addEventListener('abort', openOrbiterEmbed({ transport: transportControl, eventBus, whenReady }), { once: true });
}

// Expose `worldController` so the multi-orbiter voice factory can register this voice's
// scene+camera with the ViewportCompositor (single-orbiter callers simply ignore it).
// `sceneProfile` is exposed so a REALM can sequence the switch for all its voices at once. The
// renderer is one object shared by every tile, so the realm must not destroy it until each voice has
// released its scene contents through it, and must have rebuilt it before any voice rebuilds into it
// — an ordering no per-voice subscription can guarantee for both directions at once.
return { start, parameterManager, voiceId, worldController, sceneProfile: sceneProfileController, suspend, resume, dispose, whenReady };
}
