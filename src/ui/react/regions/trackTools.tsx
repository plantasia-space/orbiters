/**
 * @file src/ui/react/regions/trackTools.tsx
 * @description What the audio player's editor (trackEditor.tsx) takes from the old waveform panel: the
 * track's peaks (fetched once per url) and its tool row (loop in / out, loop sizes, snap, warp, BPM,
 * downbeat), as the Audio tab's rail.
 */
import * as React from 'react';

import './kit-waveform.css';
import { useEngineDeck } from '../engine/EngineContext';
import { ParameterizedParam, useTrigger, useToggle, useTriggerGroup } from '../parameters';
import { getT } from '../../../i18n/index';
import notifications from '../../../core/AppNotifications';
import { LOOP_SIZES, type LoopControls } from './useLoopControls';
import { useStageSize } from './stageSize';
import { usePagedWindow, DEFAULT_WINDOW_SIZE } from 'plantasia.space-design/react';
import { usePortalContainer } from '../PortalContainerProvider';

import { CornerButton } from 'plantasia.space-design/react';
import { ValueParam } from 'plantasia.space-design/react/arrow';
import { QuantizeMenu } from 'plantasia.space-design/react/timeline/components/quantize-menu';
import { SNAP_PRESETS } from 'plantasia.space-design/react/timeline/quantize';
import { Diamond, FlagTriangleRight, FlagTriangleLeft, Magnet, AudioWaveform, Repeat, ChevronLeft, ChevronRight, LockOpen } from 'lucide-react';
import { fetchPeaks } from './peaksCache';

const MOBILE_LOOP_WINDOW_SIZE = 3;

/**
 * Fetch the track's audiowaveform JSON and convert it to the kit's normalized peaks — the
 * SAME data Peaks reads (`waveformJSONURL`), so the rendered shape matches. Deduped per url
 * (`fetchPeaks`); the effect only guards its own setState against a url change / unmount.
 */
export function useWaveformPeaks(url: string | null): number[] | null {
  const [peaks, setPeaks] = React.useState<number[] | null>(null);
  React.useEffect(() => {
    if (!url) {
      setPeaks(null);
      return;
    }
    let active = true;
    fetchPeaks(url)
      .then((result) => {
        if (active) setPeaks(result);
      })
      .catch((err) => {
        if (active) {
          console.error('[KitWaveformPanel] waveform fetch failed:', err);
          setPeaks(null);
        }
      });
    return () => {
      active = false;
    };
  }, [url]);
  return peaks;
}

const sizeIsActive = (selected: number | null, beats: number) =>
  selected !== null && Math.abs(selected - beats) < 1e-4;

const loopSizeComponentId = (label: string) => `loop-size-${label.replace('/', '-')}`;

/** The audio player's tool row: loop in / out, loop sizes, snap, warp, downbeat. */
export function LoopChrome({ controls, gridSec, maxSec }: { controls: LoopControls; gridSec: number; maxSec: number }) {
  const portalContainer = usePortalContainer();
  const t = getT();
  const { snapGrid, snapEnabled, canLoopOut, hasBpm, selectedSizeBeats } = controls;
  const narrow = useStageSize().w === 'narrow';
  // The downbeat's bounds — the shared `ValueParam` value box applies them to drag/wheel AND the
  // keypad entry, so both paths accept the same range.
  const dbMax = Math.max(0.01, maxSec);

  // Pure UI state (no engine/persistence correlate) for the new rail affordances: the subdivision
  // picker's expand/collapse and its mobile paging window. (In/Out's click-confirmation flash is now
  // CornerButton's own built-in `kind="kick"` bracket-flash — no local timer state needed for it.)
  const [subdivOpen, setSubdivOpen] = React.useState(false);
  const visibleLoopSizeCount = narrow ? MOBILE_LOOP_WINDOW_SIZE : DEFAULT_WINDOW_SIZE;
  // The SAME sliding-window carousel the numeric keypad's grid-tied presets use — one
  // item per chevron press, not a whole window jump.
  const { start: subdivStart, canPrev: canPrevSubdiv, canNext: canNextSubdiv, prev: prevSubdiv, next: nextSubdiv, reveal: revealSubdiv } =
    usePagedWindow(LOOP_SIZES, visibleLoopSizeCount);

  // Reveal the active preset whenever the picker opens (or the selection/mobile state changes
  // while it's open) — otherwise a selection outside the default window is invisible with no
  // indication it's selected at all.
  React.useEffect(() => {
    if (!subdivOpen || !narrow || selectedSizeBeats == null) return;
    const idx = LOOP_SIZES.findIndex(({ beats }) => sizeIsActive(selectedSizeBeats, beats));
    if (idx < 0) return;
    revealSubdiv(idx);
  }, [subdivOpen, narrow, selectedSizeBeats, revealSubdiv]);

  // Shared by both the CornerButton click AND the MIDI trigger (useTrigger's onTrigger fires directly
  // from the MIDI dispatcher, never through the button's onClick) so both paths drive the same action.
  // Loop edits flow to the engine, which publishes them to the room (owner-gated at the engine bridge).
  const handleLoopIn = React.useCallback(() => { controls.loopIn(); }, [controls]);
  const handleLoopOut = React.useCallback(() => { controls.loopOut(); }, [controls]);
  const selectLoopSize = React.useCallback((beats: number) => { controls.selectLoopSize(beats); }, [controls]);
  const loopInMidi = useTrigger({ componentId: 'loop-in', scope: 'GLOBAL', onTrigger: handleLoopIn });
  const loopOutMidi = useTrigger({ componentId: 'loop-out', scope: 'GLOBAL', onTrigger: handleLoopOut });
  const snapMidi = useToggle({ componentId: 'loop-snap', scope: 'GLOBAL', value: snapEnabled, onToggle: () => controls.toggleSnap() });
  // Per-orbiter WRAP — whether THIS orbiter's audio locks/time-stretches to the shared tempo
  // (ON, default) or plays free at its natural rate (OFF). Read source of truth on each toggle so the
  // local mirror never goes stale; MIDI + click converge on the same action.
  const deck = useEngineDeck();
  const [wrapOn, setWrapOn] = React.useState(() => deck.read().warp);
  const toggleWrap = React.useCallback(() => {
    // Warp is ROUTED in a room: the deck's room bridge gates who may toggle it (slot holder only)
    // and publishes an allowed toggle so every client hears the same rate rule.
    // Goes through the commit seam, not straight to the deck: this toggle both APPLIES and PERSISTS,
    // so the choice comes back the next time this user loads this track. Same rule as tempo, meter
    // and the downbeat — there is deliberately no second path that applies without saving.
    deck.setWarp(!deck.read().warp);
    // Mirror the ACTUAL result, not the requested one — a speed-locked (or room-gated) deck
    // refuses the toggle.
    setWrapOn(deck.read().warp);
  }, [deck]);
  const wrapMidi = useToggle({ componentId: 'wrap-toggle', scope: 'GLOBAL', value: wrapOn, onToggle: toggleWrap, id: 'pm-wrap-toggle-kit' });
  // Mobile speed lock: when this voice's audio is pinned to native rate, warp can't do its one job
  // (time-stretch), so the deck forces it off + refuses re-enable. Mirror that here to grey out the
  // control. The engine fans the `orbiters:speed-control-lock` event on every lock change; re-read the
  // deck (source of truth) on it and on active-voice switch.
  const [speedLocked, setSpeedLocked] = React.useState(() => deck.read().speedLocked);
  // No-tempo lock: a track without a tempo can't warp (nothing to stretch to) — the deck forces
  // warp off and refuses re-enable until the user sets the track BPM below. The deck broadcasts
  // every state change on its change stream, which covers track load and the BPM commit.
  const [tempoMissing, setTempoMissing] = React.useState(() => deck.read().tempoMissing);
  React.useEffect(() => {
    // The deck surface reports only OUR voice's changes, plus every speed-lock change.
    const sync = () => {
      const now = deck.read();
      setSpeedLocked(now.speedLocked);
      setTempoMissing(now.tempoMissing);
      setWrapOn(now.warp);
    };
    sync();
    return deck.subscribe(sync);
  }, [deck]);
  // "Unlock speed": the speed lock exists because long tracks auto-STREAM on mobile and a stream
  // can't stretch. A conscious user can force the track into the buffered/RAM backend — the engine
  // owns the whole reload (single-flight, reverts to streaming on failure); success re-fans the
  // speed-lock event, which flips this UI back to the normal Warp control by itself.
  const [unlockPending, setUnlockPending] = React.useState(false);
  const [unlockFailed, setUnlockFailed] = React.useState(false);
  // The download outlives this panel (PlaybackPanel unmounts it when another region opens) — the
  // engine keeps going; just don't write state into an unmounted tree when the promise settles.
  const unlockMountedRef = React.useRef(true);
  React.useEffect(() => {
    unlockMountedRef.current = true;
    return () => { unlockMountedRef.current = false; };
  }, []);
  const requestUnlockSpeed = React.useCallback(() => {
    if (!deck.canUnlockSpeed()) return;
    setUnlockPending(true);
    setUnlockFailed(false);
    // This flow must NEVER end silent: a failed load deliberately reverts to
    // streaming and RE-LOCKS everything, and on touch devices (no hover
    // tooltips) a missing signal reads as "downloaded but still dead". The
    // engine watchdogs guarantee the promise settles; catch covers any reject.
    void deck.unlockSpeed()
      .catch((error: unknown) => {
        console.warn('[KitWaveformPanel] Buffered unlock rejected:', error);
        return false;
      })
      .then((ok: boolean) => {
        if (!ok) {
          notifications.showToast(getT()('notifications.bufferedLoadFailed'), 'warning', 8000);
        }
        if (!unlockMountedRef.current) return;
        setUnlockPending(false);
        setUnlockFailed(!ok);
      });
  }, [deck]);
  const loopSizeMidi = useTriggerGroup(
    LOOP_SIZES.map(({ beats, label }) => ({
      componentId: loopSizeComponentId(label),
      scope: 'GLOBAL' as const,
      onTrigger: () => selectLoopSize(beats),
    })),
  );

  // The subdivision-expand button shows the CURRENTLY SELECTED loop size as its own caption (matching
  // the mock — no separate "size"/"subdiv" label, the value doubles as the label) rather than a static
  // word, so a quick glance says what's selected without opening the picker.
  const currentSizeLabel = LOOP_SIZES.find(({ beats }) => sizeIsActive(selectedSizeBeats, beats))?.label ?? '—';

  return (
    <div className="orbiters-react-ui__playback-chrome">
      <div className="orbiters-react-ui__playback-row">
        {/* Rail order (Bruna): Warp · BPM · Downbeat · Snap · In · Out · Loop Options. In/Out/Snap/Warp/
            subdivision-expand are all the shared `CornerButton` — the SAME ghost icon-button primitive
            Transport.tsx uses for Play/Stop/Record/Loop (`kind="kick"` momentary, `kind="toggle"` on/off),
            not a hand-rolled button; its built-in 180ms bracket-flash replaces the old inFlash/outFlash
            timers. Downbeat + BPM are the two `Param` readouts (value row on top, label under). */}
        {/* Appears only while the mobile speed lock is on: the escape hatch out of streaming mode.
            Sits BESIDE the (disabled) Warp toggle rather than replacing it — Warp keeps its MIDI
            identity (wrap-toggle) mounted, and the rail explains itself: locked warp + the unlock. */}
        {speedLocked ? (
          <CornerButton
            kind="kick"
            onClick={requestUnlockSpeed}
            disabled={unlockPending}
            icon={unlockPending
              ? <span className="orbiters-react-ui__kit-waveform__unlock-orbit" aria-hidden />
              : <LockOpen size={18} strokeWidth={1} />}
            label="Unlock speed"
            aria-label="Unlock speed: download the full track to enable speed and warp"
            title={unlockPending
              ? 'Downloading the full track…'
              : unlockFailed
                ? 'Download failed — still streaming. Tap to try again.'
                : 'Download the full track into memory to unlock speed and warp on this device'}
          />
        ) : null}
        <CornerButton
          kind="toggle"
          pressed={wrapOn && !speedLocked && !tempoMissing}
          onPressedChange={toggleWrap}
          disabled={speedLocked || tempoMissing}
          icon={<AudioWaveform size={18} strokeWidth={1} />}
          label="Warp"
          {...wrapMidi.midiProps}
          aria-label="Warp: lock this deck to the main tempo"
          title={tempoMissing
            ? 'This track has no tempo yet — set its BPM to enable warp'
            : speedLocked
              ? "Warp is off on mobile — audio plays at the song's native tempo"
              : "Warp: lock this deck to the main tempo (off = play at the song's native tempo, still in the session)"}
        />
        <div className="orbiters-react-ui__playback-item">
          <ParameterizedParam
            rootParam="sync-track-bpm"
            min={20}
            max={300}
            step={0.01}
            bidirectional
            keyboard="value-only"
            aria-label="Audio BPM"
            onCommit={(bpm) => deck.commitTempo(bpm)}
          />
          <span className="orbiters-react-ui__playback-item-label">BPM</span>
        </div>
        {/* Downbeat offset (replaces the old "Grid 1" set-from-playhead button): the SAME `Param` BPM
            uses. Value row on top, label under — the diamond is a small inline glyph to the LEFT of the
            number (it echoes the ruler's draggable downbeat marker). Routes controls.setGridMarkerSec →
            the same engine + persist path (sync.gridMarkers[0].sourceTimeSec), so saved grids stay
            backward-compatible. Needs a track BPM (read-only until then). */}
        <div className="orbiters-react-ui__playback-item" title={hasBpm ? t('tooltips.playbackToolbar.gridMarker') : t('playbackToolbar.gridMarkerDisabled')}>
          <div className="orbiters-react-ui__playback-item-value">
            <Diamond size={14} strokeWidth={1} className="orbiters-react-ui__playback-item-icon" aria-hidden="true" />
            <ValueParam
              label="Downbeat"
              value={gridSec}
              min={0}
              max={dbMax}
              step={0.01}
              precision={2}
              readOnly={!hasBpm}
              format={(x) => `${x.toFixed(2)}s`}
              onValueCommit={(v) => controls.setGridMarkerSec(v)}
            />
          </div>
          <span className="orbiters-react-ui__playback-item-label">Downbeat</span>
        </div>
        {/* Snap magnet — pick the grid the loop edges + seeks snap to. "Auto" (default) keeps the
            zoom-adaptive step; "Off" disables snapping; the fixed grids force a resolution. Folds in
            the old on/off Snap button (Off = disabled). MIDI-learn on the trigger flips snap off/on.
            QuantizeMenu keeps owning the popover/selection logic (don't fork it); its `trigger` prop
            (added for this) lets us swap in a CornerButton face instead of the default pill. */}
        <QuantizeMenu
          value={snapGrid}
          onValueChange={controls.setSnapGrid}
          presets={SNAP_PRESETS}
          heading="Snap to grid"
          noneLabel="Off"
          container={portalContainer}
          trigger={({ current }) => (
            <CornerButton
              icon={<Magnet size={18} strokeWidth={1} />}
              label={current}
              dropIndicator="down"
              aria-label={`Snap to grid — ${snapEnabled ? snapGrid : 'off'}`}
              {...snapMidi.midiProps}
            />
          )}
        />
        <CornerButton
          kind="kick"
          icon={<FlagTriangleRight size={18} strokeWidth={1} />}
          label="In"
          {...loopInMidi.midiProps}
          onClick={handleLoopIn}
          aria-label={t('tooltips.playbackToolbar.loopIn')}
        />
        <CornerButton
          kind="kick"
          icon={<FlagTriangleLeft size={18} strokeWidth={1} />}
          label="Out"
          disabled={!canLoopOut}
          {...loopOutMidi.midiProps}
          onClick={handleLoopOut}
          aria-label={t('tooltips.playbackToolbar.loopOut')}
        />
        {/* Loop Options — subdivision picker expand/collapse; hides the loop-size presets behind one tap.
            Caption is the CURRENT selection (e.g. "16"), not a static word; the icon rotates 180° open. */}
        <CornerButton
          kind="toggle"
          className="orbiters-react-ui__subdiv-toggle"
          pressed={subdivOpen}
          onPressedChange={setSubdivOpen}
          icon={
            <Repeat
              size={18}
              strokeWidth={1}
              style={{ transform: subdivOpen ? 'rotate(180deg)' : undefined, transition: 'transform 160ms ease' }}
            />
          }
          label={currentSizeLabel}
          aria-label="Toggle loop-size presets"
        />
      </div>

      {
        // ALWAYS mounted (hidden via CSS when collapsed), never conditionally unmounted — useTriggerGroup
        // registers each loopSizeMidi target by DOM id in a one-shot effect keyed on the (static)
        // componentId list, not on subdivOpen, so unmounting this block would find no elements to attach
        // to on first render and never re-register when it later mounts (verified in review; matches
        // the pattern CollapsedMidiAnchors.tsx documents for the same class of bug elsewhere).
      }
      <div
        className="orbiters-react-ui__playback-sizes"
        role="group"
        aria-label="Loop size"
        style={subdivOpen ? undefined : { display: 'none' }}
      >
        {
          /* Mobile: slide through the 11 presets one at a time (usePagedWindow) instead of
             wrapping onto extra rows. Desktop: the full row (unchanged). All 11 buttons stay
             mounted either way (only their visibility toggles) so every loopSizeMidi MIDI-learn
             trigger stays live off-window too. */
        }
          {narrow ? (
            <CornerButton
              layout="icon"
              icon={<ChevronLeft size={16} strokeWidth={1.6} />}
              aria-label="Earlier loop sizes"
              disabled={!canPrevSubdiv}
              onClick={prevSubdiv}
            />
          ) : null}
          {LOOP_SIZES.map(({ beats, label }, i) => {
            const hiddenOnMobile = narrow && (i < subdivStart || i >= subdivStart + visibleLoopSizeCount);
            return (
              <button
                key={label}
                type="button"
                className={`orbiters-react-ui__playback-btn orbiters-react-ui__playback-size${sizeIsActive(selectedSizeBeats, beats) ? ' is-active' : ''}`}
                style={hiddenOnMobile ? { display: 'none' } : undefined}
                disabled={!hasBpm}
                {...loopSizeMidi(loopSizeComponentId(label))}
                onClick={() => selectLoopSize(beats)}
                aria-pressed={sizeIsActive(selectedSizeBeats, beats)}
              >
                {label}
              </button>
            );
          })}
          {narrow ? (
            <CornerButton
              layout="icon"
              icon={<ChevronRight size={16} strokeWidth={1.6} />}
              aria-label="Later loop sizes"
              disabled={!canNextSubdiv}
              onClick={nextSubdiv}
            />
          ) : null}
      </div>
    </div>
  );
}

