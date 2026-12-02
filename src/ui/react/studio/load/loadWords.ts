/**
 * The load meter's words: what a reading asks of the device, never a verdict. The Studio's meter and
 * every card say the same word for the same reading.
 */
import { getT } from '../../../../i18n/index';
import type { LoadStep } from '../../../../audio/modules/loadSteps';

const DEFAULT_WORD: Record<LoadStep, string> = { light: 'Light', medium: 'Moderate', heavy: 'Intensive', tooHeavy: 'Very intensive' };

export const loadWord = (step: LoadStep): string =>
  getT()(`studio.load.${step}`, { defaultValue: DEFAULT_WORD[step] }) as string;

const DEFAULT_NOTE: Record<LoadStep, string> = {
  light: 'Asks little of the device. Plays well almost anywhere.',
  medium: 'Asks a fair amount. Plays well on most phones and computers.',
  heavy: 'Asks a lot of the device. Recent phones and computers play it well.',
  tooHeavy: 'Asks a great deal of the device. Computers and recent phones play it best.',
};

/** What a reading means for the device it plays on: the meter's note and the cards' hint. */
export const loadNote = (step: LoadStep): string =>
  getT()(`studio.load.${step}Note`, { defaultValue: DEFAULT_NOTE[step] }) as string;
