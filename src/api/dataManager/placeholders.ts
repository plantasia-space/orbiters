/**
 * @file placeholders.ts
 * @description The track, Entangled World and Orbiter info rows the Info panel shows (buildInfoTags).
 * @version 1.1.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-02-04
 */

import { Constants } from '../../config/Constants';
import { getT } from '../../i18n/index';
import type { Loose } from './normalizers';

/** One row of an info card: what it is, and its value. */
export interface InfoTag {
    label: string;
    value: string;
}

export const MISSING_VALUE = '—';

const DATE_FORMATTER =
    typeof Intl !== 'undefined' && Intl.DateTimeFormat
        ? new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'short', day: '2-digit' })
        : null;

const NUMBER_FORMATTER = (maximumFractionDigits = 2) =>
    typeof Intl !== 'undefined' && Intl.NumberFormat
        ? new Intl.NumberFormat('en-US', { maximumFractionDigits })
        : null;

function formatDate(value: unknown): string {
    // Nullish, not falsy: 0 is a real instant (the epoch), and a falsy test read it as no date at
    // all. It would now cost the row rather than showing a dash in it.
    if (value === null || value === undefined || value === '') return MISSING_VALUE;
    try {
        const date = new Date(value as string | number);
        if (Number.isNaN(date.getTime())) {
            return MISSING_VALUE;
        }
        return DATE_FORMATTER ? DATE_FORMATTER.format(date) : date.toISOString().slice(0, 10);
    } catch (_) {
        return MISSING_VALUE;
    }
}

function formatNumber(value: unknown, maximumFractionDigits = 2): string {
    if (value === null || value === undefined) return MISSING_VALUE;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
        return MISSING_VALUE;
    }
    const formatter = NUMBER_FORMATTER(maximumFractionDigits);
    return formatter ? formatter.format(numeric) : String(numeric);
}

function pickDisplayName(entity: Loose | null | undefined): string | null {
    if (!entity || typeof entity !== 'object') return null;
    return (
        entity.displayName ||
        entity.ownerDisplayName ||
        entity.username ||
        entity.name ||
        entity.ownerUsername ||
        null
    );
}

function formatArtists(track: Loose | null | undefined): string {
    const sources = Array.isArray(track?.artists)
        ? track.artists
        : Array.isArray(track?.metadata?.artists)
            ? track.metadata.artists
            : [];
    const names = sources
        // An artist may arrive as a bare string: the normalizer passes `metadata.artists` through
        // untouched and wraps a single `metadata.artist` in an array without reshaping it. Reading
        // only the object form dropped those names to a dash, and now that a dash removes the row,
        // dropping them would hide an artist we were given.
        .map((artist: unknown) => (typeof artist === 'string' ? artist : pickDisplayName(artist as Loose)))
        .filter((name: string | null) => typeof name === 'string' && name.trim().length);
    return names.length ? names.join(', ') : MISSING_VALUE;
}

function formatRights(licenseDetails: Loose | null | undefined): string {
    if (!licenseDetails || typeof licenseDetails !== 'object') return MISSING_VALUE;
    // "All rights reserved" is a licence, not an absence of one. It carries none of the CC flags, so
    // reading only those returned a dash for it — and now that a dash costs the row, the one track
    // whose rights most need saying would have been the one that said nothing.
    if (licenseDetails.type === 'all-rights-reserved') return getT()('infoRows.allRightsReserved');
    const tokens: string[] = [];
    if (licenseDetails.ccAttribution) tokens.push('BY');
    if (licenseDetails.ccNoncommercial) tokens.push('NC');
    if (licenseDetails.ccNoDerivativeWorks) tokens.push('ND');
    if (licenseDetails.ccShareAlike) tokens.push('SA');
    if (!tokens.length) return MISSING_VALUE;
    return `CC ${tokens.join('-')}`;
}

function getHydrationSnapshot(track: Loose | null | undefined, cache: Pick<typeof Constants, 'getTrackRelease'> = Constants): Loose | null {
    if (!track?.trackId) return null;
    try {
        const preferredVersion = track.version ?? null;
        let release = cache.getTrackRelease(track.trackId, { version: preferredVersion }) as Loose | null | undefined;
        if (!release && preferredVersion != null) {
            release = cache.getTrackRelease(track.trackId, { version: null }) as Loose | null | undefined;
        }
        return release?.hydration || null;
    } catch (_) {
        return null;
    }
}

function getAstronomicalBody(entangledWorld: Loose | null | undefined): Loose | null {
    return (
        entangledWorld?.metadata?.step_one?.astronomical_body ||
        entangledWorld?.metadata?.step_one?.astronomicalBody ||
        null
    );
}

function getMoonsCount(entangledWorld: Loose | null | undefined): unknown {
    return (
        entangledWorld?.metadata?.step_two?.entangled_world_preview?.moons?.count ??
        entangledWorld?.metadata?.step_two?.entangledWorldPreview?.moons?.count ??
        null
    );
}

function buildTrackTags(track: Loose | null | undefined): InfoTag[] {
    const owner =
        (typeof track?.owner === 'string' && track.owner) ||
        pickDisplayName(track?.owner) ||
        pickDisplayName(track?.metadata?.owner) ||
        null;
    const trackTitle =
        track?.trackName ||
        track?.metadata?.trackName ||
        track?.metadata?.title ||
        track?.metadata?.name ||
        null;

    const t = getT();
    return [
        { label: t('infoRows.track'), value: trackTitle || MISSING_VALUE },
        { label: t('infoRows.artists'), value: formatArtists(track) },
        { label: t('infoRows.by'), value: owner || MISSING_VALUE },
        { label: t('infoRows.rights'), value: formatRights(track?.metadata?.licenseDetails) },
        { label: t('infoRows.releaseDate'), value: formatDate(track?.snapshotAt) },
    ];
}

function resolveWorldNames(entangledWorld: Loose | null | undefined, worldPreview: Loose | null | undefined) {
    const roots =
        entangledWorld?.metadata?.step_one?.worldbuilding_roots ||
        entangledWorld?.metadata?.step_one?.worldbuildingRoots ||
        entangledWorld?.metadata?.worldbuilding_roots ||
        entangledWorld?.metadata?.worldbuildingRoots ||
        {};
    const previewNames = entangledWorld?.metadata?.worldPreview || {};

    const artisticCandidates = [
        worldPreview?.artName,
        entangledWorld?.artName,
        entangledWorld?.metadata?.artName,
        roots?.artisticName,
        previewNames?.artName,
    ];
    const scientificCandidates = [
        worldPreview?.sciName,
        entangledWorld?.sciName,
        entangledWorld?.metadata?.sciName,
        entangledWorld?.metadata?.scientificName,
        entangledWorld?.metadata?.step_one?.astronomical_body?.astronomicalBody,
        entangledWorld?.metadata?.step_one?.astronomicalBody?.astronomicalBody,
        entangledWorld?.metadata?.worldPreview?.sciName,
    ];

    const pick = (list: unknown[]): string | null => (list.find((value) => typeof value === 'string' && value.trim().length) as string | undefined) || null;

    return {
        artisticName: pick(artisticCandidates),
        scientificName: pick(scientificCandidates),
    };
}

function buildWorldTags(entangledWorld: Loose | null | undefined, worldPreview: Loose | null | undefined): InfoTag[] {
    const astro: Loose = getAstronomicalBody(entangledWorld) || {};
    const frequencySources: Loose = entangledWorld?.frequencySources || {};
    const cpd = astro.frequencyCpd ?? astro.frequency_cpd ?? frequencySources.frequencyCpd ?? null;
    const lum =
        astro.stellarLuminosityLsun ??
        astro.stellar_luminosity_lsun ??
        frequencySources.stellarLuminosityLsun ??
        null;
    const mass = astro.mass ?? frequencySources.mass ?? null;
    const moons = getMoonsCount(entangledWorld);
    const worldNames = resolveWorldNames(entangledWorld, worldPreview);

    const t = getT();
    return [
        { label: t('infoRows.world'), value: worldNames.artisticName || MISSING_VALUE },
        { label: t('infoRows.exoplanet'), value: worldNames.scientificName || MISSING_VALUE },
        { label: t('infoRows.cpd'), value: formatNumber(cpd, 3) },
        { label: t('infoRows.stellarL'), value: formatNumber(lum, 3) },
        { label: t('infoRows.massMj'), value: formatNumber(mass, 2) },
        { label: t('infoRows.moons'), value: formatNumber(moons, 0) },
    ];
}

function buildOrbiterTags(orbiter: Loose | null | undefined, orbiterPreview: Loose | null | undefined): InfoTag[] {
    const ownerName =
        pickDisplayName(orbiter?.owner) ||
        orbiterPreview?.ownerDisplayName ||
        pickDisplayName(orbiter?.metadata?.owner) ||
        pickDisplayName(orbiter?.developer) ||
        pickDisplayName(orbiterPreview) ||
        orbiter?.metadata?.ownerDisplayName ||
        orbiter?.metadata?.ownerUsername ||
        null;

    const orbiterName =
        orbiterPreview?.orbiterName ||
        orbiter?.orbiterName ||
        orbiter?.metadata?.orbiterName ||
        orbiter?.metadata?.name ||
        null;

    const t = getT();
    return [
        { label: t('infoRows.orbiter'), value: orbiterName || MISSING_VALUE },
        { label: t('infoRows.by'), value: ownerName || MISSING_VALUE },
    ];
}

/**
 * The clean `{label, value}` row form of the track / entangled-world / orbiter metadata — the same
 * tag builders, returned as rows the React Info panel renders directly. Keyed by
 * the React info-menu value. The Monitor view is intentionally NOT here — it shows the live cross
 * mappings (CrossMonitor), not static metadata.
 */
/**
 * Drop the rows we have no answer for.
 *
 * Every formatter here falls back to the same `MISSING_VALUE` dash, so a field nobody filled in
 * still costs a labelled row that says nothing. A local file typically has no owner, no licence and
 * no release date, which is three rows of dash under the two that carry something. Worse than the
 * wasted space, a label beside a dash reads as "we looked this up and it is empty" when the truth is
 * that this kind of file never carries it at all. So the row is not rendered.
 *
 * Filtered HERE, not at the panel, because the rows have a second reader: the attribution sweep
 * decides whether a mode is worth showing by counting them. If the two disagreed, the sweep would
 * open a mode whose panel then said "No information available."
 */
function withoutMissing(rows: InfoTag[]): InfoTag[] {
    return rows.filter((row) => row && row.value !== MISSING_VALUE);
}

export function buildInfoTags(
    track: Loose | null | undefined,
    orbiter: Loose | null | undefined,
    entangledWorld: Loose | null | undefined,
    { cache = Constants }: { cache?: Pick<typeof Constants, 'getTrackRelease'> } = {},
): Record<'track' | 'entangled-world' | 'orbiter', InfoTag[]> {
    const hydration = getHydrationSnapshot(track, cache);
    const worldPreview = entangledWorld ? null : hydration?.worldPreview?.[0] || null;
    const orbiterPreview = orbiter ? null : hydration?.orbiterPreview?.[0] || null;

    return {
        track: withoutMissing(buildTrackTags(track)),
        'entangled-world': withoutMissing(buildWorldTags(entangledWorld, worldPreview)),
        orbiter: withoutMissing(buildOrbiterTags(orbiter, orbiterPreview)),
    };
}
