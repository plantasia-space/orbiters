/**
 * @file src/ui/react/studio/session/orbiterRecord.ts
 * @description Between the stored Orbiter and the Studio document: read an Orbiter into the fields
 * the Identity and Release steps edit, save a document back as the smallest PATCH that says what
 * changed, and release it. The one place that reads the API's field names: search rows and people
 * are turned into the Studio's shapes here too.
 *
 * Two things the API does wholesale shape the save. `entities-preview` and `images` are replaced,
 * not merged, so before writing either the save reads the Orbiter fresh and changes only what the
 * document changed — anything written since (a preview session, a finished thumbnail) is kept. And a
 * cover is written by the upload itself, before the Studio saves; the save only touches `images`
 * when the document's cover differs from the one the Orbiter already has (an undo back to an older
 * cover, or a redo). Every cover entry the saver has seen is remembered by its key, so re-pointing
 * to one brings its thumbnails back with it.
 *
 * The Orbiter's `orbiterSession` is its rack record (src/rack/): per body, per dimension, a sound
 * rack and a visual rack, and the axes and toggles that drive either. It is written whole when it
 * changed, and a release snapshots it as it was saved.
 */
import { normalizeRoster, ROSTER_LISTS, SHARING_ROLES } from './studioSession';
import type { EntityRef, SharingAccess, SharingRole, SharingRoster, StudioDoc, StudioLicence, StudioPerson, StudioPermissions } from './studioSession';
import { normalizeRack, restingRack } from '../../../../rack/index';
import { newOrbiterRack, startingRack, type Rack } from '../rack/stageRack';
import type { ReleaseProgramsRequest } from '../release/releasePrograms';

export const COVER_SLOT = 'square-cover';

/** A `square-cover` image entry, as stored on the Orbiter. */
export type CoverEntry = NonNullable<StudioDoc['cover']>['entry'];

/** A track as a search row or an enriched preview names it: any field may be missing. */
export interface RawTrack {
  trackId?: unknown;
  _id?: unknown;
  id?: unknown;
  title?: unknown;
  trackName?: unknown;
  trackImageSmall?: unknown;
  artworkSmall?: unknown;
  artworkUrl?: unknown;
  images?: { square?: { small?: unknown } | null } | null;
}

/** A world as a search row or an enriched preview names it: any field may be missing. */
export interface RawWorld {
  worldId?: unknown;
  entangledWorldId?: unknown;
  _id?: unknown;
  id?: unknown;
  artName?: unknown;
  sciName?: unknown;
  worldImageSmall?: unknown;
  worldImageSmallURL?: unknown;
  worldImageMid?: unknown;
  worldImage?: unknown;
}

/** A user as the API sends one: a read's owner or collaborator, or a people-search row. */
export interface RawUser {
  userId?: string | null;
  displayName?: string | null;
  username?: string | null;
  imageSmall?: string | null;
  images?: { square?: { small?: string | null } | null } | null;
}

/** The read's `entities-preview`: the ids it plays with, and the entities the read adds. */
export interface RawPreview {
  orbiterId?: string | null;
  trackId?: string | null;
  entangledWorldId?: string | null;
  track?: RawTrack | null;
  entangledWorld?: RawWorld | null;
  trackSession?: unknown;
  entangledWorldSession?: unknown;
  [key: string]: unknown;
}

/** The roster as stored: each list of user ids, or entries naming one (`userId`). */
type RawRoles = Partial<Record<(typeof ROSTER_LISTS)[number], unknown>>;

/** The `orbiter` of `GET /orbiters/:id`: the fields this file reads, any of them missing. */
export interface RawOrbiter {
  orbiterId?: string;
  orbiterName?: string | null;
  description?: unknown;
  ownerId?: unknown;
  owner?: RawUser | null;
  roles?: RawRoles | null;
  collaborators?: Partial<Record<(typeof ROSTER_LISTS)[number], RawUser[] | null>> | null;
  isRestricted?: unknown;
  publicRole?: unknown;
  licenseDetails?: { type?: unknown; ccNoncommercial?: unknown } | null;
  permissionsPayload?: { capabilities?: Partial<Record<keyof StudioPermissions, unknown>> | null } | null;
  entitiesPreview?: RawPreview | null;
  orbiterSession?: unknown;
  status?: unknown;
  released?: unknown;
  images?: Record<string, CoverEntry | undefined> | null;
  imageUrls?: { square?: { mid?: string | null; original?: string | null } | null } | null;
}

/** The first non-empty string, or null. */
export const firstString = (...values: unknown[]): string | null =>
  (values.find((v) => typeof v === 'string' && v) as string | undefined) ?? null;

/**
 * A search row or an enriched preview, as the one shape the Identity pickers show.
 */
export function toTrackEntity(raw: RawTrack | null | undefined): EntityRef | null {
  const id = firstString(raw?.trackId, raw?._id, raw?.id);
  if (!id || !raw) return null;
  return {
    id,
    title: firstString(raw.title, raw.trackName) ?? '',
    imageUrl: firstString(raw.trackImageSmall, raw.artworkSmall, raw.artworkUrl, raw.images?.square?.small),
  };
}

export function toWorldEntity(raw: RawWorld | null | undefined): EntityRef | null {
  const id = firstString(raw?.worldId, raw?.entangledWorldId, raw?._id, raw?.id);
  if (!id || !raw) return null;
  return {
    id,
    title: firstString(raw.artName, raw.sciName) ?? '',
    imageUrl: firstString(raw.worldImageSmall, raw.worldImageSmallURL, raw.worldImageMid, raw.worldImage),
  };
}

/** A name failed a rule the API does not enforce on save. `reason`: empty | taken | protected. */
export class NameRejectedError extends Error {
  declare reason: string;

  constructor(reason: string) {
    super(`Orbiter name rejected: ${reason}`);
    this.name = 'NameRejectedError';
    this.reason = reason;
  }
}


/**
 * The Orbiter's stored session is a record this Studio cannot read (no schema version, or another
 * one): it is never written over, so edits to it are not saved.
 */
export class SessionUnreadableError extends Error {
  declare schemaVersion: unknown;

  constructor(schemaVersion: unknown = null) {
    const detail = schemaVersion == null ? '' : ` (rack schema ${schemaVersion})`;
    super(`The saved session cannot be read${detail}`);
    this.name = 'SessionUnreadableError';
    this.schemaVersion = schemaVersion;
  }
}

/**
 * The Orbiter's session as stored. `rack` is null when it has none yet (no session, or an empty
 * one); `readable` is false for anything else this Studio cannot read (another schema, or a session
 * that is no rack record at all), which must not be written over.
 */
export function readStoredSession(session: unknown): { rack: Rack | null; readable: boolean } {
  if (!session || typeof session !== 'object' || Object.keys(session).length === 0) return { rack: null, readable: true };
  // Drum Sequencers at rest: their anchors were the saving session's transport (also for records saved before).
  // An empty Moon or Star stays: the author may just have added it (play and a release leave it out).
  const rack = restingRack(normalizeRack(session));
  return { rack, readable: rack !== null };
}

/**
 * A role entry's user id: a bare string or an explicit `userId`, nothing else (`_id` / `id` are
 * the record's own ids, not the person's).
 */
function userIdOf(entry: unknown): string | null {
  if (typeof entry === 'string') return entry || null;
  const { userId } = (entry ?? {}) as { userId?: unknown };
  return typeof userId === 'string' && userId ? userId : null;
}

/**
 * Whether every role entry can be read. The roster is written back whole, so saving one with an
 * entry that could not be read would take that person off it; such a roster is never written.
 */
function rosterReadable(roles: RawRoles | null | undefined): boolean {
  if (roles == null) return true;
  return ROSTER_LISTS.every((role) => roles[role] == null || (Array.isArray(roles[role]) && roles[role].every(userIdOf)));
}

const ownerIdOf = (orbiter: RawOrbiter | null | undefined): string | null => (typeof orbiter?.ownerId === 'string' ? orbiter.ownerId : null);

function toRoster(orbiter: RawOrbiter | null | undefined): SharingRoster {
  const roles = orbiter?.roles;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(userIdOf).filter((id): id is string => Boolean(id)) : []);
  return normalizeRoster(
    { editors: list(roles?.editors), publishers: list(roles?.publishers), viewers: list(roles?.viewers) },
    ownerIdOf(orbiter),
  );
}

/** Each person's list on a roster. */
function listsById(roster: SharingRoster): Map<string, keyof SharingRoster> {
  const map = new Map<string, keyof SharingRoster>();
  ROSTER_LISTS.forEach((list) => roster[list].forEach((id) => map.set(id, list)));
  return map;
}

/**
 * `stored` with what changed from `base` to `edited` applied to it: people added or moved take
 * their new list, people removed are taken off, everyone else is as stored.
 */
export function mergeRoster(stored: SharingRoster, base: SharingRoster, edited: SharingRoster, ownerId: string | null): SharingRoster {
  const out = listsById(stored);
  const before = listsById(base);
  const after = listsById(edited);
  before.forEach((_list, id) => {
    if (!after.has(id)) out.delete(id);
  });
  after.forEach((list, id) => {
    if (before.get(id) !== list) out.set(id, list);
  });
  const roster: SharingRoster = { editors: [], publishers: [], viewers: [] };
  out.forEach((list, id) => roster[list].push(id));
  return normalizeRoster(roster, ownerId);
}

/**
 * Restricted unless the Orbiter says otherwise (the platform's default); a public role only means
 * something when it is not restricted, so a restricted one reads as none.
 */
function toAccess(orbiter: RawOrbiter | null | undefined): SharingAccess {
  const isRestricted = orbiter?.isRestricted !== false;
  const publicRole = orbiter?.publicRole;
  const role = (SHARING_ROLES as readonly unknown[]).includes(publicRole) ? (publicRole as SharingRole) : null;
  return { isRestricted, publicRole: isRestricted ? null : role };
}

/** The licence as the API stores it (`licenseDetails`); null when none is chosen. */
function toLicence(orbiter: RawOrbiter | null | undefined): StudioLicence | null {
  const details = orbiter?.licenseDetails;
  return details?.type === 'creative-commons' ? { noncommercial: details.ccNoncommercial === true } : null;
}

/**
 * A user as the API sends one (a read's owner or collaborator, or a people-search row) as the
 * sharing card shows them; null for a row that names nobody.
 */
export function toPerson(u: RawUser | null | undefined): StudioPerson | null {
  if (!u?.userId) return null;
  return {
    id: u.userId,
    name: u.displayName || null,
    handle: u.username || null,
    imageUrl: u.images?.square?.small || u.imageSmall || null,
  };
}

/**
 * The people the read names — the owner and everyone on the roster.
 */
export function toPeople(orbiter: RawOrbiter | null | undefined): Record<string, StudioPerson> {
  const people: Record<string, StudioPerson> = {};
  const add = (u: RawUser | null | undefined) => {
    const person = toPerson(u);
    if (person) people[person.id] = person;
  };
  add(orbiter?.owner);
  for (const role of ROSTER_LISTS) (orbiter?.collaborators?.[role] ?? []).forEach(add);
  return people;
}

/**
 * What the viewer may do, from the read's permissions payload. Missing means no, and a roster that
 * cannot be read whole cannot be changed here.
 */
export function toPermissions(orbiter: RawOrbiter | null | undefined): StudioPermissions {
  const caps = orbiter?.permissionsPayload?.capabilities ?? {};
  return {
    canManageRoles: caps.canManageRoles === true && rosterReadable(orbiter?.roles),
    canManageGeneralAccess: caps.canManageGeneralAccess === true,
    canPublish: caps.canPublish === true,
  };
}

/** The enriched preview objects the read adds; never written back. */
function rawPreview(preview: RawPreview | null | undefined): RawPreview {
  const { track: _track, entangledWorld: _world, ...rest } = preview && typeof preview === 'object' ? preview : {};
  return rest;
}

/**
 * An Orbiter with no session stored at all that would play nothing from an audio player: just created
 * (a placeholder), or no track picked. It starts with an empty chain; one with a track starts on the
 * starting rack's player, so it sounds as play plays it. A stored session (even one this Studio cannot read)
 * is never taken for none.
 */
function isNewOrbiter(orbiter: RawOrbiter | null | undefined): boolean {
  const session = orbiter?.orbiterSession;
  if (session && (typeof session !== 'object' || Object.keys(session).length > 0)) return false;
  const preview: RawPreview = orbiter?.entitiesPreview ?? {};
  return orbiter?.status === 'placeholder' || !(preview.trackId ?? preview.track?.trackId);
}

/**
 * The Studio document for a loaded Orbiter.
 * @param orbiter the `orbiter` of `GET /orbiters/:id`
 */
export function toStudioDoc(orbiter: RawOrbiter | null | undefined): StudioDoc {
  const entry = orbiter?.images?.[COVER_SLOT];
  const preview: RawPreview = orbiter?.entitiesPreview ?? {};
  const square = orbiter?.imageUrls?.square ?? {};
  return {
    name: orbiter?.orbiterName ?? '',
    description: typeof orbiter?.description === 'string' ? orbiter.description : '',
    cover: entry?.original ? { entry, url: square.mid || square.original || null } : null,
    previewTrack: toTrackEntity(preview.track ?? { trackId: preview.trackId }),
    previewWorld: toWorldEntity(preview.entangledWorld ?? { worldId: preview.entangledWorldId }),
    access: toAccess(orbiter),
    roster: toRoster(orbiter),
    licence: toLicence(orbiter),
    // An Orbiter with no rack of its own yet (or one this Studio cannot read) starts from the starting rack;
    // one just created (never saved) starts with an empty chain instead.
    rack: readStoredSession(orbiter?.orbiterSession).rack ?? (isNewOrbiter(orbiter) ? newOrbiterRack() : startingRack()),
  };
}

/** The load meter's reading of a rack, as a release keeps it. */
export interface ReleaseLoad {
  total: number;
  step: string;
}

/** The API calls a saver makes. */
export interface OrbiterSaverApi {
  patchOrbiter: (id: string, patch: Record<string, unknown>) => Promise<unknown>;
  fetchOrbiter: (id: string) => Promise<RawOrbiter | null | undefined>;
  checkOrbiterName: (name: string, o: { excludeId?: string }) => Promise<{ available: boolean; reason: string | null }>;
  finalizeOrbiter: (id: string, programs?: ReleaseProgramsRequest | null, load?: ReleaseLoad | null) => Promise<unknown>;
}

/**
 * Saves Studio documents to one Orbiter.
 * @param opts.orbiter the Orbiter as last read
 */
export function createOrbiterSaver({ orbiter, api }: { orbiter: RawOrbiter & { orbiterId: string }; api: OrbiterSaverApi }) {
  const orbiterId = orbiter.orbiterId;
  const start = toStudioDoc(orbiter);
  /** The fullest `square-cover` entry seen for each stored key. */
  const coverEntries = new Map<string, CoverEntry>();
  const remember = (entry: CoverEntry | null | undefined) => {
    if (!entry?.original) return;
    const known = coverEntries.get(entry.original);
    if (!known || Object.keys(entry).length >= Object.keys(known).length) coverEntries.set(entry.original, entry);
  };
  remember(orbiter.images?.[COVER_SLOT]);
  const saved = {
    name: start.name,
    description: start.description,
    coverKey: start.cover?.entry.original ?? null,
    trackId: start.previewTrack?.id ?? null,
    worldId: start.previewWorld?.id ?? null,
    access: JSON.stringify(start.access),
    roster: JSON.stringify(start.roster),
    licence: JSON.stringify(start.licence),
    // A just-created Orbiter has no rack stored: its empty one goes with its first save.
    session: isNewOrbiter(orbiter) ? null : JSON.stringify(restingRack(normalizeRack(start.rack))),
  };
  const { readable } = readStoredSession(orbiter.orbiterSession);
  const storedSchemaVersion = orbiter.orbiterSession && typeof orbiter.orbiterSession === 'object'
    ? (orbiter.orbiterSession as { schemaVersion?: unknown }).schemaVersion ?? null
    : null;
  // The platform's own answer, the one its first-release cover rule goes by.
  let released = orbiter.released === true;
  const permissions = toPermissions(orbiter);

  async function persist(doc: StudioDoc): Promise<void> {
    const next = {
      name: doc.name.trim(),
      description: doc.description.trim(),
      coverKey: doc.cover?.entry.original ?? null,
      trackId: doc.previewTrack?.id ?? null,
      worldId: doc.previewWorld?.id ?? null,
    };
    const coverBefore = saved.coverKey;
    const patch: Record<string, unknown> = {};

    // A name the API would not take is left out and reported after everything else is saved, so it
    // does not hold back the cover, the preview picks or sharing.
    let nameRejected: NameRejectedError | null = null;
    if (next.name !== saved.name) {
      const { available, reason } = next.name
        ? await api.checkOrbiterName(next.name, { excludeId: orbiterId })
        : { available: false, reason: 'empty' };
      if (available) patch.artisticName = next.name;
      else nameRejected = new NameRejectedError(reason || 'taken');
    }

    if (next.description !== saved.description) patch.description = next.description;

    // The session is the rack record, written whole as the API stores it. One this Studio cannot
    // read is never written over; that is reported after the rest is saved.
    // Stored at rest: playing alone (a beat switch, a strip) changes nothing saved.
    const record = restingRack(normalizeRack(doc.rack));
    const session = JSON.stringify(record);
    const refused = session !== saved.session && !(readable && record);
    if (session !== saved.session && !refused) patch.orbiterSession = record;

    const previewChanged = next.trackId !== saved.trackId || next.worldId !== saved.worldId;
    const coverChanged = next.coverKey !== saved.coverKey;
    if (previewChanged || coverChanged) {
      const fresh = await api.fetchOrbiter(orbiterId);
      if (previewChanged) {
        const current = rawPreview(fresh?.entitiesPreview);
        const preview: RawPreview = { ...current, orbiterId, trackId: next.trackId, entangledWorldId: next.worldId };
        // A session belongs to the entity it was made for; a different pick starts without one.
        if (current.trackId !== next.trackId) delete preview.trackSession;
        if (current.entangledWorldId !== next.worldId) delete preview.entangledWorldSession;
        patch['entities-preview'] = preview;
      }
      if (coverChanged) {
        const images: Record<string, CoverEntry | undefined> = { ...(fresh?.images ?? {}) };
        remember(images[COVER_SLOT]);
        if (doc.cover) images[COVER_SLOT] = coverEntries.get(next.coverKey as string) ?? doc.cover.entry;
        else delete images[COVER_SLOT];
        patch.images = images;
      }
    }

    // Sharing is written apart from the rest: the API refuses a whole PATCH over one field the
    // viewer may not change, and a refused share must not stop a rename or a cover from saving.
    const sharing: Record<string, unknown> = {};
    const access = JSON.stringify(doc.access);
    if (access !== saved.access && permissions.canManageGeneralAccess) {
      // Both fields, always together: the API clamps a public role to none while restricted.
      sharing.isRestricted = doc.access.isRestricted;
      sharing.publicRole = doc.access.isRestricted ? null : doc.access.publicRole ?? 'viewer';
    }
    // The licence is the owner's to give, so it goes with the other owner-only fields.
    const licence = JSON.stringify(doc.licence);
    if (licence !== saved.licence && doc.licence && permissions.canManageGeneralAccess) {
      sharing.licenseDetails = {
        type: 'creative-commons',
        ccAttribution: true,
        ccNoncommercial: doc.licence.noncommercial,
        ccNoDerivativeWorks: false,
        ccShareAlike: false,
      };
    }
    const roster = JSON.stringify(doc.roster);
    if (roster !== saved.roster && permissions.canManageRoles) {
      // The roster is written whole, so write it onto the stored one, changing only the people this
      // Studio changed: someone shared with elsewhere since it opened stays shared.
      const fresh = await api.fetchOrbiter(orbiterId);
      if (rosterReadable(fresh?.roles)) sharing.roles = mergeRoster(toRoster(fresh), JSON.parse(saved.roster), doc.roster, ownerIdOf(orbiter));
      else throw new Error('The stored roster cannot be read whole');
    }

    if (Object.keys(patch).length > 0) await api.patchOrbiter(orbiterId, patch);
    // Only what this save wrote: a cover the upload stored meanwhile must not be forgotten.
    if ('artisticName' in patch) saved.name = next.name;
    if ('description' in patch) saved.description = next.description;
    if ('orbiterSession' in patch) saved.session = session;
    if (previewChanged) Object.assign(saved, { trackId: next.trackId, worldId: next.worldId });
    if (coverChanged && saved.coverKey === coverBefore) saved.coverKey = next.coverKey;

    if (Object.keys(sharing).length > 0) {
      await api.patchOrbiter(orbiterId, sharing);
      if ('isRestricted' in sharing) saved.access = access;
      if ('roles' in sharing) saved.roster = roster;
      if ('licenseDetails' in sharing) saved.licence = licence;
    }
    if (nameRejected) throw nameRejected;
    if (refused) throw new SessionUnreadableError(storedSchemaVersion);
  }

  return {
    orbiterId,
    ownerId: typeof orbiter.ownerId === 'string' ? orbiter.ownerId : null,
    initialDoc: start,
    permissions,
    people: toPeople(orbiter),
    persist,
    /** Whether it has been released before: the next release is then of its changes. */
    get released() {
      return released;
    },
    /**
     * Release what is saved (the Studio saves first); `programs`: its note heads to compile for play;
     * `load`: the load meter's reading, kept for its cards.
     */
    async release(programs: ReleaseProgramsRequest | null = null, load: ReleaseLoad | null = null): Promise<void> {
      await api.finalizeOrbiter(orbiterId, programs, load);
      released = true;
    },
    /** The upload already made this entry the Orbiter's cover; the next save need not. */
    noteCoverStored(entry: CoverEntry): void {
      remember(entry);
      saved.coverKey = entry.original;
    },
  };
}
