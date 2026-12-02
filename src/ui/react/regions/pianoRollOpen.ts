/**
 * @file src/ui/react/regions/pianoRollOpen.ts
 * @description Opening a clip in the piano roll, from wherever it is asked (the clip grid, a generator's
 * To piano roll): the clip opened in its dimension, that dimension active, the Playback panel showing,
 * on its piano roll tab.
 */
import { defineDeckView, deckViewKey, setDeckView } from './deckView';
import type { EngineDims, EngineModules, EnginePanels } from '../engine/engineTypes';

/** The Playback panel's tab picked, per voice: a tab's value is its surface kind, and its slot when it has one. */
const PLAYBACK_TAB = defineDeckView('playback-tab', (value) => value.length > 0 && value.length <= 200);
export const PLAYBACK_TAB_KEY = deckViewKey(PLAYBACK_TAB);

/** The panel's piano roll picked for a voice (a clip opened from elsewhere), whatever it showed last. */
export const pickPianoRoll = (voiceId: string | null): boolean => setDeckView(voiceId, PLAYBACK_TAB_KEY, 'pianoRoll');

/** What opening a clip moves: the voice's clips, dimensions and panels. */
export interface PianoRollOpener {
  modules: Pick<EngineModules, 'openClip'>;
  dims: Pick<EngineDims, 'active' | 'setActive'>;
  panels: Pick<EnginePanels, 'list' | 'active' | 'activate'>;
  voiceId: string | null;
}

/** Opens `place` of `dimensionId`'s clips in the piano roll, and shows it. */
export function openInPianoRoll({ modules, dims, panels, voiceId }: PianoRollOpener, dimensionId: string, place: number): void {
  modules.openClip(dimensionId, place);
  if (dims.active() !== dimensionId) dims.setActive(dimensionId);
  // The piano roll lives in the Playback panel: it opens there, on the roll, whatever view it showed last.
  pickPianoRoll(voiceId);
  const playback = panels.list().find((panel) => panel.action === 'playback');
  if (playback && panels.active() !== playback.id) panels.activate(playback.id);
}
