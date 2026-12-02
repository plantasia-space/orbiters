/**
 * @file world/cameraFocus.ts
 * @description What a voice's camera orbits: the world, its first moon, or its host star system.
 *
 *              The camera IS the orbiter's point of view — it orbits a body.
 *              Focusing a moon therefore does not "aim" the camera somewhere
 *              else, it moves the CENTRE of the orbit from the world's origin
 *              to the moon, and the camera keeps orbiting exactly as before
 *              around the new centre. This module holds only that choice, per
 *              voice; `configureCameraAutomation` reads it every frame and owns
 *              the travel.
 *
 *              Per voice, because in a multi-orbiter scene each voice has its
 *              own camera and its own world — one focused moon must never move
 *              a sibling's camera.
 */

export type CameraFocus = 'world' | 'moon' | 'star';

type AxesListener = (voiceId: string, dimensionId: string | null) => void;

/** voiceId → focus. Absent = 'world' (the default the scene has always had). */
const focusByVoice = new Map<string, CameraFocus>();
const listeners = new Set<(voiceId: string, focus: CameraFocus) => void>();

export function getCameraFocus(voiceId: string): CameraFocus {
  return focusByVoice.get(voiceId) ?? 'world';
}

export function setCameraFocus(voiceId: string, focus: CameraFocus): void {
  const next = focus === 'moon' || focus === 'star' ? focus : 'world';
  if (getCameraFocus(voiceId) === next) return;
  focusByVoice.set(voiceId, next);
  notify(listeners, voiceId, next);
}

/**
 * voiceId → the Moon or Star dimension the stage's axes drive (`moon:II`), set by the Studio's and
 * play's stage while that body is picked. Absent = the World's active dimension.
 */
const axesByVoice = new Map<string, string>();

/**
 * The dimension whose X, Y and Z turn this voice's camera, as they turn the World's: the picked Moon
 * or Star dimension while the camera is on that body, else null (the World's active dimension).
 */
export function getCameraAxes(voiceId: string): string | null {
  const axes = axesByVoice.get(voiceId);
  const focus = getCameraFocus(voiceId);
  return axes && focus !== 'world' && axes.startsWith(`${focus}:`) ? axes : null;
}

/**
 * The dimension the camera and the screen gesture both use, read from the voice's parameters:
 * `getCameraAxes`, unless that dimension has no axes (yet), when it is null (the World's active one).
 */
export function resolveCameraAxes(
  parameterManager: { getNormalizedValue(name: string, dimensionId?: string | null): number | null } | null | undefined,
  voiceId: string,
): string | null {
  const picked = getCameraAxes(voiceId);
  return picked !== null && parameterManager?.getNormalizedValue('x', picked) != null ? picked : null;
}

/**
 * @param dimensionId - A Moon or Star dimension id, or null for the World's.
 */
export function setCameraAxes(voiceId: string, dimensionId: string | null): void {
  if ((axesByVoice.get(voiceId) ?? null) === (dimensionId || null)) return;
  if (dimensionId) axesByVoice.set(voiceId, dimensionId);
  else axesByVoice.delete(voiceId);
  notify(axesListeners, voiceId, dimensionId || null);
}

const axesListeners = new Set<AxesListener>();
const axesRequestListeners = new Set<AxesListener>();

function notify<T>(set: Set<(voiceId: string, value: T) => void>, voiceId: string, value: T): void {
  set.forEach((listener) => {
    try {
      listener(voiceId, value);
    } catch {
      // A view that throws on notify must not stop the others (or the camera).
    }
  });
}

/**
 * Hears every change of a voice's picked Moon or Star dimension (what the paired phone follows).
 * @returns Unsubscribe.
 */
export function subscribeCameraAxes(listener: AxesListener): () => void {
  axesListeners.add(listener);
  return () => axesListeners.delete(listener);
}

/**
 * Asks the stage to pick a body on a voice, and on the Moon or the Star one of its dimensions (the
 * paired phone's pick). The stage owns the pick, so it answers by picking, and `setCameraAxes` then
 * reports it as any pick.
 * @param dimensionId - `moon:II` …, or null for the World.
 */
export function requestCameraAxes(voiceId: string, dimensionId: string | null): void {
  notify(axesRequestListeners, voiceId, dimensionId);
}

/**
 * @returns Unsubscribe.
 */
export function subscribeCameraAxesRequests(listener: AxesListener): () => void {
  axesRequestListeners.add(listener);
  return () => axesRequestListeners.delete(listener);
}

/**
 * @returns Unsubscribe.
 */
export function subscribeCameraFocus(listener: (voiceId: string, focus: CameraFocus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
