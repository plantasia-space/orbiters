/**
 * @file src/offline/page/offlineLibraryPage.tsx
 * @description The downloaded library, as a page that opens with no connection.
 *
 * A second Vite entry rather than a route inside the app, and that is the whole design. The app
 * boots an audio graph, a WebGL renderer and a collection; this page has to open when one of those
 * cannot, so it shares none of them. It reads the manifest, draws a card per downloaded entity, and
 * hands the person back to the app when they pick one.
 *
 * ## It is also a frame
 *
 * The main site shows this page inside a same-site iframe. That works because the storage is
 * origin-scoped to the orbiters app: root cannot see these bytes, and copying them across an origin
 * to show a list would be storing the library twice. Framed, it sees the real thing. Two
 * consequences are honoured below: navigation targets `_top` so tapping a card takes the whole
 * window rather than opening the player inside a frame, and nothing here assumes a window it owns.
 *
 * ## Why every card is checked, every time
 *
 * The manifest says what was downloaded; Cache Storage says what is still here. Browsers reclaim
 * script-writable storage under disk pressure and `persist()` is a request rather than a promise,
 * so the two disagree in exactly the situation this page is opened in. `readOfflineLibrary` checks
 * the bucket on every read, and a collection that has lost its bytes says so on its card instead of
 * waiting to fail at the moment somebody presses play.
 *
 * ## Whose library it is
 *
 * Checked here, before anything is listed. The store is per uid and empties itself when the
 * identity changes, and this page can be opened without ever booting the app that used to do that
 * checking — so on a shared browser it listed, and offered to delete, the previous person's
 * downloads. It now runs the same reconcile the app runs.
 *
 * With no connection the identity cannot be established, and then nothing is cleared. That is the
 * right outcome rather than a gap: show what is on this disk, and never delete somebody's library
 * on a guess about who is holding the laptop.
 */
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CloudDownload, CloudOff, MoreHorizontal, Play, RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FourCornerCard,
} from 'plantasia.space-design/react';
import { entityMeta } from '../../ui/react/studio/multiStage/entityMeta';
import { EntityKindBadge, StationTrackCover } from '../../ui/react/studio/multiStage/StationTrackCard';
import { IconProvider } from 'plantasia.space-design/icons';
import { getHerbariumBase } from '../../utils/cdnAssets';
// The library's compiled Tailwind, imported once here for the same reason the app imports it once
// at its own shell root: this page has no Tailwind pass of its own, so anything bespoke below is an
// inline style.
import 'plantasia.space-design/styles.css';
import '../../css/fonts.css';
import './offlineLibraryPage.css';
import {
  OFFLINE_CHANGE,
  readOfflineLibrary,
  refreshCollectionCover,
  removeDownloadedCollection,
  resumeCollectionDownload,
  subscribeToOfflineLibrary,
} from '../offlineLibrary';
import { buildOfflineEntryUrl } from '../offlineEntryUrl';
import { releaseCoverSrc, resolveCoverSrc } from '../offlineCoverSource';
import {
  canReachNetwork,
  checkForCollectionUpdates,
  checkForRosterChanges,
  updateDownloadedCollection,
} from '../offlineUpdates';
import { fetchCollectionData } from '../../api/collectionDataService';
import { fetchTrackRelease } from '../../api/dataManager/loaders';
import { initI18n, getT } from '../../i18n/index';
import { establishOfflineOwner } from '../offlineOwner';
import '../../ui/catalogFonts';

interface LibraryEntry {
  collectionId: string;
  kind?: string;
  name: string | null;
  coverImage: string | null;
  entryUrl: string | null;
  /** The cover's logical key — the bytes are in the bucket, not at the remote URL. */
  coverKey?: string | null;
  entryCount: number;
  bytes: number;
  audioCount: number;
  missingAudioCount: number;
  evicted: boolean;
  playable: boolean;
  updateAvailable: boolean;
  /** What it was downloaded at. */
  quality?: 'compressed' | 'lossless';
  /** What removing it returns to the allowance — less than `bytes` when collections share tracks. */
  removalSavings?: number;
  /** Tracks the collection has gained since this was downloaded. */
  addedTrackCount?: number;
  removedTrackCount?: number;
  state: 'downloading' | 'ready' | 'partial';
  running: boolean;
}

interface LibraryView {
  collections: LibraryEntry[];
  maxCollections: number;
  storage: {
    usedBytes: number;
    maxBytes: number;
    /** What the browser says this origin stores in total — everyone's downloads, not just yours. */
    originUsage: number | null;
    persisted: boolean;
  } | null;
}

/** Bytes as a person reads them. Same rounding as the drawer's control, so the two never disagree. */
function formatBytes(bytes: number | null | undefined): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 MB';
  const mb = value / (1024 * 1024);
  if (mb < 1) return '<1 MB';
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/**
 * One downloaded thing, drawn as the site draws a collection.
 *
 * This is root's collection view card, ported: the four-corner frame in the collection accent, the
 * centred title in the header with the card's one action on the right, the square cover, a badge
 * row, then the details. Same components (`FourCornerCard`, `Badge`, `Button`, the library's
 * `Icon`), same tokens — the structure lives in the page's stylesheet because this entry ships the
 * library's compiled CSS and has no Tailwind pass, and the colours are the resolved `--color-*` and
 * `--ps-entity-*` variables, never literals.
 *
 * What is download-specific sits where the site puts a collection's own facts: the state badge next
 * to the kind badge, and the count and size on the details line. Four states are distinguishable
 * and each says what to do next: ready (open it), update available (open it, or take the newer
 * release), partial (some is missing, finish it), evicted (the browser took the bytes back;
 * download it again).
 */
function LibraryCard({
  entry,
  onRemove,
  onResume,
  onUpdate,
  busy,
  online,
}: {
  entry: LibraryEntry;
  onRemove: (id: string) => void;
  onResume: (id: string) => void;
  onUpdate: (id: string) => void;
  busy: boolean;
  online: boolean;
}) {
  const t = getT();
  const meta = entityMeta('collection');
  const href = entry.entryUrl || buildOfflineEntryUrl(entry.collectionId);
  const openable = !entry.evicted && Boolean(href);

  // The cover comes out of the BUCKET, not off the network. A card that fetched the remote URL
  // would draw a broken image in the one situation this page is for. The remote URL is the
  // fallback, for a download made before covers were stored.
  const [coverSrc, setCoverSrc] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let minted: string | null = null;
    void resolveCoverSrc(entry.coverKey ?? null, entry.coverImage ?? null).then(({ src }) => {
      if (!active) {
        releaseCoverSrc(src);
        return;
      }
      minted = src;
      setCoverSrc(src);
    });
    return () => {
      active = false;
      releaseCoverSrc(minted);
    };
  }, [entry.coverKey, entry.coverImage]);
  const title = entry.name || t('offlineLibrary.untitled', 'Untitled collection');

  const addedCount = entry.addedTrackCount ?? 0;
  // Something to take: a newer release, or a roster that gained or lost items. One call resolves
  // all three, so they are one menu item rather than three.
  const hasUpdate =
    !entry.evicted
    && (Boolean(entry.updateAvailable) || addedCount > 0 || (entry.removedTrackCount ?? 0) > 0);
  const qualityBadge = (
    <Badge variant="secondary">
      {entry.quality === 'lossless'
        ? t('offlineLibrary.qualityLossless')
        : t('offlineLibrary.qualityCompressed')}
    </Badge>
  );

  const stateBadge = entry.evicted ? (
    <Badge variant="secondary" tone="warning">{t('offlineLibrary.evicted', 'Storage reclaimed')}</Badge>
  ) : entry.state === 'partial' ? (
    <Badge variant="secondary" tone="warning">{t('offlineLibrary.partial', 'Partly downloaded')}</Badge>
  ) : (
    <Badge variant="secondary" tone="positive">{t('offlineLibrary.ready', 'Ready offline')}</Badge>
  );

  const header = (
    <div className="ps-offline-card__header">
      <span aria-hidden="true" />
      <h2 className="ps-offline-card__title">
        {/* `_top` so a card opened inside root's frame takes the whole window. Opening the player
            in a frame would give it a viewport it was never designed for and no way out of it. */}
        {openable ? (
          <a className="ps-offline-card__title-link" href={href ?? undefined} target="_top">
            {title}
          </a>
        ) : (
          <span>{title}</span>
        )}
      </h2>
      <div className="ps-offline-card__header-actions">
        {/* Root's card keeps its actions behind the "more" button on the right; so does this one.
            Removing is a choice about offline storage, so it is worded and drawn that way — the
            cloud is the studio's own mark for this feature. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              disabled={busy}
              aria-label={t('offlineLibrary.more', 'More')}
              title={t('offlineLibrary.more', 'More')}
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {hasUpdate ? (
              // Taking a newer release — or the items a collection has gained — is a decision,
              // never something that happens on its own; see `offlineUpdates.ts`. It needs a fresh
              // roster, so it is offline-disabled.
              <DropdownMenuItem disabled={entry.running || !online} onSelect={() => onUpdate(entry.collectionId)}>
                <RefreshCw aria-hidden="true" />
                {t('offlineLibrary.update', 'Update')}
              </DropdownMenuItem>
            ) : null}
            {entry.evicted || entry.state === 'partial' ? (
              // Re-fetching missing bytes needs the network; the pinned versions come from the
              // manifest, so this is the ONE download that needs no roster.
              <DropdownMenuItem disabled={entry.running || !online} onSelect={() => onResume(entry.collectionId)}>
                <CloudDownload aria-hidden="true" />
                {t('offlineLibrary.redownload', 'Download again')}
              </DropdownMenuItem>
            ) : null}
            {hasUpdate || entry.evicted || entry.state === 'partial' ? (
              <DropdownMenuSeparator />
            ) : null}
            <DropdownMenuItem onSelect={() => onRemove(entry.collectionId)}>
              <CloudOff aria-hidden="true" />
              {t('offlineLibrary.remove', 'Remove from offline')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <FourCornerCard entity="collection" className="ps-offline-card" header={header}>
      <div className="ps-offline-card__body">
        <a
          className="ps-offline-card__cover"
          href={openable ? href ?? undefined : undefined}
          target="_top"
          aria-disabled={!openable || undefined}
          aria-label={title}
        >
          {/* The drawer's own cover, which already picks the collection frame from `entityMeta`. */}
          <StationTrackCover image={coverSrc} title={title} entityType="collection" radius={8} fallbackFontSize="3rem" fill />
        </a>

        <div className="ps-offline-card__badges">
          <EntityKindBadge meta={meta} />
          {stateBadge}
          {/* What this card actually holds. Shown beside the state and not behind the menu, because
              "is this the lossless copy" is a question about the thing itself, not an action. */}
          {qualityBadge}
          {entry.updateAvailable && !entry.evicted ? (
            <Badge variant="secondary" tone="info">{t('offlineLibrary.updateAvailable', 'Update available')}</Badge>
          ) : null}
          {/* A roster that moved on reads differently from a newer release, so it says which. Before
              this, a collection that gained items said nothing at all and the only way to get them
              was to remove the download and start again. */}
          {addedCount > 0 ? (
            <Badge variant="secondary" tone="info">
              {t('offlineLibrary.newItems', { count: addedCount })}
            </Badge>
          ) : null}
        </div>

        {/* What somebody deciding what to keep needs: how much is here, and how much room it takes. */}
        <p className="ps-offline-card__detail" style={{ color: 'var(--color-muted-foreground, rgba(255,255,255,0.62))' }}>
          {t('offlineLibrary.itemCount', { count: entry.entryCount })} · {formatBytes(entry.bytes)}
          {/* Removing this frees LESS than its size whenever another collection holds some of the
              same tracks. Saying which is the difference between advice that works and advice that
              leaves someone still over the cap after acting on it. */}
          {typeof entry.removalSavings === 'number' && entry.removalSavings < entry.bytes ? (
            <> · {t('offlineLibrary.frees', { size: formatBytes(entry.removalSavings) })}</>
          ) : null}
        </p>

        {openable ? (
          <div className="ps-offline-card__actions">
            <Button variant="secondary" size="sm" asChild>
              <a href={href ?? undefined} target="_top">
                <Play aria-hidden="true" />
                {t('offlineLibrary.open', 'Open')}
              </a>
            </Button>
          </div>
        ) : null}
      </div>
    </FourCornerCard>
  );
}

function OfflineLibraryPage() {
  const [view, setView] = useState<LibraryView | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Whether the two online-only actions are worth offering. Tracked live rather than read once:
  // this page is most often opened at the exact moment a connection is coming or going.
  const [online, setOnline] = useState<boolean>(() => canReachNetwork());
  const t = getT();

  useEffect(() => {
    const sync = () => setOnline(canReachNetwork());
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      // Whose library this is, first. Without it this page listed — and offered to delete — the
      // previous person's downloads on a shared browser, since nothing else here ever boots the
      // app that does the checking. With no connection the identity cannot be established and
      // nothing is cleared, which is the correct outcome: show what is on this disk, delete
      // nothing on a guess.
      await establishOfflineOwner();
      setView((await readOfflineLibrary()) as unknown as LibraryView);
    } catch (error) {
      console.warn('[offline] Could not read the downloaded library.', error);
      setView({ collections: [], maxCollections: 0, storage: null });
    }
  }, []);

  // A download made before covers were kept gets its picture the first time this page sees it
  // with a connection: one fetch and one small file per collection, once. Never a re-download.
  const coverAttempts = useRef(new Set<string>());
  useEffect(() => {
    if (!view || !online) return;
    for (const entry of view.collections) {
      if (entry.coverKey || entry.running || coverAttempts.current.has(entry.collectionId)) continue;
      coverAttempts.current.add(entry.collectionId);
      void refreshCollectionCover(entry.collectionId, { fetchCollection: fetchCollectionData }).catch((error) => {
        console.warn('[offline] Could not fetch a cover for this download.', error);
      });
    }
  }, [online, view]);

  useEffect(() => {
    void refresh();
    // One subscription, for changes made in THIS document. The listener set is module-level, so a
    // download finishing in the studio tab does not reach a framed library page — "Check again" is
    // the way to pick that up, and there is no cross-tab channel to claim otherwise.
    // LIBRARY only. A progress tick fires once per resolved entry and once per stored file, and
    // `readOfflineLibrary` enumerates a bucket allowed to reach 5 GB for every collection it lists
    // — answering each tick with that is exactly what the store's own comment forbids, and on a
    // ten-collection library it would stall this page for the whole of a download.
    return subscribeToOfflineLibrary((kind: string) => {
      if (kind === OFFLINE_CHANGE.LIBRARY) void refresh();
    });
  }, [refresh]);

  // The ROSTER check, which is the cheap one: one request per collection against the cards-only
  // hydration, against one request per distinct TRACK for the version check below. Cheap enough to
  // run on open, and it has to be — a collection that gained tracks says nothing at all otherwise,
  // and the only way anybody found the new audio was to remove the download and start again.
  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    void (async () => {
      try {
        const flagged = await checkForRosterChanges({ fetchCollection: fetchCollectionData });
        if (flagged && !cancelled) await refresh();
      } catch {
        // "We could not check" is not news on a page whose job is to work without a network.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [online, refresh]);

  // Deliberately NOT run on open. Answering "is anything here superseded" costs one request per
  // distinct track — the collection endpoint carries no versions at all — so it happens when
  // somebody asks, on "Check again", and not as a side effect of looking at the page.
  const handleCheck = useCallback(async () => {
    await refresh();
    if (!online) return;
    try {
      const flagged = await checkForCollectionUpdates({
        fetchTrackVersion: async (trackId: string) => {
          const payload = await fetchTrackRelease(trackId);
          return payload?.release?.version ?? null;
        },
      });
      if (flagged) await refresh();
    } catch {
      // "We could not check" is not news on a page whose job is to work without a network.
    }
  }, [online, refresh]);

  const handleRemove = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await removeDownloadedCollection(id);
      } finally {
        setBusyId(null);
        void refresh();
      }
    },
    [refresh],
  );

  const handleUpdate = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await updateDownloadedCollection(id, { fetchCollection: fetchCollectionData });
      } catch (error) {
        console.warn('[offline] Could not update this download.', error);
      } finally {
        setBusyId(null);
        void refresh();
      }
    },
    [refresh],
  );

  const handleResume = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await resumeCollectionDownload(id);
      } catch (error) {
        // A resume with no connection cannot work, and saying so beats a button that does nothing.
        console.warn('[offline] Could not resume this download.', error);
      } finally {
        setBusyId(null);
        void refresh();
      }
    },
    [refresh],
  );

  // Yours, and the browser's. The allowance is per person; the disk it sits on is shared with
  // everyone else who uses this browser, so a full browser stays explainable.
  const used = useMemo(() => {
    if (!view?.storage) return null;
    return t('offlineLibrary.storageUsed', {
      used: formatBytes(view.storage.usedBytes),
      max: formatBytes(view.storage.maxBytes),
      defaultValue: '{{used}} of {{max}}',
    }) as string;
  }, [t, view]);

  const browserUsed = useMemo(() => {
    const total = view?.storage?.originUsage;
    if (!Number.isFinite(total as number)) return null;
    return formatBytes(total);
  }, [view]);

  const muted = 'var(--color-muted-foreground, rgba(255,255,255,0.62))';
  // The page's heading, quiet: its name leads the storage line. The site's header carries the title,
  // and the page reads the same framed there or on its own.
  const pageHeader = (
    <header className="ps-offline-header">
      <h1 className="ps-offline-note" style={{ color: muted }}>
        <span className="ps-offline-name">{t('offlineLibrary.title', 'Downloads')}</span>
        {used ? ` · ${used}` : ''}
        {used && browserUsed
          ? ` · ${t('offlineLibrary.browserUsage', { used: browserUsed, defaultValue: '{{used}} stored by this browser' })}`
          : ''}
      </h1>
    </header>
  );

  return (
    // The library's baked icon base is PRODUCTION herbarium. Without this provider a dev or staging
    // build would ask a different origin than the one the worker's icon route is scoped to — so the
    // icons are never cached and are wrong in exactly the condition this page exists for. The app
    // shell does the same thing at its own root.
    <IconProvider baseUrl={getHerbariumBase() || undefined}>
      <div className="ps-offline-page">
        {pageHeader}

        {!view ? (
          <p className="ps-offline-note" style={{ color: muted }}>
            {t('offlineLibrary.loading', 'Reading your downloads…')}
          </p>
        ) : view.collections.length === 0 ? (
          // The site's empty state for a collections list: the frame, the glyph, one line, one way
          // forward.
          <FourCornerCard entity="collection" className="ps-offline-card ps-offline-empty">
            <CloudOff aria-hidden="true" style={{ height: 32, width: 32, color: muted }} />
            <p className="ps-offline-note" style={{ color: muted }}>
              {t(
                'offlineLibrary.empty',
                'Nothing is downloaded yet. Open a collection and download it to play it with no connection.',
              )}
            </p>
          </FourCornerCard>
        ) : (
          <div className="ps-offline-stack">
            {view.collections.map((entry) => (
              <LibraryCard
                key={entry.collectionId}
                entry={entry}
                busy={busyId === entry.collectionId}
                online={online}
                onRemove={handleRemove}
                onResume={handleResume}
                onUpdate={handleUpdate}
              />
            ))}
          </div>
        )}

        <footer className="ps-offline-footer">
          <Button variant="ghost" size="sm" onClick={() => void handleCheck()}>
            <RefreshCw aria-hidden="true" />
            {t('offlineLibrary.refresh', 'Check again')}
          </Button>
        </footer>
      </div>
    </IconProvider>
  );
}

async function boot() {
  const host = document.getElementById('offline-library-root');
  if (!host) return;

  // The library components are light-on-dark here, as they are in the player.
  document.documentElement.classList.add('dark');
  // Inside root's frame the page paints no background of its own — see the stylesheet.
  if (window.self !== window.top) document.documentElement.classList.add('is-framed');

  // Language first, so nothing renders in English and then swaps.
  await initI18n().catch(() => {});

  createRoot(host).render(
    <StrictMode>
      <OfflineLibraryPage />
    </StrictMode>,
  );
}

void boot();
