/**
 * @file src/ui/react/regions/Transport.tsx
 * @description The transport region (strategy §5) — play / stop / loop.
 *
 * Bruna's mockup (2026-06-17): the transport moved to the HEADER CENTRE (replacing the
 * removed title), rendered as a HORIZONTAL row of icons (play / stop / loop / REC). Screen capture lives in
 * the More menu (HeaderBar), not here: it is not a play control. REC records notes and control moves
 * into the armed modules, never sound (`voice/recorder.ts`).
 *
 * Buttons are the lib `CornerButton` (icon-only, no label) — the SAME primitive the sensor
 * calibrate/connect buttons use, so the transport matches the rest of the header chrome
 * (Bruna 2026-06-20): play/stop are `kick` (momentary, bracket-flash), loop is `toggle`.
 *
 * Wiring:
 *   - play  → `transport.toggle()` (play↔pause), icon swaps from the transport subscription so it
 *     tracks playback regardless of what changed it.
 *   - stop  → `transport.stop()`.
 *   - loop  → the `waveform` surface (`setLoopActive`), the SAME owner the Playback LOOP button drives.
 *   - rec   → the voice's REC (`modules.setRec`): red while on.
 *   - MIDI: play/stop = GLOBAL momentary triggers (`play-toggle`/`stop`); loop and REC = GLOBAL latching
 *     toggles (`loop-toggle`, `rec-toggle`). The learn DOM attrs ride on each button via `{...midiProps}`.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CornerButton } from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';
import { useTrigger, useToggle } from '../parameters';
import { useEngineModules, useEngineTransport, useEngineWaveform } from '../engine/EngineContext';
import { useRec } from './useRec';
import type { TransportState, TransportCountIn } from '../engine/engineTypes';
import { getT } from '../../../i18n/index';
import { playPressStops } from '../../../room/playPressStops';
import { tutorialSignal } from '../../../utils/tutorialSignal';
import { useStageSlots, type StageTransportKey, type StageTransportMapping } from './stageSlots';

/**
 * A transport button the Studio can map: while map mode offers it, the Studio's badge fills the button
 * and takes the press, so the button itself is never pressed (it is inert under the badge); a right-click
 * on a mapped one opens its mapping menu. Without a Studio (play mode): the button, untouched.
 */
function MapTarget({ name, mapping, children }: { name: StageTransportKey; mapping: StageTransportMapping | undefined; children: ReactNode }) {
  if (!mapping) return <>{children}</>;
  const overlay = mapping.overlay(name);
  return (
    <span className="orbiters-react-ui__transport-pick" onContextMenu={(event) => mapping.onMenu(name, event)}>
      <span className="orbiters-react-ui__transport-pick-body" inert={overlay ? true : undefined}>{children}</span>
      {overlay && <span className="orbiters-react-ui__transport-pick-badge">{overlay}</span>}
    </span>
  );
}
export function Transport() {
  const transport = useEngineTransport();
  const waveform = useEngineWaveform();
  const t = getT();
  const map = useStageSlots()?.mapping?.transport;

  // Playback state → the play button shows play↔pause (legacy play-toggle), driven by the
  // surface's window-event subscription so it tracks any source (this button, MIDI, keyboard, EOT).
  const [state, setState] = useState<TransportState>(() => transport.getState());
  useEffect(() => {
    let last = transport.getState();
    setState(last);
    return transport.subscribe((next) => {
      // A guided tutorial hears the Orbiter start, however it was started (the button, a key, MIDI).
      // Said here, as the state changes, not from a render effect: a card re-rendering on the same
      // change would be between its listeners then.
      if (next === 'playing' && last !== 'playing') tutorialSignal('orbiter-played');
      last = next;
      setState(next);
    });
  }, [transport]);
  const isPlaying = state === 'playing';

  // Room mode: the play control keeps normal player behavior — the icon flips to the playing state
  // exactly as it does outside a room. But a local pause is unrouted and would stop only this client
  // (a silent divergence), so pressing the control WHILE PLAYING in a room performs the routed,
  // beat-quantized stop instead — the same synced stop the Stop control publishes on both sides —
  // rather than the local pause `toggle()` would do. Starting and the outside-room case are the
  // normal play↔pause toggle. The handler reads the store live so a learned MIDI press obeys the
  // same rule.
  const handlePlay = useCallback(() => {
    if (playPressStops(transport.getState())) {
      transport.stop();
      return;
    }
    transport.toggle();
  }, [transport]);

  // First-gesture hint — pulse the Play button in the success ink (the design-lib
  // `ps-attention` breathe) while the orbiter is freshly opened and playback hasn't begun, so the
  // user knows pressing Play is the first move. Latches off the moment playback starts (and never
  // re-blinks this session), so a later pause doesn't re-trigger the attention state.
  const [hasPlayed, setHasPlayed] = useState(false);
  useEffect(() => {
    if (isPlaying && !hasPlayed) setHasPlayed(true);
  }, [isPlaying, hasPlayed]);
  const hintPlay = !isPlaying && !hasPlayed;

  // Loop on/off — durable across the lazy waveform view (keys on the `ui:loop-toggle` event), the
  // same loop owner the Playback LOOP button drives. `subscribeLoopActive` emits the current state
  // immediately, so the toggle reflects the real loop state — loop-on by default — from
  // interface load, before the waveform view is built.
  const [loopOn, setLoopOn] = useState<boolean>(() => waveform.getLoopActive());
  useEffect(() => {
    return waveform.subscribeLoopActive(setLoopOn);
  }, [waveform]);
  const onLoop = useCallback(
    (pressed: boolean) => {
      // Loop is routed now — a slot holder's toggle publishes and mirrors to the room (the engine's
      // loop bridge owns the ownership gate + publish), so it stays live in a room.
      waveform.setLoopActive(pressed);
      setLoopOn(pressed);
    },
    [waveform],
  );

  // Quantized-start count-in. When Play is pressed on a shared clock, playback waits for the
  // next launch-grid bar; without a cue the UI looks frozen (Bruna hit exactly this). Subscribe to the
  // count-in and show a beat countdown under the play button while armed. Initial read covers a mount
  // mid-wait; the window event tracks arm/clear thereafter.
  const [countIn, setCountIn] = useState<TransportCountIn>(() => transport.getCountIn());
  useEffect(() => {
    setCountIn(transport.getCountIn());
    return transport.subscribeCountIn(setCountIn);
  }, [transport]);
  // Beats remaining until the bar — ticked ONE render per beat (a self-rescheduling timeout to the
  // next integer boundary, not a per-frame rAF), so the countdown stays cheap on mobile. 0 = inactive.
  const [beatsLeft, setBeatsLeft] = useState(0);
  useEffect(() => {
    const { active, targetTime, bpm } = countIn;
    if (!active || !targetTime || !bpm || bpm <= 0) {
      setBeatsLeft(0);
      return;
    }
    const msPerBeat = 60000 / bpm;
    let timer = 0;
    const tick = () => {
      const remainMs = targetTime - performance.now();
      if (remainMs <= 0) {
        setBeatsLeft(0); // the bar is here; the clear event flips `active` off
        return;
      }
      const beats = Math.ceil(remainMs / msPerBeat);
      setBeatsLeft(beats);
      // Sleep until this count crosses into the next-lower integer (one render per beat).
      const nextMs = remainMs - (beats - 1) * msPerBeat;
      timer = window.setTimeout(tick, Math.max(16, nextMs));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [countIn]);
  const counting = countIn.active && beatsLeft > 0;

  // MIDI-learn targets: play/stop are GLOBAL momentary triggers under the legacy flat keys (the
  // learn target is the always-visible button); loop is the GLOBAL latching toggle.
  const playMidi = useTrigger({ componentId: 'play-toggle', scope: 'GLOBAL', onTrigger: () => handlePlay() });
  const stopMidi = useTrigger({ componentId: 'stop', scope: 'GLOBAL', onTrigger: () => transport.stop() });
  const { midiProps: loopMidiProps } = useToggle({ componentId: 'loop-toggle', scope: 'GLOBAL', value: loopOn, onToggle: onLoop });

  // REC: the armed modules record while it is on and the transport plays (with nothing armed, it arms
  // the module shown).
  const modules = useEngineModules();
  const rec = useRec(modules);
  const onRec = useCallback((on: boolean) => { modules.setRec(on); }, [modules]);
  const { midiProps: recMidiProps } = useToggle({ componentId: 'rec-toggle', scope: 'GLOBAL', value: rec.on, onToggle: onRec });
  const recLabel = rec.on ? t('transport.recOff') : t('transport.recOn');

  return (
    <div className="orbiters-react-ui__transport" data-ui-interactive data-ui-react-region="transport">
      <MapTarget name="play" mapping={map}>
      <span className="orbiters-react-ui__play-wrap" data-tutorial="orbiter-play">
        <CornerButton
          kind="kick"
          className={`orbiters-react-ui__header-corner-btn${hintPlay ? ' ps-attention' : ''}`}
          // The custom `--attention` var via a computed string key (the same pattern as
          // SensorConnectionButton's `--corner-active`), NOT `as CSSProperties` — the cast resolved to
          // the app's React.CSSProperties, which lacks the custom-property index signature the lib's
          // CornerButton style prop expects (dual @types/react under the live-linked design-lib).
          style={hintPlay ? { ['--attention' as string]: 'var(--highlight)' } : undefined}
          icon={<Icon name={isPlaying ? 'pause' : 'play'} />}
          aria-label={isPlaying ? t('transport.pause') : t('transport.play')}
          title={isPlaying ? t('transport.pause') : t('transport.play')}
          data-shortcut="orbiters.play.transport.toggle"
          {...playMidi.midiProps}
          onClick={handlePlay}
        />
        {/* Count-in under the play button — the wait to the next launch bar. `aria-live` so a
            screen reader announces "armed"; `aria-hidden` number is decorative (the live region speaks). */}
        {counting && (
          <span
            className="orbiters-react-ui__count-in"
            role="status"
            aria-live="polite"
            aria-label={t('transport.countIn', { beats: beatsLeft })}
          >
            <span aria-hidden="true">{beatsLeft}</span>
          </span>
        )}
      </span>
      </MapTarget>
      <MapTarget name="stop" mapping={map}>
      <CornerButton
        kind="kick"
        className="orbiters-react-ui__header-corner-btn"
        icon={<Icon name="stop" />}
        aria-label={t('transport.stop')}
        title={t('transport.stop')}
        {...stopMidi.midiProps}
        onClick={() => transport.stop()}
      />
      </MapTarget>
      <MapTarget name="loop" mapping={map}>
      <CornerButton
        kind="toggle"
        className="orbiters-react-ui__header-corner-btn"
        pressed={loopOn}
        onPressedChange={onLoop}
        icon={<Icon name="loop-2" />}
        aria-label={t('topBar.loopLabel')}
        title={t('topBar.loopLabel')}
        {...loopMidiProps}
      />
      </MapTarget>
      <MapTarget name="rec" mapping={map}>
      <CornerButton
        kind="toggle"
        className="orbiters-react-ui__header-corner-btn"
        pressed={rec.on}
        onPressedChange={onRec}
        style={rec.on ? { color: 'var(--destructive)', ['--corner-active' as string]: 'var(--destructive)' } : undefined}
        icon={<Icon name="rec-circle" />}
        aria-label={recLabel}
        title={recLabel}
        data-shortcut="orbiters.play.rec.toggle"
        {...recMidiProps}
      />
      </MapTarget>
      {map?.menu}
    </div>
  );
}
