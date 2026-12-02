/**
 * @file src/ui/react/studio/multiStage/StationTrackCard.tsx
 * @description The arrange-drawer entry card — a FAITHFUL PORT of root's
 * `plantasia.space-root/src/components/mixed-collection/station-track-card.tsx`. Same structure: a frosted
 * rounded-28px panel with a prominent square cover, an official star, a centered type badge, and an
 * active-underline marker, with the same responsive `compact`/`reduced` tiers driven by the card's height.
 *
 * Root builds it with Tailwind utility classes; orbiters has NO Tailwind pass (it ships the design-lib's
 * PRE-COMPILED `styles.css`), so root's arbitrary utilities (`rounded-[28px]`, `bg-background/80`,
 * `backdrop-blur-md`, `text-muted-foreground`, `bg-primary/10`, …) do not exist here. This port therefore
 * translates root's classes to INLINE STYLES verbatim (same radii, spacing, sizes, opacities), and uses the
 * design-lib `Badge` + entity `Icon` for the type badge (identical to root). Its colors now read
 * the resolved USER chrome-theme `--color-*` tokens (the card is chrome, matching the edit-mode inspector),
 * carried by whichever wrapper renders it (card-drawer / drag-overlay / stage-artwork); before the preset
 * resolves the enclosing `.dark` scope supplies the light-on-dark defaults, so the literals are just
 * last-ditch `var(--x, …)` fallbacks. The card is display-only; the drag wiring lives on the wrapper in
 * `CardDrawer`.
 */
import { Badge, OfficialMark, PlantLoader, WORLD_COVER_POSITION } from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';
import { entityMeta, type EntityMeta } from './entityMeta';
import type { LocalCardState } from './localRail';
import { getT } from '../../../../i18n/index';
import { INSTRUMENT_ICON } from '../../../../audio/modules/panel';
import type { LoadStep } from '../../../../audio/modules/loadSteps';

// The card is chrome — it follows the USER chrome theme, like the edit-mode inspector. It is
// ALWAYS rendered under a container carrying that theme (the card-drawer / drag-overlay / stage-artwork
// wrappers take `studioChromeRef` or `.orb-studio__portal-surface`), so these read the resolved
// design-lib `--color-*` tokens. Before the preset resolves (or if settings are unavailable) the enclosing
// `.dark` scope already supplies the light-on-dark token set (`.dark { --foreground:#fff; --card:#000; … }`
// in the lib), so the card looks right without chrome; the `var(--x, literal)` literal is only a last-ditch
// fallback for a token neither the preset nor `.dark` defines. Root's active accent is `--color-border-2`;
// the official star stays a fixed brand-warm gold (a semantic mark, not chrome).
const FOREGROUND = 'var(--color-foreground, #ffffff)';
const MUTED = 'var(--color-muted-foreground, rgba(255,255,255,0.62))';
// A SOFTER muted tier than MUTED (the old literals were 0.5 vs 0.62). `--color-muted-foreground` is opaque,
// so knock it back with color-mix to keep MUTED_SOFT visibly lighter than MUTED once chrome resolves.
const MUTED_SOFT = 'color-mix(in oklab, var(--color-muted-foreground, rgba(255,255,255,0.5)) 80%, transparent)';
// The frosted panel — root's `bg-background/80 backdrop-blur-md`. Follows the chrome `--color-card` at 80%
// (color-mix keeps the frost so the backdrop-blur reads); the black fallback matches the prior dark look.
const PANEL_BG = 'color-mix(in oklab, var(--color-card, #000000) 80%, transparent)';
// The active-underline marker — root's `bg-[var(--color-border-2)]/80` (the dark accent). Follows chrome.
const ACTIVE_ACCENT = 'var(--color-border-2, rgba(255,255,255,0.85))';

export interface StationCardEntry {
  title?: string | null;
  subtitle?: string | null;
  image?: string | null;
  entityType?: string | null;
  isOfficial?: boolean | null;
  /** False when the entry can't seed an EMPTY stage by itself — only a track carries audio, so a
   *  world (visuals only) and an orbiter (an instrument, not a recording) are both swap-only. Still
   *  fully draggable: dropped on an occupied stage it swaps its own dimension of that live
   *  session, and the caption says so. */
  bootable?: boolean;
  /** An Orbiter card's kind: Audio (World I plays an audio) or Notes (it plays its own notes). */
  soundKind?: 'audio' | 'notes' | null;
  /**
   * How heavy its sound is: an Orbiter's release's load meter reading, a track's from the Orbiter it opens
   * in. Null for one released before it was kept. Shown in the card's details, not on the card.
   */
  load?: { total: number; step: LoadStep } | null;
  /** True when the entity behind this card could not be resolved (archived, or its fetch failed).
   *  A room's dealt hand still SHOWS it — dropping it would leave two players counting a different
   *  number of cards — but it is knocked back and can never be dealt onto a stage. */
  unavailable?: boolean;
  /** Present on a card for a file on THIS machine (the local audio library): its reachability and
   *  analysis state. The card is the same card as a hosted track's, plus a second badge — and the
   *  designed missing / analysing / waiting-for-permission treatments. */
  local?: LocalCardState | null;
}

export interface StationTrackCardProps {
  entry: StationCardEntry;
  dragging?: boolean;
  compact?: boolean;
  reduced?: boolean;
  showSubtitle?: boolean;
  showBadge?: boolean;
  active?: boolean;
  dimmed?: boolean;
  /** True while this card's drop/load is in flight — the cover shows the orbit loader so the
   *  user sees the request working (a swap can take seconds with no other feedback). */
  loading?: boolean;
}

/** A `-webkit-line-clamp` block, inline (no Tailwind `line-clamp-N` in orbiters). */
function clamp(lines: number): React.CSSProperties {
  return {
    display: '-webkit-box',
    WebkitLineClamp: lines,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  };
}

/** The second badges' pill (an Orbiter's kind, a local file's state). */
const PILL: React.CSSProperties = {
  borderRadius: 9999,
  padding: '4px 10px',
  fontSize: 11,
  boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
  whiteSpace: 'nowrap',
};

/** The second badge of an Orbiter card: Audio or Notes, in the Studio first question's glyph and words. */
function SoundKindBadge({ kind }: { kind: 'audio' | 'notes' }) {
  return (
    <Badge
      variant="outline"
      style={{
        ...PILL,
        marginLeft: 6,
        borderColor: 'color-mix(in oklab, var(--ps-entity-orbiter) 55%, transparent)',
        color: 'var(--ps-entity-orbiter)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
      }}
    >
      <Icon name={INSTRUMENT_ICON[kind === 'notes' ? 'notes' : 'track']} style={{ height: 10, width: 15 }} aria-hidden />
      <span>{getT()(`studio.modules.firstChoice.${kind}`, { defaultValue: kind === 'notes' ? 'Notes' : 'Audio' })}</span>
    </Badge>
  );
}

/**
 * Root's outline type pill with the entity glyph, tinted with the entity's design-lib accent hue
 * (`--ps-entity-*`, the same hue the site's four-corner card borders use) so the type reads by
 * colour as well as shape. Shared by this card and the downloaded-library page.
 */
export function EntityKindBadge({ meta, active = false }: { meta: EntityMeta; active?: boolean }) {
  return (
    <Badge
      variant="outline"
      style={{
        borderColor: 'transparent',
        borderRadius: 9999,
        padding: '4px 12px',
        fontSize: 11,
        boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
        background: active
          ? `color-mix(in oklab, var(${meta.colorVar}) 30%, transparent)`
          : `color-mix(in oklab, var(${meta.colorVar}) 16%, transparent)`,
        color: `var(${meta.colorVar})`,
      }}
    >
      <Icon name={meta.icon} style={{ height: 14, width: 14 }} aria-hidden />
      {/* Translated HERE rather than in `entityMeta`, which is a table of facts read in places
          with no i18n booted. One badge component, so every surface that shows an entity kind —
          the rail card and the downloaded-library card — says it in the reader's language. */}
      <span>{getT()(meta.labelKey, { defaultValue: meta.label })}</span>
    </Badge>
  );
}

export function StationTrackCover({
  image,
  title,
  size,
  radius,
  fallbackFontSize,
  fill = false,
  entityType = null,
  loading = false,
  missing = false,
}: {
  image?: string | null;
  title: string;
  size?: number;
  radius: number;
  fallbackFontSize: string;
  fill?: boolean;
  /** Shapes the cover with the entity's signature design-lib frame (see `entityMeta.frameClass`):
   *  track = square, orbiter = hexagon, world = circle. Omit for the default rounded tile. */
  entityType?: string | null;
  /** Dim the cover and show the orbit loader over it (an in-flight drop/load). */
  loading?: boolean;
  /** The designed missing treatment: the cover darkened with one diagonal line through it. */
  missing?: boolean;
}) {
  const fallbackInitial = title.charAt(0).toUpperCase() || 'T';
  // The signature shape identifies the entity type at a glance — same frame classes the site's
  // mini-cards use, from the design-lib's entity-frames.css (in the precompiled styles.css this
  // studio already imports). An imageless WORLD keeps the default rounded tile: the circle class
  // forces a transparent background, which would erase the lettered fallback.
  const isWorld = entityMeta(entityType).kind === 'world';
  const frameClass = isWorld && !image ? null : entityMeta(entityType).frameClass;
  // A shaped frame owns its own presentation (radius / background / hover) — inline values would
  // override the class. The hexagon keeps the tinted background (the clip shapes it, and the
  // lettered fallback needs it); a clip-path frame would clip a box shadow away, so only the
  // square track frame keeps the depth shadow.
  const isWorldFrame = isWorld && frameClass != null;
  const isClipShape = frameClass === 'hexagon-mask' || isWorldFrame;
  const box: React.CSSProperties = fill
    ? { position: 'relative', width: '100%', aspectRatio: '1 / 1', maxWidth: 240 }
    : { position: 'relative', width: size, height: size, flexShrink: 0 };
  return (
    <div
      className={frameClass ?? undefined}
      style={{
        ...box,
        overflow: 'hidden',
        ...(frameClass ? {} : { borderRadius: radius }),
        ...(isWorldFrame
          ? {}
          : { background: 'color-mix(in oklab, var(--color-foreground, #ffffff) 8%, transparent)' }),
        ...(isClipShape ? {} : { boxShadow: '0 10px 24px rgba(0,0,0,0.18)' }),
      }}
    >
      {image ? (
        <img
          src={image}
          alt={title}
          draggable={false}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            // The mini-card world trick: world posters are PORTRAIT, so the square cover crops them
            // vertically — and the subject sits in the upper band, not the vertical middle, so a
            // plain center crop cuts it. The design library's world-cover framing keeps the subject
            // at every size (and is a no-op on a square image).
            ...(isWorldFrame ? { objectPosition: WORLD_COVER_POSITION } : {}),
          }}
        />
      ) : (
        <div
          style={{
            display: 'flex',
            width: '100%',
            height: '100%',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: fallbackFontSize,
            fontWeight: 600,
            color: MUTED_SOFT,
          }}
        >
          {fallbackInitial}
        </div>
      )}
      {/* In-flight load — the design library's plant loader (Mycelium: a sound arriving), in the
          entity's colour, as the per-tile boot overlay shows it. Sits INSIDE the cover so the
          entity frame clips it to the signature shape. */}
      {missing ? (
        <div aria-hidden style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.68)' }}>
          <div style={{ position: 'absolute', left: '-15%', right: '-15%', top: '50%', height: 1, background: 'rgba(255,255,255,0.55)', transform: 'rotate(-38deg)' }} />
        </div>
      ) : null}
      {loading ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0, 0, 0, 0.45)',
          }}
        >
          <PlantLoader
            kind="connecting"
            size={size && size <= 80 ? 24 : 48}
            entity={entityMeta(entityType).kind ?? 'collection'}
            aria-label={getT()('loading.audio', 'Loading Audio')}
          />
        </div>
      ) : null}
    </div>
  );
}

/** The second badge (and the state badge) of a local card — the design's `badge` variant. */
/** A tempo for a glance: one decimal only when it earns one, so 124 does not read as 124.0. */
function formatBpm(bpm: number): string {
  const rounded = Math.round(bpm * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function LocalBadges({ local }: { local: LocalCardState }) {
  const t = getT();
  const state =
    local.status === 'copying'
      ? // Reported ahead of analysing: both run at once, and this is the one that explains why the
        // file will still be here tomorrow.
        { key: 'studio.local.copyingBadge', colorVar: '--ps-entity-world', opts: { percent: local.copyPercent ?? 0 } }
      : local.status === 'session-only'
        ? { key: 'studio.local.sessionOnlyBadge', colorVar: '--ps-entity-collection', opts: {} }
      : local.status === 'analysing'
      ? { key: 'studio.local.analysingBadge', colorVar: '--ps-entity-world', opts: { percent: local.percent ?? 0 } }
      : local.status === 'missing'
        ? { key: 'studio.local.missingBadge', colorVar: '--ps-entity-collection', opts: {} }
        : local.status === 'permission'
          ? { key: 'studio.local.waitingBadge', colorVar: '--ps-entity-collection', opts: {} }
          : local.status === 'failed'
            ? { key: 'studio.local.failedBadge', colorVar: '--ps-entity-collection', opts: {} }
            : local.status === 'deferred'
              ? { key: 'studio.local.deferredBadge', colorVar: '--ps-entity-world', opts: {} }
              : null;
  // The tempo, once it is known. It can only appear on a card whose analysis has finished, and by
  // then the state badge above is gone — so this takes its place rather than crowding beside it,
  // and no card ever carries both. A file with no steady pulse has no tempo and shows no chip,
  // which is the same answer the deck gets: this one does not warp.
  const tempo = typeof local.tempoBpm === 'number' && local.tempoBpm > 0 ? formatBpm(local.tempoBpm) : null;
  return (
    <>
      {local.status !== 'missing' ? (
        <Badge
          variant="outline"
          style={{ ...PILL, marginLeft: 6, borderColor: 'color-mix(in oklab, var(--color-foreground, #ffffff) 40%, transparent)', color: 'var(--color-foreground, #ffffff)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
        >
          <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden><rect x="2.5" y="5" width="19" height="7" stroke="currentColor" strokeWidth="1.8" fill="none" /><rect x="2.5" y="14" width="19" height="7" stroke="currentColor" strokeWidth="1.8" fill="none" /></svg>
          <span>{t('studio.local.badge')}</span>
        </Badge>
      ) : null}
      {state ? (
        <Badge variant="outline" style={{ ...PILL, marginLeft: 6, borderColor: `var(${state.colorVar})`, color: `var(${state.colorVar})` }}>
          {t(state.key, state.opts)}
        </Badge>
      ) : null}
      {tempo && !state ? (
        <Badge
          variant="outline"
          style={{ ...PILL, marginLeft: 6, borderColor: 'color-mix(in oklab, var(--color-foreground, #ffffff) 26%, transparent)', color: MUTED }}
        >
          {t('studio.local.tempoBadge', { bpm: tempo, defaultValue: '{{bpm}} BPM' })}
        </Badge>
      ) : null}
    </>
  );
}

export function StationTrackCard({
  entry,
  dragging = false,
  compact = false,
  reduced = false,
  showSubtitle = true,
  showBadge = true,
  active = false,
  dimmed = false,
  loading = false,
}: StationTrackCardProps) {
  const unavailable = entry.unavailable === true;
  const title = unavailable
    ? getT()('studio.cardUnavailable', { defaultValue: 'Unavailable' })
    : entry.title || 'Untitled';
  const subtitle = showSubtitle ? entry.subtitle ?? null : null;
  const meta = entityMeta(entry.entityType);
  const swapOnly = entry.bootable === false;
  const soundKind = meta.kind === 'orbiter' ? entry.soundKind ?? null : null;
  const soundKindBadge = soundKind ? <SoundKindBadge kind={soundKind} /> : null;
  const local = entry.local ?? null;
  const localUnreachable = local?.status === 'missing' || local?.status === 'permission';
  // The local badges, beside the type badge: `local` on every reachable card, then the one state
  // that matters — the analysis percentage, or that the file is missing / waiting / unreadable.
  const localBadges = local ? <LocalBadges local={local} /> : null;
  // Official mark — the design-lib's shared OfficialMark (a green leaf chip; a leaf, not a star:
  // stars mean bookmarks on this platform), rendered INLINE with the title. Hidden on the reduced
  // tier, like the badge.
  const officialMark = entry.isOfficial ? (
    <OfficialMark label={getT()('studio.official', { defaultValue: 'Official release' })} />
  ) : null;

  return (
    <div
      style={{
        display: 'flex',
        height: '100%',
        width: '100%',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: 28,
        background: PANEL_BG,
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        boxShadow: '0 20px 44px rgba(0,0,0,0.42), 0 8px 22px rgba(0,0,0,0.28)',
        transition: 'transform 150ms ease-out, opacity 150ms ease-out',
        transform: dragging ? 'scale(0.985)' : undefined,
        // A local file the browser cannot reach right now opens dimmed rather than broken (design 3b).
        opacity: unavailable || localUnreachable ? 0.42 : dragging ? 0.7 : dimmed ? 0.94 : 1,
        color: FOREGROUND,
        position: 'relative',
      }}
    >
      {local?.status === 'analysing' ? (
        /* The card's own percentage, as the design draws it: a 2px bar along the bottom edge. */
        <div aria-hidden style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, background: 'color-mix(in oklab, var(--color-foreground, #ffffff) 10%, transparent)', zIndex: 1 }}>
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${local.percent ?? 0}%`, background: 'var(--ps-entity-world)', transition: 'width 300ms ease-out' }} />
        </div>
      ) : null}
      <div
        style={{
          display: 'flex',
          height: '100%',
          flexDirection: 'column',
          padding: reduced ? '16px' : '16px 20px 20px',
          justifyContent: reduced || compact ? 'center' : undefined,
        }}
      >
        {/* Content: cover + title (+ subtitle). Layout switches by tier, matching root. */}
        <div
          style={{
            display: 'flex',
            minHeight: 0,
            flex: 1,
            ...(reduced
              ? { alignItems: 'center', gap: 12 }
              : compact
                ? { alignItems: 'center', justifyContent: 'center' }
                : { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }),
          }}
        >
          {reduced ? (
            <>
              <StationTrackCover image={entry.image} title={title} size={64} radius={16} fallbackFontSize="1.5rem" entityType={entry.entityType} loading={loading} missing={local?.status === 'missing'} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <h3 style={{ ...clamp(2), margin: 0, fontSize: '0.875rem', fontWeight: 600, lineHeight: 1.35, color: FOREGROUND }}>
                  {title}
                </h3>
              </div>
            </>
          ) : compact ? (
            <div style={{ display: 'flex', width: '100%', maxWidth: 320, alignItems: 'center', gap: 16 }}>
              <StationTrackCover image={entry.image} title={title} size={80} radius={18} fallbackFontSize="1.75rem" entityType={entry.entityType} loading={loading} missing={local?.status === 'missing'} />
              <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, lineHeight: 1.35, color: FOREGROUND }}>
                  <span style={{ display: 'inline-flex', width: '100%', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    {officialMark}
                    <span style={{ ...clamp(2), minWidth: 0, flex: 1 }}>{title}</span>
                  </span>
                </h3>
                {subtitle ? (
                  <p style={{ ...clamp(3), margin: '8px 0 0', fontSize: '0.875rem', lineHeight: 1.5, color: MUTED }}>{subtitle}</p>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              <StationTrackCover image={entry.image} title={title} radius={22} fallbackFontSize="2.25rem" fill entityType={entry.entityType} loading={loading} missing={local?.status === 'missing'} />
              <div style={{ marginTop: 20, width: '100%', maxWidth: 260 }}>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, lineHeight: 1.35, color: FOREGROUND }}>
                  <span style={{ display: 'inline-flex', width: '100%', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                    {officialMark}
                    <span style={{ ...clamp(3), minWidth: 0 }}>{title}</span>
                  </span>
                </h3>
                {subtitle ? (
                  <p style={{ ...clamp(3), margin: '8px 0 0', fontSize: '0.875rem', lineHeight: 1.5, color: MUTED }}>{subtitle}</p>
                ) : null}
              </div>
            </>
          )}
        </div>

        {/* Centered type badge (hidden on the reduced tier) — root's outline pill with the entity
            glyph, tinted with the entity's design-lib accent hue (`--ps-entity-*`, the same hue
            the site's four-corner card borders use) so the type reads by color as well as shape. */}
        {!reduced && showBadge ? (
          <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <EntityKindBadge meta={meta} active={active} />
            {soundKindBadge}
            {localBadges}
          </div>
        ) : null}
        {/* The reduced tier hides the type badge; a local card still has to say it is one, and in
            what state, so its badges take the badge row's place there. */}
        {reduced && localBadges ? (
          <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 6 }}>{localBadges}</div>
        ) : null}

        {/* Swap-only notice — this entry carries no audio of its own, so it can't start a stage,
            but it swaps into a live one. Hidden on the reduced tier like the badge. */}
        {!reduced && swapOnly ? (
          <p style={{ margin: '8px 0 0', textAlign: 'center', fontSize: '0.75rem', color: MUTED_SOFT }}>
            {getT()('studio.swapOnlyHint', { defaultValue: 'Drop onto a playing stage' })}
          </p>
        ) : null}

        {/* Active-underline marker — root's `h-[2px] w-12` accent bar under the badge. */}
        <div
          style={{
            margin: '12px auto 0',
            height: 2,
            width: 48,
            borderRadius: 9999,
            transition: 'all 150ms',
            background: active ? ACTIVE_ACCENT : 'transparent',
            opacity: active ? 1 : 0,
          }}
        />
      </div>
    </div>
  );
}
