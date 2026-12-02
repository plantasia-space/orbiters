/**
 * @file src/ui/react/studio/multiStage/CardDetails.tsx
 * @description A drawer card's details: one press on a card opens the entity behind it — an Orbiter, an
 * audio, a World — as the same card the site shows, in the design library's `play` context (what it
 * plays, how heavy its sound is and how it is built come first, nothing folded).
 *
 * The card opens at once from what the drawer card already carries (title, cover, official, Audio or
 * Notes, the load reading) and fills in from the release, fetched here on open and only then: the
 * drawer never pays for it, and the release cache is the same one a drop onto a stage reads, so opening
 * a card's details and then playing it costs one fetch.
 *
 * Loaded lazily by the studio: none of it is on the path to a first sound.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { SquareArrowOutUpRight, X } from 'lucide-react';
import {
  AudienceBadge,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  EntityAvatar,
  EntityCover,
  EntityMiniCard,
  EntityStats,
  LicenseBadge,
  OrbiterEntityCard,
  TrackEntityCard,
  TrackTypeBadge,
  TrackVersionSelector,
  WorldEntityCard,
  normalizeLicenseDetails,
  readOrbiterArchitecture,
  trackTypeKey,
  type EntityCardLoad,
  type EntityStatKind,
  type TrackVersionRow,
} from 'plantasia.space-design/react';
import { themeRefColors } from 'plantasia.space-design/theme';
import { lookCatalog, useLookCatalog } from '../../../../visual/lookTheme';
import { getT } from '../../../../i18n/index';
import {
  fetchEntangledWorldRelease,
  fetchOrbiterRelease,
  fetchTrackRelease,
  resolveStorageAssetURL,
} from '../../../../api/dataManager/loaders';
import { siteModuleCatalog } from '../../../../audio/modules/siteCatalog';
import { entityMeta, entityPageUrl } from './entityMeta';
import { loadNote, loadWord } from '../load/loadWords';
import { OPEN_PAGE_KEY, type DrawerEntry } from './CardDrawer';

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const rec = (value: unknown): Json => (isRecord(value) ? value : {});
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The release behind a card, by the card's own kind and its pinned version, as a drop fetches it (same cache key). */
function fetchRelease(entry: DrawerEntry, version: number | null): Promise<unknown> | null {
  if (entry.local) return null; // a file on this machine has no release
  const pinned = entry as DrawerEntry & { trackVersion?: number | null; orbiterVersion?: number | null; entangledWorldVersion?: number | null };
  switch (entityMeta(entry.entityType).kind) {
    case 'track':
      return entry.trackId ? fetchTrackRelease(entry.trackId, { hydrate: 2, quiet: true, version: version ?? pinned.trackVersion ?? null }) : null;
    case 'orbiter':
      return entry.orbiterId ? fetchOrbiterRelease(entry.orbiterId, { quiet: true, version: pinned.orbiterVersion ?? null }) : null;
    case 'world':
      return entry.entangledWorldId
        ? fetchEntangledWorldRelease(entry.entangledWorldId, { quiet: true, version: pinned.entangledWorldVersion ?? null })
        : null;
    default:
      return null;
  }
}

/** A release's image (a storage key or a URL) as a URL. */
const imageUrl = (value: unknown): string | null => {
  const key = str(value);
  return key ? resolveStorageAssetURL(key) : null;
};

/** Every image a person's payload offers, best first, as URLs. */
function personSources(person: Json): string[] {
  const square = rec(rec(person.images).square);
  return [person.imageSmall, square.small, person.imageMid, square.mid, square.original]
    .map((value) => (typeof value === 'string' ? resolveStorageAssetURL(value) : null))
    .filter((url, index, all): url is string => !!url && all.indexOf(url) === index);
}

const personName = (person: Json): string | null => str(person.displayName) ?? str(person.username) ?? str(person.name);
const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');

function personAvatar(person: Json, size: number): ReactNode {
  const name = personName(person) ?? '?';
  return <EntityAvatar sources={personSources(person)} label={name} initials={initialsOf(name)} size={size} />;
}

const NAME_STYLE = { fontSize: '0.875rem', color: 'var(--color-muted-foreground)' } as const;

function cardLoad(load: DrawerEntry['load']): EntityCardLoad | null {
  if (!load) return null;
  const word = loadWord(load.step);
  return { ...load, label: word, hint: <><b>{word}</b> · {loadNote(load.step)}</> };
}

function statsOf(stats: Json, t: ReturnType<typeof getT>, density: 'default' | 'compact' = 'default'): ReactNode {
  const values: Partial<Record<EntityStatKind, number | null>> = {
    plays: num(stats.plays),
    playTime: num(stats.playTimeSeconds),
    uses: num(stats.uses),
    useTime: num(stats.useTimeSeconds),
    views: num(stats.views),
    visits: num(stats.visits),
    visitTime: num(stats.visitTimeSeconds),
  };
  if (!Object.values(values).some((value) => value != null)) return null;
  const label = (key: string, fallback: string) => t(`studio.details.stats.${key}`, { defaultValue: fallback }) as string;
  return (
    <EntityStats
      density={density}
      stats={values}
      labels={{
        plays: label('plays', 'Plays'),
        playTime: label('playTime', 'Time played'),
        uses: label('uses', 'Uses'),
        useTime: label('useTime', 'Time used'),
        views: label('views', 'Views'),
        visits: label('visits', 'Visits'),
        visitTime: label('visitTime', 'Time visited'),
      }}
    />
  );
}

const dateOf = (value: unknown): string | null => {
  const raw = str(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

/** A release's moment with its time, as the Orbiter's card shows it. */
const dateTimeOf = (value: unknown): string | null => {
  const raw = str(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
};

const themeColors = (ref: string | undefined) => themeRefColors(lookCatalog(), ref);

/** The card's own spacing below it is a page's; inside the dialog it has none (the classes are dropped, not set). */
const NO_PAGE_MARGIN = 'mb-0 sm:mb-0';

/** An audio's World or Orbiter, as the release hydrates it: the site's mini card for it. */
function RelatedMiniCard({ kind, mini }: { kind: 'world' | 'orbiter'; mini: Json }) {
  const t = getT();
  const id = str(mini.entityId);
  const href = id
    ? entityPageUrl(kind === 'world' ? { entityType: 'world', entangledWorldId: id } : { entityType: 'orbiter', orbiterId: id })
    : null;
  const artists = (Array.isArray(mini.artists) ? mini.artists : []).filter(isRecord);
  const by = personName(artists[0] ?? rec(mini.owner));
  const title = str(mini.title) ?? '';
  const image = str(mini.imageSmall);
  const link = (child: ReactNode, label?: string) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} className="hover:underline">
        {child}
      </a>
    ) : (
      child
    );
  const reason = str(mini.reason) ?? 'missing';
  const unavailableKind = kind === 'world' ? 'entangled-world' : 'orbiter';
  return (
    <EntityMiniCard
      type={kind === 'world' ? 'worlds' : 'orbiters'}
      title={title}
      image={imageUrl(image)}
      official={mini.isOfficial === true ? (t('studio.official', { defaultValue: 'Official release' }) as string) : null}
      typeLabel={
        t(`studio.details.related.${kind}`, { defaultValue: kind === 'world' ? 'Entangled Worlds' : 'Orbiters' }) as string
      }
      renderTitle={(node) => link(node)}
      renderCover={(node) => link(node, title)}
      stats={statsOf(rec(mini.stats), t, 'compact')}
      subtitle={
        by ? (
          <>
            <span className="mr-1 whitespace-nowrap">{t('studio.details.byShort', { defaultValue: 'By' })}</span>
            <span className="break-words whitespace-normal">{by}</span>
          </>
        ) : null
      }
      unavailable={
        mini.unavailable === true
          ? (t(`studio.details.unavailable.${unavailableKind}.${reason}`, {
              defaultValue: t(`studio.details.unavailable.generic.${reason}`, { defaultValue: 'Item unavailable' }),
            }) as string)
          : null
      }
    />
  );
}

/** The card for one entry, from the entry and, once it arrives, its release. */
function DetailsCard({
  entry,
  payload,
  versions,
  onClose,
}: {
  entry: DrawerEntry;
  payload: Json | null;
  versions?: ReactNode;
  onClose: () => void;
}) {
  const t = getT();
  // The look's colours follow the dashboard's published catalog once it arrives.
  useLookCatalog();
  // The dialog's close sits in the card's own header, opposite the page button, not on top of it.
  const close = (
    <Button variant="ghost" size="icon" aria-label={t('common.close', { defaultValue: 'Close' }) as string} onClick={onClose}>
      <X />
    </Button>
  );
  // Folded as the site's card opens: the same card, the same chevron.
  const [expanded, setExpanded] = useState(false);
  const fold = {
    expanded,
    onExpandedChange: setExpanded,
    expandLabel: t('studio.details.show', { defaultValue: 'Show details' }) as string,
    collapseLabel: t('studio.details.hide', { defaultValue: 'Hide details' }) as string,
  };
  const meta = entityMeta(entry.entityType);
  const release = rec(payload?.release);
  const metadata = rec(release.metadata);
  // Who made it, wherever the release names them (a World names them in its preview or its details).
  const owner = rec(payload?.owner ?? metadata.owner ?? payload?.ownerDetails ?? rec(payload?.entangledWorldPreview).owner);
  const name = entry.title || 'Untitled';
  const official = entry.isOfficial ? (t('studio.official', { defaultValue: 'Official release' }) as string) : null;
  const pageUrl = entityPageUrl(entry);
  const openPage =
    pageUrl && meta.kind ? (
      <Button
        variant="ghost"
        size="icon"
        aria-label={t(OPEN_PAGE_KEY[meta.kind]) as string}
        title={t(OPEN_PAGE_KEY[meta.kind]) as string}
        onClick={() => window.open(pageUrl, '_blank', 'noopener')}
      >
        <SquareArrowOutUpRight />
      </Button>
    ) : null;
  const load = cardLoad(entry.load ?? null);
  const stats = statsOf(rec(release.stats ?? payload?.stats), t);
  const ownerName = personName(owner);
  const playsWord = (kind: 'notes' | 'audio') =>
    t(`studio.modules.firstChoice.${kind}`, { defaultValue: kind === 'notes' ? 'Notes' : 'Audio' }) as string;

  if (meta.kind === 'orbiter') {
    const architecture = readOrbiterArchitecture(metadata, { modules: siteModuleCatalog(), themeColors });
    const plays = architecture?.plays ?? entry.soundKind ?? null;
    // Who can see it, as the release's permissions say (the site's card shows it the same way).
    const orbiterAudience = str(rec(payload?.permissionsPayload).audience)?.toLowerCase() ?? null;
    const urls = Array.isArray(rec(release.assets).imageUrls) ? (rec(release.assets).imageUrls as unknown[]) : [];
    const image = imageUrl(urls[1]) ?? imageUrl(urls[0]) ?? entry.image ?? null;
    return (
      <OrbiterEntityCard
        fold={fold}
        className={NO_PAGE_MARGIN}
        name={name}
        official={official}
          leftActions={close}
      rightActions={openPage}
        cover={<EntityCover image={image} alt={name} entity="orbiter" fallbackIcon={meta.icon} />}
        plays={plays ? { value: plays, label: playsWord(plays) } : null}
        badges={
          orbiterAudience ? (
            <AudienceBadge audience={orbiterAudience} label={t(`studio.details.audience.${orbiterAudience}`, { defaultValue: orbiterAudience }) as string} />
          ) : null
        }
        load={load}
        architecture={
          architecture
            ? {
                value: architecture,
                key: `${entry.voiceId}:${String(release.version ?? '')}`,
                labels: {
                  body: {
                    world: t('studio.details.body.world', { defaultValue: 'World' }) as string,
                    moon: t('studio.details.body.moon', { defaultValue: 'Moon' }) as string,
                    star: t('studio.details.body.star', { defaultValue: 'Star' }) as string,
                  },
                  dimension: (id) => t('studio.details.dimension', { id, defaultValue: 'Dimension {{id}}' }) as string,
                },
              }
            : null
        }
        owner={
          ownerName
            ? { avatar: personAvatar(owner, 48), name: ownerName, lines: [dateTimeOf(release.snapshotAt)] }
            : entry.subtitle
              ? { avatar: null, name: entry.subtitle }
              : undefined
        }
        description={str(metadata.description) ?? str(rec(payload?.orbiter).description)}
        stats={stats}
      />
    );
  }

  if (meta.kind === 'track') {
    const cover = rec(rec(rec(release.assets).images)['square-cover']);
    const image = imageUrl(cover.mid) ?? imageUrl(cover.original) ?? entry.image ?? null;
    const artists = (Array.isArray(metadata.artists) ? metadata.artists : []).filter(isRecord);
    const people = artists.length ? artists : ownerName ? [owner] : [];
    const ownerHandle = str(owner.username);
    const audience = str(metadata.audience)?.toLowerCase() ?? 'public';
    // Its World and its Orbiter, as the release hydrates them: each one's own mini card.
    const hydration = rec(payload?.hydration);
    const relatedCard = (kind: 'world' | 'orbiter') => {
      const mini = rec(rec(rec(hydration[kind]).entity).miniCard);
      return str(mini.title) || mini.unavailable === true ? mini : null;
    };
    const related = [relatedCard('world'), relatedCard('orbiter')];
    return (
      <TrackEntityCard
        fold={fold}
        className={NO_PAGE_MARGIN}
        name={name}
        official={official}
          leftActions={close}
      rightActions={openPage}
        cover={
          <div style={{ marginTop: 20 }}>
            <EntityCover image={image} alt={name} entity="track" fallbackIcon={meta.icon} />
          </div>
        }
        stats={stats}
        artists={{
          label: t(people.length > 1 ? 'studio.details.artists' : 'studio.details.artist', {
            defaultValue: people.length > 1 ? 'Artists' : 'Artist',
          }) as string,
          people: people.length
            ? people.map((person, index) => ({
                key: str(person.userId) ?? str(person.username) ?? String(index),
                avatar: personAvatar(person, 24),
                name: <span style={NAME_STYLE}>{personName(person)}</span>,
              }))
            : entry.subtitle
              ? [{ key: 'subtitle', avatar: null, name: <span style={NAME_STYLE}>{entry.subtitle}</span> }]
              : [],
        }}
        versions={versions}
        owner={
          ownerName
            ? {
                label: t('studio.details.by', { defaultValue: 'By:' }) as string,
                avatar: personAvatar(owner, 24),
                name: <span style={NAME_STYLE}>{ownerName}</span>,
                handle: ownerHandle && ownerHandle !== ownerName ? ownerHandle : null,
              }
            : null
        }
        description={
          str(metadata.description)
            ? { label: t('studio.details.description', { defaultValue: 'Description' }) as string, content: str(metadata.description) }
            : null
        }
        credits={
          str(metadata.credits)
            ? { label: t('studio.details.credits', { defaultValue: 'Credits' }) as string, text: str(metadata.credits) as string }
            : null
        }
        createdOn={
          dateOf(release.snapshotAt)
            ? { label: t('studio.details.createdOn', { defaultValue: 'Created on' }) as string, value: dateOf(release.snapshotAt) }
            : null
        }
        related={
          related.some(Boolean) ? (
            <>
              {related.map((mini, index) =>
                mini ? <RelatedMiniCard key={index} kind={index === 0 ? 'world' : 'orbiter'} mini={mini} /> : null
              )}
            </>
          ) : null
        }
        badges={
          <>
            <TrackTypeBadge
              type={str(metadata.type)}
              label={t(`studio.details.trackType.${trackTypeKey(str(metadata.type))}`, { defaultValue: trackTypeKey(str(metadata.type)) }) as string}
            />
            <AudienceBadge audience={audience} label={t(`studio.details.audience.${audience}`, { defaultValue: audience }) as string} />
            <LicenseBadge licence={str(metadata.licence)} licenseDetails={normalizeLicenseDetails(metadata.licenseDetails)} />
          </>
        }
        load={load}
      />
    );
  }

  // A World (or an item of no known kind, shown as one: a cover, a name, who made it).
  const astronomical = rec(rec(metadata.step_one).astronomical_body);
  const introduction = str(rec(rec(metadata.step_two).narration).worldIntroduction);
  const scientificName = str(astronomical.astronomicalBody);
  return (
    <WorldEntityCard
      fold={fold}
      className={NO_PAGE_MARGIN}
      name={name}
      official={official}
      leftActions={close}
      rightActions={openPage}
      stage={
        <div style={{ marginTop: 20 }}>
          <EntityCover image={entry.image} alt={name} entity="world" fallbackIcon={meta.icon} />
        </div>
      }
      owner={
        ownerName
          ? { avatar: personAvatar(owner, 32), name: <span style={NAME_STYLE}>{ownerName}</span> }
          : entry.subtitle
            ? { avatar: null, name: <span style={NAME_STYLE}>{entry.subtitle}</span> }
            : null
      }
      scientificName={
        scientificName ? { label: t('studio.details.scientificName', { defaultValue: 'Scientific name' }) as string, value: scientificName } : null
      }
      createdOn={
        dateOf(release.snapshotAt)
          ? { label: t('studio.details.createdOn', { defaultValue: 'Created on' }) as string, value: dateOf(release.snapshotAt) as string }
          : null
      }
      introduction={
        introduction ? { heading: t('studio.details.worldIntroduction', { defaultValue: 'World introduction' }) as string, text: introduction } : null
      }
      stats={stats}
    />
  );
}

/** An opened card's own state: its release, and which version of it is shown (an audio's). */
function EntryDetails({ entry, onClose }: { entry: DrawerEntry; onClose: () => void }) {
  const t = getT();
  const [version, setVersion] = useState<number | null>(null);
  const [payload, setPayload] = useState<Json | null>(null);
  const [catalog, setCatalog] = useState<{ rows: TrackVersionRow[]; latest: number | null } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    const request = fetchRelease(entry, version);
    if (!request) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    // A release that cannot be read leaves the card as the drawer card had it: nothing to report.
    request.then(
      (value) => {
        if (!live) return;
        const next = isRecord(value) ? value : null;
        setPayload(next);
        setLoading(false);
        // The versions stay as the first answer listed them, whichever one is shown after.
        setCatalog((known) => {
          if (known || !next) return known;
          const listed = Array.isArray(next.versions) ? next.versions.filter(isRecord) : [];
          const rows: TrackVersionRow[] = (
            listed.length ? listed : (Array.isArray(next.availableVersions) ? next.availableVersions : []).map((v) => ({ version: v }))
          )
            .map((row) => rec(row))
            .filter((row) => typeof row.version === 'number')
            .map((row) => ({ version: row.version as number, snapshotAt: str(row.snapshotAt), status: str(row.status) }))
            .sort((x, y) => y.version - x.version);
          const latest = num(next.currentReleaseVersion) ?? num(rec(next.release).version);
          return { rows, latest };
        });
      },
      () => {
        if (!live) return;
        setLoading(false);
        // A version that could not be read is not the one shown: back to the shown one, so it can be chosen again.
        setVersion(null);
      }
    );
    return () => {
      live = false;
    };
  }, [entry, version]);

  const versions =
    catalog && catalog.rows.length > 1 ? (
      <TrackVersionSelector
        versions={catalog.rows}
        latestVersion={catalog.latest}
        shownVersion={num(rec(payload?.release).version)}
        onSelect={(next) => setVersion(next === catalog.latest ? null : next)}
        disabled={loading}
        labels={{
          history: t('studio.details.version.history', { defaultValue: 'Version history' }) as string,
          viewHelp: t('studio.details.version.viewHelp', { defaultValue: 'Choose a version to view it. The latest stays the default.' }) as string,
          latest: t('studio.details.version.latest', { defaultValue: 'Latest' }) as string,
          viewing: t('studio.details.version.viewing', { defaultValue: 'Viewing' }) as string,
          none: t('studio.details.version.none', { defaultValue: 'No versions yet' }) as string,
        }}
      />
    ) : null;

  return <DetailsCard entry={entry} payload={payload} versions={versions} onClose={onClose} />;
}

export interface CardDetailsProps {
  /** The card whose details are open. */
  entry: DrawerEntry;
  onClose: () => void;
}

export default function CardDetails({ entry, onClose }: CardDetailsProps) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="dark orb-studio__portal-surface"
        style={{ maxWidth: '36rem', maxHeight: '90dvh', overflowY: 'auto', padding: 12, outline: 'none' }}
        showCloseButton={false}
        // Opened to be read: the focus starts on the dialog, not ringed on its first button.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogTitle className="sr-only">{entry.title || ''}</DialogTitle>
        <EntryDetails entry={entry} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
