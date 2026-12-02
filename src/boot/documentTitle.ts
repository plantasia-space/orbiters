/**
 * @file src/boot/documentTitle.ts
 * @description The browser tab title for the surface this URL boots. Titles read `{page} · {surface}`
 * (middle dot, the only separator); the app pages are surfaces themselves, so they carry the surface
 * name alone. Surface names are product names: English in every locale, never translated.
 */
import { getRoomIdFromUrl, getWorldInteractionModeFromUrl, resolveBootTargetFromUrl } from '../utils/urlParams';

export const SURFACE_NAMES = {
  play: 'Orbiters',
  studio: 'Orbiter Studio',
  multi: 'Multi-Orbiter',
  room: 'Playground',
} as const;

/**
 * Which surface the URL boots, resolved off the same readers the boot dispatches on:
 * a room (`?room=`) is the Playground; a multi-stage boot (collection / queue / inline roster) is
 * Multi-Orbiter; edit mode on one Orbiter is Orbiter Studio; anything else is play.
 */
export function documentTitleFromUrl(params?: URLSearchParams | null): string {
  if (getRoomIdFromUrl(params)) return SURFACE_NAMES.room;
  if (resolveBootTargetFromUrl(params).kind !== 'single') return SURFACE_NAMES.multi;
  if (getWorldInteractionModeFromUrl(params) === 'edit') return SURFACE_NAMES.studio;
  return SURFACE_NAMES.play;
}
