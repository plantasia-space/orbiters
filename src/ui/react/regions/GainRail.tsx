/**
 * @file src/ui/react/regions/GainRail.tsx
 * @description The gain rail — the vertical control to the right of the scene.
 *
 * One rail is both fader and meter: the library's audio slider draws the channel's live level on
 * the very track its handle is set against, so you can see how close what you set is to the level
 * you are getting, without a second control in the scene. It is the Orbiter's output: the premix
 * fader, after every body, the Star's mix included.
 *
 * Below it sits the mixer's toggle (MixerOverlay.tsx), which opens the per-body and per-dimension levels
 * as an overlay. The rail used to carry an IN | OUT switch that re-pointed it at an input trim; a track
 * player has its own output now, so the rail only ever shows the output.
 *
 * All interaction (drag, keys, wheel, stepping, gating) belongs to the library control. This
 * region is only the wiring: the routed premix parameter and the mixer's toggle.
 */
import { useCallback, useRef } from 'react';
import { AudioSlider } from 'plantasia.space-design/react/arrow';
import { useParameter, type UseParameterResult } from '../parameters/useParameter';
import { useParamKeypad, WithHolder } from '../parameters';
import { useEngineLevels } from '../engine/EngineContext';
import { getT } from '../../../i18n/index';
import { GAIN_STAGE_CONSTRAINTS } from '../../../config/Constants';
import { PREMIX_PARAM } from '../../../audio/gainStageParams';
import { LevelReadout } from './LevelReadout';
import { MixerToggle } from './MixerOverlay';

/** The one declaration of the shared dB axis — the engine clamp, the parameter registration and
 *  this rail all read it, so the fader, the metering and the audio can never disagree. */
const {
  min: GAIN_MIN_DB,
  max: GAIN_MAX_DB,
  step: GAIN_STEP_DB,
  equilibrium: GAIN_EQUILIBRIUM_DB,
} = GAIN_STAGE_CONSTRAINTS;
/** Handle size in px. Absolute (not a proportion) so it stays grabbable at every rail width. */
const HANDLE_SIZE_PX = 16;

/** `gSlider` is the id the premix fader has always carried — persisted MIDI mappings key on it. */
const OUTPUT_MIDI = { componentId: 'gSlider', scope: 'GLOBAL', componentType: 'slider', min: GAIN_MIN_DB, max: GAIN_MAX_DB } as const;

/** Typographic minus (U+2212), not a hyphen — it aligns with the digits in the mono readout. */
const formatDb = (db: number) => `${db >= 0 ? '+' : '−'}${Math.abs(db).toFixed(1)} dB`;

export function GainRail() {
  const t = getT();
  const levels = useEngineLevels();
  const output = useParameter(PREMIX_PARAM, { midi: OUTPUT_MIDI });

  // The meter's frame loop reads the level through a ref, so a re-render never restarts it.
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const readLevel = useCallback(() => levelsRef.current.read('output'), []);

  return (
    <div className="orbiters-react-ui__gain-rail" data-ui-interactive data-ui-react-region="gain-rail">
      {/* In a room the gain is shared, so this fader can be somebody else's for a moment — the same
          badge the axis knobs carry. The rail is a tall column rather than a square box, so it
          re-places the badge above the track through the wrapper's custom properties; a corner
          badge sized off a 2rem width would be a speck. */}
      <WithHolder holder={output.holder} className="orbiters-gain-rail__slider-wrap">
        <AudioSlider
          className="orbiters-gain-rail__slider"
          source={readLevel}
          direction="vert"
          tracking="rel"
          // A big handle: this is a thumb target on a phone, and the old fader's tiny arrow was hard
          // to see against the scene. Absolute px, so it does not shrink with the rail's width.
          pointerSize={HANDLE_SIZE_PX}
          min={GAIN_MIN_DB}
          max={GAIN_MAX_DB}
          step={GAIN_STEP_DB}
          defaultValue={GAIN_EQUILIBRIUM_DB}
          value={output.value}
          locked={output.locked}
          onValueChange={output.onLive}
          onValueCommit={output.onCommit}
          commitIfUnchanged
          aria-label={t('gainRail.outputLabel')}
          {...output.midiProps}
          {...output.gestureProps}
        />
      </WithHolder>

      <GainReadout binding={output} label={t('gainRail.outputLabel')} />

      <div className="orbiters-gain-rail__switch">
        <MixerToggle />
      </div>
    </div>
  );
}

/**
 * The dB readout, driven by the SAME binding as the fader.
 *
 * Sharing one `useParameter` is the point: with a binding each, the fader and the
 * readout were two owners of one value, so dragging the fader would not cancel a ramp the keypad
 * had started and the two would write over each other. One binding means the drag cancels the ramp,
 * exactly as it does for a knob.
 */
function GainReadout({ binding, label }: { binding: UseParameterResult; label: string }) {
  const onRequestEdit = useParamKeypad({
    title: label,
    min: GAIN_MIN_DB,
    max: GAIN_MAX_DB,
    step: GAIN_STEP_DB,
    defaultValue: GAIN_EQUILIBRIUM_DB,
    interpolateTo: binding.interpolateTo,
    captureBinding: binding.captureBinding,
  });

  return (
    <LevelReadout
      min={GAIN_MIN_DB}
      max={GAIN_MAX_DB}
      step={GAIN_STEP_DB}
      defaultValue={GAIN_EQUILIBRIUM_DB}
      format={formatDb}
      aria-label={label}
      value={binding.value}
      locked={binding.locked}
      onValueChange={binding.onLive}
      onValueCommit={binding.onCommit}
      onRequestEdit={onRequestEdit}
      {...binding.gestureProps}
    />
  );
}
