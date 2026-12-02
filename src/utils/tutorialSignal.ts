/**
 * @file src/utils/tutorialSignal.ts
 * @description What a guided tutorial can wait for in Orbiters: one name per thing a person does,
 * said from the code that does it. The design library's tutorial runner listens (`emitTutorialEvent`)
 * wherever the tutorial runs: the Studio's own, or the platform page an Orbiter plays in. Saying it
 * with no tutorial running costs one window event and nothing else.
 */
import { emitTutorialEvent } from 'plantasia.space-design/react';

export type TutorialSignal =
  // The Studio.
  /** An instrument went into a rack. */
  | 'orbiter-instrument-added'
  /** An audio effect went into a rack. */
  | 'orbiter-effect-added'
  /** Map mode was switched on (the axis to map is picked on the stage). */
  | 'orbiter-map-on'
  /** A parameter or switch was mapped to an axis. */
  | 'orbiter-mapping-added'
  /** The same, named by the module and parameter: `orbiter-mapped:ps.oneReverb.amount`. */
  | `orbiter-mapped:${string}.${string}`
  /** A mapping's min, equil, max or a curve was set. */
  | 'orbiter-mapping-edited'
  /** The Visuals step was opened. */
  | 'orbiter-visuals-opened'
  /** A visual module went into a visual rack. */
  | 'orbiter-visual-added'
  /** The Orbiter was released. */
  | 'orbiter-released'
  // Playing (the Studio's stage and every play UI).
  /** The Orbiter started playing. */
  | 'orbiter-played'
  /** A person picked a body (the World, the Moon or the Star). */
  | 'orbiter-body-picked'
  /** A person moved an axis knob (X, Y or Z) by hand. */
  | 'orbiter-axis-moved'
  /** The same, while the Orbiter plays. */
  | 'orbiter-axis-played'
  /** A device's motion sensor moved an axis past a small step. */
  | 'orbiter-tilted'
  /** A control was learned to a MIDI control. */
  | 'orbiter-midi-learned'
  /** A Cosmic LFO's rate now comes from a body of the Entangled World. */
  | 'orbiter-world-data-on';

/** Say that the person did `name`. */
export function tutorialSignal(name: TutorialSignal): void {
  emitTutorialEvent(name);
}
