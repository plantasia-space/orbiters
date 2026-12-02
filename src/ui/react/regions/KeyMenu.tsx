/**
 * @file src/ui/react/regions/KeyMenu.tsx
 * @description The key this player plays in, in the header beside the launch grid: two design-lib
 * dropdown menus (as the launch grid's `QuantizeMenu` is), the root ("C") and the scale ("min"), always showing what plays and one pick away from a
 * change. Key sync (the root) and scale sync (the scale) are not play controls: they sit in the
 * settings popover (`SyncSettingsMenu.tsx`, `KeySyncRows`). On a phone the header has no room for the
 * pickers, so the same pickers sit in that popover as rows (`KeyRows`), as the launch grid does.
 *
 * In play every change goes through the deck surface (capabilities), and a key picked is saved as the
 * listener's for the track. In a Studio the pickers are the Orbiter's own key (`studioPlay.ts`), kept in
 * its rack; a pick plays at once.
 *
 * The header's pickers are MIDI targets: a knob or fader sweeps the list, an endless encoder steps it
 * one option per click from the one chosen (round the list).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Switch,
} from 'plantasia.space-design/react';
import { Link2, Music2, Piano } from 'lucide-react';
import { useEngineDeck } from '../engine/EngineContext';
import type { EngineDeck } from '../engine/engineTypes';
import { getCurrentLanguage, getT } from '../../../i18n/index';
import { usePortalContainer } from '../PortalContainerProvider';
import { SCALE_IDS, isScaleId, normalizeTonality, type Tonality } from '../../../sync/tonality';
import { useStudioPlay } from './studioPlay';
import { PITCH_CLASS_LIST } from '../../../audio/notes/noteNames';
import { useStepSelect } from '../parameters';

/** Root names, sharps throughout (0 = C). */
const ROOT_NAMES = PITCH_CLASS_LIST;
/** The menu's value for "no scale" (a radio item cannot carry null). */
const NO_SCALE = 'none';
/** The pickers: no border, in a monospace face (lib utilities; the app has no Tailwind pass of its own). */
const PICKER = 'w-auto h-7 gap-1 px-2 text-xs font-mono border-0 shadow-none bg-transparent';
/** The longest of these names, in characters. */
const longest = (names: readonly string[]) => Math.max(...names.map((name) => name.length));
/**
 * A picker's value always takes the room of its longest option (the face is monospace, so a character
 * is one `ch`): "C#" after "C", or "hirajoshi" after "min", never widens the picker and moves the
 * header around it.
 */
const fixedWidth = (chars: number) => ({
  display: 'inline-block', flex: 'none', width: `${chars}ch`, textAlign: 'left' as const, fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' as const, overflow: 'hidden',
});
const ROOT_WIDTH = fixedWidth(longest(ROOT_NAMES));

/** This deck's tonality and key sync, live. */
function useKeyState(deck: EngineDeck) {
  const read = () => {
    const { tonality, keySync, scaleSync } = deck.read();
    return { tonality, keySync, scaleSync };
  };
  const [state, setState] = useState(read);
  useEffect(() => {
    setState(read());
    return deck.subscribe((reason) => {
      if (reason === 'tonality') setState(read());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` only closes over `deck`
  }, [deck]);
  return state;
}

/** The key this voice plays in, and how to set it: in a Studio the Orbiter's (what plays, until it sets one). */
function useKeyPick() {
  const deck = useEngineDeck();
  const state = useKeyState(deck);
  const studioPlay = useStudioPlay();
  const tonality = studioPlay ? normalizeTonality(studioPlay.orbiterPlay?.tonality ?? state.tonality) : state.tonality;
  // The key as of now, for MIDI: a message can arrive before the pick before it has rendered, and must
  // build on it (two clicks step twice; a scale picked right after a root keeps that root).
  const latest = useRef(tonality);
  latest.current = tonality;
  const setTonality = (next: Tonality) => {
    latest.current = next;
    return studioPlay ? studioPlay.set({ tonality: next }, true) : deck.setTonality(next);
  };
  const currentTonality = () => latest.current;
  return { deck, ...state, tonality, setTonality, currentTonality };
}

type PickerProps = Pick<ReturnType<typeof useKeyPick>, 'tonality' | 'setTonality' | 'currentTonality'> & {
  /** A MIDI target (the header's): only one of each picker on screen may be. */
  midi?: boolean;
};

/** The root picker. */
function RootPicker({ tonality, setTonality, currentTonality, midi }: PickerProps) {
  const t = getT();
  const portalContainer = usePortalContainer() ?? undefined;
  const { triggerProps } = useStepSelect({
    componentId: midi ? 'key-root' : undefined,
    count: ROOT_NAMES.length,
    currentIndex: () => currentTonality().root,
    onSelectIndex: (root) => setTonality({ root, scale: currentTonality().scale }),
    scope: 'GLOBAL',
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" {...triggerProps} className={PICKER} aria-label={t('sync.menu.tonality.key')}>
          <span style={ROOT_WIDTH}>{ROOT_NAMES[tonality.root]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent container={portalContainer} align="start">
        <DropdownMenuRadioGroup value={String(tonality.root)} onValueChange={(v: string) => setTonality({ root: Number(v), scale: tonality.scale })}>
          {ROOT_NAMES.map((name, root) => <DropdownMenuRadioItem key={name} value={String(root)} className="text-xs">{name}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The scale picker: the list names each scale in full, the trigger in short ("min") where room is tight. */
function ScalePicker({ tonality, setTonality, currentTonality, short, midi }: PickerProps & { short?: boolean }) {
  const t = getT();
  const portalContainer = usePortalContainer() ?? undefined;
  // "No scale" first, as the list shows it.
  const { triggerProps } = useStepSelect({
    componentId: midi ? 'key-scale' : undefined,
    count: SCALE_IDS.length + 1,
    currentIndex: () => {
      const { scale } = currentTonality();
      return scale ? SCALE_IDS.indexOf(scale) + 1 : 0;
    },
    onSelectIndex: (index) => setTonality({ root: currentTonality().root, scale: index > 0 ? SCALE_IDS[index - 1] : null }),
    scope: 'GLOBAL',
  });
  const nameOf = (scale: string | null) => (scale ? t(`sync.menu.tonality.${short ? 'short' : 'scales'}.${scale}`) : t('sync.menu.tonality.none'));
  const name = nameOf(tonality.scale);
  // In the header, as wide as the longest short name in this language, so a pick never moves the bar.
  // In the settings rows it fits its value: a full name there would overflow a phone's popover.
  const language = getCurrentLanguage();
  const width = useMemo(
    () => (short ? fixedWidth(longest([nameOf(null), ...SCALE_IDS.map(nameOf)])) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the names change only with the language
    [short, language],
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" {...triggerProps} className={PICKER} aria-label={t('sync.menu.tonality.scale')}>
          <span style={width}>{name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent container={portalContainer} align="start">
        <DropdownMenuRadioGroup
          value={tonality.scale ?? NO_SCALE}
          onValueChange={(v: string) => setTonality({ root: tonality.root, scale: isScaleId(v) ? v : null })}
        >
          <DropdownMenuRadioItem value={NO_SCALE} className="text-xs">{t('sync.menu.tonality.none')}</DropdownMenuRadioItem>
          {SCALE_IDS.map((id) => <DropdownMenuRadioItem key={id} value={id} className="text-xs">{t(`sync.menu.tonality.scales.${id}`)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The pickers as settings rows, where the header has no room for them (a phone). */
export function KeyRows() {
  const t = getT();
  const pick = useKeyPick();
  return (
    <>
      <div className="orbiters-react-ui__sync-settings-row">
        <Music2 size={15} aria-hidden="true" />
        <span className="orbiters-react-ui__sync-settings-rowlabel">{t('sync.menu.tonality.key')}</span>
        <RootPicker {...pick} />
      </div>
      <div className="orbiters-react-ui__sync-settings-row">
        <Piano size={15} aria-hidden="true" />
        <span className="orbiters-react-ui__sync-settings-rowlabel">{t('sync.menu.tonality.scale')}</span>
        <ScalePicker {...pick} />
      </div>
    </>
  );
}

/** Key sync and scale sync, apart from tempo SYNC: settings rows. */
export function KeySyncRows() {
  const t = getT();
  const deck = useEngineDeck();
  const { keySync, scaleSync } = useKeyState(deck);
  return (
    <>
      <div className="orbiters-react-ui__sync-settings-row">
        <Link2 size={15} aria-hidden="true" />
        <span className="orbiters-react-ui__sync-settings-rowlabel">{t('sync.menu.tonality.keySync')}</span>
        <Switch checked={keySync} onCheckedChange={(on: boolean) => deck.setKeySync(on)} aria-label={t('sync.menu.tonality.keySync')} />
      </div>
      <div className="orbiters-react-ui__sync-settings-row">
        <Link2 size={15} aria-hidden="true" />
        <span className="orbiters-react-ui__sync-settings-rowlabel">{t('sync.menu.tonality.scaleSync')}</span>
        <Switch checked={scaleSync} onCheckedChange={(on: boolean) => deck.setScaleSync(on)} aria-label={t('sync.menu.tonality.scaleSync')} />
      </div>
    </>
  );
}

/** The header control: the root and the scale it plays in, each its own picker. */
export function KeyMenu() {
  const pick = useKeyPick();
  return (
    <div className="orbiters-react-ui__key-pickers" data-ui-interactive>
      <RootPicker {...pick} midi />
      <ScalePicker {...pick} short midi />
    </div>
  );
}
