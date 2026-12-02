/**
 * @file src/ui/react/regions/stageSlots.ts
 * @description What a Studio hands the play UI it wraps.
 *
 * In the four-step Studio the play UI is the stage, drawn as play draws it. The body switcher is the
 * play UI's own (BodySwitcher.tsx), so play and Studio can never draw different controls; a Studio
 * adds only what a pick means there (it also picks the body it edits, and which bodies exist is the
 * rack's answer, not the camera's) and its own dimension buttons, for the body it edits, in place of
 * the play UI's.
 *
 * Play hands its own (PlayStageSlots.tsx): the switcher moves the camera, and with the Moon or the
 * Star picked the rail and the axes are that body's dimensions. Only a Studio edits the rack from the
 * stage: `studio`, and the setters below, are set by a Studio alone ("unset" below means play).
 */
import type { PlantasiaPreset } from '../../../presets';
import { createContext, createElement, Fragment, useCallback, useContext, useEffect, type ReactNode } from 'react';
import { useEngineCamera, useEngineVoiceId } from '../engine/EngineContext';
import { runPlay } from '../engine/playCapabilities';
import type { MixSwitchChange } from '../../../audio/mixSwitches';
import { surfaceStore } from './surfaceShift';
import type { CameraFocus } from '../engine/engineTypes';
import type { Clip, SlotPattern } from '../../../rack/types';
import type { NoteClipSet } from '../../../rack/clipSet';
import type { PlayChange } from '../studio/rack/stageRack';
import type { DimensionId, StarMixerParam } from '../../../rack/constants';

export interface StageSlots {
  /** A Studio's stage (its edits go into the rack it saves), not play's. */
  studio: boolean;
  bodies: {
    /** The body the Studio is editing (the switcher's active cell). */
    picked: CameraFocus;
    /** Pick a body: the Studio selects it for editing and takes the camera there. */
    pick(body: CameraFocus): void;
    /** False for a body this orbiter's rack does not have. */
    enabled(body: CameraFocus): boolean;
    /** False for a body the switcher leaves out (play, with bodies optional: one the Orbiter doesn't have). Unset: all shown. */
    shown?(body: CameraFocus): boolean;
  };
  /** Drawn in place of the play UI's dimension buttons: the picked body's (the Studio's, or play's for the Moon or the Star). */
  dimensionSelector?: ReactNode;
  /**
   * The dimension the stage's axes and toggles drive while a Moon or a Star one is picked
   * (`moon:I`, `star:II`): the same parameters, pinned there. Unset: the World's active dimension.
   */
  axesDimension?: string;
  /**
   * Edits a module's values from the stage (a step sequencer's pattern on the instrument surface):
   * into the rack the Studio saves, `preview` while a gesture runs and `commit` when it ends, one
   * undo step. Unset (play mode): the surface writes the running voice, for the session.
   */
  setSlotParams?(dimensionId: string, slotId: string, values: Readonly<Record<string, number | string>>, commit: boolean): void;
  /**
   * Sets a level from the mixer overlay, in dB, into the rack the Studio saves: a body's level in the Main
   * mix (no `dimension`), or one of its dimensions' Channel level. `preview` while a fader moves, `commit`
   * when it lets go, one undo step. Unset (play mode): a dimension's level writes the running voice for the
   * session, and a body's level can't be set (no Main mix runs there).
   */
  setLevel?(target: { body: 'world' | 'moon'; dimension?: DimensionId }, db: number, commit: boolean): void;
  /**
   * Sets one of the Star's Main mix values from the stage (its screen in the monitor: a level in dB, a
   * Mute or Solo off / on), into the rack the Studio saves: `preview` while a gesture runs, `commit` when
   * it ends, one undo step. Unset (play mode): the running mix, for the session.
   */
  setMixerParam?(key: StarMixerParam, value: number | string, commit: boolean): void;
  /**
   * Sets a Solo or Mute (a Channel's, or the body's in the Main mix), with `only` every other one of its
   * kind off too (⌘-click), into the rack the Studio saves: one undo step. Unset (play mode): the running
   * mix, for the session (`useMixSwitch`).
   */
  setMixSwitch?(change: MixSwitchChange): void;
  /**
   * Edits a dimension's piano-roll clip from the stage: into the rack the Studio saves, a gesture's
   * `preview`s then its `commit`, one undo step. Unset (play mode): the clip plays for the session.
   */
  setClip?(dimensionId: string, clip: Clip | null, commit: boolean, place?: number): void;
  /**
   * Edits a dimension's clip set (a launch named, a clip renamed or emptied): into the rack the Studio
   * saves, one undo step; with `launch`, the launcher's write once a launch is made, no undo step of its
   * own. Unset (play mode): the voice's set, for the session.
   */
  setClips?(dimensionId: string, clips: NoteClipSet, commit: boolean, launch?: boolean, turn?: string): void;
  /**
   * Edits a Drum Sequencer's beats from the stage: into the rack the Studio saves, one commit one
   * undo step. Unset (play mode): the beats play for the session.
   */
  /** `values`: parameters of the same slot written with it, in the same undo step (a pattern switch). */
  setSlotPattern?(dimensionId: string, slotId: string, pattern: SlotPattern, commit: boolean, values?: Readonly<Record<string, number | string>>, launch?: boolean): void;
  /**
   * Picks what a module's asset plays (the Sampler's instrument, from its surface): into the rack the
   * Studio saves, one undo step. Unset (play mode): the running voice plays it for the session.
   */
  setSlotAsset?(dimensionId: string, slotId: string, key: string, ref: string): void;
  /**
   * Loads a module preset onto a slot (from its screen's header): into the rack the Studio saves, as its
   * dock's preset menu does, one undo step. Throws when the rack refuses it. Unset (play mode): the
   * running voice takes the preset's values for the session.
   */
  loadSlotPreset?(dimensionId: string, slotId: string, preset: PlantasiaPreset, listed?: { library: string; id: string }): void;
  /**
   * The Studio's map mode (its Mappings device's one Map). While it is armed the stage's axis knobs
   * and toggles are selectors, as MIDI map mode makes every control a target: a touch picks the axis
   * or the toggle the device maps, and doesn't turn or flip it. Their names are editable then, and
   * only then. Unset (play mode): no map mode.
   */
  mapping?: StageMapping;
  /**
   * Sets what the Orbiter plays in (its key, tempo, launch grid), into the rack the Studio saves:
   * `preview` while a value moves, `commit` when it ends, one undo step. Where the audio leads a value
   * the header says so. Unset (play mode): the header plays them for the session, and a key is saved
   * to the listener's track settings.
   */
  setPlay?(change: PlayChange, commit: boolean): void;
}

export type StageMapKind = 'axis' | 'toggle';

/** The voice's transport buttons a toggle can drive: play (pause), stop, loop and REC. */
export type StageTransportKey = 'play' | 'stop' | 'loop' | 'rec';

/**
 * The header's transport as mappable controls, made by the Studio from the same parts every card's
 * controls use (the map badge, the mapping menu): the play UI only lays them over its buttons.
 */
export interface StageTransportMapping {
  /**
   * The badge over a button while map mode offers it (free, held by the picked toggle, or held by
   * another): it fills the button and takes the press, so the button itself is not pressed. Null when
   * map mode is not offering.
   */
  overlay(key: StageTransportKey): ReactNode;
  /** The button was right-clicked: opens its mapping menu when a toggle flips it (and stops the browser's). */
  onMenu(key: StageTransportKey, event: { clientX: number; clientY: number; preventDefault(): void }): void;
  /** The menu, rendered once. */
  menu: ReactNode;
}

export interface StageMapping {
  armed: boolean;
  /** The header's transport as mappable controls; unset where the stage has none. */
  transport?: StageTransportMapping;
  /** The dimension has toggles to map: the stage offers them while armed. */
  toggles: boolean;
  /** What the device shows: an axis or a toggle, and which. */
  picked: { kind: StageMapKind; axis: 'x' | 'y' | 'z' };
  pick(kind: StageMapKind, axis: 'x' | 'y' | 'z'): void;
  /** Name an axis or a toggle; null names it automatically again. */
  rename(kind: StageMapKind, axis: 'x' | 'y' | 'z', name: string | null): void;
}

export const StageSlotsContext = createContext<StageSlots | null>(null);

export const useStageSlots = (): StageSlots | null => useContext(StageSlotsContext);

/**
 * A Solo or Mute pressed on the stage (the mixer, a screen): into the Studio's rack, or in play the
 * running mix (`mix.setSwitch`). ⌘ (Ctrl) on the press turns every other one of its kind off with it.
 */
export function useMixSwitch(): (change: Omit<MixSwitchChange, 'only'>) => void {
  const slots = useStageSlots();
  const voice = useEngineVoiceId();
  return useCallback((change) => {
    const full = { ...change, only: surfaceStore() };
    if (slots?.setMixSwitch) slots.setMixSwitch(full);
    else runPlay('mix.setSwitch', { ...(voice ? { voice } : {}), ...full });
  }, [slots, voice]);
}

/**
 * The camera turns with the axes the stage drives, on every body: the picked Moon or Star dimension's
 * X, Y and Z (`axesDimension`) as the World's active dimension's, which it reads when this is unset.
 */
export function useCameraAxes(axesDimension: string | undefined): void {
  const camera = useEngineCamera();
  useEffect(() => {
    camera.setAxes(axesDimension);
    return () => camera.setAxes(undefined);
  }, [camera, axesDimension]);
}

/**
 * The view rail's dimensions: the picked body's selector when one is handed, or the play UI's
 * (`children`). In play the World's stays mounted, hidden, under the Moon's or the Star's: a MIDI
 * control learned on it keeps switching the World's dimension (a target is registered on its button).
 */
export function StageDimensions({ children }: { children: ReactNode }) {
  const slots = useStageSlots();
  if (!slots?.dimensionSelector) return createElement(Fragment, null, children);
  if (slots.studio) return createElement(Fragment, null, slots.dimensionSelector);
  return createElement(Fragment, null, slots.dimensionSelector, createElement('div', { style: { display: 'none' } }, children));
}
