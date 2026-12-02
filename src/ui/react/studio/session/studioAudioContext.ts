/**
 * @file src/ui/react/studio/session/studioAudioContext.ts
 * @description The Studio's audio, for the play UI's top bar under it: the Orbiter's audio picker
 * (before More) picks the same audio as the module that plays the track, and saves it the same way.
 * Its own file, with no Studio code in it, so play's top bar reads it without loading the Studio.
 */
import { createContext } from 'react';

import type { PreviewTrack } from '../shell/PreviewMenu';

export type StudioAudio = {
  /** The audio this Orbiter plays (useOrbiterAudio). */
  track: PreviewTrack | null;
  /** A pick, saved with the Orbiter (null: back to the one it opened with). */
  pick: (track: PreviewTrack | null) => void;
  /** The rack has a module that plays the track: there is an audio to choose. */
  offered: boolean;
  /** The Orbiter failed to load: a pick would neither play nor save. */
  locked: boolean;
};

/** Null outside the Studio. */
export const StudioAudioContext = createContext<StudioAudio | null>(null);
