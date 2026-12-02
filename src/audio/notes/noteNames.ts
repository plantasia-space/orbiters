// How notes read: a MIDI note's name with C3 = 60 (0 is "C-2", 127 "G8"),
// and a pitch class's ("C" … "B"). Sharps only. The `note` and `pitch-class` displays of a module
// parameter (panel.ts) read through these.

const PITCH_CLASS_NAMES = Object.freeze(['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']);

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** "C" … "B" for 0 … 11 (any whole number, folded into one octave). */
export const pitchClassName = (pitchClass: number): string => PITCH_CLASS_NAMES[mod12(Math.round(pitchClass))];

/** A whole amount with its sign and a true minus: "+2", "−1", "0". */
export const signed = (value: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(Math.round(value))}`;

/** The pitch classes' names, C first: what a root picker lists. */
export const PITCH_CLASS_LIST: readonly string[] = PITCH_CLASS_NAMES;

/** "C3" for 60, "C-2" for 0, "G8" for 127. */
export function noteName(key: number): string {
  const n = Math.round(key);
  return `${PITCH_CLASS_NAMES[mod12(n)]}${Math.floor(n / 12) - 2}`;
}
