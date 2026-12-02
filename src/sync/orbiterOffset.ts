/**
 * The ORBITER offset: how early (ms) one Orbiter's audio leaves, against the other Orbiters here.
 *
 * Two offsets lead a synced voice, and they add up in one place (`outputLeadMsFor`):
 *
 *   - the NETWORK offset (`config/audioOffset.ts`) — one number per device, stored in this browser.
 *     "This device's speaker is N ms late." It moves every Orbiter on the device together, so it
 *     lines devices up against each other in a room, never Orbiters against each other.
 *   - the ORBITER offset (here) — one number per Orbiter, saved with it in the track's `sync` block
 *     like the meter (the owner's value is canonical, anyone else's edit is their own override). What
 *     it corrects is how this Orbiter's track sits against the others, a property of the Orbiter and
 *     not of whoever's speakers play it.
 *
 * Same sign as the network offset: positive = this Orbiter's audio leaves earlier.
 */
import { getManualAudioOffsetMs } from '../config/audioOffset';

/** Bound on the magnitude, in ms. Small on purpose: it lines Orbiters up, it does not fix a device. */
export const MAX_ABS_ORBITER_OFFSET_MS = 250;

/** Clamp to a finite, integer ms value within ±MAX_ABS_ORBITER_OFFSET_MS, or null when not a number. */
export function clampOrbiterOffsetMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(-MAX_ABS_ORBITER_OFFSET_MS, Math.min(MAX_ABS_ORBITER_OFFSET_MS, Math.round(n)));
}

interface SyncLike { orbiterOffsetMs?: unknown }
interface WithSettings { effectiveSettings?: { sync?: SyncLike | null } | null }
interface TrackDataLike extends WithSettings {
  track?: ({ metadata?: WithSettings | null } & WithSettings) | null;
  release?: ({ metadata?: WithSettings | null } & WithSettings) | null;
  metadata?: WithSettings | null;
  trackUserSettings?: { sync?: SyncLike | null } | null;
}

/**
 * The saved Orbiter offset for this track, or null when nobody set one. Walks the same layers, in
 * the same order, as every other saved sync field (`clock/track-metadata` in the shared package):
 * the server has already resolved the viewer's value over the owner's into `effectiveSettings`.
 */
export function resolveOrbiterOffsetFromTrackData(trackData: TrackDataLike | null = null): number | null {
  const candidates = [
    trackData?.track?.metadata?.effectiveSettings?.sync,
    trackData?.track?.effectiveSettings?.sync,
    trackData?.release?.metadata?.effectiveSettings?.sync,
    trackData?.release?.effectiveSettings?.sync,
    trackData?.metadata?.effectiveSettings?.sync,
    trackData?.effectiveSettings?.sync,
    trackData?.trackUserSettings?.sync,
  ];
  for (const candidate of candidates) {
    const value = clampOrbiterOffsetMs(candidate?.orbiterOffsetMs);
    if (value !== null) return value;
  }
  return null;
}

/**
 * The whole lead of one synced voice, in ms: this device's network offset plus the voice's own
 * Orbiter offset. Every consumer (the aligned start, a seek, the drift re-align, the metronome and
 * the musical-time feed) reads it here, so the two can never be applied on one path and not another.
 */
export function outputLeadMsFor(deck: { orbiterOffsetMs?: number | null } | null | undefined): number {
  const own = Number(deck?.orbiterOffsetMs);
  return getManualAudioOffsetMs() + (Number.isFinite(own) ? own : 0);
}
