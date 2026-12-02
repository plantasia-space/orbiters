/**
 * @file src/boot/loadProgress.ts
 * Per-voice load-progress reporting.
 *
 * The boot loader was built as ONE global: `Constants.LOADING_STATE` (4 flags) +
 * `window.updateLoadingScreen` / `window.updateLoadingProgress` rendering into the ONE
 * `#loading-screen` overlay. In the multi-orbiter realm N voices interleaved writes to that
 * single state (a voice starting its model load pushed the counter BACKWARDS for everyone),
 * every voice's audio-download text overwrote the same text node, and the first voice to
 * finish removed the overlay for the whole realm — the rest loaded behind a black screen.
 *
 * `createLoadProgress` gives each voice its OWN progress channel:
 *   - single-orbiter (`mirrorGlobal: true`, the default): every report is mirrored through the
 *     existing globals (`Constants.setLoadingState`, `window.updateLoadingProgress`) so the boot
 *     overlay behaves exactly as before;
 *   - multi/collection voices (`mirrorGlobal: false`): reports NEVER touch the global overlay —
 *     they are dispatched on the voice's own event bus as `orbiters:load-progress` /
 *     `orbiters:load-error`, and each tile's `VoiceLoadOverlay` renders them per-voice.
 */

import { Constants } from '../config/Constants';

export type LoadStepKey = 'trackLoaded' | 'orbiterLoaded' | 'modelLoaded' | 'uiReady';

/** What a progress event carries. */
export interface LoadProgressSnapshot {
  voiceId: string | null;
  steps: Record<LoadStepKey, boolean>;
  completed: number;
  total: number;
  message: string | null;
}

/** One voice's load reporter. */
export interface LoadProgress {
  setStep: (key: string, value: boolean) => void;
  setMessage: (message: string) => void;
  done: (opts?: { audioReady?: boolean }) => void;
  fail: (error?: unknown) => void;
  snapshot: (message?: string | null) => LoadProgressSnapshot;
}

declare global {
  interface Window {
    updateLoadingScreen?: () => void;
    updateLoadingProgress?: (message: string) => void;
  }
}

/** Boot steps, in order. Mirrors `Constants.LOADING_STATE`. */
export const LOAD_STEP_KEYS: LoadStepKey[] = ['trackLoaded', 'orbiterLoaded', 'modelLoaded', 'uiReady'];

export const LOAD_PROGRESS_EVENT = 'orbiters:load-progress';
export const LOAD_ERROR_EVENT = 'orbiters:load-error';

/**
 * The step message for a given steps state — the same wording the global overlay has always
 * shown, shared so the per-tile overlays and the boot overlay never drift.
 */
export function loadStepMessage(steps: { trackLoaded: boolean; orbiterLoaded: boolean; modelLoaded: boolean; uiReady: boolean; }): string {
    if (!steps?.trackLoaded) return 'Loading Track Data...';
    if (!steps.orbiterLoaded) return 'Loading Orbiter...';
    if (!steps.modelLoaded) return 'Loading 3D Model...';
    if (!steps.uiReady) return 'Finalizing User Interface...';
    return 'Ready';
}

/**
 * @param [opts.voiceId] the reporting voice (null for the single-orbiter default).
 * @param [opts.eventBus] the voice's event bus; progress events dispatch here.
 * @param [opts.mirrorGlobal] mirror every report through the legacy global overlay
 *   plumbing. True for single-orbiter (byte-identical boot overlay); false for realm voices.
 */
export function createLoadProgress({ voiceId = null, eventBus = null, mirrorGlobal = true }: { voiceId?: string | null; eventBus?: EventTarget | null; mirrorGlobal?: boolean; } = {}): LoadProgress {
    const steps = { trackLoaded: false, orbiterLoaded: false, modelLoaded: false, uiReady: false };

    function snapshot(message: string | null = null): LoadProgressSnapshot {
        const completed = LOAD_STEP_KEYS.filter((key) => steps[key]).length;
        return {
            voiceId,
            steps: { ...steps },
            completed,
            total: LOAD_STEP_KEYS.length,
            message,
        };
    }

    function dispatch(type: string, detail: unknown) {
        if (!eventBus || typeof eventBus.dispatchEvent !== 'function') return;
        try {
            eventBus.dispatchEvent(new CustomEvent(type, { detail }));
        } catch (_) {}
    }

    return {
        /** Mark one boot step done/undone (the 4-step counter). */
        setStep(key: string, value: boolean) {
            if (Object.prototype.hasOwnProperty.call(steps, key)) {
                steps[key as LoadStepKey] = Boolean(value);
            }
            if (mirrorGlobal) {
                Constants.setLoadingState(key, value);
            }
            dispatch(LOAD_PROGRESS_EVENT, snapshot());
        },
        /** Push a free-form progress message (audio/model download counters). */
        setMessage(message: string) {
            if (mirrorGlobal && typeof window !== 'undefined') {
                window.updateLoadingProgress?.(message);
            }
            dispatch(LOAD_PROGRESS_EVENT, snapshot(message));
        },
        /**
         * Report this voice's bootstrap as finished, whatever the step flags say. Mirrors the
         * single-orbiter overlay semantics: `hideLoadingScreen()` runs at bootstrap end even when
         * a step stayed false (e.g. the audio engine failed but the orbiter is usable) — the tile
         * overlay must clear then too, not wait for a 4/4 that may never come.
         *
         * `audioReady` is THIS cycle's verdict on whether the engine came up with sound. Every
         * bootstrap reports done, successful or not, so "done" alone says nothing about audio —
         * a listener that has to know (a shared deck deciding whether to tell its peers it is
         * ready) reads this rather than inferring it from state that outlives the cycle.
         */
        done({ audioReady = true }: { audioReady?: boolean; } = {}) {
            dispatch(LOAD_PROGRESS_EVENT, { ...snapshot(), done: true, audioReady: audioReady !== false });
        },
        /** Report this voice's load as failed (the tile shows an error state). */
        fail(error: unknown = null) {
            dispatch(LOAD_ERROR_EVENT, { voiceId, error });
        },
        snapshot,
    };
}
