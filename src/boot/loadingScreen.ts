/**
 * @file src/boot/loadingScreen.ts
 * The boot loading screen: the step-progress overlay shown until the orbiter is ready, with the
 * design library's plant loader and the step words typed in under it.
 *
 * `updateLoadingScreen` / `updateLoadingProgress` are published on `window` so the
 * non-module callers can drive them — `Constants.setLoadingState` (config/Constants.ts)
 * ticks the step count, and the audio player (audio/playback/player.ts) pushes a custom
 * download-progress message. `hideLoadingScreen` is called from the session bootstrap once
 * the UI is ready. Extracted from Main.ts so the composition root stays a boot sequence.
 */

import { mountPlantLoaderOverlay, type MountedPlantLoaderOverlay } from 'plantasia.space-design/loaders';
import notifications from '../core/AppNotifications';
import { Constants } from '../config/Constants';
import { loadStepMessage } from './loadProgress';

/** The design library's plant loader on the overlay (Mycelium, the app's boot), while it shows. */
let loader: MountedPlantLoaderOverlay | null = null;
/** The fade-out after the last step; a new step cancels it. */
let fadeTimer: ReturnType<typeof setTimeout> | null = null;

function dropLoader() {
    clearTimeout(fadeTimer as ReturnType<typeof setTimeout> | undefined);
    fadeTimer = null;
    loader?.destroy();
    loader = null;
}

/** Tear down the loading overlay and clear any transient loaders. */
export function hideLoadingScreen() {
    const loadingScreen = document.getElementById('loading-screen');
    if (!loadingScreen) {
        try {
            notifications.clearTransientLoaders?.();
        } catch (_) {}
        return;
    }
    dropLoader();
    loadingScreen.classList.add('hidden');
    loadingScreen.style.display = 'none';
    loadingScreen.innerHTML = '';
    loadingScreen.remove();
    try {
        notifications.clearTransientLoaders?.();
    } catch (_) {}
}

/**
 * Ensure the overlay's loader exists (the plant, with its words typed in under it); returns it.
 * The words are the boot steps, shown as they always were.
 */
function ensureLoader(loadingScreen: HTMLElement) {
    // A step after "done" (a new load inside the fade): the overlay stays.
    if (fadeTimer) {
        clearTimeout(fadeTimer);
        fadeTimer = null;
        loadingScreen.classList.remove('hidden');
    }
    if (loader && loadingScreen.contains(loader.overlay)) return loader;
    dropLoader();
    loadingScreen.innerHTML = '';
    // The design library's full-page overlay: fixed over the visible screen (100dvh, safe areas),
    // the loader centred in it — the same centring as root and Entangled Worlds.
    loader = mountPlantLoaderOverlay(loadingScreen, {
        kind: 'connecting',
        size: 96,
        entity: 'orbiter',
        scrim: 'rgba(0, 0, 0, 0.85)',
        color: 'var(--color1)',
        zIndex: 9999,
    });
    return loader;
}

/** Render the step-progress message from the current `Constants` loading state. */
function updateLoadingScreen() {
    const loadingScreen = document.getElementById("loading-screen");
    if (!loadingScreen) return;

    // Get current loading state
    const loadingStates = Constants.getLoadingState();
    const totalSteps = Object.keys(loadingStates).length;
    const completedSteps = Object.values(loadingStates).filter(Boolean).length;

    const message = loadStepMessage(loadingStates);
    ensureLoader(loadingScreen).setLabel(`${message} (${completedSteps}/${totalSteps})`);

    // Hide loading screen when done
    if (completedSteps === totalSteps) {
        loadingScreen.classList.add("hidden");
        fadeTimer = setTimeout(() => {
            fadeTimer = null;
            loadingScreen.style.display = "none";
            dropLoader();
        }, 500);
    }
}

/**
 * Show a boot-phase message on the overlay BEFORE any voice reports steps — covers the
 * collection-fetch window (`?collection=`), which used to be a black screen with no text
 * because nothing ticked `Constants.setLoadingState` until the first voice booted.
 */
export function showBootMessage(message: string) {
    if (typeof document === 'undefined') return;
    const loadingScreen = document.getElementById('loading-screen');
    if (!loadingScreen) return;
    ensureLoader(loadingScreen).setLabel(message);
}

/**
 * Updates loading screen with custom progress message (for audio download)
 * @param progressMessage - Custom progress message to display
 */
function updateLoadingProgress(progressMessage: string) {
    const loadingScreen = document.getElementById("loading-screen");
    if (!loadingScreen || !loader) return;
    // A download counter, sent on every network chunk: shown at once, not typed or announced.
    loader.setLabel(progressMessage, { instant: true });
}

/**
 * Publish the loading-screen updaters on `window` for the non-module callers
 * (`Constants.setLoadingState`, the audio player). Call once, early in boot, before any
 * loading-state transitions occur.
 */
export function installLoadingScreenBridge() {
    if (typeof window === 'undefined') return;
    window.updateLoadingScreen = updateLoadingScreen;
    window.updateLoadingProgress = updateLoadingProgress;
}
