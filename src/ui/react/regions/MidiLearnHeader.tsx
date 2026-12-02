/**
 * @file src/ui/react/regions/MidiLearnHeader.tsx
 * @description The MIDI learn header: the focused dimension's MIDI From (Input, Channel), then
 * Autofocus and Takeover, in a collection where its stages save their mappings (Save to), and
 * Load Mappings / Exit — one header at the top of the page while MIDI
 * learn is open, a design-library `HeaderShell`.
 *
 * WHY A PAGE HEADER. These controls grew out of the Orbiter's own header, then out of a row inside
 * each tile. Learn mode also grows a `CH 2 / CC 17` badge on every mappable control and a chip beside
 * every collapsed menu, so the tile has no room left for them; and with several Orbiters on screen a
 * row per tile repeated them all. Learn mode is page-wide, so it gets one header at the top of the
 * page, and the page moves down under it (`--orb-midi-header-reserve`) rather than being covered.
 *
 * ONE HEADER. Every tile renders this, but only the focused tile's copy shows, portalled to the top
 * of the page with that tile's engine: Exit and Load act on the focused Orbiter, and Input and
 * Channel on its focused dimension, as the note router does.
 *
 * LAYOUT. Always one row, and in the same place as the page's own header: where the page has one
 * (a collection's name), learn mode shows this INSTEAD of it, in its strip; where it has none, this
 * is the header. Wide: every setting and action in the row. Narrow: Input and Channel as icon +
 * value, the rest (Autofocus, Takeover, Save to, Load Mappings) in a ⋯ menu, and Exit as ✕.
 *
 * ONE LANGUAGE FOR THE ROW: every item is an icon, then a label, in the same size and ink. The
 * SETTINGS also show their value (`icon Label · value ⌄`, a design-library `Select`); the ACTIONS
 * show only their verb. An action dressed as a setting-with-a-value reads as state you can come back
 * to, which it is not.
 *
 * None of these carries `data-automatable`: they are the controls you use to MAP, so they must never
 * become mappable themselves.
 */
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  HeaderShell,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'plantasia.space-design/react';
import { ArrowLeftRight, Cable, Crosshair, FolderOpen, Hash, MoreHorizontal, Save, X } from 'lucide-react';
import { TAKEOVER_MODES } from '../../../input/midi/takeoverModes';
import {
  getTakeoverMode,
  setTakeoverMode,
  isAutofocusEnabled,
  setAutofocusEnabled,
  subscribeMidiControlSettings,
} from '../../../input/midi/midiControlSettings';
import {
  getCollectionMidiScope,
  subscribeCollectionMidiScope,
  type CollectionMidiScope,
} from '../../../input/midi/collectionMidiScope';
import { focusedNoteDestination } from '../../../input/notes/notePlayer';
import { type NoteInput } from '../../../input/notes/noteRouter';
import { channelOf, channelOptions, channelValue, useInputOptions, useNoteInput } from './midiFromOptions';
import { openLoadMappingsDialog } from './loadMappingsDialogStore';
import { useEngineDims, useEngineMidi, useEngineTile } from '../engine/EngineContext';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { getT } from '../../../i18n/index';
import { usePortalContainer } from '../PortalContainerProvider';
import { useMeasuredStageSize } from './stageSize';

const ICON_SIZE = 15;
/** The header's measured height, which the page reserves while learning (see orbitersUI.css). */
const HEIGHT_VAR = '--orb-midi-header-height';

/** Autofocus is on/off, so its Select has two items — the same shape as Takeover's three. */
const AUTOFOCUS_VALUES = ['on', 'off'] as const;

type Option = { value: string; label: string };

/**
 * One SETTING: `icon Label · value ⌄`. The icon and label live INSIDE the trigger so the whole thing
 * is one click target — a label parked outside it would leave only the value clickable, which on a
 * two-word value is a very small target for a live performance.
 */
function SettingSelect({ icon, label, title, value, options, onChange, compact = false, shortValue }: {
  icon: ReactNode;
  label: string;
  title: string;
  value: string;
  options: Option[];
  onChange: (next: string) => void;
  /** Icon + value only: the name stays the trigger's accessible name and tooltip. */
  compact?: boolean;
  /** What the trigger shows instead of the chosen item's text (the list keeps the full text). */
  shortValue?: string;
}) {
  const portalContainer = usePortalContainer();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="orbiters-react-ui__midi-item" aria-label={label} title={title}>
        {icon}
        {compact ? null : (
          <>
            <span className="orbiters-react-ui__midi-item-label">{label}</span>
            <span className="orbiters-react-ui__midi-item-sep" aria-hidden="true">·</span>
          </>
        )}
        {/* Children replace the chosen item's text, so the wide trigger passes none (not null). */}
        <SelectValue>
          {compact ? <span className="orbiters-react-ui__midi-item-value">{shortValue ?? options.find((o) => o.value === value)?.label}</span> : undefined}
        </SelectValue>
      </SelectTrigger>
      <SelectContent container={portalContainer} className="orbiters-react-ui__midi-menu">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One ACTION: `icon Label` (or the icon alone). Same type and ink as a setting, deliberately no value. */
function ActionButton({ icon, label, title, onClick, iconOnly = false }: {
  icon: ReactNode;
  label: string;
  title: string;
  onClick: () => void;
  iconOnly?: boolean;
}) {
  return (
    <button type="button" className="orbiters-react-ui__midi-item" onClick={onClick} aria-label={label} title={title}>
      {icon}
      {iconOnly ? null : <span className="orbiters-react-ui__midi-item-label">{label}</span>}
    </button>
  );
}

/** The focused dimension's MIDI From, and a way to change one half of it. */
function useFocusedNoteInput(): [NoteInput, (next: Partial<NoteInput>) => void] {
  const dims = useEngineDims();
  useEngineSubscription(dims);
  return useNoteInput(focusedNoteDestination);
}

/** Where the focused dimension's notes come from: All Ins, the Computer Keyboard, a device, or No Input. */
function InputSetting({ compact = false }: { compact?: boolean }) {
  const t = getT();
  const [from, change] = useFocusedNoteInput();
  return (
    <SettingSelect
      icon={<Cable size={ICON_SIZE} aria-hidden="true" />}
      label={t('midiFrom.input.label')}
      title={t('midiFrom.input.tooltip')}
      value={from.input}
      options={useInputOptions(from.input)}
      onChange={(input) => change({ input })}
      compact={compact}
    />
  );
}

/** Which channel the focused dimension plays: All Channels or 1 … 16. */
function ChannelSetting({ compact = false }: { compact?: boolean }) {
  const t = getT();
  const [from, change] = useFocusedNoteInput();
  return (
    <SettingSelect
      icon={<Hash size={ICON_SIZE} aria-hidden="true" />}
      label={t('midiFrom.channel.label')}
      title={t('midiFrom.channel.tooltip')}
      value={channelValue(from.channel)}
      options={channelOptions()}
      onChange={(value) => change({ channel: channelOf(value) })}
      compact={compact}
      // `# All`, `# 2`: the icon says channel, so a phone's bar holds Input and Channel side by side.
      shortValue={compact ? (from.channel === null ? t('midiFrom.channel.allShort') : String(from.channel + 1)) : undefined}
    />
  );
}

/** Whether moving a mapped control switches the view to that control's dimension. On the account
    (`usage.midiAutofocus`), default ON — see `input/midi/midiControlSettings.ts`. */
function useAutofocusSetting() {
  const t = getT();
  // Subscribed rather than held in local state: the account's value lands after boot.
  const on = useSyncExternalStore(subscribeMidiControlSettings, isAutofocusEnabled, () => true);
  return {
    label: t('autofocus.label'),
    value: on ? 'on' : 'off',
    options: AUTOFOCUS_VALUES.map((value) => ({ value, label: t(`autofocus.${value}`) })),
    onChange: (next: string) => setAutofocusEnabled(next === 'on'),
  };
}

/** What a fader does the first time it is moved after it started addressing a different parameter
    — see `input/midi/takeoverModes.ts`. ONE preference for the person, on their account. */
function useTakeoverSetting() {
  const t = getT();
  const mode = useSyncExternalStore(subscribeMidiControlSettings, getTakeoverMode, () => TAKEOVER_MODES[0]);
  return {
    label: t('midiTakeover.label'),
    value: mode,
    options: TAKEOVER_MODES.map((value) => ({ value, label: t(`midiTakeover.modes.${value}`) })),
    onChange: setTakeoverMode,
  };
}

const SCOPE_VALUES: readonly CollectionMidiScope[] = ['collection', 'orbiter'];

/** Where a collection's stage controls save their mappings: on the collection (per stage) or on the
    loaded Orbiter. Offered only in a collection — null elsewhere, and the header shows nothing. */
function useScopeSetting() {
  const t = getT();
  const offer = useSyncExternalStore(subscribeCollectionMidiScope, getCollectionMidiScope, () => null);
  if (!offer) return null;
  return {
    label: t('midiLearnBar.scope.label'),
    value: offer.scope,
    options: SCOPE_VALUES.map((value) => ({ value, label: t(`midiLearnBar.scope.${value}`) })),
    onChange: (next: string) => offer.choose(next as CollectionMidiScope),
  };
}

function ScopeSetting() {
  const setting = useScopeSetting();
  if (!setting) return null;
  // The icon carries the scope's own colour, the green/blue of the overlays and CH/CC badges it
  // governs, so changing it visibly flips them together.
  return (
    <SettingSelect
      icon={<Save size={ICON_SIZE} aria-hidden="true" className="orbiters-react-ui__midi-scope-icon" data-midi-scope={setting.value} />}
      title={getT()('midiLearnBar.scope.tooltip')}
      {...setting}
    />
  );
}

function AutofocusSetting() {
  const setting = useAutofocusSetting();
  return <SettingSelect icon={<Crosshair size={ICON_SIZE} aria-hidden="true" />} title={getT()('autofocus.tooltip')} {...setting} />;
}

function TakeoverSetting() {
  const setting = useTakeoverSetting();
  return <SettingSelect icon={<ArrowLeftRight size={ICON_SIZE} aria-hidden="true" />} title={getT()('midiTakeover.tooltip')} {...setting} />;
}

// Which header published the page's reserve. Tiles are separate React roots, so when the focus moves
// the new header's publish and the old one's cleanup land in no set order: only the owner clears it.
let heightOwner: object | null = null;

// While a tile is fullscreen the browser paints only that element's subtree: the header goes there.
const subscribeFullscreen = (listener: () => void) => {
  document.addEventListener('fullscreenchange', listener);
  return () => document.removeEventListener('fullscreenchange', listener);
};
const portalTarget = (): HTMLElement | null =>
  typeof document === 'undefined' ? null : (document.fullscreenElement as HTMLElement | null) ?? document.body;

/** Narrow: Autofocus, Takeover, Save to and Load Mappings, one ⋯ away. Flat, not submenus: on a phone a
    submenu opens past the screen's edge. */
function MoreMenu({ container }: { container: HTMLElement | null }) {
  const t = getT();
  const scope = useScopeSetting();
  const settings = [useAutofocusSetting(), useTakeoverSetting(), ...(scope ? [scope] : [])];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="orbiters-react-ui__midi-item" aria-label={t('midiLearnBar.more')} title={t('midiLearnBar.more')}>
          <MoreHorizontal size={ICON_SIZE} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        container={container}
        align="end"
        className="orbiters-react-ui__midi-menu"
        // Load Mappings opens a dialog that hides this header: focus goes to the dialog, not back to
        // a trigger that is no longer shown.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {settings.map((setting) => (
          <Fragment key={setting.label}>
            <DropdownMenuLabel>{setting.label}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={setting.value} onValueChange={setting.onChange}>
              {setting.options.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </Fragment>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openLoadMappingsDialog()}>
          <FolderOpen size={ICON_SIZE} aria-hidden="true" />
          {t('midiLearnBar.loadMappings')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


/** The header itself: the focused tile's copy, at the top of the page. */
export function MidiLearnHeader() {
  const t = getT();
  const midi = useEngineMidi();
  const tile = useEngineTile();
  useEngineSubscription(tile);
  const ref = useRef<HTMLElement>(null);
  // The menu opens inside the header itself: it is dark like the header, and it is where the header
  // is (the page, or a fullscreen tile).
  const [headerElement, setHeaderElement] = useState<HTMLElement | null>(null);
  const attach = useCallback((node: HTMLElement | null) => {
    ref.current = node;
    setHeaderElement(node);
  }, []);
  const focused = tile.isPrimary();
  const target = useSyncExternalStore(subscribeFullscreen, portalTarget, () => null);
  // The header spans the box it is portalled into (the page, or the full-screen element): below a wide
  // one (the play UI's size classes, measured on that box) Input and Channel show icon + value, and the
  // other settings go in the ⋯ menu.
  const wide = useMeasuredStageSize(target).w === 'wide';

  // The page gives the header its height back while learning; the height follows the wrap.
  useEffect(() => {
    const header = ref.current;
    if (!focused || !header || typeof ResizeObserver === 'undefined') return undefined;
    const owner = {};
    const publish = () => {
      // Hidden (the load dialog is open): keep the last height, or the page jumps up and back.
      if (!header.offsetHeight) return;
      heightOwner = owner;
      document.body.style.setProperty(HEIGHT_VAR, `${header.offsetHeight}px`);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    publish();
    return () => {
      observer.disconnect();
      if (heightOwner !== owner) return;
      heightOwner = null;
      document.body.style.removeProperty(HEIGHT_VAR);
    };
  }, [focused, target]);

  if (!focused || !target) return null;

  const exit = (
    <ActionButton
      icon={<X size={ICON_SIZE} aria-hidden="true" />}
      label={t('midiLearnBar.exit')}
      title={t('midiLearnBar.exitTooltip')}
      data-shortcut="orbiters.play.midiLearn"
      onClick={() => midi.exitLearnMode()}
      iconOnly={!wide}
    />
  );
  const settings = wide ? (
    <div className="orbiters-react-ui__midi-settings">
      <InputSetting />
      <ChannelSetting />
      <AutofocusSetting />
      <TakeoverSetting />
      <ScopeSetting />
    </div>
  ) : (
    <div className="orbiters-react-ui__midi-settings">
      <InputSetting compact />
      <ChannelSetting compact />
    </div>
  );
  const actions = wide ? (
    <div className="orbiters-react-ui__midi-settings">
      <ActionButton
        icon={<FolderOpen size={ICON_SIZE} aria-hidden="true" />}
        label={t('midiLearnBar.loadMappings')}
        title={t('midiLoad.openTitle')}
        onClick={() => openLoadMappingsDialog()}
      />
      {exit}
    </div>
  ) : (
    <div className="orbiters-react-ui__midi-settings">
      <MoreMenu container={headerElement} />
      {exit}
    </div>
  );

  return createPortal(
    <HeaderShell
      ref={attach}
      surface="solid"
      className={`dark orbiters-react-ui__midi-header${target === document.body ? '' : ' orbiters-react-ui__midi-header--fullscreen'}`}
      data-ui-interactive=""
      data-ui-react-region="midi-learn-header"
      left={settings}
      right={actions}
    />,
    target,
  );
}
