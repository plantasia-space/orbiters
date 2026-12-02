/**
 * The kalimba's layout, shared by the screen (screen.ts) and the anatomy figure (figures/pitched/build.ts):
 * a chromatic kalimba. The 17 naturals C4 … E6 in the classic V (C4, the longest, in the centre; the notes
 * climb outward, right then left) and the 12 sharps C♯4 … D♯6 on a second row off the same bridge, each
 * half a slot outward from its natural. Every key has its own tine.
 */

/** The lowest and highest tines' notes. */
export const KALIMBA_LOW = 60;
export const KALIMBA_TOP = 88;

/** One tine: its note, its slot across the box (0 = the centre, one slot per natural), a sharp or not. */
export interface Tine { note: number; slot: number; sharp: boolean }

const NATURALS = 17;
const DIA = [0, 2, 4, 5, 7, 9, 11];
/** A natural's slot: 0 for the centre, then right, left, right … */
const slotOf = (k: number): number => (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2));

/** Every tine, the sharps first: drawn behind, so the naturals stand in front where they cross. */
export const KALIMBA_TINES: readonly Tine[] = (() => {
  const tines: Tine[] = [];
  for (let k = 0; k < NATURALS; k++) {
    const note = KALIMBA_LOW + 12 * Math.floor(k / 7) + DIA[k % 7]!;
    const slot = slotOf(k);
    tines.push({ note, slot, sharp: false });
    if (DIA[k % 7] !== 4 && DIA[k % 7] !== 11 && note + 1 <= KALIMBA_TOP) tines.push({ note: note + 1, slot: slot + (slot < 0 ? -0.5 : 0.5), sharp: true });
  }
  return tines.sort((a, b) => Number(b.sharp) - Number(a.sharp));
})();

/** Slots from the centre to either edge: the outermost sharp sits at 8.5. */
export const KALIMBA_HALF_SLOTS = 9;

/** A key folded by octaves into [lo, hi] (at least an octave wide). */
export const foldInto = (key: number, lo: number, hi: number): number => {
  let n = Math.round(key);
  while (n < lo) n += 12;
  while (n > hi) n -= 12;
  return n;
};
