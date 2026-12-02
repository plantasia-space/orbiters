/**
 * @file src/ui/react/regions/HeaderAudioPicker.tsx
 * @description The Orbiter's audio search: a header button, immediately before More, that opens the
 * audio picker the Studio uses. In play it plays the pick through the running Orbiter, shown only
 * where the audio is the visitor's to choose, and nothing is saved: the pick lasts for this visit. In
 * the Studio it is the same pick as the module that plays the track, saved with the Orbiter.
 */
import { lazy, Suspense, useCallback, useContext, useMemo, useState, type ComponentProps } from 'react';
import { CornerButton, type EntitySearchResult } from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';

import { useEngineInfo } from '../engine/EngineContext';
import type { EngineInfo } from '../engine/engineTypes';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { getT } from '../../../i18n/index';
import { usePortalContainer } from '../PortalContainerProvider';
import { isStudioEnabled } from '../studio/session/studioMode';
import { useRoomLockdown } from '../../../room/useRoomLockdown';
import { isOfflineReadOnly } from '../../../offline/offlineMode';
import type { AudioPickerLabels, PreviewTrack } from '../studio/shell/PreviewMenu';
import { StudioAudioContext } from '../studio/session/studioAudioContext';

// The audio search is the Studio's own picker. It comes with the Studio's API module, which play
// has no other use for, so both load on the first press of the button and not with the page.
const AudioPicker = lazy(() => import('../studio/shell/PreviewMenu').then((m) => ({ default: m.ModuleAudioPicker })));
const searchAudios = async (query: string) => (await import('../studio/session/orbiterApi')).searchAudios(query);
// The Studio's search: the module's picker reads the same one.
const searchMyTracks = async (query: string) => (await import('../studio/session/orbiterApi')).searchMyTracks(query);

/**
 * Whether this voice offers an audio to choose: it was opened on an Orbiter alone (no audio named),
 * and that Orbiter plays a track (a notes Orbiter has nothing to load one into). Never in a room (the
 * decks' audio is the room's, the same for everyone) nor in a session running on stored bytes (the
 * search asks the platform, and its audios are not on this device). The Studio answers for itself
 * (StudioAudioContext).
 */
function useChoosesAudio(info: EngineInfo): boolean {
  useEngineSubscription(info);
  const inRoom = useRoomLockdown();
  return !isStudioEnabled() && !inRoom && !isOfflineReadOnly() && info.opensOrbiter() && info.playsTrack();
}

/**
 * The audio this Orbiter plays, chosen while it plays: the Studio's audio search behind a header
 * button. A pick loads into the running Orbiter and lasts for this visit only (nothing is saved). The
 * interface is mounted again by the very load a pick asks for, so what the search shows as picked is
 * read from the voice: the audio that plays. It stays once an audio is picked, to change or clear it.
 */
export function HeaderAudioPicker() {
  const info = useEngineInfo();
  const studio = useContext(StudioAudioContext);
  const chooses = useChoosesAudio(info);
  if (studio) {
    return studio.offered ? <ChooseAudio picked={studio.track} onPick={studio.pick} search={searchMyTracks} disabled={studio.locked} /> : null;
  }
  return chooses ? <PlayAudio info={info} /> : null;
}

/** Play's pick: read from the voice (the audio that plays), and played through it. */
function PlayAudio({ info }: { info: EngineInfo }) {
  const playing = info.audio();
  const picked = useMemo<PreviewTrack | null>(
    () => (playing ? { id: playing.id, title: playing.title, imageUrl: playing.imageUrl } : null),
    [playing?.id, playing?.title, playing?.imageUrl], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const onPick = useCallback((track: PreviewTrack | null) => info.playAudio(track?.id ?? null), [info]);
  return <ChooseAudio picked={picked} onPick={onPick} search={searchAudios} />;
}

function ChooseAudio({ picked, onPick, search, disabled = false }: {
  picked: PreviewTrack | null;
  onPick: (track: PreviewTrack | null) => void;
  search: (query: string) => Promise<EntitySearchResult[]>;
  disabled?: boolean;
}) {
  const t = getT();
  const portalContainer = usePortalContainer();
  const [open, setOpen] = useState(false);
  // The search loads on the first press (see `AudioPicker`); until then the button stands alone.
  const [asked, setAsked] = useState(false);
  const labels = useMemo<AudioPickerLabels>(() => ({
    button: t('topBar.audioPicker.chooseAudio'),
    title: t('topBar.audioPicker.title'),
    hint: t('topBar.audioPicker.hint'),
    trigger: t('topBar.audioPicker.selectAudio'),
    searchPlaceholder: t('topBar.audioPicker.searchAudios'),
    loading: t('topBar.audioPicker.searching'),
    empty: t('topBar.audioPicker.noAudiosFound'),
    suggestedHeading: t('topBar.audioPicker.suggestedAudios'),
    resultsHeading: t('topBar.audioPicker.searchResults'),
    clear: t('topBar.audioPicker.clear'),
  }), [t]);
  // The same corner button as its neighbours. The picker hands it the props that make it the
  // dropdown's trigger; before the picker has loaded, its press is what asks for it.
  const button = (props: ComponentProps<typeof CornerButton>) => (
    <CornerButton
      kind="kick"
      icon={<Icon name="track" />}
      aria-label={labels.button}
      title={labels.button}
      className="orbiters-react-ui__header-corner-btn"
      {...props}
    />
  );
  const standalone = button({ disabled, onClick: () => { setAsked(true); setOpen(true); } });
  return (
    <span className="orbiters-react-ui__header-slot">
      {asked ? (
        <Suspense fallback={standalone}>
          <AudioPicker
            track={picked}
            onPick={onPick}
            search={search}
            disabled={disabled}
            open={open}
            onOpenChange={setOpen}
            trigger={button}
            container={portalContainer}
            surfaceClassName="dark orbiters-react-ui__audio-picker"
            labels={labels}
          />
        </Suspense>
      ) : standalone}
    </span>
  );
}
