/**
 * @file src/ui/react/regions/HeaderBar.tsx
 * @description The header / top-bar region (strategy §5, reuse-map "Header / top
 * bar"). Reproduces index.html's `<header class="ui-shell__top">` three-column
 * anatomy via the lib `HeaderShell` (left actions / centered brand / right actions):
 *
 *   LEFT  — information dropdown (ActionButtonGroup), the sync stack (BPM Param +
 *           SYNC toggle), and the dimension selector.
 *   BRAND — the responsive title (the active panel name).
 *   RIGHT — calibrate, connection status, loop toggle, and the "more" dropdown.
 *
 * WIRED NOW:
 *   - sync BPM  → `sync-bpm` PM param via ParameterizedParam, over the transport's range from
 *                 `sync/tempoRange.ts` (MIDI keeps its own musical range — see the control).
 *   - SYNC enable → the `sync` surface (SyncCoordinator enable/disable + status event).
 *   - dimension → the `dims` surface (reuses the existing DimensionSelector region).
 *   - title     → the active panel label via the `panels` surface.
 *   - calibrate / connection → the `sensors` / `connection` surfaces.
 *
 * The info & more dropdown ACTIONS run directly in React via `headerActions` (no legacy DOM):
 * info = telemetry + the React InfoPanel; more = MIDI-learn / performance mode / share / fullscreen /
 * screen capture.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  HeaderShell,
  ActionButtonGroup,
  CornerButton,
  type ActionOption,
} from 'plantasia.space-design/react';
import { QuantizeMenu } from 'plantasia.space-design/react/timeline/components/quantize-menu';
import type { QuantizeGridId } from 'plantasia.space-design/react/timeline/quantize';
import { launchGridBarsOf, launchGridNameOf } from '../../../sync/launchGridNames';
import { launchGridPresets } from './launchGridPresets';
import { useRoomLockdown } from '../../../room/useRoomLockdown';
import { Icon } from 'plantasia.space-design/icons';
import { Gauge, Lightbulb } from 'lucide-react';
import { ParameterizedParam, useTrigger, useToggle } from '../parameters';
import { TEMPO_MIN_BPM, TEMPO_MAX_BPM } from '../../../sync/tempoRange';
import {
  useEngine,
  useEngineInfo,
  useEngineSensors,
  useEngineConnection,
  useEngineDeck,
  useEngineSync,
  useEngineTile,
} from '../engine/EngineContext';
import { Transport } from './Transport';
import { KeyMenu } from './KeyMenu';
import { SyncSettingsMenu } from './SyncSettingsMenu';
import { SnapshotMenu } from './SnapshotMenu';
import { LoginPrompt } from './LoginPrompt';
import { PlayLoadMeter } from './PlayLoadMeter';
import { RegionErrorBoundary } from '../RegionErrorBoundary';
import { useActivePanel } from './useActivePanel';
import { useStageSize } from './stageSize';
import { handleInfoAction, handleMoreAction } from './headerActions';
import { isInfoMode, shownInfoModes } from './infoPanelStore';
import { useInfoPanelStore } from './InfoPanelStoreContext';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { usePerformanceModeEnabled } from './usePerformanceMode';
import { EXTERNAL_SENSORS_USABLE, MIDI_SUPPORTED, isMobileDevice } from '../../../config/Constants';
import { captureControl } from '../../../export/capture';
import { getT } from '../../../i18n/index';
import { usePortalContainer } from '../PortalContainerProvider';
import { HeaderAudioPicker } from './HeaderAudioPicker';
import { shortcutLabelOf } from './shortcutsHelp';
import { onShortcut } from '../../../input/KeyboardController';
import { orbitersBindings, subscribeShortcutOverrides } from '../../../input/shortcutSettings';
import { LIGHT_SHORTCUT, isLightOutOn, subscribeLightOut } from '../../../light/lightOutGate';


// Each menu item carries its icon (matching the design-lib playground reference) — the
// lib renders the icon to the LEFT of the label, so the menu reads as the real corner
// menu rather than a bare text list. Icon names resolve from the herbarium manifest.
// Label text comes from i18n at RENDER time (built inside the component below) — module-level
// constants would capture `t` before/around i18n init. Icons + value/kind are static.
const INFO_OPTION_DEFS = [
  { value: 'monitor', labelKey: 'topBar.menu.engineMonitor', kind: 'select', icon: <Icon name="control-monitor" /> },
  { value: 'track', labelKey: 'topBar.menu.track', kind: 'select', icon: <Icon name="track" /> },
  { value: 'entangled-world', labelKey: 'topBar.menu.entangledWorld', kind: 'select', icon: <Icon name="entangled-world" /> },
  { value: 'orbiter', labelKey: 'topBar.menu.orbiter', kind: 'select', icon: <Icon name="orbiter" /> },
] as const;

// `midi` is a momentary ACTION (enter MIDI-learn), NOT a `select` — `select` rendered it as
// the highlighted/active item (green icon + text). As an `action` it reads like Share/Fullscreen
// (default icon + white text). Performance mode is a toggle; its checked state is injected below.
// Labels resolved from i18n at render (see HeaderRightActions). The `midi` entry is gated on
// `MIDI_SUPPORTED` (Web MIDI present) — omitted entirely on devices/browsers without it (most phones),
// mirroring the legacy `disableMidiUIForUnsupportedEnv` DOM prune. Web MIDI access (MIDIController) is
// itself only constructed on first MIDI-learn entry, so dropping the button means no MIDI runtime is
// ever reached on unsupported devices.
/** The More menu rows a keyboard shortcut also reaches. */
const MORE_SHORTCUTS: Record<string, string> = {
  midi: 'orbiters.play.midiLearn',
  performanceMode: 'orbiters.play.performanceMode',
  screenCapture: 'orbiters.play.screenCapture',
  share: 'orbiters.play.share',
  fullscreen: 'orbiters.play.fullscreen',
  light: LIGHT_SHORTCUT,
};

const MORE_OPTION_DEFS = [
  // First. Opens the capture-format dialog, whose button opens the capture window (the user gesture
  // window.open needs). Only where the browser can capture the screen and on a desktop: Android
  // exposes `getDisplayMedia`, but recording a phone's screen from a tab is not something to offer.
  { value: 'screenCapture', labelKey: 'topBar.moreMenu.screenCapture', kind: 'action', icon: <Icon name="video" />, captureGated: true },
  { value: 'midi', labelKey: 'topBar.moreMenu.midi', kind: 'action', icon: <Icon name="midi" />, midiGated: true },
  // The design library ships no gauge glyph, so this one comes from lucide (already used across the
  // Studio chrome) rather than approximating with an unrelated library icon.
  { value: 'performanceMode', labelKey: 'topBar.moreMenu.performanceMode', kind: 'toggle', icon: <Gauge /> },
  // The light settings: only where light out runs (the desktop app, switched on, allowed).
  { value: 'light', labelKey: 'topBar.moreMenu.light', kind: 'action', icon: <Lightbulb />, lightGated: true },
  { value: 'share', labelKey: 'topBar.moreMenu.share', kind: 'action', icon: <Icon name="share" /> },
  { value: 'fullscreen', labelKey: 'topBar.moreMenu.fullscreen', kind: 'action', icon: <Icon name="fullscreen" /> },
  // Last: only on a stage of a collection, where it clears this Orbiter's stage.
  { value: 'closeOrbiter', labelKey: 'topBar.moreMenu.closeOrbiter', kind: 'action', icon: <Icon name="close" />, stageGated: true },
] as const;

/** Screen capture is static per browser (it gates on `getDisplayMedia`) and offered on desktops only. */
const CAPTURE_SUPPORTED = captureControl.isSupported() && !isMobileDevice();

/** Whether this tile's voice sits on a stage that can be closed (re-read on every roster change). */
function useCanCloseStage(): boolean {
  const tile = useEngineTile();
  return useSyncExternalStore(tile.subscribeStage, tile.canCloseStage);
}

/** The sync stack: shared BPM (PM param) above the SYNC enable button — a 2-row
 *  stack mirroring the legacy `.sync-stack` (BPM readout + the "SYNC" text button,
 *  NOT a toggle dot). */
function SyncStack() {
  const sync = useEngineSync();
  const { navCollapsed } = useStageSize();
  const [syncOn, setSyncOn] = useState(() => sync.isEnabled());
  // Session size = other tabs' synced VOICES + in-tab synced sibling voices. Cross-tab is a sum of
  // announced voice-counts (not a connection count), so a remote multi-orbiter tab contributes its true
  // N. Both are re-read on the status event, which also fires when any sibling toggles its own sync
  // (notifyVoiceSyncChanged) or a peer's announced count changes.
  const [remoteSynced, setRemoteSynced] = useState(() => sync.remoteSyncedVoiceCount());
  const [inTabSynced, setInTabSynced] = useState(() => sync.inTabSyncedCount());
  // Launch-quantize grid picker — always visible, and PER-DECK (like meter): each player owns its
  // launch grid on its deck; this tile's picker reads/writes only THIS voice's deck and follows it
  // live through the deck's change stream.
  const deck = useEngineDeck();
  // 'none' is not offered in a room — a shared start/seek must name a boundary every client agrees
  // on, and an option the app silently overrides is worse than one it doesn't show.
  const inRoom = useRoomLockdown();
  const [launchGridId, setLaunchGridId] = useState<QuantizeGridId>(
    () => launchGridNameOf(deck.read().launchGridBars, deck.read().meter),
  );
  const portalContainer = usePortalContainer();
  useEffect(() => {
    const read = () => launchGridNameOf(deck.read().launchGridBars, deck.read().meter);
    setLaunchGridId(read());
    return deck.subscribe((reason) => {
      if (reason === 'launch-grid' || reason === 'meter') setLaunchGridId(read());
    });
  }, [deck]);
  const onLaunchGridChange = useCallback((id: QuantizeGridId) => {
    // 'none' is 0 = no snap (launch fires immediately); else the grid in bars of this deck's meter.
    const value = launchGridBarsOf(id, deck.read().meter) ?? 0;
    // With several players focused, every selected deck adopts the grid (the deck surface gangs it).
    // In a Studio the Orbiter keeps what its deck plays (RackVoiceSync).
    deck.setLaunchGridBars(value);
  }, [deck]);

  // Reflect the REAL tempo-sync engine state, re-reading on the status event (so the button tracks
  // enable/disable from MIDI, a remote peer, or a failed connect — not an optimistic local flip).
  useEffect(() => {
    const read = () => {
      setSyncOn(sync.isEnabled());
      setRemoteSynced(sync.remoteSyncedVoiceCount());
      setInTabSynced(sync.inTabSyncedCount());
    };
    read();
    return sync.subscribe(read);
  }, [sync]);
  // Total participants when THIS tile is synced: in-tab synced voices (incl. self) + other tabs' synced
  // voices. Shown only when ≥2 (a real partner present) — otherwise the bare "SYNC" label (solo / off).
  // Every client sums the same announced voice-counts, so all badges agree on the true total.
  const sessionCount = syncOn && inTabSynced + remoteSynced >= 2 ? inTabSynced + remoteSynced : 0;
  // SYNC is ALWAYS the player's own choice — in a room too. A room enables every voice at Start
  // because that is what starting together means, but choosing to step off the shared pulse
  // afterwards is a musical decision, not a broken state: that voice then runs at its own tempo and
  // launches on its own grid. (Peers still render it as synced until sync is routed through the room
  // the way warp is, so the two sides disagree about that voice until it is switched back on.)
  const onSyncEnable = useCallback(() => {
    // enable() can fail silently (the transport adapter won't connect → no status event), so re-read
    // the real state after toggling rather than assuming it took. The status event corrects it too.
    sync.setEnabled(!sync.isEnabled());
    setSyncOn(sync.isEnabled());
  }, [sync]);
  // MIDI-learn target: a latching toggle so a hardware control can enable/disable SYNC. Same owner
  // (onSyncEnable) drives both the click and the learned MIDI press. (The shared BPM control is its
  // own `sync-bpm` value target.)
  //
  // `scope: 'GLOBAL'` here means NON-LAYERED (sync is not a per-axis-per-dimension control),
  // NOT "routes to every voice". The MIDI TARGET is already ORBITER-OWNED / per-voice: `useToggle`
  // threads this tile's `voiceId` (via `useEngineVoiceId`) onto the binding. Inbound MIDI fires THIS
  // tile's registered toggle ACTION (`_toggleActions.handle` → `onToggle` → this tile's sync view) —
  // NOT a PM value write — and the learned mapping persists under the tile's own orbiterId (Pieces
  // 1+2; verified at N=2). The BPM value-param below instead routes its inbound value to
  // `MidiScope.parametersFor(voiceId)`. Do NOT change this to a layered/DIMENSION scope to make it "per-voice" —
  // it already is.
  const syncMidi = useToggle({
    componentId: 'sync-enable',
    scope: 'GLOBAL',
    value: syncOn,
    onToggle: () => onSyncEnable(),
  });
  return (
    <div className="orbiters-react-ui__sync-row" data-ui-interactive>
      <div className="orbiters-react-ui__sync-stack">
      {/* The deck's BPM number → `sync-bpm` PM param, over the transport's real range (see
          `sync/tempoRange.ts` — the deck clamps to the same one, so this number is never a floor
          the deck has already run past). Bidirectional display: a synced tile
          shows/edits the shared master, an unsynced tile shows/edits ITS OWN tempo (routing lives in
          the AudioEngineAdapter mirror+bridge). `midi.scope: 'GLOBAL'` = NON-LAYERED (see the
          sync-enable note above); the target is already per-voice / orbiter-owned via the voiceId
          `ParameterizedParam` threads onto the binding. */}
      <ParameterizedParam
        rootParam="sync-bpm"
        label="BPM"
        min={TEMPO_MIN_BPM}
        max={TEMPO_MAX_BPM}
        precision={1}
        aria-label={syncOn ? 'Shared BPM' : 'BPM'}
        // A MIDI knob has 128 steps, spread over whatever range it is given: across 20..300 one
        // step is ~2 BPM and you can land on 120, across 1..999 it is ~8 BPM and you cannot. A
        // saved mapping stores the CC number, not the range, so it is rescaled by whatever range
        // this control declares today. Hence MIDI keeps the musical range while the number and the
        // deck hold the full one — a hardware knob reaches 20..300, typing and the faders reach all
        // of it.
        midi={{ componentId: 'sync-bpm', scope: 'GLOBAL', min: 20, max: 300 }}
        // A tempo: the keypad offers the world's bodies as tempos (see src/sync/keypadSources.ts).
        unit="BPM"
      />
      <button
        type="button"
        className="orbiters-react-ui__sync-btn"
        data-active={syncOn || undefined}
        {...syncMidi.midiProps}
        onClick={onSyncEnable}
        aria-pressed={syncOn}
        aria-label={sessionCount > 0 ? `SYNC — ${sessionCount} in session` : 'SYNC'}
      >
        SYNC
        {sessionCount > 0 && (
          <span className="orbiters-react-ui__sync-count" aria-hidden="true">
            {sessionCount}
          </span>
        )}
      </button>
      </div>
      {/* Mobile: move launch-grid into the sync settings popover to free one header slot. */}
      {!navCollapsed && (
        <QuantizeMenu
          value={launchGridId}
          onValueChange={onLaunchGridChange}
          presets={launchGridPresets(inRoom)}
          heading="Launch grid"
          aria-label="Launch grid"
          container={portalContainer}
        />
      )}
      {/* The key this player plays in, beside the launch grid (on a phone: in the settings popover). */}
      {!navCollapsed && <KeyMenu />}
      {/* Per-device sync settings: the manual audio offset lives here. Always available —
          it's a device latency calibration you may dial before joining a session. */}
      <SyncSettingsMenu />
      {/* The play state kept and recalled: every axis, toggle and LFO of the voice. */}
      <SnapshotMenu />
    </div>
  );
}


/** Calibration — resets the device-orientation baseline. A momentary KICK. Shown when the
    Sensors panel is active (both desktop + mobile). Wired to the `sensors` surface.
    MIDI-learn target: mirrors the transport play/stop wiring — `useTrigger` registers
    the GLOBAL momentary `sensor-calibration` key (added to uiComponents) and spreads the learn DOM
    attrs onto the button, so a hardware control can be bound to re-zero the sensors. The same
    `onCalibrate` owner drives both the click and the learned MIDI trigger. */
function SensorCalibrationButton() {
  const sensors = useEngineSensors();
  const t = getT();
  const calibrateLabel = t('topBar.calibrateSensor');
  const onCalibrate = useCallback(() => {
    sensors.calibrate();
  }, [sensors]);
  const { midiProps } = useTrigger({
    componentId: 'sensor-calibration',
    scope: 'GLOBAL',
    onTrigger: onCalibrate,
  });
  return (
    <CornerButton
      kind="kick"
      icon={<Icon name="calibrate" />}
      aria-label={calibrateLabel}
      title={calibrateLabel}
      className="orbiters-react-ui__header-corner-btn"
      {...midiProps}
      onClick={onCalibrate}
    />
  );
}

/** Device connection — pair a phone's motion sensors to the desktop session. A TOGGLE whose
    state reads success/green (connected) vs destructive/red (disconnected). Shown when the
    Sensors panel is active AND on DESKTOP only (you pair a device FROM the desktop; on mobile
    this device IS the sensor). State + action deferred. */
function SensorConnectionButton() {
  // Reflect the REAL WebRTC connection state (the button showed "disconnected" while
  // connected because it was hardcoded). Read `connection.isConnected()` and re-read on the
  // `orbiters:connection-changed` event (data-channel open/close, ICE failure, the modal).
  const connection = useEngineConnection();
  const [connected, setConnected] = useState<boolean>(() => connection.isConnected());
  // The button exists only once a device has paired this session — before that there is no device to
  // reconnect, and the way in is the Sensors panel's first-time QR. Read alongside `connected` so the
  // same connection-changed event brings the button into existence on the first pair.
  const [paired, setPaired] = useState<boolean>(() => connection.hasPaired());
  useEffect(() => {
    const read = () => {
      setConnected(connection.isConnected());
      setPaired(connection.hasPaired());
    };
    read();
    return connection.subscribe(read);
  }, [connection]);
  const onToggle = useCallback(() => {
    // Matches the legacy connect button: clicking opens the "Connect External Sensor" pairing
    // modal (QR + link). Disconnect happens via the modal / connection loss, not a force-toggle.
    connection.openConnect();
  }, [connection]);
  if (!paired) return null;
  // success (connected) vs destructive (disconnected) — drives the icon + the corner ink.
  const stateColor = connected ? 'var(--success)' : 'var(--destructive)';
  return (
    <CornerButton
      kind="toggle"
      pressed={connected}
      onPressedChange={onToggle}
      icon={<Icon name={connected ? 'ext-mobile-connect' : 'ext-mobile-disconnect'} />}
      aria-label={connected ? 'Device connected' : 'Device disconnected'}
      title={connected ? 'Device connected' : 'Device disconnected'}
      className="orbiters-react-ui__header-corner-btn"
      data-connected={connected || undefined}
      style={{ color: stateColor, ['--corner-active' as string]: stateColor }}
    />
  );
}

/**
 * The right-side header actions: the sensor CALIBRATION + device-CONNECTION buttons (only with the
 * Sensors panel active), then the "more" (…) menu. (The loop toggle moved into the transport group
 * in the header centre — Bruna's mockup.) The sensor buttons are the lib `CornerButton`;
 * the "more" menu is the lib's ActionButtonGroup.
 */
function HeaderRightActions() {
  // The two sensor controls appear only with the SENSORS panel active. Connection is
  // desktop-only (you pair a mobile device FROM the desktop); calibration shows on both.
  const sensorsActive = useActivePanel()?.action === 'sensors';

  const performanceModeOn = usePerformanceModeEnabled();
  const t = getT();
  const portalContainer = usePortalContainer();
  // This tile's own engine: its voice, so MORE→fullscreen fullscreens THIS voice's cell (not the
  // active tile, not root's whole page; null single-orbiter → the active voice), and its track for share.
  const engine = useEngine();
  const onMoreAction = useCallback((value: string) => handleMoreAction(value, engine), [engine]);
  // The More menu's actions that are not this machine's switches, for the command menu (and any key
  // a person gives them): this Orbiter's, the latest mounted standing for the page.
  useEffect(() => {
    const releases = (['screenCapture', 'share', 'fullscreen'] as const)
      .filter((value) => value !== 'screenCapture' || CAPTURE_SUPPORTED)
      .map((value) => onShortcut(`orbiters.play.${value}`, () => handleMoreAction(value, engine)));
    return () => releases.forEach((release) => release());
  }, [engine]);
  const canCloseStage = useCanCloseStage();
  const lightOn = useSyncExternalStore(subscribeLightOut, isLightOutOn, () => false);
  const shortcutsVersion = useSyncExternalStore(subscribeShortcutOverrides, orbitersBindings, orbitersBindings);
  const moreOptions = useMemo<ActionOption[]>(
    () =>
      MORE_OPTION_DEFS
        .filter((d) => !('midiGated' in d && d.midiGated) || MIDI_SUPPORTED)
        .filter((d) => !('stageGated' in d && d.stageGated) || canCloseStage)
        .filter((d) => !('captureGated' in d && d.captureGated) || CAPTURE_SUPPORTED)
        .filter((d) => !('lightGated' in d && d.lightGated) || lightOn)
        .map((d) => ({
          value: d.value,
          label: t(d.labelKey),
          kind: d.kind,
          icon: d.icon,
          ...(d.value === 'performanceMode' ? { checked: performanceModeOn } : {}),
          // The row says its key (the person's own, if they changed it).
          shortcut: MORE_SHORTCUTS[d.value] ? shortcutLabelOf(MORE_SHORTCUTS[d.value]) ?? undefined : undefined,
        })) as ActionOption[],
    // `shortcutsVersion`: the rows say the keys again when they change (the catalogue read, or the person's).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [performanceModeOn, canCloseStage, lightOn, t, shortcutsVersion],
  );

  return (
    <div className="orbiters-react-ui__header-right-actions" data-ui-interactive>
      {/* A reliable click way OUT of MIDI-learn mode (the legacy more→close swap never
          worked). Always rendered but only shown while learn mode is active (CSS
          `body.midi-learn-mode`); it is NOT a MIDI-learn target, so its click exits rather than
          starting a new mapping. */}
      {/* The MIDI-mode controls used to live here. They moved to the MIDI learn header at the top of
          the page (`MidiLearnHeader`): learn mode also grows a CH/CC badge on every mappable control
          and a labelled anchor chip beside every collapsed menu, and none of that fits a row sized
          for the normal set — on a narrow viewport they overlapped the transport. */}
      {/* The sensor controls show only with the Sensors panel active, but each lives in a
          fixed-size placeholder slot so the right cluster keeps a constant footprint — the
          buttons fade in/out without shifting the More menu (Bruna: coherent placeholders).
          Calibrate reserves its slot on every viewport; connection is desktop-only (you pair a
          device FROM the desktop), so its slot only exists off-mobile. */}
      <span className="orbiters-react-ui__header-slot">
        {sensorsActive && <SensorCalibrationButton />}
      </span>
      {/* "Can this device host a paired phone?" is a property of the DEVICE, not of how wide this
          orbiter's box happens to be. It used to be gated on the header's mobile collapse, which was
          equivalent while that flag measured the WINDOW — a desktop window is wide, so the button
          showed. Once the responsive state was (correctly) re-based onto each tile's own box, a feed
          cell became "mobile" and the button vanished from every embedded orbiter, leaving no way to
          call a phone back. Ask the device directly instead. */}
      {EXTERNAL_SENSORS_USABLE && (
        <span className="orbiters-react-ui__header-slot">
          {sensorsActive && <SensorConnectionButton />}
        </span>
      )}
      {/* Login nudge (Tier-1): sits immediately to the LEFT of the ⋯ (more) button — the last item
          in the right cluster before More. Renders null unless an auth flow triggers it. */}
      {/* The view's load meter, where no shared header above carries it (single play, the grid). */}
      <PlayLoadMeter />
      <LoginPrompt />
      {/* The audio search, immediately before More: only where an audio is the visitor's to choose.
          It takes no placeholder slot while hidden, so a header without it keeps the width it had. */}
      <HeaderAudioPicker />
      {/* The more-menu actions (midi / share / fullscreen) run directly in React
          (headerActions) — MIDI-learn enter, share-link copy, fullscreen. Every
          option kind (select/toggle/action) lands on the same dispatch. "midi" ENTERS MIDI-learn
          mode; the exit affordance is the learn-mode button below. In its own button-sized slot, which
          a guided tutorial points at for MIDI learn. */}
      <span className="orbiters-react-ui__header-slot" data-tutorial={MIDI_SUPPORTED ? 'orbiter-midi' : undefined}>
      <ActionButtonGroup
        options={moreOptions}
        triggerIcon={<Icon name="more" />}
        showSelectedAsIcon={false}
        align="end"
        onChange={onMoreAction}
        onToggle={onMoreAction}
        onTrigger={onMoreAction}
        aria-label={t('topBar.moreOptions')}
        container={portalContainer}
      />
      </span>
    </div>
  );
}

export function HeaderBar() {
  // The info corner's collapsed trigger shows the SELECTED view's icon (e.g. choose "Entangled World"
  // → the trigger shows the world icon), so we track the last-chosen view for the trigger glyph —
  // it persists even when the panel is toggled closed. Default to the monitor view.
  const [infoView, setInfoView] = useState('monitor');
  // The Information dropdown is a single-select TOGGLE (Bruna) — there's no ✕; the panel
  // is closed by re-selecting its active view. Subscribe to the open/active mode so the menu's
  // active-highlight tracks the OPEN view (and shows NONE when the panel is closed).
  // The Info-panel ("Monitor Control") open-state is now PER-VOICE (this tile's store).
  const infoStore = useInfoPanelStore();
  useEngineSubscription(infoStore);
  const info = useEngineInfo();
  const openInfoMode = infoStore.getMode();
  const portalContainer = usePortalContainer();
  // Resolve menu labels from i18n at render (module-level constants would capture `t` around init).
  const t = getT();
  // Only the views with something to show are listed: an Orbiter playing on its own has no audio,
  // and a notes Orbiter loads none (its rack plays no track, whatever audio the session names), so
  // neither has an audio view. The monitor is the voice's own and always there. Follows what the
  // voice loads.
  useEngineSubscription(info);
  const shownViews = shownInfoModes((mode) => info.getTags(mode)).join('|');
  const infoOptions = useMemo<ActionOption[]>(
    () => INFO_OPTION_DEFS
      .filter((d) => shownViews.split('|').includes(d.value))
      .map((d) => ({ value: d.value, label: t(d.labelKey), kind: d.kind, icon: d.icon })) as ActionOption[],
    [t, shownViews],
  );
  // A view open when what it showed goes away (the audio is cleared, or a notes Orbiter loads none)
  // closes with it. Only where an audio can go away, and only while the voice holds a session: a
  // view mirrored from another player, or read in the moment an engine is rebuilt, is left as it is.
  const mayEmpty = (info.opensOrbiter() && info.orbiterId() != null) || !info.playsTrack();
  useEffect(() => {
    if (mayEmpty && openInfoMode && !shownViews.split('|').includes(openInfoMode)) infoStore.setMode(null);
  }, [mayEmpty, openInfoMode, shownViews, infoStore]);
  // The trigger keeps the last-chosen view's glyph regardless of open/closed (the menu, via `value`,
  // carries the on/off highlight). Falls back to the monitor icon if the view ever has no def.
  const infoTriggerIcon = useMemo(
    () => infoOptions.find((o) => o.value === infoView)?.icon ?? infoOptions[0]?.icon,
    [infoOptions, infoView],
  );

  return (
    <div className="orbiters-react-ui__header" data-ui-interactive data-ui-react-region="header">
      <HeaderShell
        surface="glass"
        left={
          <div className="orbiters-react-ui__header-left">
            {/* Information dropdown (legacy leftmost `[data-group="information-dropdown"]`).
                Shown (not dimmed) so the button is present; actions deferred. */}
            <ActionButtonGroup
              options={infoOptions}
              // `value` drives the MENU's active-highlight: the OPEN view (none when the panel is
              // closed). The trigger glyph is supplied separately so it always shows a view icon.
              value={openInfoMode ?? ''}
              triggerIcon={infoTriggerIcon}
              placement="bottom"
              align="start"
              aria-label={t('topBar.informationToggle')}
              container={portalContainer}
              // Use onTrigger (fires on EVERY selection), NOT onChange (the lib only fires onChange
              // when the value CHANGES). Single-select TOGGLE — re-selecting the view that's
              // already open CLOSES the panel (setMode null); selecting a different view switches
              // to it. Only one of the four can be open at a time.
              onTrigger={(v) => {
                setInfoView(v); // trigger reflects the chosen view's icon (persists when closed)
                if (!isInfoMode(v)) return;
                const willOpen = infoStore.getMode() !== v;
                infoStore.setMode(willOpen ? v : null);
                // Telemetry is a "viewed" event — emit only when OPENING, not when toggling closed.
                if (willOpen) handleInfoAction(v, info);
              }}
            />
            <SyncStack />
            {/* The dimension selector moved OUT of the header (it crowded the mobile top
                bar + had no room to expand in learn mode) → standalone bottom-left button column
                (see OrbitersUI / DimensionSelector). */}
          </div>
        }
        brand={
          // Own error boundary: a Transport crash must NOT take down the whole header (it lives in
          // the brand slot now, not a top-level region) — fall back to the legacy chrome for it alone.
          <RegionErrorBoundary region="Transport">
            <Transport />
          </RegionErrorBoundary>
        }
        right={<HeaderRightActions />}
      />
    </div>
  );
}
