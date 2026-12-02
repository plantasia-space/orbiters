/**
 * @file src/ui/react/studio/shell/PreviewMenu.tsx
 * @description The preview picks, each where it belongs. The Entangled World a preview opens with is
 * the header's: one icon (the Entangled World glyph) opening a dropdown (PreviewMenu). The audio is
 * the player's: the module that plays the track (Audio player, Granular) carries its picker, a
 * button in its header (ModuleAudioPicker). Each pick goes through the studio session
 * (`setPreviewWorld`, `setPreviewTrack`), plays on the stage at once and is saved with the Orbiter;
 * the stage stays lit under the dropdowns. On a phone the world dropdown spans the width under the
 * header and drops its hint. Play's top bar opens the same audio picker, with a pick of its own.
 */
import { useCallback, useMemo, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import {
  Button,
  EntitySearchCombobox,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WORLD_COVER_POSITION,
  type EntitySearchResult,
} from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';

import { getT } from '../../../../i18n/index';
import { useEngineInfo } from '../../engine/EngineContext';
import { infoName } from '../../engine/infoName';
import { searchWorlds } from '../session/orbiterApi';
import { rackPlaysTrack } from '../rack/rackKinds';
import { StudioAudioContext, type StudioAudio } from '../session/studioAudioContext';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string) => getT()(`studio.previewMenu.${key}`, { defaultValue }) as string;

const DROPDOWN_WIDTH = 320;

type Ref = { id: string; title: string; imageUrl: string | null };
/** The audio a preview opens with, as the document holds it. */
export type PreviewTrack = Ref;
const toEntity = (ref: Ref | null): EntitySearchResult | null =>
  ref ? { id: ref.id, title: ref.title, imageUrl: ref.imageUrl } : null;
/** A world's cover is a portrait poster; frame it the way the platform frames world covers. */
const toWorldEntity = (ref: Ref | null): EntitySearchResult | null =>
  ref ? { ...toEntity(ref)!, imagePosition: WORLD_COVER_POSITION } : null;
const fromEntity = (e: EntitySearchResult | null) =>
  e ? { id: e.id, title: e.title, imageUrl: e.imageUrl ?? null } : null;

/**
 * The audio this Orbiter plays: the one picked for it, else the one the stage plays (with nothing
 * picked, the stage keeps the track the editor opened with: the default one in the demo). One answer
 * for every place that shows or changes the audio, so a module never asks for audio while it plays.
 */
export function useOrbiterAudio(session: Session): PreviewTrack | null {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const info = useEngineInfo();
  // A string, so the snapshot is stable between engine ticks.
  const readStage = useCallback(() => {
    const id = info.trackId();
    if (!id) return '';
    return JSON.stringify([id, infoName(info, 'track')]);
  }, [info]);
  const stageKey = useSyncExternalStore(info.subscribe, readStage, readStage);
  const stage = useMemo<PreviewTrack | null>(() => {
    if (!stageKey) return null;
    const [id, title] = JSON.parse(stageKey) as [string, string];
    return { id, title, imageUrl: null };
  }, [stageKey]);
  return doc.previewTrack ?? stage;
}

/**
 * Hands the Studio's audio to the play UI under it (studioAudioContext.ts). Only its readers render
 * again when the audio changes: the stage it wraps is passed in already made.
 */
export function StudioAudioProvider({ session, locked, children }: { session: Session; locked: boolean; children: ReactNode }) {
  const track = useOrbiterAudio(session);
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const offered = rackPlaysTrack(doc.rack);
  const value = useMemo<StudioAudio>(
    () => ({ track, pick: session.setPreviewTrack, offered, locked }),
    [track, session, offered, locked],
  );
  return <StudioAudioContext.Provider value={value}>{children}</StudioAudioContext.Provider>;
}

/** The header's Preview: the Entangled World a preview opens with. */
export function PreviewMenu({
  session,
  disabled,
  phone,
}: {
  session: Session;
  /** The Orbiter is still loading (its read would overwrite the pick). */
  disabled: boolean;
  /** Spans the width under the header, without the hint. */
  phone: boolean;
}) {
  // Only the preview world is watched: a knob writing the rack doesn't redraw the menu.
  const previewWorld = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.previewWorld);
  const [open, setOpen] = useState(false);
  // The picker's own popover opens inside the dropdown, so picking in it never reads as a click outside it.
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  // Named by what it picks: the header's Eye is Preview (the stage without the Studio).
  const label = tr('previewWorld', 'Preview Entangled World');
  // The picker's texts, as the platform's world picker words them.
  const worldLabels = {
    trigger: tr('worldPicker.selectEntangledWorld', 'Select an Entangled World to preview'),
    searchPlaceholder: tr('worldPicker.searchEntangledWorlds', 'Search Entangled Worlds to preview…'),
    loading: tr('worldPicker.loading', 'Loading...'),
    empty: tr('worldPicker.noEntangledWorldsFound', 'No Entangled Worlds found.'),
    suggestedHeading: tr('worldPicker.availableWorlds', 'Available Worlds'),
    resultsHeading: tr('worldPicker.searchResults', 'Search Results'),
    clear: tr('worldPicker.clear', 'Clear selected world'),
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghostToggle"
          size="icon"
          className="orb-studio__icon-button"
          aria-label={label}
          title={label}
          aria-pressed={open}
        >
          <Icon name="entangled-world" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={setPortal}
        align="end"
        sideOffset={phone ? 0 : 4}
        collisionPadding={phone ? 0 : 8}
        className="dark orb-studio__portal-surface orb-studio__preview-menu"
        style={{ width: phone ? '100vw' : DROPDOWN_WIDTH }}
      >
        <section className="orb-studio__section">
          <h2 className="orb-studio__section-title">{label}</h2>
          {!phone && <p className="orb-studio__section-lede">{tr('previewWorldHint', 'Select the world to preview in this Orbiter.')}</p>}
          <EntitySearchCombobox
            search={async (q: string) => (await searchWorlds(q)).map((w) => toWorldEntity(w)!)}
            value={toWorldEntity(previewWorld)}
            onValueChange={(e: EntitySearchResult | null) => session.setPreviewWorld(fromEntity(e))}
            imageShape="circle"
            disabled={disabled}
            labels={worldLabels}
            popoverContentProps={{ container: portal }}
          />
        </section>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A track-playing module's header notice while it has no audio (the panel's requirement: the reason
 * and the one action, which opens its audio picker).
 */
export const noAudioRequirement = () => ({
  reason: tr('noAudio', 'No audio'),
  action: tr('chooseAudio', 'Choose preview audio'),
  detail: tr('noAudioDetail', 'Choose the audio this Orbiter plays.'),
});

/** Every text the audio picker shows: its button, its heading and hint, and the search's own. */
export interface AudioPickerLabels {
  /** The trigger button's name. */
  button: string;
  title: string;
  hint: string;
  trigger: string;
  searchPlaceholder: string;
  loading: string;
  empty: string;
  suggestedHeading: string;
  resultsHeading: string;
  clear: string;
}

/** The Studio's wording: the audio is the one a preview opens with. */
const previewAudioLabels = (): AudioPickerLabels => ({
  button: tr('previewAudio', 'Preview audio'),
  title: tr('previewAudio', 'Preview audio'),
  hint: tr('previewAudioHint', 'Choose the audio to preview in this Orbiter.'),
  trigger: tr('trackPicker.selectTrack', 'Select an audio to preview'),
  searchPlaceholder: tr('trackPicker.searchTracks', 'Search audios to preview…'),
  loading: tr('trackPicker.searching', 'Searching audios…'),
  empty: tr('trackPicker.noTracksFound', 'No audios found.'),
  suggestedHeading: tr('trackPicker.suggestedTracks', 'Suggested audios'),
  resultsHeading: tr('trackPicker.searchResults', 'Search results'),
  clear: tr('trackPicker.clear', 'Clear selected track'),
});

/** The Studio's dropdown surface (its chrome theme, from the Studio's own sheets). */
const STUDIO_SURFACE = 'dark orb-studio__portal-surface orb-studio__preview-menu';

/**
 * The audio picker: a button opening the audio search, as the platform's audio picker words it. One
 * component for the two places an audio is chosen. In the Studio it sits in the header of the module
 * that plays the track (the header's notice opens it too, while there is no audio), and the pick is
 * saved with the Orbiter. In play it sits in the top bar, and the pick only lasts while it plays. The
 * caller says what a pick does (`onPick`), what the search reads (`search`) and, outside the Studio,
 * how the button and the dropdown look and what they say.
 * With no audio yet, one press lands in the search (its list opens with the dropdown) and one pick
 * closes it all; with one, the dropdown opens on it, to change or clear. A notes Orbiter plays no
 * track, so it has no audio to pick.
 */
export function ModuleAudioPicker({ track, onPick, search, disabled = false, open, onOpenChange, className, trigger, container, surfaceClassName = STUDIO_SURFACE, labels }: {
  /** The audio picked. */
  track: PreviewTrack | null;
  /** A pick, or null when the audio is cleared. */
  onPick: (track: PreviewTrack | null) => void;
  /** The audios a query finds (an empty query: the ones to suggest). */
  search: (query: string) => Promise<EntitySearchResult[]>;
  /** The Orbiter is still loading (its read would overwrite the pick). */
  disabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Studio button's class (unused with `trigger`). */
  className?: string;
  /** The caller's own button, in the look of its neighbours; it gets its name from `labels.button`. */
  trigger?: (props: { 'aria-label': string; title: string; disabled: boolean }) => ReactElement;
  /** Where the dropdown mounts, for a caller whose theme lives on a container of its own. */
  container?: HTMLElement | null;
  /** The dropdown's classes, for a caller outside the Studio's sheets. */
  surfaceClassName?: string;
  labels?: AudioPickerLabels;
}) {
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const { button, title, hint, ...searchLabels } = labels ?? previewAudioLabels();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {trigger ? trigger({ 'aria-label': button, title: button, disabled }) : (
          <Button variant="ghost" size="icon" aria-label={button} title={button} disabled={disabled} className={className}>
            <Icon name="track" aria-hidden />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        ref={setPortal}
        align="end"
        container={container ?? undefined}
        className={surfaceClassName}
        // Never wider than a phone (or a small tile's page) can show.
        style={{ width: `min(${DROPDOWN_WIDTH}px, calc(100vw - 1rem))` }}
        onOpenAutoFocus={(event) => {
          // No audio yet: straight into the search, its own list opening (and taking the focus) with the dropdown.
          if (track) return;
          const search = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[role="combobox"]');
          if (!search) return;
          event.preventDefault();
          search.click();
        }}
      >
        <section className="orb-studio__section">
          <h2 className="orb-studio__section-title">{title}</h2>
          <p className="orb-studio__section-lede">{hint}</p>
          <EntitySearchCombobox
            search={search}
            value={toEntity(track)}
            onValueChange={(e: EntitySearchResult | null) => {
              onPick(fromEntity(e));
              // A pick is the answer: the dropdown goes with the search. Clearing stays, to pick again.
              if (e) onOpenChange(false);
            }}
            imageShape="square"
            labels={searchLabels}
            popoverContentProps={{ container: portal }}
          />
        </section>
      </PopoverContent>
    </Popover>
  );
}
