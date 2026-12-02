/**
 * @file src/audio/modules/power.ts
 * @description Whether a module is off, as its power shows it. A slot's `bypass` is its power's fade,
 * 0 playing … 1 silent: past halfway it reads off, so a power pressed mid-fade already shows where it
 * is going, as the note heads stop a generator. One reading for every surface, screen, panel, the
 * words that name it and the note walks (key names, a MIDI effect's screen, the note heads).
 */
export const slotIsOff = (slot: { bypass?: number } | null | undefined): boolean => (slot?.bypass ?? 0) >= 0.5;

/**
 * Whether an audio module is out of the sound: an axis can hold an insert's bypass anywhere in its fade,
 * and short of 1 it is still heard (partly wet) and still delays. Its card, its screen, the monitor's
 * words and the latency count read this, so what they show is what plays.
 */
export const slotIsSilent = (slot: { bypass?: number } | null | undefined): boolean => (slot?.bypass ?? 0) >= 1;
