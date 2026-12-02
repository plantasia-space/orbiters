import { prefsBag } from '../config/deviceStorage';

export const CAPTURE_ASPECTS = Object.freeze([
  Object.freeze({ id: '16:9', width: 1920, height: 1080 }),
  Object.freeze({ id: '1:1', width: 1080, height: 1080 }),
  Object.freeze({ id: '9:16', width: 1080, height: 1920 }),
  Object.freeze({ id: '4:5', width: 1080, height: 1350 }),
]);

export interface CaptureFormat { readonly id: string; readonly width: number; readonly height: number }

// A custom size. Besides the presets, a format id can be an exact pixel size written
// `<width>:<height>` (e.g. `1000:700`), so the one id that travels from the dialog to the capture
// window (the stored preference, the `?capture=` param) carries its own size. Each side is clamped
// to these bounds and rounded to an even number, since video encoders need even frame
// dimensions. The bounds keep it apart from the presets: no preset term reaches the minimum.
export const CUSTOM_CAPTURE_MIN = 240;
export const CUSTOM_CAPTURE_MAX = 3840;
const CUSTOM_ID_RE = /^(\d{1,5}):(\d{1,5})$/;

/** Clamp one side of a custom size to the bounds and round it to the nearest even number of pixels. */
export function clampCustomCaptureSide(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return CUSTOM_CAPTURE_MIN;
  const clamped = Math.min(CUSTOM_CAPTURE_MAX, Math.max(CUSTOM_CAPTURE_MIN, n));
  // Nearest even number (the bounds are even, so this stays within them).
  return Math.round(clamped / 2) * 2;
}

/** The format id for a custom pixel size, clamped and evened (`999, 700` → `1000:700`). */
export function customCaptureId(width: unknown, height: unknown): string {
  return `${clampCustomCaptureSide(width)}:${clampCustomCaptureSide(height)}`;
}

/** The custom format an id names, or null when `id` is not a canonical custom id. */
export function parseCustomCaptureId(id: string | null | undefined): CaptureFormat | null {
  const m = id ? CUSTOM_ID_RE.exec(id) : null;
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (clampCustomCaptureSide(width) !== width || clampCustomCaptureSide(height) !== height) return null;
  return { id: id as string, width, height };
}

const STORAGE_KEYS = Object.freeze({
  aspect: 'orbiters:capture-aspect',
  // Kept apart from `aspect`, so picking a preset doesn't forget the last custom size.
  custom: 'orbiters:capture-custom-size',
});

/** The last custom size used, or null. */
export function getLastCustomCaptureId(): string | null {
  return parseCustomCaptureId(prefsBag.getItem(STORAGE_KEYS.custom))?.id ?? null;
}

export function normalizeCaptureAspect(value: string | null | undefined): string {
  return CAPTURE_ASPECTS.some((format) => format.id === value) || parseCustomCaptureId(value)
    ? value!
    : CAPTURE_ASPECTS[0].id;
}

export function getCaptureAspect() {
  return normalizeCaptureAspect(prefsBag.getItem(STORAGE_KEYS.aspect));
}

export function getCaptureFormatMeta(aspectId: string | null = null): CaptureFormat {
  const resolvedAspect = normalizeCaptureAspect(aspectId || getCaptureAspect());
  return CAPTURE_ASPECTS.find((format) => format.id === resolvedAspect)
    || parseCustomCaptureId(resolvedAspect)
    || CAPTURE_ASPECTS[0];
}

export function setCaptureAspect(aspect: string | null | undefined) {
  const nextAspect = normalizeCaptureAspect(aspect);
  prefsBag.setItem(STORAGE_KEYS.aspect, nextAspect);
  if (parseCustomCaptureId(nextAspect)) prefsBag.setItem(STORAGE_KEYS.custom, nextAspect);
  return nextAspect;
}
